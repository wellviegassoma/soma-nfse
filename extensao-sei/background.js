// SOMA · SEI — service worker.
//
// 1) Clique no ícone abre (ou foca) a página de sincronização.
// 2) Sincronização automática 1x por dia (pedido de 21/12/2026). O SEI só
//    funciona com a sessão de alguém logado (gov.br; cai em < 1 h parada),
//    então não dá para marcar hora fixa. Em vez disso: a cada 30 min, e
//    sempre que uma página do SEI termina de carregar (alguém acabou de
//    logar ou está usando), confere se já sincronizou hoje. Se não e houver
//    aba do SEI logada, abre a página de sincronização em segundo plano com
//    ?auto=1 — ela roda e se fecha. Sem sessão: só um selo "SEI" no ícone.

const SEI = "https://sei.petropolis.rj.gov.br";
const INTERVALO_MIN = 30;
const UM_DIA_MS = 20 * 60 * 60 * 1000; // "hoje": 20 h desde a última rodada boa
const PAGINA = () => chrome.runtime.getURL("sync.html");

/** Aba já aberta da página de sincronização (com ou sem ?auto=1). */
async function abaDaPagina() {
  const abas = await chrome.tabs.query({});
  return abas.find((a) => (a.url || "").startsWith(PAGINA())) || null;
}

chrome.action.onClicked.addListener(async () => {
  const aberta = await abaDaPagina();
  if (aberta) {
    await chrome.tabs.update(aberta.id, { active: true });
    await chrome.windows.update(aberta.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: PAGINA() });
  }
});

function agendar() {
  chrome.alarms.create("auto-sei", { periodInMinutes: INTERVALO_MIN, delayInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(agendar);
chrome.runtime.onStartup.addListener(agendar);

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "auto-sei") talvezSincronizar("alarme");
});

// Página do SEI carregou (login recente ou uso): boa hora para conferir.
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status === "complete" && tab.url && tab.url.startsWith(SEI)) talvezSincronizar("aba do SEI");
});

/** Selo no ícone: "" em dia, "SEI" (laranja) falta login, "!" (vermelho) erro. */
async function selo(texto, cor) {
  await chrome.action.setBadgeText({ text: texto });
  if (cor) await chrome.action.setBadgeBackgroundColor({ color: cor });
}

let conferindo = false;

async function talvezSincronizar(motivo) {
  if (conferindo) return;
  conferindo = true;
  try {
    const { autoLigado = true, ultimoOk = 0, rodandoDesde = 0 } = await chrome.storage.local.get([
      "autoLigado",
      "ultimoOk",
      "rodandoDesde",
    ]);
    if (!autoLigado) return selo("", null);
    if (Date.now() - ultimoOk < UM_DIA_MS) return selo("", null);
    // Uma rodada em andamento (manual ou automática) — até 2 h de folga.
    if (rodandoDesde && Date.now() - rodandoDesde < 2 * 60 * 60 * 1000) return;

    const logada = await abaSeiLogada();
    if (!logada) {
      await selo("SEI", "#b45309");
      await chrome.action.setTitle({ title: "SOMA · SEI — falta sincronizar hoje: faça login no SEI numa aba" });
      return;
    }

    // Página de sincronização já aberta: pede para ela rodar. Senão, abre em segundo plano.
    const aberta = await abaDaPagina();
    if (aberta) {
      chrome.runtime.sendMessage({ tipo: "auto-sincronizar", motivo }).catch(() => {});
    } else {
      await chrome.tabs.create({ url: PAGINA() + "?auto=1", active: false });
    }
  } finally {
    conferindo = false;
  }
}

/** Alguma aba do SEI está logada? (o menu tem "Controle de Acessos Externos"). */
async function abaSeiLogada() {
  const abas = await chrome.tabs.query({ url: `${SEI}/*` });
  for (const aba of abas) {
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: aba.id },
        func: () => [...document.querySelectorAll("a")].some((a) => a.textContent.trim() === "Controle de Acessos Externos"),
      });
      if (res?.result) return true;
    } catch {
      // aba em carregamento ou sem permissão: tenta a próxima
    }
  }
  return false;
}
