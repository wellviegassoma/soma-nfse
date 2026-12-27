// SOMA Agente — registro de uso do computador (docs/produtividade.md, fase 1).
//
// Roda na sessão do usuário, com ícone na bandeja. A cada 5 s olha a janela em
// primeiro plano (programa, título e, no navegador, o endereço) e se houve
// teclado/mouse. Consolida em blocos, cortados nos múltiplos de 5 minutos do
// relógio, e envia para /api/produtividade/ingest com o token do dispositivo.
//
// NÃO registra o que é digitado: só mede há quanto tempo não há entrada.
//
// Compila com o csc.exe do .NET Framework 4.x que já vem no Windows (C# 5:
// sem interpolação de string, sem "?.", sem "out var"). Ver build.ps1.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace SomaAgente
{
    class Bloco
    {
        public DateTime Inicio;
        public DateTime Fim;
        public string Tipo; // "ativo" | "ocioso"
        public string Programa;
        public string Titulo;
        public string Dominio;
        public string Url;
    }

    class Estado
    {
        public string Tipo;
        public string Programa;
        public string Titulo;
        public string Dominio;
        public string Url;

        public bool Igual(Bloco b)
        {
            return b.Tipo == Tipo && b.Programa == Programa && b.Titulo == Titulo && b.Dominio == Dominio && b.Url == Url;
        }
    }

    static class Win32
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct LASTINPUTINFO
        {
            public uint cbSize;
            public uint dwTime;
        }

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("user32.dll")]
        public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        /// <summary>Segundos desde o último teclado/mouse. Não diz o que foi digitado.</summary>
        public static double SegundosSemEntrada()
        {
            LASTINPUTINFO lii = new LASTINPUTINFO();
            lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            if (!GetLastInputInfo(ref lii)) return 0;
            uint agora = unchecked((uint)Environment.TickCount);
            return unchecked(agora - lii.dwTime) / 1000.0;
        }
    }

    /// <summary>Lê a janela em primeiro plano. O endereço do navegador vem da barra de endereço, por acessibilidade.</summary>
    class LeitorJanela
    {
        static readonly HashSet<string> Navegadores = new HashSet<string>(new string[] { "chrome", "msedge", "brave", "opera", "vivaldi", "firefox" });

        readonly Dictionary<uint, string> nomes = new Dictionary<uint, string>();
        IntPtr ultimaJanela = IntPtr.Zero;
        string ultimoTitulo;
        string ultimoDominio;
        string ultimaUrl;

        public Estado Ler()
        {
            Estado e = new Estado();
            e.Tipo = "ativo";
            IntPtr h = Win32.GetForegroundWindow();
            if (h == IntPtr.Zero)
            {
                e.Programa = "(sem janela)";
                return e;
            }
            StringBuilder sb = new StringBuilder(512);
            Win32.GetWindowText(h, sb, sb.Capacity);
            e.Titulo = sb.Length > 0 ? sb.ToString() : null;
            uint pid;
            Win32.GetWindowThreadProcessId(h, out pid);
            e.Programa = NomeDoProcesso(pid);

            if (Navegadores.Contains(e.Programa))
            {
                // A árvore de acessibilidade é cara: só relê quando a aba (título) muda.
                if (h != ultimaJanela || e.Titulo != ultimoTitulo)
                {
                    ultimaJanela = h;
                    ultimoTitulo = e.Titulo;
                    ultimoDominio = null;
                    ultimaUrl = null;
                    try
                    {
                        LerEndereco(h, e.Programa);
                    }
                    catch (Exception ex)
                    {
                        Registro.Escrever("endereco: " + ex.Message);
                    }
                }
                e.Dominio = ultimoDominio;
                e.Url = ultimaUrl;
            }
            return e;
        }

        string NomeDoProcesso(uint pid)
        {
            string nome;
            if (nomes.TryGetValue(pid, out nome)) return nome;
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    nome = p.ProcessName.ToLowerInvariant();
                }
            }
            catch
            {
                nome = "(desconhecido)";
            }
            if (nomes.Count > 500) nomes.Clear();
            nomes[pid] = nome;
            return nome;
        }

        void LerEndereco(IntPtr h, string programa)
        {
            AutomationElement raiz = AutomationElement.FromHandle(h);
            if (raiz == null) return;
            Condition editavel = new AndCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                new PropertyCondition(AutomationElement.IsValuePatternAvailableProperty, true));

            // Nos navegadores Chromium (Chrome, Edge, Brave, Opera, Vivaldi) a barra
            // de endereço é a classe "OmniboxViewViews"; no Firefox, o id
            // "urlbar-input". Não depende do idioma, e um campo da própria página
            // nunca é confundido com a barra.
            Condition barra = programa == "firefox"
                ? (Condition)new AndCondition(editavel, new PropertyCondition(AutomationElement.AutomationIdProperty, "urlbar-input"))
                : (Condition)new AndCondition(editavel, new PropertyCondition(AutomationElement.ClassNameProperty, "OmniboxViewViews"));
            AutomationElement campo = raiz.FindFirst(TreeScope.Descendants, barra);
            if (campo == null) return;

            object padrao;
            if (!campo.TryGetCurrentPattern(ValuePattern.Pattern, out padrao)) return;
            string valor = ((ValuePattern)padrao).Current.Value;
            Interpretar(valor);
        }

        void Interpretar(string valor)
        {
            if (string.IsNullOrWhiteSpace(valor)) return;
            valor = valor.Trim();
            if (valor.IndexOf(' ') >= 0) return; // texto de busca sendo digitado
            if (valor.IndexOf("://", StringComparison.Ordinal) < 0) valor = "https://" + valor;
            Uri uri;
            if (!Uri.TryCreate(valor, UriKind.Absolute, out uri)) return;
            if (uri.Scheme != "http" && uri.Scheme != "https") return;
            string host = uri.Host.ToLowerInvariant();
            if (host.IndexOf('.') < 0 && host != "localhost") return;
            if (host.StartsWith("www.")) host = host.Substring(4);
            ultimoDominio = host;
            // Sem query string nem fragmento: é onde costumam vir tokens e dados pessoais.
            string url = uri.Scheme + "://" + uri.Host + uri.AbsolutePath;
            ultimaUrl = url.Length > 300 ? url.Substring(0, 300) : url;
        }
    }

    static class Registro
    {
        static readonly object trava = new object();
        public static string Pasta;

        public static void Escrever(string msg)
        {
            try
            {
                lock (trava)
                {
                    string arq = Path.Combine(Pasta, "agente.log");
                    FileInfo fi = new FileInfo(arq);
                    if (fi.Exists && fi.Length > 1024 * 1024) File.Delete(arq);
                    File.AppendAllText(arq, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + msg + Environment.NewLine);
                }
            }
            catch
            {
            }
        }
    }

    class Agente
    {
        public const string Versao = "0.1.0";
        const int AmostraMs = 5000;
        const int CorteSegundos = 300;
        const int MaxFila = 20000;
        const int LotePorEnvio = 500;

        readonly object trava = new object();
        readonly List<Bloco> fila = new List<Bloco>();
        readonly LeitorJanela leitor = new LeitorJanela();
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        readonly string arquivoFila;
        readonly string url;
        readonly string token;

        Bloco atual;
        DateTime ultimaAmostra = DateTime.MinValue;
        int ociosoSegundos = 180;
        int envioSegundos = 300;

        public string Situacao = "Iniciando";
        public DateTime UltimoEnvio = DateTime.MinValue;

        public Agente(string pasta, string url, string token)
        {
            this.url = url;
            this.token = token;
            arquivoFila = Path.Combine(pasta, "fila.json");
            json.MaxJsonLength = 64 * 1024 * 1024;
            CarregarFila();
        }

        public int TamanhoFila()
        {
            lock (trava) return fila.Count;
        }

        // ---------------------------------------------------------------- coleta

        public void LacoColeta()
        {
            for (;;)
            {
                try
                {
                    Amostrar(DateTime.UtcNow);
                }
                catch (Exception ex)
                {
                    Registro.Escrever("coleta: " + ex);
                }
                Thread.Sleep(AmostraMs);
            }
        }

        static DateTime Piso5Min(DateTime t)
        {
            long passo = TimeSpan.FromSeconds(CorteSegundos).Ticks;
            return new DateTime(t.Ticks - (t.Ticks % passo), DateTimeKind.Utc);
        }

        void Amostrar(DateTime agora)
        {
            double semEntrada = Win32.SegundosSemEntrada();
            Estado e;
            if (semEntrada >= ociosoSegundos)
            {
                e = new Estado();
                e.Tipo = "ocioso";
            }
            else
            {
                e = leitor.Ler();
            }

            lock (trava)
            {
                // Buraco entre amostras = máquina suspensa ou desligada: fecha o
                // bloco onde ele parou; o intervalo fica sem registro.
                if (atual != null && (agora - ultimaAmostra).TotalSeconds > 60)
                {
                    Fechar(ultimaAmostra);
                }
                if (atual == null)
                {
                    Abrir(e, agora);
                }
                else
                {
                    // Corte nos múltiplos de 5 min do relógio.
                    DateTime limite = Piso5Min(atual.Inicio).AddSeconds(CorteSegundos);
                    while (agora >= limite)
                    {
                        Bloco anterior = atual;
                        Fechar(limite);
                        atual = Copia(anterior, limite);
                        limite = limite.AddSeconds(CorteSegundos);
                    }

                    if (e.Igual(atual))
                    {
                        atual.Fim = agora;
                    }
                    else
                    {
                        DateTime corte = agora;
                        if (e.Tipo == "ocioso" && atual.Tipo == "ativo")
                        {
                            // A ociosidade começou quando parou a entrada, não agora.
                            corte = agora.AddSeconds(-semEntrada);
                            if (corte < atual.Inicio)
                            {
                                corte = RecuarOciosidade(corte, atual.Inicio);
                            }
                        }
                        Fechar(corte);
                        Abrir(e, corte);
                    }
                }
                ultimaAmostra = agora;
            }
        }

        /// <summary>
        /// A ociosidade começou antes do corte de 5 min: encurta o bloco anterior
        /// (ainda não enviado) e põe um bloco ocioso até a fronteira.
        /// </summary>
        DateTime RecuarOciosidade(DateTime inicioOcioso, DateTime fronteira)
        {
            if (fila.Count > 0)
            {
                Bloco ant = fila[fila.Count - 1];
                if (ant.Tipo == "ativo" && ant.Fim == fronteira && inicioOcioso > ant.Inicio)
                {
                    ant.Fim = inicioOcioso;
                    Bloco o = new Bloco();
                    o.Tipo = "ocioso";
                    o.Inicio = inicioOcioso;
                    o.Fim = fronteira;
                    fila.Add(o);
                }
            }
            return fronteira;
        }

        void Abrir(Estado e, DateTime inicio)
        {
            atual = new Bloco();
            atual.Tipo = e.Tipo;
            atual.Programa = e.Programa;
            atual.Titulo = e.Titulo;
            atual.Dominio = e.Dominio;
            atual.Url = e.Url;
            atual.Inicio = inicio;
            atual.Fim = inicio;
        }

        static Bloco Copia(Bloco b, DateTime inicio)
        {
            Bloco n = new Bloco();
            n.Tipo = b.Tipo;
            n.Programa = b.Programa;
            n.Titulo = b.Titulo;
            n.Dominio = b.Dominio;
            n.Url = b.Url;
            n.Inicio = inicio;
            n.Fim = inicio;
            return n;
        }

        /// <summary>Fecha o bloco atual em `fim` e põe na fila. Chamar com a trava.</summary>
        void Fechar(DateTime fim)
        {
            Bloco b = atual;
            atual = null;
            if (b == null) return;
            b.Fim = fim;
            double seg = (b.Fim - b.Inicio).TotalSeconds;
            if (seg < 1) return;

            // Troca de janela de menos de 10 s é absorvida pelo bloco vizinho.
            if (seg < 10 && b.Tipo == "ativo" && fila.Count > 0)
            {
                Bloco ant = fila[fila.Count - 1];
                if (ant.Tipo == "ativo" && ant.Fim == b.Inicio && Piso5Min(ant.Inicio) == Piso5Min(b.Inicio))
                {
                    ant.Fim = b.Fim;
                    SalvarFila();
                    return;
                }
            }

            fila.Add(b);
            if (fila.Count > MaxFila) fila.RemoveRange(0, fila.Count - MaxFila);
            SalvarFila();
        }

        public void Encerrar()
        {
            lock (trava)
            {
                if (atual != null) Fechar(DateTime.UtcNow);
            }
        }

        // ------------------------------------------------------------------ fila

        static string Iso(DateTime t)
        {
            return t.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }

        static Dictionary<string, object> ParaJson(Bloco b)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["inicio"] = Iso(b.Inicio);
            d["fim"] = Iso(b.Fim);
            d["tipo"] = b.Tipo;
            d["programa"] = b.Programa;
            d["titulo"] = b.Titulo;
            d["dominio"] = b.Dominio;
            d["url"] = b.Url;
            return d;
        }

        static string Texto(Dictionary<string, object> d, string chave)
        {
            object v;
            return d.TryGetValue(chave, out v) ? v as string : null;
        }

        void SalvarFila()
        {
            try
            {
                List<object> itens = new List<object>();
                foreach (Bloco b in fila) itens.Add(ParaJson(b));
                string tmp = arquivoFila + ".tmp";
                File.WriteAllText(tmp, json.Serialize(itens), Encoding.UTF8);
                File.Copy(tmp, arquivoFila, true);
                File.Delete(tmp);
            }
            catch (Exception ex)
            {
                Registro.Escrever("fila: " + ex.Message);
            }
        }

        void CarregarFila()
        {
            try
            {
                if (!File.Exists(arquivoFila)) return;
                object[] itens = json.Deserialize<object[]>(File.ReadAllText(arquivoFila, Encoding.UTF8));
                foreach (object o in itens)
                {
                    Dictionary<string, object> d = (Dictionary<string, object>)o;
                    Bloco b = new Bloco();
                    b.Inicio = DateTime.Parse(Texto(d, "inicio"), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal);
                    b.Fim = DateTime.Parse(Texto(d, "fim"), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal);
                    b.Tipo = Texto(d, "tipo");
                    b.Programa = Texto(d, "programa");
                    b.Titulo = Texto(d, "titulo");
                    b.Dominio = Texto(d, "dominio");
                    b.Url = Texto(d, "url");
                    fila.Add(b);
                }
            }
            catch (Exception ex)
            {
                Registro.Escrever("fila (leitura): " + ex.Message);
            }
        }

        // ----------------------------------------------------------------- envio

        public void LacoEnvio()
        {
            Thread.Sleep(20000);
            for (;;)
            {
                int espera = envioSegundos;
                try
                {
                    if (!EnviarTudo()) espera = 3600; // token recusado: tenta de novo em 1 h
                }
                catch (Exception ex)
                {
                    Situacao = "Sem conexão (os dados ficam guardados)";
                    Registro.Escrever("envio: " + ex.Message);
                }
                Thread.Sleep(espera * 1000);
            }
        }

        /// <summary>Envia a fila em lotes. Devolve false se o servidor recusou o token.</summary>
        bool EnviarTudo()
        {
            for (;;)
            {
                List<Bloco> lote = new List<Bloco>();
                lock (trava)
                {
                    // Só blocos "assentados": os mais recentes ainda podem ser
                    // encurtados quando a ociosidade é detectada (RecuarOciosidade).
                    DateTime assentado = DateTime.UtcNow.AddSeconds(-(ociosoSegundos + 60));
                    foreach (Bloco b in fila)
                    {
                        if (b.Fim > assentado || lote.Count >= LotePorEnvio) break;
                        lote.Add(b);
                    }
                }

                Dictionary<string, object> corpo = new Dictionary<string, object>();
                corpo["agente_versao"] = Versao;
                corpo["nome_maquina"] = Environment.MachineName;
                corpo["usuario_windows"] = Environment.UserName;
                List<object> itens = new List<object>();
                foreach (Bloco b in lote) itens.Add(ParaJson(b));
                corpo["blocos"] = itens;

                int status;
                string resposta = Postar(json.Serialize(corpo), out status);
                if (status == 401)
                {
                    Situacao = "Token recusado pelo servidor";
                    Registro.Escrever("envio: token recusado (401)");
                    return false;
                }
                if (status != 200)
                {
                    Situacao = "Servidor respondeu " + status;
                    Registro.Escrever("envio: HTTP " + status + " " + resposta);
                    return true;
                }

                lock (trava)
                {
                    // A fila só cresce pelo fim, então o lote ainda é o começo dela.
                    fila.RemoveRange(0, Math.Min(lote.Count, fila.Count));
                    SalvarFila();
                }
                UltimoEnvio = DateTime.Now;
                Situacao = "Funcionando";
                LerConfig(resposta);
                if (lote.Count < LotePorEnvio) return true;
            }
        }

        void LerConfig(string resposta)
        {
            try
            {
                Dictionary<string, object> r = json.Deserialize<Dictionary<string, object>>(resposta);
                object c;
                if (!r.TryGetValue("config", out c)) return;
                Dictionary<string, object> cfg = c as Dictionary<string, object>;
                if (cfg == null) return;
                object v;
                if (cfg.TryGetValue("ocioso_segundos", out v)) ociosoSegundos = Math.Max(30, Convert.ToInt32(v));
                if (cfg.TryGetValue("envio_segundos", out v)) envioSegundos = Math.Max(60, Convert.ToInt32(v));
            }
            catch (Exception ex)
            {
                Registro.Escrever("config: " + ex.Message);
            }
        }

        string Postar(string corpo, out int status)
        {
            byte[] dados = Encoding.UTF8.GetBytes(corpo);
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "POST";
            req.ContentType = "application/json; charset=utf-8";
            req.Headers["Authorization"] = "Bearer " + token;
            req.UserAgent = "SomaAgente/" + Versao;
            req.Timeout = 30000;
            req.ReadWriteTimeout = 30000;
            req.AllowAutoRedirect = false;
            req.ContentLength = dados.Length;
            using (Stream s = req.GetRequestStream())
            {
                s.Write(dados, 0, dados.Length);
            }
            try
            {
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    status = (int)resp.StatusCode;
                    using (StreamReader r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        return r.ReadToEnd();
                    }
                }
            }
            catch (WebException ex)
            {
                HttpWebResponse resp = ex.Response as HttpWebResponse;
                if (resp == null) throw;
                status = (int)resp.StatusCode;
                using (StreamReader r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    return r.ReadToEnd();
                }
            }
        }
    }

    static class Programa
    {
        [STAThread]
        static void Main()
        {
            bool novo;
            using (Mutex unico = new Mutex(true, "Local\\SomaAgenteProdutividade", out novo))
            {
                if (!novo) return;

                string pastaExe = Path.GetDirectoryName(Application.ExecutablePath);
                string pastaDados = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SomaAgente");
                Directory.CreateDirectory(pastaDados);
                Registro.Pasta = pastaDados;

                string url = null;
                string token = null;
                string erroConfig = null;
                try
                {
                    string cfgTexto = File.ReadAllText(Path.Combine(pastaExe, "config.json"), Encoding.UTF8);
                    Dictionary<string, object> cfg = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(cfgTexto);
                    url = cfg["url"] as string;
                    token = cfg["token"] as string;
                    if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(token)) erroConfig = "config.json sem url ou token.";
                }
                catch (Exception ex)
                {
                    erroConfig = "Não consegui ler o config.json: " + ex.Message;
                }
                if (erroConfig != null)
                {
                    Registro.Escrever(erroConfig);
                    MessageBox.Show(erroConfig, "SOMA Agente", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
                Registro.Escrever("iniciado, versão " + Agente.Versao);

                Agente agente = new Agente(pastaDados, url, token);

                Thread coleta = new Thread(agente.LacoColeta);
                coleta.IsBackground = true;
                coleta.SetApartmentState(ApartmentState.MTA);
                coleta.Start();

                Thread envio = new Thread(agente.LacoEnvio);
                envio.IsBackground = true;
                envio.Start();

                Application.EnableVisualStyles();
                using (NotifyIcon icone = new NotifyIcon())
                {
                    icone.Icon = SystemIcons.Information;
                    icone.Text = "SOMA Agente - registro de uso ativo";
                    icone.Visible = true;
                    ContextMenuStrip menu = new ContextMenuStrip();
                    menu.Items.Add("Situação", null, delegate
                    {
                        string ultimo = agente.UltimoEnvio == DateTime.MinValue ? "ainda não enviou" : agente.UltimoEnvio.ToString("dd/MM HH:mm");
                        MessageBox.Show(
                            "SOMA Agente " + Agente.Versao + "\n\n" +
                            "Registra o programa e o site em uso neste computador da empresa.\n" +
                            "Não registra o que é digitado.\n\n" +
                            "Situação: " + agente.Situacao + "\n" +
                            "Último envio: " + ultimo + "\n" +
                            "Blocos aguardando envio: " + agente.TamanhoFila(),
                            "SOMA Agente", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    });
                    icone.ContextMenuStrip = menu;

                    Application.ApplicationExit += delegate { agente.Encerrar(); };
                    Microsoft.Win32.SystemEvents.SessionEnding += delegate { agente.Encerrar(); };
                    Application.Run();
                }
            }
        }
    }
}
