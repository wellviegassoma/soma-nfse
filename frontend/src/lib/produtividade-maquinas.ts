// Produtividade → Máquinas (docs/produtividade.md, fase 3): leitura do
// inventário e a regra que diz quais máquinas merecem upgrade. Funções puras.

export type Disco = { modelo: string | null; tipo: "NVMe" | "SSD" | "HDD" | "?"; gb: number; saude: "ok" | "alerta" | "falha" | "?"; sistema: boolean };
export type Volume = { letra: string; total_gb: number; livre_gb: number };
export type Programa = { nome: string; versao: string | null; fabricante: string | null };

export type InventarioMaquina = {
  dispositivo_id: string;
  coletado_em: string;
  fabricante: string | null;
  modelo: string | null;
  numero_serie: string | null;
  cpu: string | null;
  cpu_nucleos: number | null;
  cpu_threads: number | null;
  ram_mb: number | null;
  ram_slots: number | null;
  memorias: { gb: number; mhz: number }[];
  so_nome: string | null;
  so_versao: string | null;
  so_instalado_em: string | null;
  ultimo_boot: string | null;
  boot_ms: number | null;
  travamentos_app_7d: number | null;
  travamentos_sistema_7d: number | null;
  discos: Disco[];
  volumes: Volume[];
  programas?: Programa[];
};

export type SaudeResumo = {
  dispositivo_id: string;
  horas: number;
  cpu_media: number;
  mem_media: number;
  horas_mem_alta: number;
  horas_cpu_alta: number;
  disco_livre_pct: number | null;
};

export const COLUNAS_INVENTARIO_LISTA =
  "dispositivo_id, coletado_em, fabricante, modelo, numero_serie, cpu, cpu_nucleos, cpu_threads, ram_mb, ram_slots, memorias, so_nome, so_versao, so_instalado_em, ultimo_boot, boot_ms, travamentos_app_7d, travamentos_sistema_7d, discos, volumes";

export type Achado = { peso: number; texto: string; upgrade?: string };
export type Avaliacao = { nota: number; achados: Achado[]; upgrades: string[]; candidata: boolean };

/** Memória em GB "de vitrine": 15,8 GB reportados viram 16. */
export function ramGb(inv: Pick<InventarioMaquina, "ram_mb">): number | null {
  return inv.ram_mb ? Math.round(inv.ram_mb / 1024) : null;
}

export function discoDoSistema(inv: Pick<InventarioMaquina, "discos">): Disco | null {
  return inv.discos.find((d) => d.sistema) ?? inv.discos[0] ?? null;
}

/** Só julga uso com um mínimo de horas medidas; uma tarde não é padrão. */
const HORAS_MINIMAS = 8;

/**
 * Nota de 0 a 100 e os motivos. Cada achado tira pontos; os que se resolvem
 * com peça nova trazem o upgrade sugerido. A máquina é candidata a upgrade
 * quando há pelo menos um upgrade a sugerir.
 */
export function avaliarMaquina(inv: InventarioMaquina, saude: SaudeResumo | null): Avaliacao {
  const achados: Achado[] = [];
  const sistema = discoDoSistema(inv);
  const gb = ramGb(inv);
  const slotsLivres = inv.ram_slots != null ? inv.ram_slots - inv.memorias.length : null;
  const comoAumentar =
    slotsLivres == null
      ? "Aumentar a memória"
      : slotsLivres > 0
        ? `Aumentar a memória (${slotsLivres} ${slotsLivres === 1 ? "encaixe livre" : "encaixes livres"})`
        : "Aumentar a memória (sem encaixe livre: trocar os pentes)";

  if (sistema?.tipo === "HDD") {
    achados.push({ peso: 35, texto: "O Windows está em disco mecânico (HD)", upgrade: "Trocar o HD por SSD" });
  }
  for (const d of inv.discos) {
    if (d.saude === "alerta" || d.saude === "falha") {
      achados.push({
        peso: 40,
        texto: `Disco ${d.modelo ?? ""} com ${d.saude === "falha" ? "falha" : "alerta"} de saúde: risco de perder dados`.replace("  ", " "),
        upgrade: "Trocar o disco com defeito",
      });
    }
  }
  if (gb != null && gb < 8) {
    achados.push({ peso: 25, texto: `Só ${gb} GB de memória`, upgrade: comoAumentar });
  }
  if (saude && saude.horas >= HORAS_MINIMAS) {
    const memAlta = saude.horas_mem_alta / saude.horas;
    if (memAlta > 0.5) {
      achados.push({ peso: 25, texto: `Memória acima de 85% em ${Math.round(memAlta * 100)}% das horas de uso`, upgrade: comoAumentar });
    } else if (memAlta > 0.2) {
      achados.push({ peso: 10, texto: `Memória acima de 85% em ${Math.round(memAlta * 100)}% das horas de uso` });
    }
    const cpuAlta = saude.horas_cpu_alta / saude.horas;
    if (cpuAlta > 0.3) {
      achados.push({ peso: 15, texto: `Processador acima de 80% em ${Math.round(cpuAlta * 100)}% das horas de uso` });
    }
  }
  const livre = saude?.disco_livre_pct ?? null;
  if (livre != null && livre < 5) achados.push({ peso: 25, texto: `Disco do sistema quase cheio (${livre}% livre)` });
  else if (livre != null && livre < 15) achados.push({ peso: 15, texto: `Pouco espaço no disco do sistema (${livre}% livre)` });

  if (inv.boot_ms != null && inv.boot_ms > 120_000) {
    achados.push({ peso: 10, texto: `Demora ${Math.round(inv.boot_ms / 60_000)} min para ligar` });
  }
  if ((inv.travamentos_sistema_7d ?? 0) >= 2) {
    achados.push({ peso: 15, texto: `${inv.travamentos_sistema_7d} desligamentos inesperados em 7 dias` });
  }
  if ((inv.travamentos_app_7d ?? 0) >= 10) {
    achados.push({ peso: 5, texto: `${inv.travamentos_app_7d} travamentos de programa em 7 dias` });
  }
  if (inv.so_nome?.includes("Windows 10")) {
    achados.push({ peso: 5, texto: "Windows 10, sem atualizações de segurança desde outubro de 2025" });
  }

  achados.sort((a, b) => b.peso - a.peso);
  const upgrades = [...new Set(achados.map((a) => a.upgrade).filter((u): u is string => !!u))];
  return {
    nota: Math.max(0, 100 - achados.reduce((s, a) => s + a.peso, 0)),
    achados,
    upgrades,
    candidata: upgrades.length > 0,
  };
}

export function corDaNota(nota: number): string {
  return nota >= 80 ? "text-success" : nota >= 60 ? "text-warning" : "text-danger";
}
