/**
 * SOMA · Relacionamento — envia as "Anotações do Gemini" do Google Drive para
 * o SOMA Gestão (docs/relacionamento.md → Importação das reuniões).
 *
 * Instalação (uma vez, na conta Google onde o Gemini salva as anotações):
 *  1. script.google.com → Novo projeto → cole este arquivo inteiro.
 *  2. Configurações do projeto (engrenagem) → Propriedades do script → adicione:
 *       SOMA_URL      = https://nfse.somaintegrada.com.br/api/relacionamento/gemini
 *       SOMA_SEGREDO  = (o valor de RELACIONAMENTO_GEMINI_SECRET)
 *  3. Rode `importarGemini` uma vez (autorize Drive e Documentos). Ele manda o
 *     histórico em lotes de 15; rode de novo até o log dizer "nada novo".
 *  4. Rode `instalarGatilho` uma vez: daí em diante roda sozinho a cada 15 min.
 *
 * Só lê documentos com "Anotações do Gemini" / "Notes by Gemini" no título.
 * Nunca altera nem apaga nada no Drive.
 */

var POR_RODADA = 15;
var ESPERAR_MINUTOS = 10; // o Gemini ainda escreve logo depois da reunião

function importarGemini() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SOMA_URL');
  var segredo = props.getProperty('SOMA_SEGREDO');
  if (!url || !segredo) throw new Error('Configure SOMA_URL e SOMA_SEGREDO nas Propriedades do script.');

  var consulta =
    "(title contains 'Anotações do Gemini' or title contains 'Notes by Gemini') " +
    "and mimeType = 'application/vnd.google-apps.document' and trashed = false";
  var arquivos = DriveApp.searchFiles(consulta);
  var limite = new Date(Date.now() - ESPERAR_MINUTOS * 60 * 1000);
  var enviados = 0;
  var pulados = 0;

  while (arquivos.hasNext() && enviados < POR_RODADA) {
    var f = arquivos.next();
    var id = f.getId();
    if (props.getProperty('g_' + id)) { pulados++; continue; }
    if (f.getLastUpdated() > limite) continue;

    var texto = textoDoDocumento(id);
    var resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + segredo },
      payload: JSON.stringify({
        driveFileId: id,
        titulo: f.getName(),
        criadoEm: f.getDateCreated().toISOString(),
        link: f.getUrl(),
        texto: texto,
      }),
      muteHttpExceptions: true,
    });
    var codigo = resp.getResponseCode();
    if (codigo === 200) {
      props.setProperty('g_' + id, new Date().toISOString());
      enviados++;
      Logger.log('ok  ' + f.getName() + ' → ' + resp.getContentText());
    } else {
      Logger.log('ERRO ' + codigo + ' ' + f.getName() + ' → ' + resp.getContentText());
      if (codigo === 401) throw new Error('Segredo recusado: confira SOMA_SEGREDO.');
    }
  }
  Logger.log(enviados === 0 ? 'nada novo (' + pulados + ' já enviados)' : enviados + ' enviados nesta rodada');
}

/** Junta o texto de todas as guias do documento (Observações + Transcrição). */
function textoDoDocumento(id) {
  var doc = DocumentApp.openById(id);
  var partes = [];
  try {
    var tabs = doc.getTabs();
    var fila = tabs.slice();
    while (fila.length) {
      var tab = fila.shift();
      partes.push('# ' + tab.getTitle() + '\n' + tab.asDocumentTab().getBody().getText());
      fila = fila.concat(tab.getChildTabs());
    }
  } catch (e) {
    partes = [doc.getBody().getText()];
  }
  return partes.join('\n\n');
}

function instalarGatilho() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'importarGemini') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('importarGemini').timeBased().everyMinutes(15).create();
  Logger.log('Gatilho instalado: importarGemini a cada 15 minutos.');
}

/** Para reenviar tudo (ex.: depois de apagar reuniões no sistema). O servidor ignora repetidas. */
function esquecerEnviados() {
  var props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).forEach(function (k) {
    if (k.indexOf('g_') === 0) props.deleteProperty(k);
  });
}
