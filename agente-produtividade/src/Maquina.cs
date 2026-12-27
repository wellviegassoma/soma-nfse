// SOMA Agente — inventário e saúde da máquina (docs/produtividade.md, fase 3).
//
// Tudo aqui roda como usuário comum, sem serviço nem administrador: WMI,
// registro (só leitura) e os logs de eventos que o Windows deixa ler. O que a
// máquina não deixar ler volta nulo — nada aqui pode derrubar a coleta de uso.
//
// C# 5, como o resto do agente (ver build.ps1).

using System;
using System.Collections.Generic;
using System.Diagnostics.Eventing.Reader;
using System.Globalization;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace SomaAgente
{
    /// <summary>Uso de CPU e memória, medido direto no Windows (sem contadores de desempenho, que quebram em algumas máquinas).</summary>
    class Medidor
    {
        [StructLayout(LayoutKind.Sequential)]
        struct FILETIME
        {
            public uint Baixo;
            public uint Alto;
            public ulong Valor()
            {
                return ((ulong)Alto << 32) | Baixo;
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

        [DllImport("kernel32.dll")]
        static extern bool GetSystemTimes(out FILETIME ocioso, out FILETIME nucleo, out FILETIME usuario);

        [DllImport("kernel32.dll")]
        static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX estado);

        ulong ultimoOcioso;
        ulong ultimoTotal;
        bool temAnterior;

        /// <summary>% de CPU desde a chamada anterior; -1 na primeira chamada ou se não der para medir.</summary>
        public int Cpu()
        {
            FILETIME o, n, u;
            if (!GetSystemTimes(out o, out n, out u)) return -1;
            ulong ocioso = o.Valor();
            ulong total = n.Valor() + u.Valor(); // o tempo de núcleo já inclui o ocioso
            int pct = -1;
            if (temAnterior && total > ultimoTotal)
            {
                double dTotal = total - ultimoTotal;
                double dOcioso = ocioso - ultimoOcioso;
                pct = (int)Math.Round(100.0 * (dTotal - dOcioso) / dTotal);
                pct = Math.Max(0, Math.Min(100, pct));
            }
            ultimoOcioso = ocioso;
            ultimoTotal = total;
            temAnterior = true;
            return pct;
        }

        /// <summary>% da memória física em uso; -1 se não der para medir.</summary>
        public int Memoria()
        {
            MEMORYSTATUSEX m = new MEMORYSTATUSEX();
            m.dwLength = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX));
            return GlobalMemoryStatusEx(ref m) ? (int)m.dwMemoryLoad : -1;
        }

        /// <summary>% livre no disco do sistema; -1 se não der para medir.</summary>
        public int DiscoLivre()
        {
            try
            {
                DriveInfo d = new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory));
                return d.TotalSize > 0 ? (int)Math.Round(100.0 * d.TotalFreeSpace / d.TotalSize) : -1;
            }
            catch
            {
                return -1;
            }
        }
    }

    static class Inventario
    {
        const double GB = 1024.0 * 1024.0 * 1024.0;

        static List<Dictionary<string, object>> Wmi(string escopo, string consulta)
        {
            List<Dictionary<string, object>> linhas = new List<Dictionary<string, object>>();
            try
            {
                using (ManagementObjectSearcher busca = new ManagementObjectSearcher(escopo, consulta))
                {
                    foreach (ManagementObject o in busca.Get())
                    {
                        Dictionary<string, object> d = new Dictionary<string, object>();
                        foreach (PropertyData p in o.Properties) d[p.Name] = p.Value;
                        linhas.Add(d);
                        o.Dispose();
                    }
                }
            }
            catch (Exception ex)
            {
                Registro.Escrever("inventário (" + consulta + "): " + ex.Message);
            }
            return linhas;
        }

        // O registro e o WMI às vezes devolvem texto com caracteres nulos no meio (o Foxit grava o nome assim);
        // o banco recusa. Corta no primeiro nulo e tira os demais caracteres de controle.
        internal static string Limpar(string s)
        {
            if (s == null) return null;
            int nulo = s.IndexOf('\0');
            if (nulo >= 0) s = s.Substring(0, nulo);
            StringBuilder sb = new StringBuilder(s.Length);
            foreach (char c in s) if (!char.IsControl(c)) sb.Append(c);
            return sb.ToString().Trim();
        }

        static string Txt(Dictionary<string, object> d, string chave)
        {
            object v;
            if (!d.TryGetValue(chave, out v) || v == null) return null;
            string s = Limpar(Convert.ToString(v, CultureInfo.InvariantCulture));
            return s.Length == 0 ? null : (s.Length > 200 ? s.Substring(0, 200) : s);
        }

        static double Num(Dictionary<string, object> d, string chave)
        {
            object v;
            if (!d.TryGetValue(chave, out v) || v == null) return 0;
            try
            {
                return Convert.ToDouble(v, CultureInfo.InvariantCulture);
            }
            catch
            {
                return 0;
            }
        }

        static string DataWmi(Dictionary<string, object> d, string chave)
        {
            string s = Txt(d, chave);
            if (s == null) return null;
            try
            {
                return ManagementDateTimeConverter.ToDateTime(s).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
            }
            catch
            {
                return null;
            }
        }

        /// <summary>Retrato da máquina no formato que /api/produtividade/ingest espera em "inventario".</summary>
        public static Dictionary<string, object> Coletar()
        {
            Dictionary<string, object> inv = new Dictionary<string, object>();
            const string cim = "root\\CIMV2";

            foreach (Dictionary<string, object> cs in Wmi(cim, "SELECT Manufacturer, Model, TotalPhysicalMemory FROM Win32_ComputerSystem"))
            {
                inv["fabricante"] = Txt(cs, "Manufacturer");
                inv["modelo"] = Txt(cs, "Model");
                inv["ram_mb"] = (int)Math.Round(Num(cs, "TotalPhysicalMemory") / (1024.0 * 1024.0));
            }
            foreach (Dictionary<string, object> b in Wmi(cim, "SELECT SerialNumber FROM Win32_BIOS")) inv["numero_serie"] = Txt(b, "SerialNumber");
            foreach (Dictionary<string, object> p in Wmi(cim, "SELECT Name, NumberOfCores, NumberOfLogicalProcessors FROM Win32_Processor"))
            {
                inv["cpu"] = Txt(p, "Name");
                inv["cpu_nucleos"] = (int)Num(p, "NumberOfCores");
                inv["cpu_threads"] = (int)Num(p, "NumberOfLogicalProcessors");
                break; // máquina de escritório: um processador
            }
            foreach (Dictionary<string, object> so in Wmi(cim, "SELECT Caption, Version, InstallDate, LastBootUpTime FROM Win32_OperatingSystem"))
            {
                inv["so_nome"] = Txt(so, "Caption");
                inv["so_versao"] = Txt(so, "Version");
                inv["so_instalado_em"] = DataWmi(so, "InstallDate");
                inv["ultimo_boot"] = DataWmi(so, "LastBootUpTime");
            }

            List<object> memorias = new List<object>();
            foreach (Dictionary<string, object> m in Wmi(cim, "SELECT Capacity, Speed FROM Win32_PhysicalMemory"))
            {
                Dictionary<string, object> pente = new Dictionary<string, object>();
                pente["gb"] = Math.Round(Num(m, "Capacity") / GB, 1);
                pente["mhz"] = (int)Num(m, "Speed");
                memorias.Add(pente);
            }
            inv["memorias"] = memorias;
            foreach (Dictionary<string, object> a in Wmi(cim, "SELECT MemoryDevices FROM Win32_PhysicalMemoryArray")) inv["ram_slots"] = (int)Num(a, "MemoryDevices");

            inv["discos"] = Discos();
            inv["volumes"] = Volumes();
            inv["programas"] = Programas();
            inv["boot_ms"] = DuracaoDoBoot();
            inv["travamentos_app_7d"] = ContarEventos("Application", "*[System[(EventID=1000 or EventID=1002) and TimeCreated[timediff(@SystemTime) <= 604800000]]]");
            inv["travamentos_sistema_7d"] = ContarEventos("System", "*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and EventID=41 and TimeCreated[timediff(@SystemTime) <= 604800000]]]");
            return inv;
        }

        static List<object> Discos()
        {
            const string storage = "root\\Microsoft\\Windows\\Storage";
            // Em qual disco físico está a unidade do sistema.
            int discoDoSistema = -1;
            string letra = Path.GetPathRoot(Environment.SystemDirectory).Substring(0, 1);
            foreach (Dictionary<string, object> p in Wmi(storage, "SELECT DiskNumber, DriveLetter FROM MSFT_Partition"))
            {
                object dl;
                if (p.TryGetValue("DriveLetter", out dl) && dl != null && Convert.ToChar(dl, CultureInfo.InvariantCulture).ToString().ToUpperInvariant() == letra.ToUpperInvariant())
                {
                    discoDoSistema = (int)Num(p, "DiskNumber");
                }
            }

            List<object> discos = new List<object>();
            foreach (Dictionary<string, object> d in Wmi(storage, "SELECT DeviceId, FriendlyName, MediaType, BusType, Size, HealthStatus FROM MSFT_PhysicalDisk"))
            {
                int bus = (int)Num(d, "BusType");
                if (bus == 7) continue; // USB: pen drive e HD externo não entram
                int media = (int)Num(d, "MediaType");
                int saude = (int)Num(d, "HealthStatus");
                Dictionary<string, object> disco = new Dictionary<string, object>();
                disco["modelo"] = Txt(d, "FriendlyName");
                disco["tipo"] = bus == 17 ? "NVMe" : media == 4 ? "SSD" : media == 3 ? "HDD" : "?";
                disco["gb"] = (int)Math.Round(Num(d, "Size") / GB);
                disco["saude"] = saude == 0 ? "ok" : saude == 1 ? "alerta" : saude == 2 ? "falha" : "?";
                int id;
                disco["sistema"] = int.TryParse(Txt(d, "DeviceId"), out id) && id == discoDoSistema;
                discos.Add(disco);
            }
            return discos;
        }

        static List<object> Volumes()
        {
            List<object> volumes = new List<object>();
            try
            {
                foreach (DriveInfo d in DriveInfo.GetDrives())
                {
                    if (d.DriveType != DriveType.Fixed || !d.IsReady) continue;
                    Dictionary<string, object> v = new Dictionary<string, object>();
                    v["letra"] = d.Name.TrimEnd('\\');
                    v["total_gb"] = (int)Math.Round(d.TotalSize / GB);
                    v["livre_gb"] = (int)Math.Round(d.TotalFreeSpace / GB);
                    volumes.Add(v);
                }
            }
            catch (Exception ex)
            {
                Registro.Escrever("inventário (volumes): " + ex.Message);
            }
            return volumes;
        }

        /// <summary>Programas da lista "Aplicativos instalados" (64 bits, 32 bits e do usuário). Só leitura do registro.</summary>
        static List<object> Programas()
        {
            SortedDictionary<string, Dictionary<string, object>> vistos = new SortedDictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
            const string caminho = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
            RegistryKey[] bases = new RegistryKey[3];
            try
            {
                bases[0] = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
                bases[1] = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry32);
                bases[2] = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Default);
                foreach (RegistryKey raiz in bases)
                {
                    using (RegistryKey lista = raiz.OpenSubKey(caminho))
                    {
                        if (lista == null) continue;
                        foreach (string nomeChave in lista.GetSubKeyNames())
                        {
                            using (RegistryKey k = lista.OpenSubKey(nomeChave))
                            {
                                if (k == null) continue;
                                string nome = Limpar(k.GetValue("DisplayName") as string);
                                if (string.IsNullOrWhiteSpace(nome)) continue;
                                object componente = k.GetValue("SystemComponent");
                                if (componente is int && (int)componente == 1) continue;
                                if (k.GetValue("ParentKeyName") != null) continue; // atualização de outro programa
                                nome = nome.Trim();
                                if (nome.Length > 120) nome = nome.Substring(0, 120);
                                if (vistos.ContainsKey(nome)) continue;
                                Dictionary<string, object> p = new Dictionary<string, object>();
                                p["nome"] = nome;
                                string versao = Limpar(k.GetValue("DisplayVersion") as string);
                                p["versao"] = versao == null ? null : (versao.Length > 40 ? versao.Substring(0, 40) : versao);
                                string fabricante = Limpar(k.GetValue("Publisher") as string);
                                p["fabricante"] = fabricante == null ? null : (fabricante.Length > 80 ? fabricante.Substring(0, 80) : fabricante);
                                vistos[nome] = p;
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Registro.Escrever("inventário (programas): " + ex.Message);
            }
            finally
            {
                foreach (RegistryKey raiz in bases)
                {
                    if (raiz != null) raiz.Dispose();
                }
            }
            List<object> saida = new List<object>();
            foreach (Dictionary<string, object> p in vistos.Values)
            {
                if (saida.Count >= 800) break;
                saida.Add(p);
            }
            return saida;
        }

        /// <summary>Duração do último boot (ms), do log de diagnóstico do Windows; nulo se o usuário não puder ler.</summary>
        static object DuracaoDoBoot()
        {
            try
            {
                EventLogQuery q = new EventLogQuery("Microsoft-Windows-Diagnostics-Performance/Operational", PathType.LogName, "*[System[EventID=100]]");
                q.ReverseDirection = true;
                using (EventLogReader leitor = new EventLogReader(q))
                {
                    using (EventRecord e = leitor.ReadEvent())
                    {
                        if (e == null) return null;
                        Match m = Regex.Match(e.ToXml(), "<Data Name=['\"]BootTime['\"]>(\\d+)</Data>");
                        if (!m.Success) return null;
                        return int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        static object ContarEventos(string log, string filtro)
        {
            try
            {
                int n = 0;
                using (EventLogReader leitor = new EventLogReader(new EventLogQuery(log, PathType.LogName, filtro)))
                {
                    for (;;)
                    {
                        using (EventRecord e = leitor.ReadEvent())
                        {
                            if (e == null) break;
                        }
                        if (++n >= 999) break;
                    }
                }
                return n;
            }
            catch
            {
                return null;
            }
        }
    }
}
