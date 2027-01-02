// Code 128B barcode encoder (pure TypeScript, zero dependencies).
// Returns exact binary module strings, bar widths and printable inline SVG.

/** Canonical Code 128 bar/space width sequences (ISO/IEC 15417). */
export const CODE128_WIDTHS: string[] = [
"212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

/** Canonical Code 128 binary patterns (values 0..106, verified against specification). */
export const CODE128_PATTERNS: string[] = [
  "11011001100", "11001101100", "11001100110", "10010011000", "10010001100", "10001001100", "10011001000", "10011000100",
  "10001100100", "11001001000", "11001000100", "11000100100", "10110011100", "10011011100", "10011001110", "10111001100",
  "10011101100", "10011100110", "11001110010", "11001011100", "11001001110", "11011100100", "11001110100", "11101101110",
  "11101001100", "11100101100", "11100100110", "11101100100", "11100110100", "11100110010", "11011011000", "11011000110",
  "11000110110", "10100011000", "10001011000", "10001000110", "10110001000", "10001101000", "10001100010", "11010001000",
  "11000101000", "11000100010", "10110111000", "10110001110", "10001101110", "10111011000", "10111000110", "10001110110",
  "11101110110", "11010001110", "11000101110", "11011101000", "11011100010", "11011101110", "11101011000", "11101000110",
  "11100010110", "11101101000", "11101100010", "11100011010", "11101111010", "11001000010", "11110001010", "10100110000",
  "10100001100", "10010110000", "10010000110", "10000101100", "10000100110", "10110010000", "10110000100", "10011010000",
  "10011000010", "10000110100", "10000110010", "11000010010", "11001010000", "11110111010", "11000010100", "10001111010",
  "10100111100", "10010111100", "10010011110", "10111100100", "10011110100", "10011110010", "11110100100", "11110010100",
  "11110010010", "11011011110", "11011110110", "11110110110", "10101111000", "10100011110", "10001011110", "10111101000",
  "10111100010", "11110101000", "11110100010", "10111011110", "10111101110", "11101011110", "11110101110", "11010000100",
  "11010010000", "11010011100", "1100011101011",
];

const START_B = 104;
const STOP = 106;

/** Sanitizes arbitrary text into printable ASCII for Code128B (replaces non-printables with '-'). */
export function toCode128Ascii(value: string, maxLength = 48): string {
  const clean = String(value || "")
    .split("")
    .map((ch) => {
      const c = ch.charCodeAt(0);
      return c >= 32 && c <= 126 ? ch : "-";
    })
    .join("")
    .trim();
  return clean.slice(0, maxLength) || "0";
}

/** Encodes Code 128 value sequence [startB, ...data, checksum, stop]. */
export function code128Values(input: string): number[] {
  const clean = toCode128Ascii(input);
  const codes = Array.from(clean, (ch) => ch.charCodeAt(0) - 32);
  let sum = START_B;
  codes.forEach((v, i) => {
    sum += (i + 1) * v;
  });
  const checksum = sum % 103;
  return [START_B, ...codes, checksum, STOP];
}

/** Binary module string without quiet zones (starts and ends with bar '1'). */
export function code128Bits(input: string): string {
  return code128Values(input)
    .map((v) => CODE128_PATTERNS[v])
    .join("");
}

export interface BarcodeSvgOptions {
  height?: number;
  moduleWidth?: number;
  quietModules?: number;
  showText?: boolean;
  fontSize?: number;
}

/** Renders a compact inline SVG string of bars (consecutive 1s merged into single rects). */
export function code128Svg(input: string, opts: BarcodeSvgOptions = {}): string {
  const bits = code128Bits(input);
  const h = opts.height ?? 42;
  const mw = opts.moduleWidth ?? 1.6;
  const quiet = opts.quietModules ?? 8;
  const fontSize = opts.fontSize ?? 10;
  const label = toCode128Ascii(input);
  const totalWidth = (bits.length + quiet * 2) * mw;
  const totalHeight = h + (opts.showText !== false ? fontSize + 6 : 4);

  const rects: string[] = [];
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === "1") {
      let run = 0;
      while (i + run < bits.length && bits[i + run] === "1") run++;
      const x = ((quiet + i) * mw).toFixed(2);
      const w = (run * mw).toFixed(2);
      rects.push(`<rect x="${x}" y="0" width="${w}" height="${h}" fill="#000"/>`);
      i += run;
    } else {
      i++;
    }
  }

  const text = opts.showText !== false
    ? `<text x="${(totalWidth / 2).toFixed(2)}" y="${h + fontSize + 3}" text-anchor="middle" font-family="monospace" font-size="${fontSize}" fill="#000">${label.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth.toFixed(2)}" height="${totalHeight}" viewBox="0 0 ${totalWidth.toFixed(2)} ${totalHeight}" role="img" aria-label="Barcode ${label}">${rects.join("")}${text}</svg>`;
}
