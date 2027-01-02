// Offline relative GPU/CPU gaming performance & FPS estimation.
// Uses curated model-tier scores (no network / no third-party benchmark APIs) combined with live catalog products.

import type { Product } from "./types";
import { getProductAttributes, componentPowerDrawW } from "./productSpecs";

// (substring UPPERCASE, GPU raster score — RTX 4060 = 28 baseline)
const GPU_SCORES: [string, number][] = [
  ["RTX 5090", 100], ["RTX 5080", 82], ["RTX 4090", 80], ["RTX 5070 TI SUPER", 76], ["RTX 5070 TI", 70],
  ["RX 9070 XT", 68], ["RX 7900 XTX", 68], ["RTX 4080 SUPER", 64], ["RTX 4080", 62],
  ["RTX 5070", 58], ["RX 7900 XT", 56], ["RX 9070", 55], ["RTX 4070 TI SUPER", 56], ["RTX 4070 TI", 50],
  ["RX 7900 GRE", 50], ["RTX 4070 SUPER", 49], ["RX 7800 XT", 47], ["RTX 5060 TI", 39],
  ["RTX 4070", 43], ["RX 7700 XT", 40], ["RTX 5060", 33], ["RTX 4060 TI", 34], ["ARC B580", 30],
  ["RX 9060 XT", 32], ["RX 7600 XT", 29], ["RTX 4060", 28], ["RX 7600", 26], ["RTX 3060 TI", 25],
  ["ARC A750", 21], ["RTX 3060", 20], ["RX 6600 XT", 22], ["RX 6650 XT", 22], ["RX 6600", 19],
  ["RTX 2060 SUPER", 16], ["RX 7600", 26], ["RTX 3050", 12], ["GTX 1660 SUPER", 11], ["GTX 1650", 8],
  ["RX 580", 6], ["RX 570", 5],
];

// (substring UPPERCASE, CPU gaming score — Ryzen 5 7500F ≈ 68 baseline)
const CPU_SCORES: [string, number][] = [
  ["9950X3D", 102], ["9800X3D", 100], ["9850X3D", 100], ["7800X3D", 88], ["7950X3D", 90],
  ["9950X", 88], ["9700X3D", 88], ["9800X", 80], ["9700X", 80], ["9950X", 86],
  ["ULTRA 9 285K", 94], ["ULTRA 7 265K", 88], ["ULTRA 5 245K", 80],
  ["14900K", 86], ["14700K", 84], ["14600KF", 80], ["14600K", 80], ["14400F", 62], ["12400F", 59],
  ["9600X", 76], ["7600X3D", 82], ["7700X", 76], ["7700", 72], ["7600X", 72], ["7500F", 68], ["7600", 69],
  ["5600X3D", 62], ["5700X3D", 70], ["5700X", 54], ["5600", 54], ["5500", 46],
  ["13600KF", 76], ["13500", 68], ["13400F", 58], ["13100F", 48], ["12100F", 52],
];

export interface GpuCpuScores {
  gpuScore: number | null;
  cpuScore: number | null;
  gpuLabel: string;
  cpuLabel: string;
}

function lookupScore(nameUpper: string, table: [string, number][]): { score: number; key: string } | null {
  // Sort by longest substring first so "RTX 4070 TI SUPER" never matches "RTX 4070".
  const sorted = [...table].sort((a, b) => b[0].length - a[0].length);
  for (const [key, score] of sorted) {
    if (nameUpper.includes(key)) return { score, key };
  }
  return null;
}

export function scoreGpu(name: string): { score: number; key: string } | null {
  const u = String(name || "").toUpperCase();
  return lookupScore(u, GPU_SCORES);
}

export function scoreCpu(name: string): { score: number; key: string } | null {
  const u = String(name || "").toUpperCase();
  const hit = lookupScore(u, CPU_SCORES);
  if (hit) return hit;
  // Fallback for AMD Ryzen 7/9 or Intel Core i5/i7 names without X suffix in table.
  if (/RYZEN\s*9/.test(u)) return { score: 76, key: "Ryzen 9" };
  if (/CORE\s+I7|CORE\s+I9|I7-/.test(u)) return { score: 78, key: "Core i7" };
  if (/CORE\s+I5|I5-/.test(u)) return { score: 64, key: "Core i5" };
  if (/RYZEN\s*7/.test(u)) return { score: 74, key: "Ryzen 7" };
  if (/RYZEN\s*5/.test(u)) return { score: 60, key: "Ryzen 5" };
  return null;
}

export type Resolution = "1080p" | "1440p" | "4K";

export interface GameProfile {
  id: string;
  label: string;
  // Reference FPS at 1080p High/Ultra for a reference GPU score (28 = RTX 4060) and CPU score (68 = R5 7500F).
  gpuBaseFps: number;
  cpuCapFps: number;
  // Resolution GPU scaling factor (fps multiplier going from 1080p to this resolution).
  resGpuFactor: Record<Resolution, number>;
  resCpuFactor: Record<Resolution, number>;
}

export const GAME_PROFILES: GameProfile[] = [
  { id: "valorant", label: "Valorant", gpuBaseFps: 340, cpuCapFps: 520, resGpuFactor: { "1080p": 1, "1440p": 0.85, "4K": 0.65 }, resCpuFactor: { "1080p": 1, "1440p": 0.95, "4K": 0.88 } },
  { id: "cs2", label: "Counter-Strike 2", gpuBaseFps: 220, cpuCapFps: 310, resGpuFactor: { "1080p": 1, "1440p": 0.85, "4K": 0.68 }, resCpuFactor: { "1080p": 1, "1440p": 0.95, "4K": 0.9 } },
  { id: "fortnite", label: "Fortnite (Performance)", gpuBaseFps: 220, cpuCapFps: 280, resGpuFactor: { "1080p": 1, "1440p": 0.85, "4K": 0.68 }, resCpuFactor: { "1080p": 1, "1440p": 0.96, "4K": 0.92 } },
  { id: "gta5", label: "GTA V Enhanced", gpuBaseFps: 125, cpuCapFps: 175, resGpuFactor: { "1080p": 1, "1440p": 0.72, "4K": 0.48 }, resCpuFactor: { "1080p": 1, "1440p": 0.92, "4K": 0.85 } },
  { id: "pubg", label: "PUBG: Battlegrounds", gpuBaseFps: 140, cpuCapFps: 200, resGpuFactor: { "1080p": 1, "1440p": 0.78, "4K": 0.52 }, resCpuFactor: { "1080p": 1, "1440p": 0.95, "4K": 0.9 } },
  { id: "warzone", label: "Call of Duty: Warzone", gpuBaseFps: 95, cpuCapFps: 155, resGpuFactor: { "1080p": 1, "1440p": 0.74, "4K": 0.46 }, resCpuFactor: { "1080p": 1, "1440p": 0.9, "4K": 0.82 } },
  { id: "fc26", label: "EA SPORTS FC 26", gpuBaseFps: 210, cpuCapFps: 260, resGpuFactor: { "1080p": 1, "1440p": 0.8, "4K": 0.6 }, resCpuFactor: { "1080p": 1, "1440p": 0.95, "4K": 0.9 } },
  { id: "cyberpunk", label: "Cyberpunk 2077 (Ultra)", gpuBaseFps: 72, cpuCapFps: 130, resGpuFactor: { "1080p": 1, "1440p": 0.65, "4K": 0.38 }, resCpuFactor: { "1080p": 1, "1440p": 0.92, "4K": 0.85 } },
  { id: "gta6", label: "GTA VI (estimation)", gpuBaseFps: 48, cpuCapFps: 95, resGpuFactor: { "1080p": 1, "1440p": 0.64, "4K": 0.37 }, resCpuFactor: { "1080p": 1, "1440p": 0.9, "4K": 0.8 } },
];

export function estimateGameFps(gpuName: string, cpuName: string, game: GameProfile, resolution: Resolution): number {
  const gs = scoreGpu(gpuName)?.score ?? 0;
  const cs = scoreCpu(cpuName)?.score ?? 40;
  if (gs <= 0) return 0;
  const gpuBound = game.gpuBaseFps * (gs / 28) * (game.resGpuFactor[resolution] ?? 1);
  const cpuCap = game.cpuCapFps * (cs / 68) * (game.resCpuFactor[resolution] ?? 1);
  const raw = Math.min(gpuBound, cpuCap);
  return Math.max(10, Math.round(raw / 5) * 5);
}

export interface SuggestedBuild {
  parts: { slotSlug: string; product: Product }[];
  total: number;
  fpsByGame: Record<string, number>;
  meetsTarget: boolean;
  minFps: number;
}

/**
 * Picks up to N well-matched builds from live in-stock catalog products that balance GPU, CPU,
 * socket compatibility and PSU headroom within an optional DZD budget and target FPS per game.
 */
export function findRecommendedBuilds(
  products: Product[],
  categorySlugById: Map<string, string>,
  gameIds: string[],
  resolution: Resolution,
  targetFps: number,
  maxBudgetDzd = 0,
  limit = 3,
): SuggestedBuild[] {
  const profiles = gameIds
    .map((id) => GAME_PROFILES.find((g) => g.id === id))
    .filter((g): g is GameProfile => Boolean(g));
  const games = profiles.length ? profiles : [GAME_PROFILES[0]];

  const byCat = (slug: string) =>
    products.filter((p) => categorySlugById.get(p.categoryId) === slug && (p.stock > 0 || p.preorderEnabled));

  const gpus = byCat("cartes-graphiques")
    .map((p) => ({ p, gs: scoreGpu(p.name)?.score || 0 }))
    .filter((x) => x.gs > 0)
    .sort((a, b) => b.gs - a.gs);
  const cpus = byCat("processeurs")
    .map((p) => ({ p, cs: scoreCpu(p.name)?.score || 0, socket: getProductAttributes(p).socket }))
    .filter((x) => x.cs > 0 && x.socket)
    .sort((a, b) => b.cs - a.cs);
  const mobos = byCat("cartes-meres").map((p) => ({ p, attr: getProductAttributes(p) }));
  const rams = byCat("memoire-ram").map((p) => ({ p, ram: getProductAttributes(p).ramType }));
  const ssds = byCat("stockage-ssd").sort((a, b) => a.price - b.price);
  const cases = byCat("boitiers").sort((a, b) => a.price - b.price);
  const psus = byCat("alimentations")
    .map((p) => ({ p, w: getProductAttributes(p).powerW || 0 }))
    .filter((x) => x.w >= 450)
    .sort((a, b) => a.p.price - b.p.price);

  if (!gpus.length || !cpus.length || !mobos.length || !rams.length || !ssds.length || !psus.length) return [];

  const builds: SuggestedBuild[] = [];
  // Sample top distinct GPU tiers so builds differ meaningfully.
  const gpuCandidates: typeof gpus = [];
  for (const g of gpus) {
    if (!gpuCandidates.some((x) => x.gs === g.gs) || gpuCandidates.length < 3) {
      if (!gpuCandidates.some((x) => x.p.id === g.p.id)) gpuCandidates.push(g);
    }
    if (gpuCandidates.length >= 10) break;
  }

  for (const g of gpuCandidates) {
    for (const c of cpus.slice(0, 14)) {
      const m = mobos.find((mb) => mb.attr.socket === c.socket && (!mb.attr.ramType || !rams.some((r) => r.ram === mb.attr.ramType) ? true : true));
      const compatibleMobo = mobos.find((mb) => mb.attr.socket === c.socket);
      const chosenMobo = compatibleMobo || m;
      if (!chosenMobo) continue;
      const ramType = chosenMobo.attr.ramType;
      const ram = (ramType ? rams.find((r) => r.ram === ramType) : null) || rams[0];
      if (!ram) continue;
      const ssd = ssds[0];
      const csCase = cases[0];

      // Estimate draw: use componentPowerDrawW on parts + board/RAM overhead ~90W.
      const rawDraw = [g.p, c.p].reduce((s, p) => s + componentPowerDrawW(p), 90);
      const psu = psus.find((ps) => ps.w >= Math.ceil((rawDraw * 1.35) / 50) * 50) || psus[psus.length - 1];

      const parts = [
        { slotSlug: "processeurs", product: c.p },
        { slotSlug: "cartes-meres", product: chosenMobo.p },
        { slotSlug: "memoire-ram", product: ram.p },
        { slotSlug: "stockage-ssd", product: ssd },
        { slotSlug: "alimentations", product: psu.p },
        ...(csCase ? [{ slotSlug: "boitiers", product: csCase }] : []),
        { slotSlug: "cartes-graphiques", product: g.p },
      ];

      const total = parts.reduce((s, x) => s + x.product.price, 0);
      if (maxBudgetDzd > 0 && total > maxBudgetDzd) continue;

      const fpsByGame: Record<string, number> = {};
      for (const game of games) fpsByGame[game.id] = estimateGameFps(g.p.name, c.p.name, game, resolution);
      const minFps = Math.min(...Object.values(fpsByGame));
      const meetsTarget = minFps >= targetFps;
      builds.push({ parts, total, fpsByGame, meetsTarget, minFps });
    }
  }

  // Prefer builds meeting target FPS ordered cheapest first; fill remaining with highest-FPS builds within budget.
  const meets = builds.filter((b) => b.meetsTarget).sort((a, b) => a.total - b.total);
  const others = builds.filter((b) => !b.meetsTarget).sort((a, b) => b.minFps - a.minFps || a.total - b.total);
  const picked: SuggestedBuild[] = [];
  for (const b of [...meets, ...others]) {
    if (picked.some((p) => p.parts.some((x) => x.slotSlug === "cartes-graphiques" && b.parts.some((y) => y.slotSlug === "cartes-graphiques" && x.product.id === y.product.id) && Math.abs(p.total - b.total) < 8000))) {
      continue;
    }
    picked.push(b);
    if (picked.length >= limit) break;
  }
  return picked;
}
