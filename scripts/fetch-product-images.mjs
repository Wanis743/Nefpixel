// Fetches real, transparent-background product photos for every catalog item.
//
// Strategy: Bing Images (transparent-background filter first), download candidates,
// keep PNGs/WebPs that already carry alpha, otherwise cut out a near-white studio
// background with a border flood fill, trim, resize and write public/p/<id>.webp.
//
// Usage:
//   node scripts/fetch-product-images.mjs                 # all missing products
//   node scripts/fetch-product-images.mjs --force         # re-fetch everything
//   node scripts/fetch-product-images.mjs --ids=16,17,18  # specific ids
//   node scripts/fetch-product-images.mjs --limit=20
//   node scripts/fetch-product-images.mjs --requality     # re-encode every product from its recorded source at high quality
//                                                         # (--size=1000 --quality=90 --alpha-quality=95 --effort=5, add --dry-run to preview)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const outDir = path.join(root, "public/p");
const reportPath = path.join(__dirname, "data/image-report.json");
const catalogPath = path.join(__dirname, "data/products.json");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const force = flag("force");
const requality = flag("requality");
const dryRun = flag("dry-run");
const onlyIds = opt("ids") ? new Set(opt("ids").split(",").map((v) => Number(v.trim()))) : null;
const limit = opt("limit") ? Number(opt("limit")) : null;
const workers = Math.max(1, Number(opt("workers") || 3));
const customQuery = opt("query");

// Output encoding. The default is the lean catalog size; --requality switches to
// the high-fidelity profile (larger canvas, near-lossless WebP) used to
// re-encode existing products from their original source images.
const OUTPUT = {
  size: Number(opt("size") || (requality ? 1000 : 640)),
  quality: Number(opt("quality") || (requality ? 90 : 82)),
  alphaQuality: Number(opt("alpha-quality") || (requality ? 95 : 90)),
  effort: Number(opt("effort") || (requality ? 5 : 4)),
  // Never upscale a small source: the canvas is capped at the source resolution
  // so the file only grows when there is real extra detail to keep.
  noUpscale: requality ? !flag("allow-upscale") : false,
};

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const categoryKeyword = {
  0: "gaming pc desktop tower",
  1: "laptop",
  2: "graphics card gpu",
  3: "gaming monitor",
  4: "gaming headset",
  5: "mechanical keyboard",
  6: "processor cpu",
  7: "motherboard",
  8: "ram memory module",
  9: "ssd drive",
  10: "power supply psu",
  11: "pc case tower",
  12: "cpu cooler",
  13: "wifi router",
  14: "gaming mouse",
  15: "ups uninterruptible power supply",
  16: "gaming accessories",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithTimeout(url, options = {}, ms = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal, redirect: "follow" });
  } finally {
    clearTimeout(timer);
  }
}

async function searchBing(query, transparent) {
  const params = new URLSearchParams({ q: query, form: "HDRSC2", first: "1" });
  if (transparent) {
    params.set("qft", "+filterui:photo-transparent");
    params.set("form", "IRFLTR");
  }
  const res = await fetchWithTimeout(`https://www.bing.com/images/search?${params}`, {
    headers: {
      "User-Agent": UA,
      "Accept-Language": "en-US,en;q=0.9",
      Accept: "text/html,application/xhtml+xml",
    },
  }, 20000);
  if (!res.ok) throw new Error(`bing ${res.status}`);
  const html = await res.text();
  const urls = [];
  const re = /murl&quot;:&quot;(.*?)&quot;/g;
  let m;
  while ((m = re.exec(html))) {
    let u = m[1].replace(/\\u002f/gi, "/").replace(/&amp;/g, "&").replace(/\\\//g, "/");
    try {
      u = decodeURIComponent(u);
    } catch {
      /* keep raw */
    }
    if (/^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
  }
  return urls.slice(0, 12);
}

async function download(url, timeout = 15000) {
  const res = await fetchWithTimeout(
    url,
    {
      headers: {
        "User-Agent": UA,
        Accept: "image/avif,image/webp,image/apng,image/png,image/*,*/*;q=0.8",
        Referer: new URL(url).origin + "/",
      },
    },
    timeout,
  );
  if (!res.ok) return null;
  const type = res.headers.get("content-type") || "";
  if (!/image\//i.test(type) && !/\.(png|jpe?g|webp)(\?|$)/i.test(url)) return null;
  const len = Number(res.headers.get("content-length") || 0);
  if (len > 12 * 1024 * 1024) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 3000 || buf.length > 12 * 1024 * 1024) return null;
  return buf;
}

/** Border flood-fill removal of a near-white studio background. Returns removed fraction or 0. */
function cutOutWhite(data, w, h) {
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const isBg = (idx) => {
    const p = idx * 4;
    return data[p] >= 242 && data[p + 1] >= 242 && data[p + 2] >= 242;
  };
  const push = (idx) => {
    if (!visited[idx] && isBg(idx)) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(idx - 1);
    if (x < w - 1) push(idx + 1);
    if (y > 0) push(idx - w);
    if (y < h - 1) push(idx + w);
  }
  let removed = 0;
  for (let i = 0; i < total; i++) {
    if (visited[i]) {
      data[i * 4 + 3] = 0;
      removed++;
    }
  }
  // Soften the 1px halo: make near-white semi-transparent fringe transparent.
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (visited[idx]) continue;
      const p = idx * 4;
      if (data[p + 3] === 0) continue;
      const min = Math.min(data[p], data[p + 1], data[p + 2]);
      if (min >= 236) {
        // touches background and is almost white -> fade it out
        const touches =
          visited[idx - 1] || visited[idx + 1] || visited[idx - w] || visited[idx + w];
        if (touches) data[p + 3] = 0;
      }
    }
  }
  return removed / total;
}

/**
 * Removes a near-white panel that sits inside a transparent PNG (common on shop
 * exports): floods from transparent + white border pixels through white pixels.
 * Returns the removed fraction of previously opaque pixels.
 */
function stripWhitePanel(data, w, h) {
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const passable = (idx) => {
    const p = idx * 4;
    if (data[p + 3] < 24) return true;
    return data[p] >= 238 && data[p + 1] >= 238 && data[p + 2] >= 238;
  };
  const push = (idx) => {
    if (!visited[idx] && passable(idx)) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(idx - 1);
    if (x < w - 1) push(idx + 1);
    if (y > 0) push(idx - w);
    if (y < h - 1) push(idx + w);
  }
  let removedOpaque = 0;
  let opaqueTotal = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    if (data[p + 3] >= 24) {
      opaqueTotal++;
      if (visited[i]) {
        data[p + 3] = 0;
        removedOpaque++;
      }
    }
  }
  return opaqueTotal ? removedOpaque / opaqueTotal : 0;
}

async function processCandidate(buf) {
  let meta;
  try {
    meta = await sharp(buf, { failOn: "none", limitInputPixels: 50e6 }).metadata();
  } catch {
    return null;
  }
  if (!meta.width || !meta.height) return null;
  if (meta.width < 220 || meta.height < 220) return null;
  if (meta.width * meta.height > 36e6) return null;

  let raw;
  try {
    raw = await sharp(buf, { failOn: "none", limitInputPixels: 50e6 })
      .rotate()
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }
  const { data, info } = raw;
  const w = info.width;
  const h = info.height;
  const total = w * h;

  let transparentPx = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 24) transparentPx++;
  const alphaFrac = transparentPx / total;

  let method;
  if (alphaFrac >= 0.04) {
    if (alphaFrac > 0.92) return null;
    method = "alpha";
  } else {
    const removed = cutOutWhite(data, w, h);
    if (removed < 0.08 || removed > 0.92) return null;
    method = "cutout";
  }

  // Bounding box of remaining content.
  const bbox = () => {
    let minX = w, minY = h, maxX = -1, maxY = -1;
    let solid = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = data[(y * w + x) * 4 + 3];
        if (a > 24) {
          solid++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return { minX, minY, maxX, maxY, solid };
  };

  let box = bbox();
  if (box.maxX < 0) return null;

  // Transparent PNGs from shops often keep a white rectangle behind the product.
  // Detect a mostly-white bounding-box perimeter and flood it out.
  if (method === "alpha") {
    let perim = 0;
    let whitePerim = 0;
    const check = (x, y) => {
      perim++;
      const p = (y * w + x) * 4;
      if (data[p + 3] >= 24 && data[p] >= 238 && data[p + 1] >= 238 && data[p + 2] >= 238) whitePerim++;
    };
    for (let x = box.minX; x <= box.maxX; x += 2) {
      check(x, box.minY);
      check(x, box.maxY);
    }
    for (let y = box.minY; y <= box.maxY; y += 2) {
      check(box.minX, y);
      check(box.maxX, y);
    }
    if (perim && whitePerim / perim > 0.55) {
      const removed = stripWhitePanel(data, w, h);
      if (removed > 0.15) {
        method = "alpha+cutout";
        box = bbox();
        if (box.maxX < 0) return null;
      }
    }
  }

  const { minX, minY, maxX, maxY, solid } = box;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (bw < 200 || bh < 200) return null;
  if (solid / total < 0.05) return null;
  const aspect = Math.max(bw, bh) / Math.min(bw, bh);
  if (aspect > 4.2) return null;

  const pad = Math.round(Math.max(bw, bh) * 0.04);
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(w - cx, bw + pad * 2);
  const ch = Math.min(h - cy, bh + pad * 2);

  const canvasSide = OUTPUT.noUpscale
    ? Math.min(OUTPUT.size, Math.max(cw, ch))
    : OUTPUT.size;
  const out = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .extract({ left: cx, top: cy, width: cw, height: ch })
    .resize({
      width: canvasSide,
      height: canvasSide,
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      withoutEnlargement: false,
      kernel: "lanczos3",
    })
    .sharpen({ sigma: 0.5 })
    .webp({ quality: OUTPUT.quality, alphaQuality: OUTPUT.alphaQuality, effort: OUTPUT.effort })
    .toBuffer();

  return {
    buffer: out,
    method,
    width: bw,
    height: bh,
    sourceWidth: meta.width,
    sourceHeight: meta.height,
    sourceArea: meta.width * meta.height,
    alphaFrac,
  };
}

function scoreCandidate(c) {
  let s = 0;
  if (c.method === "alpha") s += 50;
  if (c.width >= 400 && c.height >= 400) s += 20;
  if (c.sourceArea >= 500 * 500) s += 10;
  s += Math.min(20, Math.log10(c.sourceArea + 1) * 4);
  return s;
}

function urlHintScore(url, brand, name) {
  const u = url.toLowerCase();
  const b = brand.toLowerCase().replace(/[^a-z0-9]/g, "");
  const tokens = name.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  let s = 0;
  if (b.length >= 3 && u.includes(b)) s += 4;
  for (const t of tokens) if (u.includes(t)) s += 2;
  if (/official|cdn|resource|media|static|amazon|shop|store/.test(u)) s += 1;
  return s;
}

const BLOCKED_HOSTS =
  /compumarts\.com|static-src\.com|esesk|nooncdn\.com|walmartimages\.com|idealo\.com|kashyapdigital\.in/i;

async function findImageForProduct(product, usedUrls, usedHashes) {
  const kw = categoryKeyword[product.category] || "";
  const base = customQuery || `${product.brand} ${product.name} ${kw}`.trim();
  const queries = [
    { q: base, transparent: true },
    { q: `${base} png transparent`, transparent: true },
    { q: base, transparent: false },
  ];
  for (let qi = 0; qi < queries.length; qi++) {
    const { q, transparent } = queries[qi];
    let urls;
    try {
      urls = await searchBing(q, transparent);
    } catch {
      await sleep(1500);
      try {
        urls = await searchBing(q, transparent);
      } catch {
        continue;
      }
    }
    if (!urls.length) continue;
    urls = urls
      .filter((u) => !usedUrls.has(u) && !BLOCKED_HOSTS.test(u))
      .sort((a, b) => urlHintScore(b, product.brand, product.name) - urlHintScore(a, product.brand, product.name));
    let best = null;
    let tried = 0;
    for (const url of urls) {
      if (tried >= 4) break;
      tried++;
      if (usedUrls.has(url)) continue;
      let buf;
      try {
        buf = await download(url);
      } catch {
        buf = null;
      }
      if (!buf) continue;
      let processed;
      try {
        processed = await processCandidate(buf);
      } catch {
        processed = null;
      }
      if (!processed) continue;
      const hash = crypto.createHash("sha1").update(processed.buffer).digest("hex");
      if (usedHashes.has(hash)) continue;
      processed.url = url;
      processed.hash = hash;
      processed.score = scoreCandidate(processed);
      // Reserve immediately so parallel workers never pick the same asset.
      usedUrls.add(url);
      usedHashes.add(hash);
      if (!best || processed.score > best.score) {
        if (best) {
          usedUrls.delete(best.url);
          usedHashes.delete(best.hash);
        }
        best = processed;
      } else {
        usedUrls.delete(url);
        usedHashes.delete(hash);
      }
      // Good enough: already transparent and high-res -> stop early.
      if (processed.method === "alpha" && processed.width >= 350 && processed.height >= 350) break;
    }
    if (best) return best;
    await sleep(250);
  }
  return null;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, "utf8")) : {};

  let queue = catalog.filter((p) => {
    if (onlyIds && !onlyIds.has(p.id)) return false;
    if (requality) return Boolean(report[p.id]?.url);
    const outFile = path.join(outDir, `${p.id}.webp`);
    if (!force && fs.existsSync(outFile) && report[p.id]?.status === "ok") return false;
    return true;
  });
  if (limit) queue = queue.slice(0, limit);

  console.log(
    requality
      ? `[images] ${queue.length} product(s) to re-encode from source (${OUTPUT.size}px, WebP q${OUTPUT.quality}/a${OUTPUT.alphaQuality}, effort ${OUTPUT.effort})${dryRun ? " — DRY RUN" : ""}`
      : `[images] ${queue.length} product(s) to fetch (${catalog.length} in catalog)`,
  );

  // Track already-used URLs/hashes so two products never share a photo, plus
  // previously rejected assets (watermarks, banners, wrong products).
  const usedUrls = new Set();
  const usedHashes = new Set();
  const rejectedPath = path.join(__dirname, "data/rejected-images.json");
  if (fs.existsSync(rejectedPath)) {
    const rejected = JSON.parse(fs.readFileSync(rejectedPath, "utf8"));
    for (const u of rejected.urls || []) usedUrls.add(u);
    for (const h of rejected.hashes || []) usedHashes.add(h);
  }
  for (const [id, entry] of Object.entries(report)) {
    if (String(id) === "" || entry.status !== "ok") continue;
    if (entry.url) usedUrls.add(entry.url);
    if (entry.hash) usedHashes.add(entry.hash);
  }
  if (force) {
    usedUrls.clear();
    usedHashes.clear();
  }
  // In re-encode mode every hash changes, so only compare the new outputs with
  // each other (the old hashes stay in the report until their product is redone).
  const newHashes = new Set();
  const oldHashById = new Map(Object.entries(report).map(([id, e]) => [id, e.hash]));

  let ok = 0;
  let failed = 0;
  let kept = 0;
  let completed = 0;
  let bytesBefore = 0;
  let bytesAfter = 0;
  const started = Date.now();
  let cursor = 0;

  const saveReport = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");

  /** Re-download the recorded source image and re-encode it with the current profile. */
  const upgradeFromSource = async (product) => {
    const prev = report[product.id];
    if (!prev?.url) return null;
    const buf = await download(prev.url, 25000);
    if (!buf) return null;
    const processed = await processCandidate(buf);
    if (!processed) return null;
    const hash = crypto.createHash("sha1").update(processed.buffer).digest("hex");
    if (newHashes.has(hash)) return null;
    newHashes.add(hash);
    return { ...processed, url: prev.url, hash, prev };
  };

  const worker = async () => {
    while (true) {
      const index = cursor++;
      if (index >= queue.length) return;
      const product = queue[index];
      const t0 = Date.now();
      let result = null;
      try {
        result = requality
          ? await upgradeFromSource(product)
          : await findImageForProduct(product, usedUrls, usedHashes);
      } catch (e) {
        console.log(`[images] ${product.id} ${product.brand} ${product.name} error: ${e.message}`);
      }
      if (result && requality) {
        const prev = result.prev || report[product.id] || {};
        bytesBefore += prev.bytes || 0;
        bytesAfter += result.buffer.length;
        if (dryRun) {
          ok++;
          completed++;
          console.log(
            `[images] ${completed}/${queue.length} dry ${product.id} ${product.brand} ${product.name} (${result.method}, src ${result.sourceWidth}x${result.sourceHeight}, ${Math.round((prev.bytes || 0) / 1024)}KB -> ${Math.round(result.buffer.length / 1024)}KB, ${Date.now() - t0}ms)`,
          );
          continue;
        }
        const outFile = path.join(outDir, `${product.id}.webp`);
        fs.writeFileSync(outFile, result.buffer);
        report[product.id] = {
          ...prev,
          status: "ok",
          brand: product.brand,
          name: product.name,
          method: result.method,
          width: result.width,
          height: result.height,
          sourceWidth: result.sourceWidth,
          sourceHeight: result.sourceHeight,
          url: result.url,
          hash: result.hash,
          bytes: result.buffer.length,
          size: OUTPUT.size,
          quality: OUTPUT.quality,
          upgradedAt: new Date().toISOString(),
        };
        ok++;
        completed++;
        console.log(
          `[images] ${completed}/${queue.length} hq ${product.id} ${product.brand} ${product.name} (${result.method}, src ${result.sourceWidth}x${result.sourceHeight}, ${Math.round((prev.bytes || 0) / 1024)}KB -> ${Math.round(result.buffer.length / 1024)}KB, ${Date.now() - t0}ms)`,
        );
      } else if (result) {
        const outFile = path.join(outDir, `${product.id}.webp`);
        fs.writeFileSync(outFile, result.buffer);
        report[product.id] = {
          status: "ok",
          brand: product.brand,
          name: product.name,
          method: result.method,
          width: result.width,
          height: result.height,
          url: result.url,
          hash: result.hash,
          bytes: result.buffer.length,
          fetchedAt: new Date().toISOString(),
        };
        ok++;
        completed++;
        console.log(
          `[images] ${completed}/${queue.length} ok ${product.id} ${product.brand} ${product.name} (${result.method}, ${result.width}x${result.height}, ${Math.round(result.buffer.length / 1024)}KB, ${Date.now() - t0}ms)`,
        );
      } else if (requality) {
        // Keep the existing file and report entry untouched.
        kept++;
        completed++;
        console.log(`[images] ${completed}/${queue.length} kept ${product.id} ${product.brand} ${product.name}`);
      } else {
        report[product.id] = {
          status: "failed",
          brand: product.brand,
          name: product.name,
          fetchedAt: new Date().toISOString(),
        };
        failed++;
        completed++;
        console.log(`[images] ${completed}/${queue.length} FAIL ${product.id} ${product.brand} ${product.name}`);
      }
      if (completed % 5 === 0 && !dryRun) saveReport();
      await sleep(requality ? 60 + Math.floor(Math.random() * 120) : 120 + Math.floor(Math.random() * 220));
    }
  };

  await Promise.all(Array.from({ length: workers }, worker));
  if (!dryRun) saveReport();
  if (requality) {
    console.log(
      `[images] done: ${ok} re-encoded, ${kept} kept, ${failed} failed in ${Math.round((Date.now() - started) / 1000)}s (${(bytesBefore / 1048576).toFixed(1)} MB -> ${(bytesAfter / 1048576).toFixed(1)} MB)`,
    );
  } else {
    console.log(`[images] done: ${ok} ok, ${failed} failed in ${Math.round((Date.now() - started) / 1000)}s`);
  }
}

main().catch((e) => {
  console.error("[images] fatal", e);
  process.exit(1);
});
