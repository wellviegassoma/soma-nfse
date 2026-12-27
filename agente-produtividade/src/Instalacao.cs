// SOMA Agente — instalação por código e atualização automática (fase 4,
// docs/produtividade.md).
//
// O mesmo SomaAgente.exe é o instalador: aberto fora da pasta de instalação (ou
// sem config.json), pede o código gerado em /admin/produtividade/dispositivos,
// troca o código pelo token em /api/produtividade/parear, copia a si mesmo para
// %LOCALAPPDATA%\Programs\SomaAgente, grava o config.json e se registra para
// iniciar com o Windows (chave Run do usuário — não precisa de administrador).
//
// Atualização: a resposta de cada envio traz a versão publicada e o SHA-256 do
// executável. Se for mais nova, o agente baixa /agente/SomaAgente.exe do mesmo
// servidor para o qual já envia, confere o SHA-256, troca o arquivo e reinicia.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace SomaAgente
{
    static class Instalacao
    {
        public const string ServidorPadrao = "https://nfse.somaintegrada.com.br";
        const string ChaveRun = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string NomeRun = "SomaAgente";

        public static string PastaInstalacao()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs\\SomaAgente");
        }

        static bool MesmoCaminho(string a, string b)
        {
            return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
        }

        public static bool RodandoDaInstalacao()
        {
            return MesmoCaminho(Path.GetDirectoryName(Application.ExecutablePath), PastaInstalacao());
        }

        /// <summary>Troca o código pelo token. Devolve null e preenche <paramref name="erro"/> se não der.</summary>
        static string Parear(string servidor, string codigo, out string erro)
        {
            erro = null;
            Dictionary<string, object> corpo = new Dictionary<string, object>();
            corpo["codigo"] = codigo;
            corpo["nome_maquina"] = Environment.MachineName;
            corpo["usuario_windows"] = Environment.UserName;
            JavaScriptSerializer json = new JavaScriptSerializer();
            byte[] dados = Encoding.UTF8.GetBytes(json.Serialize(corpo));

            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(servidor.TrimEnd('/') + "/api/produtividade/parear");
            req.Method = "POST";
            req.ContentType = "application/json; charset=utf-8";
            req.UserAgent = "SomaAgente/" + Agente.Versao;
            req.Timeout = 30000;
            req.AllowAutoRedirect = false;
            req.ContentLength = dados.Length;
            try
            {
                using (Stream s = req.GetRequestStream()) s.Write(dados, 0, dados.Length);
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    if ((int)resp.StatusCode != 200)
                    {
                        erro = "O servidor respondeu " + (int)resp.StatusCode + ".";
                        return null;
                    }
                    Dictionary<string, object> d = json.Deserialize<Dictionary<string, object>>(r.ReadToEnd());
                    object t;
                    string token = d.TryGetValue("token", out t) ? t as string : null;
                    if (string.IsNullOrEmpty(token)) erro = "O servidor não devolveu o token.";
                    return token;
                }
            }
            catch (WebException ex)
            {
                HttpWebResponse resp = ex.Response as HttpWebResponse;
                if (resp != null && ((int)resp.StatusCode == 404 || (int)resp.StatusCode == 400))
                    erro = "Código inválido, vencido ou já usado. Peça um código novo.";
                else if (resp != null)
                    erro = "O servidor respondeu " + (int)resp.StatusCode + ".";
                else
                    erro = "Sem conexão com o servidor: " + ex.Message;
                return null;
            }
        }

        /// <summary>
        /// Instala com o código. <paramref name="pastaTeste"/> != null: só pareia e grava o
        /// config.json nessa pasta (não copia, não mexe no início do Windows nem no agente instalado).
        /// </summary>
        public static bool Instalar(string codigo, string servidor, string pastaTeste, out string erro)
        {
            string token = Parear(servidor, codigo, out erro);
            if (token == null) return false;
            try
            {
                string destino = pastaTeste ?? PastaInstalacao();
                Directory.CreateDirectory(destino);
                string alvo = Path.Combine(destino, "SomaAgente.exe");
                string proprio = Application.ExecutablePath;

                if (pastaTeste == null)
                {
                    EncerrarOutros();
                    if (!MesmoCaminho(proprio, alvo))
                    {
                        // O agente antigo pode levar um instante para soltar o arquivo.
                        for (int i = 0; ; i++)
                        {
                            try
                            {
                                File.Copy(proprio, alvo, true);
                                break;
                            }
                            catch (IOException)
                            {
                                if (i >= 10) throw;
                                System.Threading.Thread.Sleep(500);
                            }
                        }
                    }
                }

                Dictionary<string, object> cfg = new Dictionary<string, object>();
                cfg["url"] = servidor.TrimEnd('/') + "/api/produtividade/ingest";
                cfg["token"] = token;
                File.WriteAllText(Path.Combine(destino, "config.json"), new JavaScriptSerializer().Serialize(cfg), new UTF8Encoding(false));

                if (pastaTeste == null)
                {
                    using (RegistryKey k = Registry.CurrentUser.CreateSubKey(ChaveRun))
                    {
                        k.SetValue(NomeRun, "\"" + alvo + "\"");
                    }
                    // Instalações das fases 1 a 3 iniciavam por tarefa agendada: fica só a chave Run.
                    Silencioso("schtasks.exe", "/Delete /TN \"SOMA Agente\" /F");
                    Process.Start(alvo);
                }
                return true;
            }
            catch (Exception ex)
            {
                erro = "O código foi aceito, mas não consegui instalar: " + ex.Message + "\nPeça um código novo e tente de novo.";
                return false;
            }
        }

        static void EncerrarOutros()
        {
            int eu = Process.GetCurrentProcess().Id;
            foreach (Process p in Process.GetProcessesByName("SomaAgente"))
            {
                try
                {
                    if (p.Id == eu) continue;
                    p.Kill();
                    p.WaitForExit(5000);
                }
                catch
                {
                }
            }
        }

        static void Silencioso(string exe, string args)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(exe, args);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                using (Process p = Process.Start(psi)) p.WaitForExit(10000);
            }
            catch
            {
            }
        }

        /// <summary>Janela do instalador. Devolve true se instalou.</summary>
        public static bool Janela(string servidor)
        {
            Application.EnableVisualStyles();
            bool instalou = false;
            using (Form f = new Form())
            {
                f.Text = "SOMA Agente - instalação";
                f.FormBorderStyle = FormBorderStyle.FixedDialog;
                f.MaximizeBox = false;
                f.MinimizeBox = false;
                f.StartPosition = FormStartPosition.CenterScreen;
                f.AutoScaleMode = AutoScaleMode.Dpi;
                f.Font = new Font("Segoe UI", 10f);
                f.ClientSize = new Size(460, 300);

                Label texto = new Label();
                texto.SetBounds(20, 16, 420, 110);
                texto.Text =
                    "Este programa registra o programa e o site em uso neste computador da empresa " +
                    "e pode capturar a tela, conforme a política de uso da SOMA. Não registra o que é digitado.\n\n" +
                    "Digite o código de instalação informado pela SOMA:";
                f.Controls.Add(texto);

                TextBox campo = new TextBox();
                campo.SetBounds(20, 134, 220, 34);
                campo.Font = new Font("Consolas", 16f, FontStyle.Bold);
                campo.CharacterCasing = CharacterCasing.Upper;
                campo.MaxLength = 12;
                f.Controls.Add(campo);

                Button botao = new Button();
                botao.SetBounds(256, 132, 184, 38);
                botao.Text = "Instalar";
                f.Controls.Add(botao);
                f.AcceptButton = botao;

                Label aviso = new Label();
                aviso.SetBounds(20, 186, 420, 100);
                aviso.ForeColor = Color.Firebrick;
                f.Controls.Add(aviso);

                botao.Click += delegate
                {
                    string codigo = campo.Text.Trim();
                    if (codigo.Length < 8)
                    {
                        aviso.Text = "O código tem 8 letras e números, como ABCD-2345.";
                        return;
                    }
                    botao.Enabled = false;
                    aviso.ForeColor = SystemColors.ControlText;
                    aviso.Text = "Instalando...";
                    f.Refresh();
                    string erro;
                    if (Instalar(codigo, servidor, null, out erro))
                    {
                        instalou = true;
                        MessageBox.Show(f,
                            "Instalado. O SOMA Agente já está funcionando e inicia sozinho com o Windows.\n" +
                            "O ícone fica ao lado do relógio.",
                            "SOMA Agente", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        f.Close();
                        return;
                    }
                    aviso.ForeColor = Color.Firebrick;
                    aviso.Text = erro;
                    botao.Enabled = true;
                };
                Application.Run(f);
            }
            return instalou;
        }

        // ------------------------------------------------------- atualização

        static string Sha256(string arquivo)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream fs = File.OpenRead(arquivo))
            {
                StringBuilder sb = new StringBuilder();
                foreach (byte b in sha.ComputeHash(fs)) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        public static bool MaisNova(string publicada, string atual)
        {
            Version a, b;
            return Version.TryParse(publicada, out a) && Version.TryParse(atual, out b) && a > b;
        }

        /// <summary>Apaga o executável anterior, deixado pela última atualização.</summary>
        public static void LimparAntigo()
        {
            try
            {
                string antigo = Application.ExecutablePath + ".antigo";
                if (File.Exists(antigo)) File.Delete(antigo);
            }
            catch
            {
            }
        }

        /// <summary>
        /// Baixa o executável publicado, confere o SHA-256 e o coloca no lugar do atual
        /// (o Windows deixa renomear um .exe em execução). Devolve true se trocou: quem
        /// chama inicia o novo e encerra. Qualquer falha deixa tudo como estava.
        /// </summary>
        public static bool BaixarETrocar(string urlIngest, string sha256Esperado)
        {
            Uri ingest = new Uri(urlIngest);
            // Só do mesmo servidor para o qual o agente já envia, e só por HTTPS
            // (http apenas no teste local).
            if (ingest.Scheme != "https" && !ingest.IsLoopback) throw new Exception("servidor sem HTTPS");
            string origem = ingest.GetLeftPart(UriPartial.Authority) + "/agente/SomaAgente.exe";
            string exe = Application.ExecutablePath;
            string novo = exe + ".novo";
            string antigo = exe + ".antigo";

            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(origem);
            req.UserAgent = "SomaAgente/" + Agente.Versao;
            req.Timeout = 60000;
            req.ReadWriteTimeout = 60000;
            req.AllowAutoRedirect = false;
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            {
                if ((int)resp.StatusCode != 200) throw new Exception("download respondeu " + (int)resp.StatusCode);
                using (Stream s = resp.GetResponseStream())
                using (FileStream fs = File.Create(novo))
                {
                    byte[] buf = new byte[65536];
                    long total = 0;
                    int n;
                    while ((n = s.Read(buf, 0, buf.Length)) > 0)
                    {
                        total += n;
                        if (total > 50L * 1024 * 1024) throw new Exception("arquivo grande demais");
                        fs.Write(buf, 0, n);
                    }
                }
            }
            string obtido = Sha256(novo);
            if (!string.Equals(obtido, sha256Esperado, StringComparison.OrdinalIgnoreCase))
            {
                File.Delete(novo);
                throw new Exception("o arquivo baixado não confere com o SHA-256 publicado");
            }

            if (File.Exists(antigo)) File.Delete(antigo);
            File.Move(exe, antigo);
            try
            {
                File.Move(novo, exe);
            }
            catch
            {
                File.Move(antigo, exe);
                throw;
            }
            return true;
        }
    }
}
