// SOMA Agente — registro de uso do computador (docs/produtividade.md, fases 1 e 2).
//
// Roda na sessão do usuário, com ícone na bandeja. A cada 5 s olha a janela em
// primeiro plano (programa, título e, no navegador, o endereço) e se houve
// teclado/mouse. Consolida em blocos, cortados nos múltiplos de 5 minutos do
// relógio, e envia para /api/produtividade/ingest com o token do dispositivo.
//
// NÃO registra o que é digitado: mede há quanto tempo não há entrada e, desde
// a fase 5 (Entrada.cs), QUANTAS teclas, cliques e cópias houve em cada bloco.
//
// Fase 3 (Maquina.cs): inventário da máquina uma vez por dia e uso de CPU,
// memória e disco resumido por hora.
//
// Fase 4 (Instalacao.cs): o próprio executável é o instalador (código de
// instalação) e se atualiza sozinho quando o servidor publica versão nova.
//
// Fase 2: recebe do servidor as regras de categoria e a lista de exclusão.
// O que está na lista com "ocultar" nem sai da máquina (vira "(privado)").
// Uso improdutivo, no expediente e fora da lista, gera print da tela.
//
// Compila com o csc.exe do .NET Framework 4.x que já vem no Windows (C# 5:
// sem interpolação de string, sem "?.", sem "out var"). Ver build.ps1.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Collections;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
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
        // Fase 5: quantidades, nunca o conteúdo (Entrada.cs).
        public int Teclas;
        public int Cliques;
        public int Copias;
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

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr contexto);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left, Top, Right, Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);

        [DllImport("user32.dll")]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);

        /// <summary>
        /// Sem isto o Windows "mente" as coordenadas para o processo quando os
        /// monitores têm escalas diferentes (notebook a 250% + monitor a 100%), e
        /// o print sai deslocado, quase todo preto. Chamar antes de criar janela.
        /// </summary>
        public static void CoordenadasReais()
        {
            try
            {
                // -4 = por monitor, v2 (Windows 10 1703 em diante).
                if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch (EntryPointNotFoundException)
            {
            }
            SetProcessDPIAware();
        }

        /// <summary>Retângulo, em pixels reais, do monitor onde a janela está (ou o mais próximo).</summary>
        public static Rectangle MonitorDaJanela(IntPtr hWnd)
        {
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            IntPtr monitor = MonitorFromWindow(hWnd, hWnd == IntPtr.Zero ? 1u : 2u); // 1 = primário, 2 = mais próximo
            if (monitor == IntPtr.Zero || !GetMonitorInfo(monitor, ref mi)) return Screen.PrimaryScreen.Bounds;
            return Rectangle.FromLTRB(mi.rcMonitor.Left, mi.rcMonitor.Top, mi.rcMonitor.Right, mi.rcMonitor.Bottom);
        }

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
        /// <summary>Janela lida na última amostra (para o print saber qual monitor capturar).</summary>
        public IntPtr Janela = IntPtr.Zero;
        string ultimoTitulo;
        string ultimoDominio;
        string ultimaUrl;

        public Estado Ler()
        {
            Estado e = new Estado();
            e.Tipo = "ativo";
            IntPtr h = Win32.GetForegroundWindow();
            Janela = h;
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
        public const string Versao = "0.5.0";
        const int MaxCapturasPendentes = 60;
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
        readonly string urlCaptura;
        readonly string token;

        Bloco atual;
        DateTime ultimaAmostra = DateTime.MinValue;
        int ociosoSegundos = 180;
        int envioSegundos = 300;

        // ---- configuração vinda do servidor (fase 2). As listas são trocadas
        // inteiras, nunca alteradas no lugar: a coleta lê sem trava.
        class Regra
        {
            public char T; // d = domínio, p = programa, t = título contém (só exclusão)
            public string V;
            public char C; // p = produtivo, i = improdutivo, n = neutro
            public bool U; // exceção desta pessoa (ganha da regra geral)
            public bool O; // exclusão: ocultar programa, título e endereço
        }

        volatile List<Regra> regras = new List<Regra>();
        volatile List<Regra> exclusoes = new List<Regra>();
        bool printAtivo = false;
        int printPrimeiroS = 60;
        int printIntervaloS = 300;
        int printMaxDia = 30;
        TimeSpan expedienteInicio = new TimeSpan(8, 0, 0);
        TimeSpan expedienteFim = new TimeSpan(18, 0, 0);
        List<int> expedienteDias = new List<int>(new int[] { 1, 2, 3, 4, 5 });

        // ---- inventário e saúde da máquina (fase 3, Maquina.cs)
        readonly Medidor medidor = new Medidor();
        readonly List<Dictionary<string, object>> saudePendente = new List<Dictionary<string, object>>();
        readonly string arquivoSaude;
        Dictionary<string, object> inventarioPendente;
        DateTime horaAtual = DateTime.MinValue;
        int nAmostras, somaCpu, picoCpu, somaMem, picoMem, discoLivre = -1;

        readonly string pastaCapturas;
        readonly string arquivoConfigServidor;
        DateTime improdutivoDesde = DateTime.MinValue;
        DateTime proximoPrint = DateTime.MaxValue;
        DateTime diaDosPrints = DateTime.MinValue;
        int printsHoje = 0;

        /// <summary>Argumentos para reiniciar depois de uma atualização (Main preenche).</summary>
        public string ArgsReinicio = "--pos-atualizacao";
        DateTime proximaAtualizacao = DateTime.MinValue;

        public string Situacao = "Iniciando";
        public DateTime UltimoEnvio = DateTime.MinValue;

        public Agente(string pasta, string url, string token)
        {
            this.url = url;
            // .../api/produtividade/ingest → .../api/produtividade/captura
            this.urlCaptura = url.Substring(0, url.LastIndexOf('/') + 1) + "captura";
            this.token = token;
            arquivoFila = Path.Combine(pasta, "fila.json");
            arquivoSaude = Path.Combine(pasta, "saude.json");
            CarregarSaude();
            pastaCapturas = Path.Combine(pasta, "capturas");
            arquivoConfigServidor = Path.Combine(pasta, "config-servidor.json");
            Directory.CreateDirectory(pastaCapturas);
            json.MaxJsonLength = 64 * 1024 * 1024;
            CarregarFila();
            // Última configuração conhecida: a lista de exclusão vale desde o
            // primeiro segundo, mesmo começando o dia sem internet.
            try
            {
                if (File.Exists(arquivoConfigServidor)) AplicarConfig(File.ReadAllText(arquivoConfigServidor, Encoding.UTF8));
            }
            catch (Exception ex)
            {
                Registro.Escrever("config salva: " + ex.Message);
            }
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
            if (e.Tipo == "ativo") AplicarRegras(e, agora);
            else improdutivoDesde = DateTime.MinValue;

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
                // Fase 5: o que foi contado desde a última amostra vai para o bloco em
                // uso. No que a lista de exclusão oculta, nem a quantidade é guardada.
                int nt, nc, nk;
                ContadorEntrada.Retirar(out nt, out nc, out nk);
                if (atual != null && atual.Tipo == "ativo" && atual.Programa != "(privado)")
                {
                    atual.Teclas += nt;
                    atual.Cliques += nc;
                    atual.Copias += nk;
                }
                ultimaAmostra = agora;
            }
        }

        // ------------------------------------------------- categorias e print

        static bool DominioBate(string dominio, string valor)
        {
            return dominio == valor || dominio.EndsWith("." + valor, StringComparison.Ordinal);
        }

        /// <summary>A exclusão mais específica que bate, ou null. Espelho de exclusaoQueBate (lib/produtividade.ts).</summary>
        Regra Excluido(Estado e)
        {
            Regra melhor = null;
            string titulo = e.Titulo == null ? "" : e.Titulo.ToLowerInvariant();
            foreach (Regra x in exclusoes)
            {
                bool bate;
                if (x.T == 'd') bate = e.Dominio != null && DominioBate(e.Dominio, x.V);
                else if (x.T == 'p') bate = x.V == e.Programa;
                else bate = titulo.IndexOf(x.V, StringComparison.Ordinal) >= 0;
                if (bate && (melhor == null || x.V.Length > melhor.V.Length)) melhor = x;
            }
            return melhor;
        }

        /// <summary>
        /// p, i, n ou '?' (não classificado). Espelho de
        /// public.produtividade_classificar (SQL) e classificar (lib/produtividade.ts).
        /// </summary>
        char Classificar(Estado e)
        {
            Regra melhor = null;
            bool temDominio = !string.IsNullOrEmpty(e.Dominio);
            foreach (Regra r in regras)
            {
                bool bate = temDominio ? (r.T == 'd' && DominioBate(e.Dominio, r.V)) : (r.T == 'p' && r.V == e.Programa);
                if (!bate) continue;
                if (melhor == null || (r.U && !melhor.U) || (r.U == melhor.U && r.V.Length > melhor.V.Length)) melhor = r;
            }
            return melhor == null ? '?' : melhor.C;
        }

        bool NoExpediente(DateTime local)
        {
            int isodow = local.DayOfWeek == DayOfWeek.Sunday ? 7 : (int)local.DayOfWeek;
            return expedienteDias.Contains(isodow) && local.TimeOfDay >= expedienteInicio && local.TimeOfDay < expedienteFim;
        }

        /// <summary>
        /// Aplica a lista de exclusão ao que foi lido e decide o print. Tudo
        /// acontece aqui, na máquina: item com "ocultar" nunca chega ao servidor.
        /// </summary>
        void AplicarRegras(Estado e, DateTime agora)
        {
            Regra ex = Excluido(e);
            char classe = ex != null ? 'x' : Classificar(e);

            if (ex != null || classe != 'i')
            {
                improdutivoDesde = DateTime.MinValue;
            }
            else
            {
                if (improdutivoDesde == DateTime.MinValue)
                {
                    improdutivoDesde = agora;
                    proximoPrint = agora.AddSeconds(printPrimeiroS);
                }
                DateTime local = DateTime.Now;
                if (local.Date != diaDosPrints)
                {
                    diaDosPrints = local.Date;
                    printsHoje = 0;
                }
                if (printAtivo && agora >= proximoPrint && printsHoje < printMaxDia && NoExpediente(local))
                {
                    proximoPrint = agora.AddSeconds(printIntervaloS);
                    try
                    {
                        Capturar(e, agora);
                        printsHoje++;
                    }
                    catch (Exception err)
                    {
                        Registro.Escrever("print: " + err.Message);
                    }
                }
            }

            if (ex != null && ex.O)
            {
                e.Programa = "(privado)";
                e.Titulo = null;
                e.Dominio = null;
                e.Url = null;
            }
        }

        /// <summary>Captura o monitor da janela em uso, reduz para 1280 px de largura e guarda em JPEG para envio.</summary>
        void Capturar(Estado e, DateTime agora)
        {
            Rectangle area = Win32.MonitorDaJanela(leitor.Janela);
            int largura = Math.Min(1280, area.Width);
            int altura = (int)Math.Round(area.Height * (largura / (double)area.Width));
            string nome = agora.Ticks.ToString(CultureInfo.InvariantCulture);
            using (Bitmap cheio = new Bitmap(area.Width, area.Height, PixelFormat.Format24bppRgb))
            {
                using (Graphics g = Graphics.FromImage(cheio))
                {
                    g.CopyFromScreen(area.Left, area.Top, 0, 0, area.Size, CopyPixelOperation.SourceCopy);
                }
                using (Bitmap menor = new Bitmap(largura, altura, PixelFormat.Format24bppRgb))
                {
                    using (Graphics g = Graphics.FromImage(menor))
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.DrawImage(cheio, 0, 0, largura, altura);
                    }
                    ImageCodecInfo jpeg = null;
                    foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders())
                    {
                        if (c.FormatID == ImageFormat.Jpeg.Guid) jpeg = c;
                    }
                    EncoderParameters ps = new EncoderParameters(1);
                    ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 60L);
                    menor.Save(Path.Combine(pastaCapturas, nome + ".jpg"), jpeg, ps);
                }
            }
            Dictionary<string, object> meta = new Dictionary<string, object>();
            meta["momento"] = Iso(agora);
            meta["programa"] = e.Programa;
            meta["dominio"] = e.Dominio;
            meta["titulo"] = e.Titulo;
            // O .json por último: é ele que marca a captura como pronta para envio.
            File.WriteAllText(Path.Combine(pastaCapturas, nome + ".json"), json.Serialize(meta), Encoding.UTF8);
        }

        /// <summary>Envia os prints pendentes. Devolve false se o servidor recusou o token.</summary>
        bool EnviarCapturas()
        {
            string[] metas = Directory.GetFiles(pastaCapturas, "*.json");
            Array.Sort(metas, StringComparer.Ordinal);
            // Muito tempo sem internet: guarda só os mais recentes.
            for (int i = 0; i < metas.Length - MaxCapturasPendentes; i++) ApagarCaptura(metas[i]);

            foreach (string metaArq in metas)
            {
                if (!File.Exists(metaArq)) continue;
                string imgArq = Path.ChangeExtension(metaArq, ".jpg");
                if (!File.Exists(imgArq))
                {
                    ApagarCaptura(metaArq);
                    continue;
                }
                Dictionary<string, object> meta = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(metaArq, Encoding.UTF8));
                Dictionary<string, string> cab = new Dictionary<string, string>();
                cab["x-momento"] = Texto(meta, "momento");
                cab["x-programa"] = Uri.EscapeDataString(Texto(meta, "programa") ?? "");
                cab["x-dominio"] = Uri.EscapeDataString(Texto(meta, "dominio") ?? "");
                string titulo = Texto(meta, "titulo") ?? "";
                cab["x-titulo"] = Uri.EscapeDataString(titulo.Length > 200 ? titulo.Substring(0, 200) : titulo);

                int status;
                string resposta = Postar(urlCaptura, File.ReadAllBytes(imgArq), "image/jpeg", cab, out status);
                if (status == 401) return false;
                if (status != 200)
                {
                    Registro.Escrever("print: HTTP " + status + " " + resposta);
                    return true; // tenta de novo no próximo ciclo
                }
                // 200 = recebido ou recusado de vez (fora do expediente, excluído…): não reenviar.
                ApagarCaptura(metaArq);
            }
            return true;
        }

        static void ApagarCaptura(string metaArq)
        {
            try
            {
                File.Delete(Path.ChangeExtension(metaArq, ".jpg"));
                File.Delete(metaArq);
            }
            catch
            {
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
                    if (ant.Programa != "(privado)")
                    {
                        ant.Teclas += b.Teclas;
                        ant.Cliques += b.Cliques;
                        ant.Copias += b.Copias;
                    }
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
                FecharHora();
            }
        }

        // ----------------------------------------------------- saúde da máquina

        /// <summary>Uma amostra por minuto; fecha um resumo a cada hora cheia. Inventário no início e uma vez por dia.</summary>
        public void LacoSaude()
        {
            DateTime proximoInventario = DateTime.UtcNow.AddSeconds(30);
            medidor.Cpu(); // a primeira leitura só marca o ponto de partida
            for (;;)
            {
                Thread.Sleep(60000);
                try
                {
                    DateTime agora = DateTime.UtcNow;
                    int cpu = medidor.Cpu();
                    int mem = medidor.Memoria();
                    int disco = medidor.DiscoLivre();
                    DateTime hora = new DateTime(agora.Year, agora.Month, agora.Day, agora.Hour, 0, 0, DateTimeKind.Utc);
                    lock (trava)
                    {
                        if (hora != horaAtual)
                        {
                            FecharHora();
                            horaAtual = hora;
                        }
                        if (cpu >= 0 && mem >= 0)
                        {
                            nAmostras++;
                            somaCpu += cpu;
                            somaMem += mem;
                            picoCpu = Math.Max(picoCpu, cpu);
                            picoMem = Math.Max(picoMem, mem);
                            if (disco >= 0) discoLivre = disco;
                        }
                    }
                    if (agora >= proximoInventario)
                    {
                        proximoInventario = agora.AddHours(24);
                        Dictionary<string, object> inv = Inventario.Coletar();
                        inv["coletado_em"] = Iso(agora);
                        lock (trava) inventarioPendente = inv;
                    }
                }
                catch (Exception ex)
                {
                    Registro.Escrever("saúde: " + ex.Message);
                }
            }
        }

        /// <summary>Fecha a hora em curso e põe na fila de envio. Chamar com a trava.</summary>
        void FecharHora()
        {
            // Menos de 5 amostras (ligou no fim da hora) não representa a hora.
            if (horaAtual != DateTime.MinValue && nAmostras >= 5)
            {
                Dictionary<string, object> h = new Dictionary<string, object>();
                h["hora"] = Iso(horaAtual);
                h["amostras"] = nAmostras;
                h["cpu_media"] = (int)Math.Round(somaCpu / (double)nAmostras);
                h["cpu_pico"] = picoCpu;
                h["mem_media"] = (int)Math.Round(somaMem / (double)nAmostras);
                h["mem_pico"] = picoMem;
                h["disco_livre_pct"] = discoLivre >= 0 ? (object)discoLivre : null;
                saudePendente.Add(h);
                if (saudePendente.Count > 500) saudePendente.RemoveRange(0, saudePendente.Count - 500);
                SalvarSaude();
            }
            nAmostras = 0;
            somaCpu = 0;
            somaMem = 0;
            picoCpu = 0;
            picoMem = 0;
        }

        void SalvarSaude()
        {
            try
            {
                File.WriteAllText(arquivoSaude, json.Serialize(saudePendente), Encoding.UTF8);
            }
            catch (Exception ex)
            {
                Registro.Escrever("saúde (fila): " + ex.Message);
            }
        }

        void CarregarSaude()
        {
            try
            {
                if (!File.Exists(arquivoSaude)) return;
                foreach (object o in json.Deserialize<object[]>(File.ReadAllText(arquivoSaude, Encoding.UTF8)))
                {
                    Dictionary<string, object> d = o as Dictionary<string, object>;
                    if (d != null) saudePendente.Add(d);
                }
            }
            catch (Exception ex)
            {
                Registro.Escrever("saúde (leitura): " + ex.Message);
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
            if (b.Tipo == "ativo" && b.Programa != "(privado)")
            {
                d["teclas"] = b.Teclas;
                d["cliques"] = b.Cliques;
                d["copias"] = b.Copias;
            }
            return d;
        }

        static int Inteiro(Dictionary<string, object> d, string chave)
        {
            object v;
            if (!d.TryGetValue(chave, out v) || v == null) return 0;
            try { return Convert.ToInt32(v, CultureInfo.InvariantCulture); }
            catch { return 0; }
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
                    b.Teclas = Inteiro(d, "teclas");
                    b.Cliques = Inteiro(d, "cliques");
                    b.Copias = Inteiro(d, "copias");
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
                int espera = 300;
                try
                {
                    bool aceito = EnviarTudo() && EnviarCapturas();
                    espera = aceito ? envioSegundos : 3600; // token recusado: tenta de novo em 1 h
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
                List<object> saudeLote = new List<object>();
                Dictionary<string, object> invLote;
                lock (trava)
                {
                    foreach (Dictionary<string, object> h in saudePendente)
                    {
                        if (saudeLote.Count >= 200) break;
                        saudeLote.Add(h);
                    }
                    invLote = inventarioPendente;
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
                if (saudeLote.Count > 0) corpo["saude"] = saudeLote;
                if (invLote != null) corpo["inventario"] = invLote;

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
                    if (saudeLote.Count > 0)
                    {
                        saudePendente.RemoveRange(0, Math.Min(saudeLote.Count, saudePendente.Count));
                        SalvarSaude();
                    }
                    if (invLote != null && object.ReferenceEquals(inventarioPendente, invLote)) inventarioPendente = null;
                }
                UltimoEnvio = DateTime.Now;
                Situacao = "Funcionando";
                LerConfig(resposta);
                VerificarAtualizacao(resposta);
                if (lote.Count < LotePorEnvio) return true;
            }
        }

        /// <summary>
        /// A resposta traz a versão publicada do agente. Se for mais nova, baixa,
        /// confere, troca o executável e reinicia. Falhou: tenta de novo em 1 hora.
        /// </summary>
        void VerificarAtualizacao(string resposta)
        {
            try
            {
                Dictionary<string, object> r = json.Deserialize<Dictionary<string, object>>(resposta);
                Dictionary<string, object> a = Obj(r, "agente");
                if (a == null) return;
                string versao = Texto(a, "versao");
                string sha = Texto(a, "sha256");
                if (string.IsNullOrEmpty(sha) || !Instalacao.MaisNova(versao, Versao)) return;
                if (DateTime.UtcNow < proximaAtualizacao) return;
                proximaAtualizacao = DateTime.UtcNow.AddHours(1);

                Registro.Escrever("atualização: baixando a versão " + versao);
                if (!Instalacao.BaixarETrocar(url, sha)) return;
                Encerrar();
                lock (trava)
                {
                    SalvarFila();
                    SalvarSaude();
                }
                Registro.Escrever("atualização: reiniciando na versão " + versao);
                Process.Start(Application.ExecutablePath, ArgsReinicio);
                Environment.Exit(0);
            }
            catch (Exception ex)
            {
                Registro.Escrever("atualização: " + ex.Message);
            }
        }

        void LerConfig(string resposta)
        {
            try
            {
                AplicarConfig(resposta);
                File.WriteAllText(arquivoConfigServidor, resposta, Encoding.UTF8);
            }
            catch (Exception ex)
            {
                Registro.Escrever("config: " + ex.Message);
            }
        }

        static Dictionary<string, object> Obj(Dictionary<string, object> d, string chave)
        {
            object v;
            return d.TryGetValue(chave, out v) ? v as Dictionary<string, object> : null;
        }

        static int Inteiro(Dictionary<string, object> d, string chave, int padrao)
        {
            object v;
            return d.TryGetValue(chave, out v) && v != null ? Convert.ToInt32(v, CultureInfo.InvariantCulture) : padrao;
        }

        static List<Regra> LerRegras(Dictionary<string, object> cfg, string chave)
        {
            List<Regra> lista = new List<Regra>();
            object v;
            if (!cfg.TryGetValue(chave, out v)) return lista;
            IEnumerable itens = v as IEnumerable;
            if (itens == null) return lista;
            foreach (object o in itens)
            {
                Dictionary<string, object> d = o as Dictionary<string, object>;
                if (d == null) continue;
                string t = Texto(d, "t");
                string val = Texto(d, "v");
                if (string.IsNullOrEmpty(t) || string.IsNullOrEmpty(val)) continue;
                Regra r = new Regra();
                r.T = t[0];
                r.V = val;
                string c = Texto(d, "c");
                r.C = string.IsNullOrEmpty(c) ? '?' : c[0];
                object b;
                r.U = d.TryGetValue("u", out b) && b is bool && (bool)b;
                r.O = d.TryGetValue("o", out b) && b is bool && (bool)b;
                lista.Add(r);
            }
            return lista;
        }

        /// <summary>Lê o bloco "config" da resposta do servidor (ou da cópia salva em disco).</summary>
        void AplicarConfig(string resposta)
        {
            Dictionary<string, object> r = json.Deserialize<Dictionary<string, object>>(resposta);
            Dictionary<string, object> cfg = Obj(r, "config");
            if (cfg == null) return;
            ociosoSegundos = Math.Max(30, Inteiro(cfg, "ocioso_segundos", ociosoSegundos));
            envioSegundos = Math.Max(60, Inteiro(cfg, "envio_segundos", envioSegundos));

            Dictionary<string, object> exp = Obj(cfg, "expediente");
            if (exp != null)
            {
                TimeSpan t;
                if (TimeSpan.TryParse(Texto(exp, "inicio"), CultureInfo.InvariantCulture, out t)) expedienteInicio = t;
                if (TimeSpan.TryParse(Texto(exp, "fim"), CultureInfo.InvariantCulture, out t)) expedienteFim = t;
                object dias;
                if (exp.TryGetValue("dias", out dias) && dias is IEnumerable)
                {
                    List<int> nova = new List<int>();
                    foreach (object d in (IEnumerable)dias) nova.Add(Convert.ToInt32(d, CultureInfo.InvariantCulture));
                    expedienteDias = nova;
                }
            }

            Dictionary<string, object> pr = Obj(cfg, "print");
            if (pr != null)
            {
                object ativo;
                printAtivo = pr.TryGetValue("ativo", out ativo) && ativo is bool && (bool)ativo;
                printPrimeiroS = Math.Max(10, Inteiro(pr, "primeiro_s", printPrimeiroS));
                printIntervaloS = Math.Max(30, Inteiro(pr, "intervalo_s", printIntervaloS));
                printMaxDia = Math.Max(0, Inteiro(pr, "max_dia", printMaxDia));
            }

            // Servidor antigo (sem estas chaves) não apaga as listas já conhecidas.
            if (cfg.ContainsKey("regras")) regras = LerRegras(cfg, "regras");
            if (cfg.ContainsKey("exclusoes")) exclusoes = LerRegras(cfg, "exclusoes");
        }

        string Postar(string corpo, out int status)
        {
            return Postar(url, Encoding.UTF8.GetBytes(corpo), "application/json; charset=utf-8", null, out status);
        }

        string Postar(string destino, byte[] dados, string tipo, Dictionary<string, string> cabecalhos, out int status)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(destino);
            req.Method = "POST";
            req.ContentType = tipo;
            req.Headers["Authorization"] = "Bearer " + token;
            if (cabecalhos != null)
            {
                foreach (KeyValuePair<string, string> c in cabecalhos) req.Headers[c.Key] = c.Value;
            }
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
        static void Main(string[] args)
        {
            // Sem argumentos: o agente instalado — ou, aberto de outro lugar (download),
            // o instalador. "--instalar <código>": instala sem janela.
            // "--teste <pasta>": instância de desenvolvimento, com dados e config.json
            // nessa pasta, que convive com o agente instalado na mesma máquina
            // (e aceita "--servidor <url>"). "--pos-atualizacao": reinício depois de se atualizar.
            Win32.CoordenadasReais();
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
            string pastaTeste = null;
            string servidor = null;
            string codigo = null;
            bool posAtualizacao = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--teste" && i + 1 < args.Length) pastaTeste = args[++i];
                else if (args[i] == "--servidor" && i + 1 < args.Length) servidor = args[++i];
                else if (args[i] == "--instalar" && i + 1 < args.Length) codigo = args[++i];
                else if (args[i] == "--pos-atualizacao") posAtualizacao = true;
            }
            if (pastaTeste == null || servidor == null) servidor = Instalacao.ServidorPadrao;

            if (codigo != null)
            {
                string erro;
                if (!Instalacao.Instalar(codigo, servidor, pastaTeste, out erro))
                {
                    try
                    {
                        File.WriteAllText(Path.Combine(pastaTeste ?? Path.GetTempPath(), "SomaAgente-instalacao.log"), erro, Encoding.UTF8);
                    }
                    catch
                    {
                    }
                    Environment.ExitCode = 1;
                }
                return;
            }
            if (pastaTeste == null &&
                (!Instalacao.RodandoDaInstalacao() || !File.Exists(Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "config.json"))))
            {
                Instalacao.Janela(servidor);
                return;
            }

            using (Mutex unico = new Mutex(false, "Local\\SomaAgenteProdutividade" + (pastaTeste == null ? "" : "Teste")))
            {
                // Depois de uma atualização a versão anterior ainda está encerrando: espera por ela.
                bool tem;
                try
                {
                    tem = unico.WaitOne(posAtualizacao ? 30000 : 0);
                }
                catch (AbandonedMutexException)
                {
                    tem = true;
                }
                if (!tem) return;
                Instalacao.LimparAntigo();

                string pastaExe = pastaTeste ?? Path.GetDirectoryName(Application.ExecutablePath);
                string pastaDados = pastaTeste ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SomaAgente");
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

                Registro.Escrever("iniciado, versão " + Agente.Versao + (posAtualizacao ? " (depois de se atualizar)" : ""));

                Agente agente = new Agente(pastaDados, url, token);
                if (pastaTeste != null) agente.ArgsReinicio += " --teste \"" + pastaTeste + "\"";

                Thread coleta = new Thread(agente.LacoColeta);
                coleta.IsBackground = true;
                coleta.SetApartmentState(ApartmentState.MTA);
                coleta.Start();

                Thread saude = new Thread(agente.LacoSaude);
                saude.IsBackground = true;
                saude.Start();

                Thread envio = new Thread(agente.LacoEnvio);
                envio.IsBackground = true;
                envio.Start();

                Application.EnableVisualStyles();
                ContadorEntrada contador = ContadorEntrada.Iniciar();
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
                            "Registra o programa e o site em uso neste computador da empresa\n" +
                            "e pode capturar a tela, conforme a política de uso da SOMA.\n" +
                            "Conta teclas, cliques e cópias, mas não registra o que é\n" +
                            "digitado nem o que é copiado.\n\n" +
                            "Situação: " + agente.Situacao + "\n" +
                            "Último envio: " + ultimo + "\n" +
                            "Blocos aguardando envio: " + agente.TamanhoFila(),
                            "SOMA Agente", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    });
                    icone.ContextMenuStrip = menu;

                    Application.ApplicationExit += delegate { agente.Encerrar(); };
                    Microsoft.Win32.SystemEvents.SessionEnding += delegate { agente.Encerrar(); };
                    Application.Run();
                    GC.KeepAlive(contador);
                }
            }
        }
    }
}
