// Browser-only implementations of hub tools. Import dynamically.
import { PDFDocument, PDFName, StandardFonts, degrees, rgb } from "pdf-lib";
import { getPdfjs, PDFJS_ASSETS } from "@/engine/render";
import { parseRanges } from "@/engine/export";

/** Tesseract runs from self-hosted files and never caches language data in IndexedDB. */
const TESSERACT_LOCAL = {
  workerPath: "/vendor/tesseract/worker.min.js",
  corePath: "/vendor/tesseract/core",
  langPath: "/vendor/tesseract/lang",
  workerBlobURL: false,
  cacheMethod: "none",
  gzip: true,
} as const;

export interface OutFile {
  name: string;
  blob: Blob;
}
type OptKey =
  | "angle"
  | "author"
  | "autocrop"
  | "blankAfter"
  | "bottom"
  | "color"
  | "dpi"
  | "emails"
  | "enhance"
  | "every"
  | "format"
  | "gray"
  | "keep"
  | "keywords"
  | "lang"
  | "left"
  | "level"
  | "margin"
  | "mode"
  | "mono"
  | "noCopy"
  | "noEdit"
  | "noPrint"
  | "numbers"
  | "opacity"
  | "order"
  | "output"
  | "pageBreaks"
  | "pageSize"
  | "pages"
  | "password"
  | "pattern"
  | "pdfa"
  | "position"
  | "quality"
  | "ranges"
  | "reverse"
  | "right"
  | "separate"
  | "size"
  | "start"
  | "strip"
  | "subject"
  | "terms"
  | "text"
  | "title"
  | "to"
  | "top";
export type Opts = Partial<
  Record<OptKey | (string & {}), string | number | boolean | File | null>
> & {
  [K in OptKey]?: string | number | boolean | File | null;
};
export type Progress = (pct: number, label?: string) => void;

// Characters the standard 14 fonts (WinAnsiEncoding) can draw, beyond Latin-1.
const WINANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const LOOKALIKE: Record<string, string> = {
  "\u2212": "-",
  "\u2010": "-",
  "\u2011": "-",
  "\u00AD": "-",
  "\t": "    ",
  "\u2002": " ",
  "\u2003": " ",
  "\u2009": " ",
  "\u202F": " ",
};
/** Make text drawable with a standard font: keep WinAnsi characters, map lookalikes, replace the rest. */
export const winAnsi = (s: string, missing = "?") =>
  Array.from(s, (ch) => {
    if (LOOKALIKE[ch] !== undefined) return LOOKALIKE[ch];
    const c = ch.codePointAt(0)!;
    return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WINANSI_EXTRA.includes(ch)
      ? ch
      : missing;
  }).join("");

const pdfBlob = (b: Uint8Array) => new Blob([b as BlobPart], { type: "application/pdf" });
const base = (n: string) => n.replace(/\.[^.]+$/, "");
const bytesOf = async (f: File | Blob) => new Uint8Array(await f.arrayBuffer());
const load = async (f: File, opts: { ignoreEncryption?: boolean } = {}) =>
  PDFDocument.load(await bytesOf(f), { ignoreEncryption: true, ...opts });
const allIdx = (n: number) => Array.from({ length: n }, (_, i) => i);
const pickPages = (spec: unknown, n: number) =>
  String(spec ?? "").trim() ? [...new Set(parseRanges(String(spec), n).flat())] : allIdx(n);

async function openJs(f: File | Blob, password?: string) {
  const pdfjs = await getPdfjs();
  return pdfjs.getDocument({ data: await bytesOf(f), password, ...PDFJS_ASSETS }).promise;
}
async function renderPage(doc: Awaited<ReturnType<typeof openJs>>, i: number, dpi: number) {
  const page = await doc.getPage(i + 1);
  const vp = page.getViewport({ scale: dpi / 72 });
  const c = document.createElement("canvas");
  c.width = Math.ceil(vp.width);
  c.height = Math.ceil(vp.height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const pt = page.getViewport({ scale: 1 });
  return { canvas: c, width: pt.width, height: pt.height, page };
}
const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, q));

async function subset(src: PDFDocument, idx: number[]) {
  const out = await PDFDocument.create();
  (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
  return out.save();
}

/** Rebuild a PDF from rendered page images. */
async function rasterPdf(
  f: File | Blob,
  dpi: number,
  quality: number,
  mutate?: (ctx: CanvasRenderingContext2D, i: number, scale: number) => Promise<void> | void,
  onP?: Progress,
  gray = false,
) {
  const doc = await openJs(f);
  const out = await PDFDocument.create();
  for (let i = 0; i < doc.numPages; i++) {
    const r = await renderPage(doc, i, dpi);
    const ctx = r.canvas.getContext("2d")!;
    if (mutate) await mutate(ctx, i, dpi / 72);
    if (gray) {
      ctx.globalCompositeOperation = "saturation";
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, r.canvas.width, r.canvas.height);
      ctx.globalCompositeOperation = "source-over";
    }
    const img = await out.embedJpg(await bytesOf(await toBlob(r.canvas, "image/jpeg", quality)));
    out
      .addPage([r.width, r.height])
      .drawImage(img, { x: 0, y: 0, width: r.width, height: r.height });
    onP?.(((i + 1) / doc.numPages) * 100, `Page ${i + 1} of ${doc.numPages}`);
  }
  return out.save();
}

async function pageTexts(f: File | Blob) {
  const doc = await openJs(f);
  const pages: {
    lines: { y: number; items: { x: number; w: number; s: string; h: number }[] }[];
  }[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const tc = await page.getTextContent();
    const rows = new Map<number, { x: number; w: number; s: string; h: number }[]>();
    for (const it of tc.items as Array<{ str?: string; transform?: number[]; width?: number }>) {
      if (!it.str?.trim() || !it.transform) continue;
      const y = Math.round(it.transform[5]! / 3) * 3;
      const h = Math.abs(it.transform[3] ?? 10);
      (rows.get(y) ?? rows.set(y, []).get(y)!).push({
        x: it.transform[4]!,
        w: it.width ?? 0,
        s: it.str,
        h,
      });
    }
    const lines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([y, items]) => ({ y, items: items.sort((a, b) => a.x - b.x) }));
    pages.push({ lines });
  }
  return pages;
}
const lineText = (l: { items: { x: number; w: number; s: string }[] }) =>
  l.items.reduce((acc, it, k) => {
    const prev = l.items[k - 1];
    return acc + (prev && it.x - (prev.x + prev.w) > 2 && !acc.endsWith(" ") ? " " : "") + it.s;
  }, "");

// Plain text → PDF pages (WinAnsi safe).
async function textToPdf(
  blocks: { text: string; size: number; bold?: boolean; mono?: boolean; gap?: number }[],
) {
  const out = await PDFDocument.create();
  const fonts = {
    reg: await out.embedFont(StandardFonts.Helvetica),
    bold: await out.embedFont(StandardFonts.HelveticaBold),
    mono: await out.embedFont(StandardFonts.Courier),
  };
  const W = 595,
    H = 842,
    M = 56;
  let page = out.addPage([W, H]);
  let y = H - M;
  const safe = (s: string) => winAnsi(s);
  for (const b of blocks) {
    const font = b.mono ? fonts.mono : b.bold ? fonts.bold : fonts.reg;
    const words = safe(b.text).split(/(\s+)/);
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      if (w === "\n") {
        lines.push(cur);
        cur = "";
        continue;
      }
      const t = cur + w;
      if (font.widthOfTextAtSize(t, b.size) > W - 2 * M && cur) {
        lines.push(cur);
        cur = w.trimStart();
      } else cur = t;
    }
    lines.push(cur);
    for (const l of lines) {
      if (y < M + b.size) {
        page = out.addPage([W, H]);
        y = H - M;
      }
      y -= b.size * 1.35;
      page.drawText(l, { x: M, y, size: b.size, font, color: rgb(0.1, 0.1, 0.12) });
    }
    y -= b.gap ?? b.size * 0.6;
  }
  return out.save();
}

async function imagesToPdf(
  files: File[],
  o: Opts,
  prep?: (img: HTMLImageElement) => Promise<HTMLCanvasElement>,
  onP?: Progress,
) {
  const out = await PDFDocument.create();
  const mm = 2.8346;
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.src = url;
    await img.decode();
    let c: HTMLCanvasElement;
    if (prep) c = await prep(img);
    else {
      c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d")!.drawImage(img, 0, 0);
    }
    URL.revokeObjectURL(url);
    const emb = await out.embedJpg(await bytesOf(await toBlob(c, "image/jpeg", 0.9)));
    const margin = Number(o.margin ?? 0) * mm;
    const size =
      o.pageSize === "a4"
        ? [595, 842]
        : o.pageSize === "letter"
          ? [612, 792]
          : [c.width * 0.75 + 2 * margin, c.height * 0.75 + 2 * margin];
    let [pw, ph] = size as [number, number];
    if (o.pageSize !== "fit" && o.pageSize && c.width > c.height) [pw, ph] = [ph, pw];
    const s = Math.min((pw - 2 * margin) / c.width, (ph - 2 * margin) / c.height);
    const w = c.width * s,
      h = c.height * s;
    out.addPage([pw, ph]).drawImage(emb, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    onP?.(((i + 1) / files.length) * 100);
  }
  return out.save();
}

// Scan cleanup: auto-crop to the paper (brightest large region) and enhance.
async function scanPrep(img: HTMLImageElement, o: Opts) {
  const max = 2000,
    s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = img.naturalWidth * s;
  c.height = img.naturalHeight * s;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  let src = c;
  if (o.autocrop) {
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 16) sum += (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
    const thr = (sum / (d.length / 16)) * 1.05;
    const rowHit = (y: number) => {
      let n = 0;
      for (let x = 0; x < c.width; x += 4) {
        const k = (y * c.width + x) * 4;
        if ((d[k]! + d[k + 1]! + d[k + 2]!) / 3 > thr) n++;
      }
      return n > c.width / 4 / 3;
    };
    const colHit = (x: number) => {
      let n = 0;
      for (let y = 0; y < c.height; y += 4) {
        const k = (y * c.width + x) * 4;
        if ((d[k]! + d[k + 1]! + d[k + 2]!) / 3 > thr) n++;
      }
      return n > c.height / 4 / 3;
    };
    let t = 0,
      b = c.height - 1,
      l = 0,
      r = c.width - 1;
    while (t < b && !rowHit(t)) t++;
    while (b > t && !rowHit(b)) b--;
    while (l < r && !colHit(l)) l++;
    while (r > l && !colHit(r)) r--;
    if ((r - l) * (b - t) > c.width * c.height * 0.2) {
      const cc = document.createElement("canvas");
      cc.width = r - l;
      cc.height = b - t;
      cc.getContext("2d")!.drawImage(c, l, t, r - l, b - t, 0, 0, r - l, b - t);
      src = cc;
    }
  }
  if (o.enhance !== "none") {
    const x = src.getContext("2d")!;
    const id = x.getImageData(0, 0, src.width, src.height);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = 0.3 * d[i]! + 0.59 * d[i + 1]! + 0.11 * d[i + 2]!;
      if (o.enhance === "bw") {
        const v = g > 150 ? 255 : 0;
        d[i] = d[i + 1] = d[i + 2] = v;
      } else if (o.enhance === "gray") {
        const v = Math.min(255, Math.max(0, (g - 128) * 1.4 + 140));
        d[i] = d[i + 1] = d[i + 2] = v;
      } else
        for (let k = 0; k < 3; k++)
          d[i + k] = Math.min(255, Math.max(0, (d[i + k]! - 128) * 1.3 + 145));
    }
    x.putImageData(id, 0, 0);
  }
  return src;
}

function tiffEncode(rgba: Uint8ClampedArray, w: number, h: number, dpi: number) {
  // Minimal baseline RGB TIFF, uncompressed.
  const n = 11,
    ifdSize = 2 + n * 12 + 4,
    dataOff = 8 + ifdSize + 16 + 6;
  const px = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    px[j++] = rgba[i]!;
    px[j++] = rgba[i + 1]!;
    px[j++] = rgba[i + 2]!;
  }
  const buf = new ArrayBuffer(dataOff + px.length);
  const v = new DataView(buf);
  v.setUint16(0, 0x4949);
  v.setUint16(2, 42, true);
  v.setUint32(4, 8, true);
  const resOff = 8 + ifdSize,
    bpsOff = resOff + 16;
  let p = 8;
  v.setUint16(p, n, true);
  p += 2;
  const tag = (t: number, type: number, count: number, val: number) => {
    v.setUint16(p, t, true);
    v.setUint16(p + 2, type, true);
    v.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) v.setUint16(p + 8, val, true);
    else v.setUint32(p + 8, val, true);
    p += 12;
  };
  tag(256, 4, 1, w);
  tag(257, 4, 1, h);
  tag(258, 3, 3, bpsOff);
  tag(259, 3, 1, 1);
  tag(262, 3, 1, 2);
  tag(273, 4, 1, dataOff);
  tag(277, 3, 1, 3);
  tag(278, 4, 1, h);
  tag(279, 4, 1, px.length);
  tag(282, 5, 1, resOff);
  tag(283, 5, 1, resOff + 8);
  v.setUint32(p, 0, true);
  v.setUint32(resOff, dpi, true);
  v.setUint32(resOff + 4, 1, true);
  v.setUint32(resOff + 8, dpi, true);
  v.setUint32(resOff + 12, 1, true);
  v.setUint16(bpsOff, 8, true);
  v.setUint16(bpsOff + 2, 8, true);
  v.setUint16(bpsOff + 4, 8, true);
  new Uint8Array(buf, dataOff).set(px);
  return new Blob([buf], { type: "image/tiff" });
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function structured(f: File) {
  const pages = await pageTexts(f);
  const sizes = pages.flatMap((p) => p.lines.map((l) => Math.max(...l.items.map((i) => i.h))));
  const body = sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 11;
  return pages.map((p) =>
    p.lines.map((l) => {
      const h = Math.max(...l.items.map((i) => i.h));
      return { text: lineText(l), level: h > body * 1.6 ? 1 : h > body * 1.25 ? 2 : 0 };
    }),
  );
}

function mdBlocks(md: string) {
  const out: { text: string; size: number; bold?: boolean; mono?: boolean; gap?: number }[] = [];
  let code = false;
  for (const raw of md.split(/\r?\n/)) {
    if (raw.startsWith("```")) {
      code = !code;
      continue;
    }
    if (code) {
      out.push({ text: raw || " ", size: 9.5, mono: true, gap: 0 });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)/.exec(raw);
    if (h) {
      out.push({
        text: h[2]!,
        size: [22, 17, 14, 12, 11, 11][h[1]!.length - 1]!,
        bold: true,
        gap: 6,
      });
      continue;
    }
    if (!raw.trim()) continue;
    const t = raw
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/\*(.*?)\*/g, "$1")
      .replace(/`(.*?)`/g, "$1")
      .replace(/\[(.*?)\]\((.*?)\)/g, "$1 ($2)");
    out.push({
      text: /^\s*[-*+]\s+/.test(t)
        ? "•  " + t.replace(/^\s*[-*+]\s+/, "")
        : t.replace(/^>\s?/, "  "),
      size: 11,
    });
  }
  return out;
}

function lcsDiff(a: string[], b: string[]) {
  const n = a.length,
    m = b.length;
  if (n * m > 4e6)
    return [...a.map((s) => ({ t: "-" as const, s })), ...b.map((s) => ({ t: "+" as const, s }))];
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { t: " " | "-" | "+"; s: string }[] = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ t: " ", s: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ t: "-", s: a[i++]! });
    else out.push({ t: "+", s: b[j++]! });
  }
  while (i < n) out.push({ t: "-", s: a[i++]! });
  while (j < m) out.push({ t: "+", s: b[j++]! });
  return out;
}

// ---------- redaction: engine + independent verification ----------
type Rect = { x0: number; y0: number; x1: number; y1: number };
interface TextItem {
  str?: string;
  transform?: number[];
  width?: number;
}

/** Character-level boxes (user space) of pdf.js text items, for horizontal text. */
function itemChars(it: TextItem) {
  if (!it.str || !it.transform) return null;
  const [a, bb, c, d, e, fy] = it.transform as [number, number, number, number, number, number];
  if (Math.abs(bb) > 1e-3 || Math.abs(c) > 1e-3 || !a) return null;
  const h = Math.abs(d) || 10;
  const cw = (it.width ?? 0) / Math.max(1, it.str.length);
  return { x: e, y: fy, h, cw };
}

function textMatches(s: string, terms: string[], patterns: RegExp[]) {
  const out: [number, number][] = [];
  const low = s.toLowerCase();
  for (const t of terms) {
    const n = t.toLowerCase();
    let k = low.indexOf(n);
    while (k >= 0) {
      out.push([k, k + n.length]);
      k = low.indexOf(n, k + 1);
    }
  }
  for (const p of patterns)
    for (const m of s.matchAll(p)) if (m[0]) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/** Areas where pdf.js finds the terms on each page (approximate, per text item). */
async function pdfjsMatches(bytes: Uint8Array, terms: string[], patterns: RegExp[]) {
  const pdfjs = await getPdfjs();
  const doc = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
  const pages: { count: number; rects: Rect[]; pageText: string }[] = [];
  try {
    for (let i = 0; i < doc.numPages; i++) {
      const tc = await (await doc.getPage(i + 1)).getTextContent();
      const items = tc.items as TextItem[];
      const rects: Rect[] = [];
      let count = 0;
      for (const it of items) {
        const g = itemChars(it);
        for (const [s0, s1] of textMatches(it.str ?? "", terms, patterns)) {
          count++;
          if (g)
            rects.push({
              x0: g.x + s0 * g.cw - 1,
              y0: g.y - g.h * 0.3,
              x1: g.x + s1 * g.cw + 1,
              y1: g.y + g.h * 1.0,
            });
        }
      }
      pages.push({ count, rects, pageText: items.map((it) => it.str ?? "").join(" ") });
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

export interface RedactRequest {
  terms?: string[];
  patterns?: RegExp[];
  /** Boxes in PDF user space, by page index. */
  areas?: Map<number, Rect[]>;
  sanitize?: boolean;
}

/**
 * Redact with the content-stream engine, then check the result with pdf.js.
 * Any page where matched text can still be extracted (or text remains inside a
 * redaction box) is replaced by an image of itself with those spots painted.
 */
export async function redactFile(f: File | Blob, req: RedactRequest, onP: Progress = () => {}) {
  const input = await bytesOf(f);
  const terms = req.terms ?? [];
  const patterns = req.patterns ?? [];
  const searching = terms.length > 0 || patterns.length > 0;
  onP(5, "Finding matches");
  const hints = new Map<number, { count: number; rects: Rect[] }>();
  if (searching)
    (await pdfjsMatches(input, terms, patterns)).forEach((p, i) => p.count && hints.set(i, p));
  const { redactPdf } = await import("@/engine/redact");
  const { bytes, report } = await redactPdf(input, {
    terms,
    patterns,
    ...(req.areas ? { areas: req.areas } : {}),
    hints,
    sanitize: !!req.sanitize,
    onProgress: (p, l) => onP(10 + p * 0.7, l),
  });
  const found = report.matches > 0 || hints.size > 0 || (req.areas?.size ?? 0) > 0;

  // Independent check of the output.
  onP(85, "Verifying");
  const leaks = new Map<number, Rect[]>();
  for (const p of report.failedPages)
    leaks.set(p, [...(hints.get(p)?.rects ?? []), ...(req.areas?.get(p) ?? [])]);
  if (searching)
    (await pdfjsMatches(bytes, terms, patterns)).forEach((p, i) => {
      if (p.count || textMatches(p.pageText, terms, patterns).length)
        leaks.set(i, [...(leaks.get(i) ?? []), ...p.rects, ...(hints.get(i)?.rects ?? [])]);
    });
  if (req.areas?.size) {
    const pdfjs = await getPdfjs();
    const doc = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
    try {
      for (const [pi, rects] of req.areas) {
        const tc = await (await doc.getPage(pi + 1)).getTextContent();
        const inside = (tc.items as TextItem[]).some((it) => {
          const g = itemChars(it);
          if (!g || !it.str) return false;
          return [...it.str].some((ch, k) => {
            if (!ch.trim()) return false;
            const cx = g.x + (k + 0.5) * g.cw,
              cy = g.y + g.h * 0.35;
            return rects.some((r) => cx > r.x0 + 0.5 && cx < r.x1 - 0.5 && cy > r.y0 && cy < r.y1);
          });
        });
        if (inside) leaks.set(pi, [...(leaks.get(pi) ?? []), ...rects]);
      }
    } finally {
      await doc.destroy();
    }
  }
  if (!leaks.size) {
    onP(100);
    return { bytes, report, rasterized: [] as number[], found };
  }

  // Fallback: those pages become images (with the leaked spots painted black).
  onP(90, "Securing remaining pages");
  const js = await openJs(new Blob([bytes as BlobPart]));
  const out = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const [pi, rects] of leaks) {
    const r = await renderPage(js, pi, 150);
    const ctx = r.canvas.getContext("2d")!;
    const vp = r.page.getViewport({ scale: 150 / 72 });
    ctx.fillStyle = "#000";
    for (const b of rects) {
      const [x0, y0] = vp.convertToViewportPoint(b.x0, b.y0) as [number, number];
      const [x1, y1] = vp.convertToViewportPoint(b.x1, b.y1) as [number, number];
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    const img = await out.embedJpg(await bytesOf(await toBlob(r.canvas, "image/jpeg", 0.9)));
    const page = out.getPage(pi);
    // The image already shows the page as displayed (crop + rotation), so reset both.
    const { x, y } = page.getCropBox();
    page.setRotation(degrees(0));
    page.setMediaBox(x, y, r.width, r.height);
    page.setCropBox(x, y, r.width, r.height);
    page.node.delete(PDFName.of("Annots"));
    page.node.set(PDFName.of("Resources"), out.context.obj({}));
    page.node.set(PDFName.of("Contents"), out.context.register(out.context.stream("")));
    page.drawImage(img, { x, y, width: r.width, height: r.height });
  }
  await js.destroy();
  const { dropUnreachable } = await import("@/engine/optimize");
  dropUnreachable(out);
  const final = await out.save({ useObjectStreams: true });
  onP(100);
  return { bytes: final, report, rasterized: [...leaks.keys()].sort((p, q) => p - q), found };
}

/** Run a browser tool. `files` is one file (single mode) or all inputs for multi-input tools. */
export async function runTool(
  slug: string,
  files: File[],
  o: Opts,
  onP: Progress = () => {},
): Promise<OutFile[]> {
  const f = files[0]!;
  const nm = base(f.name);
  const one = async (b: Uint8Array, suffix: string) => [
    { name: `${nm}${suffix}.pdf`, blob: pdfBlob(b) },
  ];

  switch (slug) {
    case "merge-pdf": {
      const out = await PDFDocument.create();
      for (let i = 0; i < files.length; i++) {
        const d = await load(files[i]!);
        (await out.copyPages(d, d.getPageIndices())).forEach((p) => out.addPage(p));
        onP(((i + 1) / files.length) * 100);
      }
      return [{ name: "merged.pdf", blob: pdfBlob(await out.save()) }];
    }
    case "split-pdf": {
      const d = await load(f);
      const n = d.getPageCount();
      const groups =
        o.mode === "single"
          ? allIdx(n).map((i) => [i])
          : o.mode === "every"
            ? allIdx(Math.ceil(n / Math.max(1, Number(o.every)))).map((g) =>
                allIdx(n).slice(g * Number(o.every), (g + 1) * Number(o.every)),
              )
            : parseRanges(String(o.ranges), n);
      const res: OutFile[] = [];
      for (const [k, g] of groups.entries()) {
        res.push({ name: `${nm}-part${k + 1}.pdf`, blob: pdfBlob(await subset(d, g)) });
        onP(((k + 1) / groups.length) * 100);
      }
      return res;
    }
    case "rotate-pdf": {
      const d = await load(f);
      for (const i of pickPages(o.pages, d.getPageCount())) {
        const p = d.getPage(i);
        p.setRotation(degrees((p.getRotation().angle + Number(o.angle)) % 360));
      }
      return one(await d.save(), "-rotated");
    }
    case "delete-pages": {
      const d = await load(f);
      const del = new Set(pickPages(o.pages, d.getPageCount()));
      const keep = allIdx(d.getPageCount()).filter((i) => !del.has(i));
      if (!keep.length) throw new Error("That would delete every page.");
      return one(await subset(d, keep), "-trimmed");
    }
    case "reorder-pages":
    case "organize-pdf": {
      const d = await load(f);
      const n = d.getPageCount();
      const spec = String(slug === "organize-pdf" ? o.keep : o.order).trim();
      let order = spec ? parseRanges(spec, n).flat() : allIdx(n);
      if (slug === "reorder-pages")
        order = [...order, ...allIdx(n).filter((i) => !order.includes(i))];
      if (o.reverse) order.reverse();
      const out = await PDFDocument.create();
      const pages = await out.copyPages(d, order);
      const blanks = new Set(
        String(o.blankAfter ?? "")
          .split(",")
          .map((s) => parseInt(s, 10) - 1)
          .filter((x) => x >= 0),
      );
      pages.forEach((p, k) => {
        out.addPage(p);
        if (blanks.has(k)) out.addPage([p.getWidth(), p.getHeight()]);
      });
      return one(await out.save(), "-organized");
    }
    case "rearrange-pdf": {
      const d = await load(f);
      const n = d.getPageCount();
      const half = Math.ceil(n / 2);
      let order: number[];
      if (o.pattern === "reverse") order = allIdx(n).reverse();
      else if (o.pattern === "odd-even")
        order = [...allIdx(n).filter((i) => i % 2 === 0), ...allIdx(n).filter((i) => i % 2 === 1)];
      else {
        order = [];
        for (let i = 0; i < half; i++) {
          order.push(i);
          const b = o.pattern === "interleave-rev" ? n - 1 - i : half + i;
          if (b >= half && b < n) order.push(b);
        }
      }
      return one(await subset(d, order), "-rearranged");
    }
    case "extract-pages": {
      const d = await load(f);
      const idx = pickPages(o.pages, d.getPageCount());
      if (o.separate)
        return Promise.all(
          idx.map(async (i) => ({
            name: `${nm}-p${i + 1}.pdf`,
            blob: pdfBlob(await subset(d, [i])),
          })),
        );
      return one(await subset(d, idx), "-extract");
    }
    case "compress-pdf": {
      if (o.level === "max") {
        // Pages become images: smallest result, but text is no longer selectable.
        const b = await rasterPdf(f, 96, 0.6, undefined, onP, !!o.gray);
        if (b.byteLength >= f.size) return [{ name: `${nm}-compressed.pdf`, blob: f }];
        return one(b, "-compressed");
      }
      const presets: Record<string, [number, number]> = {
        low: [200, 0.85],
        medium: [150, 0.72],
        high: [100, 0.55],
      };
      const [dpi, quality] = presets[String(o.level)] ?? [Number(o.dpi) || 150, 0.72];
      const { optimizePdf } = await import("@/engine/optimize");
      const { bytes } = await optimizePdf(await bytesOf(f), {
        dpi,
        quality,
        gray: !!o.gray,
        onProgress: onP,
      });
      if (bytes.byteLength >= f.size) return [{ name: `${nm}-compressed.pdf`, blob: f }];
      return one(bytes, "-compressed");
    }
    case "repair-pdf": {
      try {
        const d = await PDFDocument.load(await bytesOf(f), {
          ignoreEncryption: true,
          throwOnInvalidObject: false,
        });
        return one(await d.save({ useObjectStreams: true }), "-repaired");
      } catch {
        return one(await rasterPdf(f, 150, 0.85, undefined, onP), "-repaired");
      }
    }
    case "flatten-pdf": {
      const d = await load(f);
      try {
        d.getForm().flatten();
      } catch {
        /* no form */
      }
      return one(await d.save(), "-flattened");
    }
    case "watermark-pdf": {
      const d = await load(f);
      const font = await d.embedFont(StandardFonts.HelveticaBold);
      const color =
        o.color === "gray"
          ? rgb(0.45, 0.45, 0.45)
          : o.color === "blue"
            ? rgb(0.1, 0.3, 0.85)
            : rgb(0.85, 0.1, 0.1);
      const text = String(o.text || "CONFIDENTIAL");
      const size = Number(o.size);
      for (const i of pickPages(o.pages, d.getPageCount())) {
        const p = d.getPage(i);
        const { width, height } = p.getSize();
        const tw = font.widthOfTextAtSize(text, size);
        const a = (Number(o.angle) * Math.PI) / 180;
        p.drawText(text, {
          x: width / 2 - (tw / 2) * Math.cos(a) + (size / 3) * Math.sin(a),
          y: height / 2 - (tw / 2) * Math.sin(a) - (size / 3) * Math.cos(a),
          size,
          font,
          color,
          opacity: Number(o.opacity) / 100,
          rotate: degrees(Number(o.angle)),
        });
      }
      return one(await d.save(), "-watermarked");
    }
    case "add-page-numbers": {
      const d = await load(f);
      const font = await d.embedFont(StandardFonts.Helvetica);
      const n = d.getPageCount();
      const size = Number(o.size);
      d.getPages().forEach((p, i) => {
        const num = Number(o.start) + i;
        const t =
          o.format === "page-n"
            ? `Page ${num}`
            : o.format === "n-of"
              ? `${num} of ${n + Number(o.start) - 1}`
              : `${num}`;
        const { width, height } = p.getSize();
        const tw = font.widthOfTextAtSize(t, size);
        const pos = String(o.position);
        const x = pos.endsWith("left")
          ? 36
          : pos.endsWith("right")
            ? width - 36 - tw
            : (width - tw) / 2;
        const y = pos.startsWith("top") ? height - 30 : 22;
        p.drawText(t, { x, y, size, font, color: rgb(0.2, 0.2, 0.2) });
      });
      return one(await d.save(), "-numbered");
    }
    case "crop-pdf": {
      const d = await load(f);
      const mm = 2.8346;
      for (const i of pickPages(o.pages, d.getPageCount())) {
        const p = d.getPage(i);
        const b = p.getMediaBox();
        const l = Number(o.left) * mm,
          r = Number(o.right) * mm,
          t = Number(o.top) * mm,
          bt = Number(o.bottom) * mm;
        if (b.width - l - r < 20 || b.height - t - bt < 20)
          throw new Error("Margins are larger than the page.");
        p.setCropBox(b.x + l, b.y + bt, b.width - l - r, b.height - t - bt);
      }
      return one(await d.save(), "-cropped");
    }
    case "edit-metadata": {
      const d = await PDFDocument.load(await bytesOf(f), {
        ignoreEncryption: true,
        updateMetadata: false,
      });
      if (o.strip) {
        d.setCreator("");
        d.setProducer("");
        d.setTitle("");
        d.setAuthor("");
        d.setSubject("");
        d.setKeywords([]);
      }
      if (o.title) d.setTitle(String(o.title));
      if (o.author) d.setAuthor(String(o.author));
      if (o.subject) d.setSubject(String(o.subject));
      if (o.keywords)
        d.setKeywords(
          String(o.keywords)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
      d.setModificationDate(new Date());
      return one(await d.save(), "");
    }
    case "protect-pdf": {
      if (!String(o.password)) throw new Error("Enter a password.");
      const C = await import("@cantoo/pdf-lib");
      const d = await C.PDFDocument.load(await bytesOf(f), { ignoreEncryption: true });
      d.encrypt({
        userPassword: String(o.password),
        ownerPassword: String(o.password) + "-owner-" + Math.random().toString(36).slice(2),
        permissions: {
          printing: o.noPrint ? false : "highResolution",
          copying: !o.noCopy,
          modifying: !o.noEdit,
          annotating: !o.noEdit,
          fillingForms: true,
          contentAccessibility: true,
          documentAssembly: !o.noEdit,
        },
      });
      return one(await d.save(), "-protected");
    }
    case "unlock-pdf": {
      const C = await import("@cantoo/pdf-lib");
      let d;
      try {
        d = await C.PDFDocument.load(await bytesOf(f), {
          password: String(o.password || ""),
          ignoreEncryption: false,
        } as never);
      } catch {
        throw new Error("Wrong password, or this file uses an encryption we can't remove.");
      }
      return one(await d.save(), "-unlocked");
    }
    case "digital-signature": {
      const cert = o["cert"];
      if (!(cert instanceof File)) throw new Error("Choose your certificate file (.p12 or .pfx).");
      const { readP12, signPdf } = await import("@/engine/sign");
      onP(20, "Reading certificate");
      const cred = readP12(await bytesOf(cert), String(o.password ?? ""));
      onP(50, `Signing as ${cred.name}`);
      const signed = await signPdf(await bytesOf(f), cred, {
        visible: !!o["visible"],
        page: o["page"] === "first" ? "first" : "last",
        position: String(o.position || "bottom-right") as "bottom-right",
        reason: String(o["reason"] ?? "").trim(),
        location: String(o["location"] ?? "").trim(),
      });
      onP(100);
      return one(signed, "-signed");
    }
    case "verify-signatures": {
      const { verifyPdfSignatures } = await import("@/engine/sign");
      const checks = await verifyPdfSignatures(await bytesOf(f));
      if (!checks.length) throw new Error("This PDF has no digital signatures.");
      const last = checks.length;
      const rows = checks
        .map((c) => {
          const ok = c.intact && c.signatureValid;
          const later = ok && !c.coversWholeFile && c.field !== last;
          const status = !ok
            ? `<b class="bad">✗ ${esc(c.problem ?? "Invalid")}</b>`
            : later
              ? '<b class="ok">✓ Valid</b> — later changes were added after it (for example another signature)'
              : !c.coversWholeFile
                ? '<b class="warn">⚠ Valid, but the file was changed after signing</b>'
                : '<b class="ok">✓ Valid — the document has not been changed since signing</b>';
          return `<section><h2>Signature ${c.field}: ${esc(c.signer)}</h2><p>${status}</p><table>
<tr><th>Signed</th><td>${esc(c.signedAt ?? "—")}</td></tr>
<tr><th>Reason</th><td>${esc(c.reason ?? "—")}</td></tr>
<tr><th>Format</th><td>${esc(c.subFilter || "—")}</td></tr>
<tr><th>Certificate</th><td>${esc(c.certificate.subject)} — issued by ${esc(c.certificate.issuer)}${c.certificate.selfSigned ? " (self-signed)" : ""}<br>valid ${esc(c.certificate.validFrom)} to ${esc(c.certificate.validTo)}</td></tr>
</table></section>`;
        })
        .join("");
      const html = `<!doctype html><meta charset="utf-8"><title>Signature report</title><style>body{font:14px/1.5 system-ui;max-width:820px;margin:40px auto;padding:0 20px;color:#1a1a1a}section{border:1px solid #e5e5e5;border-radius:12px;padding:16px 20px;margin:16px 0}h2{font-size:16px;margin:0 0 8px}th{text-align:left;color:#666;font-weight:500;padding:4px 16px 4px 0;vertical-align:top}.ok{color:#15803d}.bad{color:#b91c1c}.warn{color:#b45309}.note{color:#666;font-size:12px}</style><h1>Signature report</h1><p><b>${esc(f.name)}</b> · ${checks.length} signature${checks.length > 1 ? "s" : ""}</p>${rows}<p class="note">Checked in your browser: integrity of the signed bytes and the cryptographic signature. Trust in the certificate authority and revocation status were not checked, because that requires contacting outside servers.</p>`;
      return [
        { name: `${nm}-signature-report.html`, blob: new Blob([html], { type: "text/html" }) },
      ];
    }
    case "redact-pdf": {
      const terms = String(o.terms ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const patterns: RegExp[] = [];
      if (o["regex"]) {
        try {
          patterns.push(new RegExp(String(o["regex"]), "gi"));
        } catch {
          throw new Error("Invalid regular expression");
        }
      }
      if (o.emails) patterns.push(/[\w.+-]+@[\w-]+\.[\w.]+/g);
      if (o.numbers) patterns.push(/\d[\d -]{6,}\d/g);
      if (!terms.length && !patterns.length) throw new Error("Add at least one word to redact.");
      const r = await redactFile(f, { terms, patterns, sanitize: !!o["sanitize"] }, onP);
      if (!r.found) throw new Error("No matching text found to redact.");
      return one(r.bytes, "-redacted");
    }
    case "ocr-pdf": {
      const T = await import("tesseract.js");
      let currentPage = 0;
      let pageCount = 1;
      const worker = await T.createWorker(String(o.lang || "eng"), 1, {
        ...TESSERACT_LOCAL,
        logger: (m) => {
          if (m.status === "recognizing text")
            onP(((currentPage + m.progress) / pageCount) * 100, `Reading page ${currentPage + 1}`);
        },
      });
      const doc = await openJs(f);
      const out = await PDFDocument.create();
      const font = await out.embedFont(StandardFonts.Helvetica);
      pageCount = doc.numPages;
      let txt = "";
      try {
        for (let i = 0; i < doc.numPages; i++) {
          currentPage = i;
          onP((i / doc.numPages) * 100, `Reading page ${i + 1} of ${doc.numPages}`);
          const r = await renderPage(doc, i, 200);
          const res = await worker.recognize(r.canvas, {}, { blocks: true, text: true });
          txt += (i ? "\n\n" : "") + res.data.text;
          if (o.output === "txt") continue;
          const img = await out.embedJpg(await bytesOf(await toBlob(r.canvas, "image/jpeg", 0.8)));
          const pg = out.addPage([r.width, r.height]);
          pg.drawImage(img, { x: 0, y: 0, width: r.width, height: r.height });
          const k = 72 / 200;
          for (const bl of res.data.blocks ?? [])
            for (const pa of bl.paragraphs)
              for (const ln of pa.lines)
                for (const w of ln.words) {
                  const s = winAnsi(w.text, "");
                  if (!s) continue;
                  const hh = (w.bbox.y1 - w.bbox.y0) * k;
                  const ww = (w.bbox.x1 - w.bbox.x0) * k;
                  const size = Math.max(2, hh * 0.9);
                  const tw = font.widthOfTextAtSize(s, size);
                  pg.drawText(s, {
                    x: w.bbox.x0 * k,
                    y: r.height - w.bbox.y1 * k + hh * 0.15,
                    size: size * Math.min(1.5, ww / Math.max(1, tw)),
                    font,
                    opacity: 0,
                  });
                }
        }
      } finally {
        await worker.terminate();
      }
      onP(100);
      if (o.output === "txt")
        return [{ name: `${nm}.txt`, blob: new Blob([txt], { type: "text/plain" }) }];
      return one(await out.save(), "-ocr");
    }
    case "compare-pdf": {
      if (files.length < 2) throw new Error("Add two PDFs to compare.");
      const [A, B] = await Promise.all([pageTexts(files[0]!), pageTexts(files[1]!)]);
      const flat = (p: typeof A) =>
        p.flatMap((pg, i) => pg.lines.map((l) => `${lineText(l)}`).concat([`— page ${i + 1} —`]));
      const diff = lcsDiff(flat(A), flat(B));
      const added = diff.filter((d) => d.t === "+").length,
        removed = diff.filter((d) => d.t === "-").length;
      const html = `<!doctype html><meta charset="utf-8"><title>Comparison</title><style>body{font:14px system-ui;max-width:900px;margin:40px auto;padding:0 20px;color:#1a1a1a}.l{padding:2px 8px;white-space:pre-wrap;border-radius:4px}.a{background:#dcfce7}.r{background:#fee2e2;text-decoration:line-through}.p{color:#888;font-size:12px;margin-top:12px}</style><h1>Comparison report</h1><p><b>${esc(files[0]!.name)}</b> → <b>${esc(files[1]!.name)}</b></p><p>${added} lines added · ${removed} lines removed</p>${diff.map((d) => (d.s.startsWith("— page") ? `<div class="p">${esc(d.s)}</div>` : `<div class="l ${d.t === "+" ? "a" : d.t === "-" ? "r" : ""}">${d.t === " " ? "" : d.t + " "}${esc(d.s)}</div>`)).join("")}`;
      return [{ name: "comparison-report.html", blob: new Blob([html], { type: "text/html" }) }];
    }
    case "scan-to-pdf":
      return [
        {
          name: "scan.pdf",
          blob: pdfBlob(
            await imagesToPdf(
              files,
              { pageSize: "fit", margin: 0 },
              (img) => scanPrep(img, o),
              onP,
            ),
          ),
        },
      ];
    case "jpg-to-pdf":
    case "png-to-pdf":
    case "images-to-pdf":
      return [
        {
          name: files.length > 1 ? "images.pdf" : `${nm}.pdf`,
          blob: pdfBlob(await imagesToPdf(files, o, undefined, onP)),
        },
      ];
    case "pdf-to-jpg":
    case "pdf-to-png":
    case "pdf-to-tiff": {
      const doc = await openJs(f);
      const idx = pickPages(o.pages, doc.numPages);
      const res: OutFile[] = [];
      const ext = slug === "pdf-to-jpg" ? "jpg" : slug === "pdf-to-png" ? "png" : "tiff";
      for (const [k, i] of idx.entries()) {
        const r = await renderPage(doc, i, Number(o.dpi));
        const blob =
          ext === "jpg"
            ? await toBlob(r.canvas, "image/jpeg", Number(o.quality) / 100)
            : ext === "png"
              ? await toBlob(r.canvas, "image/png")
              : tiffEncode(
                  r.canvas.getContext("2d")!.getImageData(0, 0, r.canvas.width, r.canvas.height)
                    .data,
                  r.canvas.width,
                  r.canvas.height,
                  Number(o.dpi),
                );
        res.push({ name: `${nm}-p${i + 1}.${ext}`, blob });
        onP(((k + 1) / idx.length) * 100);
      }
      return res;
    }
    case "pdf-to-txt": {
      const pages = await pageTexts(f);
      const txt = pages
        .map(
          (p, i) =>
            (o.pageBreaks ? `--- Page ${i + 1} ---\n` : "") + p.lines.map(lineText).join("\n"),
        )
        .join("\n\n");
      return [{ name: `${nm}.txt`, blob: new Blob([txt], { type: "text/plain" }) }];
    }
    case "pdf-to-markdown": {
      const s = await structured(f);
      const md = s
        .map((p) => p.map((l) => (l.level ? "#".repeat(l.level) + " " : "") + l.text).join("\n\n"))
        .join("\n\n---\n\n");
      return [{ name: `${nm}.md`, blob: new Blob([md], { type: "text/markdown" }) }];
    }
    case "pdf-to-html": {
      const s = await structured(f);
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(nm)}</title><style>body{font:16px/1.6 Georgia,serif;max-width:760px;margin:40px auto;padding:0 20px;color:#222}section{border-bottom:1px solid #eee;padding-bottom:24px;margin-bottom:24px}</style></head><body>${s.map((p) => `<section>${p.map((l) => (l.level ? `<h${l.level}>${esc(l.text)}</h${l.level}>` : `<p>${esc(l.text)}</p>`)).join("")}</section>`).join("")}</body></html>`;
      return [{ name: `${nm}.html`, blob: new Blob([html], { type: "text/html" }) }];
    }
    case "pdf-to-epub": {
      const { zipSync, strToU8 } = await import("fflate");
      const s = await structured(f);
      const title = String(o.title || nm),
        author = String(o.author || "Unknown");
      const chapters = s.map(
        (p, i) =>
          `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page ${i + 1}</title></head><body>${p.map((l) => (l.level ? `<h${l.level}>${esc(l.text)}</h${l.level}>` : `<p>${esc(l.text)}</p>`)).join("")}</body></html>`,
      );
      const id = `urn:uuid:${crypto.randomUUID()}`;
      const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
        mimetype: [strToU8("application/epub+zip"), { level: 0 }],
        "META-INF/container.xml": strToU8(
          `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
        ),
        "OEBPS/content.opf": strToU8(
          `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${id}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:creator>${esc(author)}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join("")}</spine></package>`,
        ),
        "OEBPS/nav.xhtml": strToU8(
          `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${chapters.map((_, i) => `<li><a href="c${i}.xhtml">Page ${i + 1}</a></li>`).join("")}</ol></nav></body></html>`,
        ),
      };
      chapters.forEach((c, i) => {
        files[`OEBPS/c${i}.xhtml`] = strToU8(c);
      });
      return [
        {
          name: `${nm}.epub`,
          blob: new Blob([zipSync(files) as BlobPart], { type: "application/epub+zip" }),
        },
      ];
    }
    case "pdf-to-csv": {
      const pages = await pageTexts(f);
      const idx = new Set(pickPages(o.pages, pages.length));
      const rows: string[][] = [];
      pages.forEach((p, i) => {
        if (!idx.has(i)) return;
        for (const l of p.lines) {
          const cells: string[] = [];
          let cur = "";
          let prevEnd = -1e9;
          for (const it of l.items) {
            if (cur && it.x - prevEnd > it.h * 1.2) {
              cells.push(cur.trim());
              cur = "";
            }
            cur += (cur && it.x - prevEnd > 1 ? " " : "") + it.s;
            prevEnd = it.x + it.w;
          }
          if (cur) cells.push(cur.trim());
          if (cells.length > 1) rows.push(cells);
        }
      });
      if (!rows.length) throw new Error("No tables were detected in this PDF.");
      const csv = rows
        .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
        .join("\n");
      return [{ name: `${nm}.csv`, blob: new Blob([csv], { type: "text/csv" }) }];
    }
    case "txt-to-pdf": {
      const t = await f.text();
      return one(
        await textToPdf(
          t
            .split(/\r?\n/)
            .map((l) => ({ text: l || " ", size: Number(o.size), mono: !!o.mono, gap: 0 })),
        ),
        "",
      );
    }
    case "markdown-to-pdf":
      return one(await textToPdf(mdBlocks(await f.text())), "");
    case "csv-to-pdf": {
      const rows = (await f.text())
        .split(/\r?\n/)
        .filter(Boolean)
        .map((r) =>
          r
            .match(/("([^"]|"")*"|[^,]*)(,|$)/g)!
            .map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'))
            .filter((_, i, a) => i < a.length - 1 || _ !== ""),
        );
      const out = await PDFDocument.create();
      const font = await out.embedFont(StandardFonts.Helvetica);
      const bold = await out.embedFont(StandardFonts.HelveticaBold);
      const cols = Math.max(...rows.map((r) => r.length));
      const W = cols > 6 ? 842 : 595,
        H = cols > 6 ? 595 : 842,
        M = 36,
        cw = (W - 2 * M) / cols,
        rh = 16;
      let page = out.addPage([W, H]);
      let y = H - M;
      const safe = (s: string, w: number, fnt: typeof font) => {
        s = winAnsi(s);
        while (s && fnt.widthOfTextAtSize(s, 8.5) > w - 6) s = s.slice(0, -1);
        return s;
      };
      rows.forEach((r, ri) => {
        if (y < M + rh) {
          page = out.addPage([W, H]);
          y = H - M;
        }
        y -= rh;
        if (ri % 2 === 0)
          page.drawRectangle({
            x: M,
            y: y - 4,
            width: W - 2 * M,
            height: rh,
            color: ri === 0 ? rgb(0.9, 0.92, 0.96) : rgb(0.97, 0.97, 0.98),
          });
        r.forEach((c, ci) =>
          page.drawText(safe(c, cw, ri ? font : bold), {
            x: M + ci * cw + 3,
            y,
            size: 8.5,
            font: ri ? font : bold,
          }),
        );
      });
      return one(await out.save(), "");
    }
  }
  throw new Error("This tool isn't available in the browser.");
}

export async function zipOutputs(files: OutFile[], name: string): Promise<OutFile> {
  const { zipSync } = await import("fflate");
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) {
    let n = f.name,
      k = 1;
    while (entries[n]) n = f.name.replace(/(\.[^.]+)$/, `-${++k}$1`);
    entries[n] = await bytesOf(f.blob);
  }
  return { name, blob: new Blob([zipSync(entries) as BlobPart], { type: "application/zip" }) };
}
