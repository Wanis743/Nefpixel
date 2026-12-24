/**
 * Client-side image pipeline: decode → trim / resize → encode as WebP.
 * Product cut-outs are trimmed of transparent or plain white borders and
 * centred on a transparent square; banners and logos keep their aspect ratio.
 */

export type ImageShape = "product" | "wide" | "logo";

export interface ProcessedImage {
  blob: Blob;
  width: number;
  height: number;
  originalBytes: number;
  originalWidth: number;
  originalHeight: number;
}

const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 20_000;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_ANALYSIS_DIMENSION = 2_048;
const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/avif", "image/gif", "image/bmp"];

interface Source {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, dx: number, dy: number, dw: number, dh: number) => void;
  cleanup: () => void;
}

async function decode(file: File): Promise<Source> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, dx, dy, dw, dh) => ctx.drawImage(bitmap, dx, dy, dw, dh),
        cleanup: () => bitmap.close(),
      };
    } catch {
      /* fall back to <img> decoding below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("This file could not be read as an image."));
      image.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, dx, dy, dw, dh) => ctx.drawImage(img, dx, dy, dw, dh),
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("The image could not be encoded."));
          return;
        }
        if (blob.type !== "image/webp") {
          reject(new Error("This browser cannot encode WebP images. Use a recent version of Chrome, Edge, Firefox or Safari."));
          return;
        }
        resolve(blob);
      },
      "image/webp",
      quality,
    );
  });
}

/** Bounding box of pixels that are neither transparent nor near-white. */
function contentBounds(data: Uint8ClampedArray, width: number, height: number) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 900));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      const nearWhite = r > 242 && g > 242 && b > 242;
      if (a > 16 && !nearWhite) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return {
    x: Math.max(0, minX - step),
    y: Math.max(0, minY - step),
    w: Math.min(width, maxX + step + 1) - Math.max(0, minX - step),
    h: Math.min(height, maxY + step + 1) - Math.max(0, minY - step),
  };
}

export async function fileToWebp(
  file: File,
  options: { shape?: ImageShape; maxSize?: number; quality?: number } = {},
): Promise<ProcessedImage> {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new Error("Unsupported file. Use a PNG, JPG, WebP, AVIF or GIF image.");
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error("Image is larger than 20 MB. Choose a smaller file.");
  }
  const shape = options.shape ?? "product";
  // High-fidelity defaults: the canvas is large enough for retina screens and the
  // WebP quality is near-lossless, so re-encoding a PNG/JPG never shows artifacts.
  const maxSize = options.maxSize ?? (shape === "product" ? 1000 : shape === "wide" ? 1920 : 640);
  const quality = options.quality ?? (shape === "product" ? 0.94 : shape === "wide" ? 0.92 : 0.95);

  const source = await decode(file);
  const scratch = document.createElement("canvas");
  const out = document.createElement("canvas");
  try {
    if (!source.width || !source.height) throw new Error("The image has no dimensions.");
    if (
      source.width > MAX_IMAGE_DIMENSION ||
      source.height > MAX_IMAGE_DIMENSION ||
      source.width * source.height > MAX_IMAGE_PIXELS
    ) {
      throw new Error("Image dimensions are too large. Use an image up to 20,000 pixels per side and 40 megapixels.");
    }

    // Keep analysis memory bounded even when the original is a very large image.
    const analysisScale = Math.min(1, MAX_ANALYSIS_DIMENSION / Math.max(source.width, source.height));
    const analysisWidth = Math.max(1, Math.round(source.width * analysisScale));
    const analysisHeight = Math.max(1, Math.round(source.height * analysisScale));
    scratch.width = analysisWidth;
    scratch.height = analysisHeight;
    const sctx = scratch.getContext("2d", { willReadFrequently: shape === "product" });
    if (!sctx) throw new Error("Your browser blocked image processing.");
    source.draw(sctx, 0, 0, analysisWidth, analysisHeight);

    let region = { x: 0, y: 0, w: analysisWidth, h: analysisHeight };
    if (shape === "product") {
      try {
        const bounds = contentBounds(sctx.getImageData(0, 0, analysisWidth, analysisHeight).data, analysisWidth, analysisHeight);
        if (bounds && bounds.w > 8 && bounds.h > 8) region = bounds;
      } catch {
        /* keep full frame if pixel access is unavailable */
      }
    }

    const sourceX = region.x;
    const sourceY = region.y;
    const sourceWidth = region.w;
    const sourceHeight = region.h;
    let outputX = 0;
    let outputY = 0;
    let outputWidth: number;
    let outputHeight: number;

    if (shape === "product") {
      const side = Math.max(region.w, region.h);
      const padded = Math.round(side * 1.08);
      const scale = Math.min(1, maxSize / padded);
      const outputSide = Math.max(64, Math.round(padded * scale));
      const drawW = region.w * scale;
      const drawH = region.h * scale;
      outputX = (outputSide - drawW) / 2;
      outputY = (outputSide - drawH) / 2;
      outputWidth = drawW;
      outputHeight = drawH;
      out.width = outputSide;
      out.height = outputSide;
    } else {
      const scale = Math.min(1, maxSize / Math.max(region.w, region.h));
      outputWidth = Math.max(16, Math.round(region.w * scale));
      outputHeight = Math.max(16, Math.round(region.h * scale));
      out.width = outputWidth;
      out.height = outputHeight;
    }

    const octx = out.getContext("2d");
    if (!octx) throw new Error("Your browser blocked image processing.");
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(scratch, sourceX, sourceY, sourceWidth, sourceHeight, outputX, outputY, outputWidth, outputHeight);
    const blob = await canvasToWebp(out, quality);
    return {
      blob,
      width: out.width,
      height: out.height,
      originalBytes: file.size,
      originalWidth: source.width,
      originalHeight: source.height,
    };
  } finally {
    source.cleanup();
    // Release canvas backing stores promptly, including when encoding fails.
    scratch.width = 0;
    scratch.height = 0;
    out.width = 0;
    out.height = 0;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function generateStrongPassword(length = 18): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%*-_?";
  const all = upper + lower + digits + symbols;
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) chars.push(all[bytes[i] % all.length]);
  // Fisher–Yates shuffle with fresh randomness.
  const shuffle = new Uint32Array(chars.length);
  crypto.getRandomValues(shuffle);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffle[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
