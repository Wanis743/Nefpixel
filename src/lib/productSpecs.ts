import type { Lang, Product } from "./types";

export interface ParsedAttributes {
  socket: string | null;
  sockets: string[];
  ramType: "DDR4" | "DDR5" | null;
  powerW: number | null;
  tdpW: number | null;
  vramGb: number | null;
  ramCapacityGb: number | null;
  ramSpeedMt: number | null;
  cores: number | null;
  threads: number | null;
}

type AttrsSource = Pick<Product, "name" | "specs" | "attributes"> & { categorySlug?: string };

function normalizeSocket(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.toUpperCase().replace(/[\s-]/g, "");
  if (v === "AM5" || v === "AM4") return v;
  if (v === "LGA1700" || v === "LGA1851" || v === "LGA1200") return v;
  return null;
}

function findSockets(text: string): string[] {
  const out: string[] = [];
  const re = /\b(AM5|AM4|LGA[\s-]?(1700|1851|1200))\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const norm = normalizeSocket(m[0].replace(/\s/g, ""));
    if (norm && !out.includes(norm)) out.push(norm);
  }
  return out;
}

const GPU_TDP_TABLE: [string, number][] = [
  ["RTX 5090", 575], ["RTX 5080", 360], ["RTX 5070 TI", 300], ["RTX 5070", 250],
  ["RTX 4090", 450], ["RTX 4080", 320], ["RTX 4070 TI SUPER", 285], ["RTX 4070 TI", 285], ["RTX 4070", 200],
  ["RTX 4060 TI", 160], ["RTX 4060", 115],
  ["RX 9070 XT", 304], ["RX 9070", 220], ["RX 7900 XTX", 355], ["RX 7900 GRE", 260], ["RX 7800 XT", 263], ["RX 7700 XT", 245], ["RX 7600", 165],
];

function knownGpuTdp(nameUpper: string): number | null {
  for (const [key, watts] of GPU_TDP_TABLE) {
    if (nameUpper.includes(key)) return watts;
  }
  return null;
}

function cpuFallbackTdp(nameUpper: string): number {
  if (/9950X|9950X3D|7950X|i9|ULTRA 9/.test(nameUpper)) return 170;
  if (/7900X|9700X|265K/.test(nameUpper)) return 125;
  if (/7800X3D|9700X3D|9800X3D|7600X|i5|i7/.test(nameUpper)) return 120;
  return 105;
}

function numAttr(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value) && Number(value) > 0) return Number(value);
  return null;
}

/** Combines stored structured DB attributes with a string-spec parser fallback. */
export function getProductAttributes(product: AttrsSource): ParsedAttributes {
  const raw = (product.attributes && typeof product.attributes === "object" ? product.attributes : {}) as Record<string, unknown>;
  const text = `${product.name || ""} ${(product.specs || []).join(" ")}`;

  const socketsFromText = findSockets(text);
  const explicitSocket = normalizeSocket(raw.socket);
  const explicitSockets = Array.isArray(raw.sockets)
    ? raw.sockets.map(normalizeSocket).filter((s): s is string => Boolean(s))
    : [];
  const sockets = explicitSockets.length ? explicitSockets : socketsFromText;

  const rawRamType = typeof raw.ramType === "string" ? raw.ramType.toUpperCase() : "";
  const ramType =
    rawRamType === "DDR4" || rawRamType === "DDR5"
      ? (rawRamType as "DDR4" | "DDR5")
      : /(^|[^A-Z0-9])DDR5([^0-9]|$)/i.test(text)
        ? "DDR5"
        : /(^|[^A-Z0-9])DDR4([^0-9]|$)/i.test(text)
          ? "DDR4"
          : null;

  const wMatch = text.match(/(\d{3,4})\s*W\b/i);
  const smallWMatch = text.match(/\b(\d{2,3})\s*W\b/i);

  const kitMatch = text.match(/(\d+)\s*[×xX]\s*(\d+)\s*GB/i);
  const ramFromKit = kitMatch ? Number(kitMatch[1]) * Number(kitMatch[2]) : null;
  const ramFromText = text.match(/\b(\d{1,3})\s*GB\s*(DDR4|DDR5)?/i);
  const vramMatch = text.match(/\b(\d{1,3})\s*GB\s*GDDR/i);

  const coresMatch = text.match(/(\d+)\s*C\s*\/\s*(\d+)\s*T/i);
  const speedMatch = text.match(/\b(\d{4})\s*(?:MT\/s|MHz)\b/i);

  const nameUpper = product.name.toUpperCase();
  const isGpuLike = vramMatch !== null || /RTX|RX\s?\d{4}|GEFORCE|RADEON/.test(nameUpper);
  const isCpuLike = !isGpuLike && (coresMatch !== null || /RYZEN|CORE I|CORE ULTRA|INTEL I[3579]/.test(nameUpper));
  const explicitTdp = numAttr(raw.tdpW);

  return {
    socket: explicitSocket || sockets[0] || null,
    sockets,
    ramType,
    powerW: numAttr(raw.powerW) || (!isGpuLike && !isCpuLike && wMatch ? Number(wMatch[1]) : null),
    tdpW:
      explicitTdp ||
      (isGpuLike
        ? smallWMatch
          ? Number(smallWMatch[1])
          : knownGpuTdp(nameUpper)
        : isCpuLike
          ? cpuFallbackTdp(nameUpper)
          : null),
    vramGb: numAttr(raw.vramGb) || (vramMatch ? Number(vramMatch[1]) : null),
    ramCapacityGb: numAttr(raw.ramCapacityGb) || ramFromKit || (ramFromText ? Number(ramFromText[1]) : null),
    ramSpeedMt: speedMatch ? Number(speedMatch[1]) : null,
    cores: coresMatch ? Number(coresMatch[1]) : null,
    threads: coresMatch ? Number(coresMatch[2]) : null,
  };
}

/** Returns effective watts drawn by a CPU or GPU part for PSU sizing. */
export function componentPowerDrawW(product: AttrsSource): number {
  const a = getProductAttributes(product);
  return a.tdpW || cpuFallbackTdp(product.name.toUpperCase());
}

export function compareRowsForProducts(
  products: Product[],
  money: (n: number) => string,
  t: (fr: string, en: string, ar: string) => string,
): { key: string; label: string; values: string[] }[] {
  const attrs = products.map((p) => getProductAttributes(p));
  const rowDefs: { key: string; label: string; get: (i: number, p: Product) => string | null }[] = [
    { key: "price", label: t("Prix", "Price", "السعر"), get: (_i, p) => money(p.price) },
    { key: "socket", label: t("Socket", "Socket", "السوكت"), get: (i) => attrs[i].socket },
    { key: "ramType", label: t("Type mémoire", "Memory type", "نوع الذاكرة"), get: (i) => attrs[i].ramType },
    { key: "ramCap", label: t("Capacité RAM", "RAM capacity", "سعة الرام"), get: (i) => (attrs[i].ramCapacityGb && !attrs[i].vramGb ? `${attrs[i].ramCapacityGb} GB` : null) },
    { key: "speed", label: t("Fréquence mémoire", "Memory speed", "تردد الذاكرة"), get: (i) => (attrs[i].ramSpeedMt ? `${attrs[i].ramSpeedMt} MT/s` : null) },
    { key: "cores", label: t("Cœurs / Threads", "Cores / Threads", "الأنوية / المسارات"), get: (i) => (attrs[i].cores ? `${attrs[i].cores}C / ${attrs[i].threads || "—"}T` : null) },
    { key: "vram", label: t("VRAM", "VRAM", "ذاكرة الفيديو"), get: (i) => (attrs[i].vramGb ? `${attrs[i].vramGb} GB` : null) },
    { key: "powerW", label: t("Puissance PSU", "Rated power", "قدرة الطاقة"), get: (i) => (attrs[i].powerW ? `${attrs[i].powerW} W` : null) },
    { key: "tdp", label: t("Consommation (TDP)", "Power draw (TDP)", "الاستهلاك الكهربائي"), get: (i) => (attrs[i].tdpW ? `${attrs[i].tdpW} W` : null) },
    { key: "warranty", label: t("Garantie", "Warranty", "الضمان"), get: (_i, p) => (p.warrantyMonths > 0 ? t(`${p.warrantyMonths} mois`, `${p.warrantyMonths} months`, `${p.warrantyMonths} أشهر`) : null) },
  ];

  const rows = rowDefs
    .filter((def) => products.some((p, i) => def.get(i, p) !== null))
    .map((def) => ({
      key: def.key,
      label: def.label,
      values: products.map((p, i) => def.get(i, p) || "—"),
    }));

  // Keep non-mapped specs visible in a compact row so nothing useful is hidden.
  rows.push({
    key: "specs",
    label: t("Autres caractéristiques", "Other specs", "مواصفات أخرى"),
    values: products.map((p) => p.specs.slice(0, 3).join(" · ") || "—"),
  });
  return rows;
}

export function buildCompatibility(
  parts: { slotSlug: string; product: Product }[],
  t: (fr: string, en: string, ar: string) => string,
): { warnings: string[]; notes: string[] } {
  const bySlot = (slug: string) => parts.find((p) => p.slotSlug === slug)?.product;
  const cpu = bySlot("processeurs");
  const mobo = bySlot("cartes-meres");
  const ram = bySlot("memoire-ram");
  const psu = bySlot("alimentations");
  const gpu = bySlot("cartes-graphiques");
  const cooling = bySlot("refroidissement");

  const warnings: string[] = [];
  const notes: string[] = [];

  const cpuA = cpu ? getProductAttributes(cpu) : null;
  const moboA = mobo ? getProductAttributes(mobo) : null;
  const ramA = ram ? getProductAttributes(ram) : null;
  const coolA = cooling ? getProductAttributes(cooling) : null;

  if (cpuA?.socket && moboA?.socket && cpuA.socket !== moboA.socket) {
    warnings.push(
      t(
        `Socket incompatible : le CPU utilise ${cpuA.socket} mais la carte mère est en ${moboA.socket}.`,
        `Socket mismatch: the CPU uses ${cpuA.socket} but the motherboard uses ${moboA.socket}.`,
        `السوكت غير متوافق: المعالج ${cpuA.socket} واللوحة الأم ${moboA.socket}.`,
      ),
    );
  }

  if (cpuA?.socket && coolA && coolA.sockets.length > 0 && !coolA.sockets.includes(cpuA.socket)) {
    warnings.push(
      t(
        `Ce refroidissement ne couvre pas le socket ${cpuA.socket} du processeur. Sockets supportés : ${coolA.sockets.join(", ")}.`,
        `This cooler does not support the CPU's ${cpuA.socket} socket. Supported: ${coolA.sockets.join(", ")}.`,
        `هذا المبرد لا يدعم سوكت المعالج ${cpuA.socket}. المدعوم: ${coolA.sockets.join(", ")}.`,
      ),
    );
  }

  if (moboA?.ramType && ramA?.ramType && moboA.ramType !== ramA.ramType) {
    warnings.push(
      t(
        `Type de RAM incompatible : la carte mère exige de la ${moboA.ramType} mais vous avez choisi de la ${ramA.ramType}.`,
        `Memory type mismatch: the motherboard requires ${moboA.ramType} RAM, but you selected ${ramA.ramType}.`,
        `نوع الرام غير متوافق: اللوحة الأم تتطلب ${moboA.ramType} والرام المختارة ${ramA.ramType}.`,
      ),
    );
  }

  const psuA = psu ? getProductAttributes(psu) : null;
  if (psu && psuA?.powerW) {
    const cpuW = cpu ? componentPowerDrawW(cpu) : 0;
    const gpuW = gpu ? componentPowerDrawW(gpu) : 0;
    // Base draw (motherboard, RAM, SSD, fans) estimated at 100 W when CPU is chosen.
    const estimated = cpuW + gpuW + (cpu || gpu ? 100 : 40);
    if (psuA.powerW < estimated) {
      warnings.push(
        t(
          `Alimentation insuffisante : ${psuA.powerW} W choisis pour une consommation estimée d'environ ${estimated} W. Choisissez une PSU plus puissante.`,
          `Power supply too weak: ${psuA.powerW} W selected for an estimated draw of about ${estimated} W. Choose a stronger PSU.`,
          `مزود الطاقة ضعيف: ${psuA.powerW} واط مقابل استهلاك مقدر بنحو ${estimated} واط. اختر مصدر طاقة أقوى.`,
        ),
      );
    } else if (psuA.powerW < estimated * 1.2) {
      notes.push(
        t(
          `Marge de puissance serrée (${psuA.powerW} W pour ~${estimated} W estimés). 20 % de marge supplémentaire est recommandé.`,
          `Tight PSU headroom (${psuA.powerW} W for ~${estimated} W estimated draw). Aim for 20% extra headroom.`,
          `هامش الطاقة ضيق (${psuA.powerW} واط مقابل ~${estimated} واط). يُنصح بهامش إضافي 20%.`,
        ),
      );
    }
  }

  return { warnings, notes };
}

export type { Lang };
