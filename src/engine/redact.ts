// True redaction: removes the text, image pixels and annotations under each
// redaction area, keeps everything else on the page as real, selectable text,
// then draws opaque boxes. Works on the content streams directly:
//
//  1. Interpret every page (and the form XObjects it draws) tracking the full
//     text state, so every glyph has an exact box and Unicode text.
//  2. Find matches for search terms in the reconstructed page text, plus any
//     glyph that overlaps a given area (manual boxes, fallback hints).
//  3. Rewrite only the affected text operators: removed glyphs become TJ
//     spacing, so the remaining text doesn't move.
//  4. Black out image pixels under the boxes (or drop images we can't decode),
//     drop inline images and annotations under the boxes, scrub matching text
//     from bookmarks, form values, metadata and other strings.
//  5. Delete objects that are no longer referenced, so the original content is
//     not left in the file.
//
// The caller verifies the result with an independent text extractor and falls
// back to rasterizing any page that still matches.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from "pdf-lib";
import { unzlibSync, zlibSync } from "fflate";
import { parseContent, rebuild, writeOperand, type Op, type Operand } from "./content";
import { fontModel, type FontModel } from "./fonts";
import { dropUnreachable, unPredict } from "./optimize";

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
type M = [number, number, number, number, number, number];

export interface RedactOptions {
  /** Case-insensitive words / phrases. */
  terms?: string[];
  /** Regular expressions (must have the g flag). */
  patterns?: RegExp[];
  /** Areas to redact, by page index, in PDF user space. */
  areas?: Map<number, Rect[]>;
  /**
   * Approximate match areas from another text extractor, by page. Used only on
   * pages where our own matching found fewer hits (fonts without Unicode maps).
   */
  hints?: Map<number, { count: number; rects: Rect[] }>;
  /** Remove metadata, attachments, scripts, thumbnails. */
  sanitize?: boolean;
  onProgress?: (pct: number, label?: string) => void;
}

export interface RedactReport {
  matches: number;
  glyphsRemoved: number;
  imagesRedacted: number;
  imagesRemoved: number;
  inlineImagesRemoved: number;
  annotationsRemoved: number;
  stringsScrubbed: number;
  pages: number[];
  /** Pages whose content couldn't be parsed (caller should rasterize them). */
  failedPages: number[];
}

// ---------- geometry ----------
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m: M, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
const invert = (m: M): M | null => {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
};
const boxOf = (m: M, x0: number, y0: number, x1: number, y1: number): Rect => {
  const pts = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)];
  return {
    x0: Math.min(...pts.map((p) => p[0])),
    y0: Math.min(...pts.map((p) => p[1])),
    x1: Math.max(...pts.map((p) => p[0])),
    y1: Math.max(...pts.map((p) => p[1])),
  };
};
const area = (r: Rect) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);
const inter = (a: Rect, b: Rect): Rect => ({
  x0: Math.max(a.x0, b.x0),
  y0: Math.max(a.y0, b.y0),
  x1: Math.min(a.x1, b.x1),
  y1: Math.min(a.y1, b.y1),
});
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const union = (a: Rect, b: Rect): Rect => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});
const pad = (r: Rect, p: number): Rect => ({
  x0: r.x0 - p,
  y0: r.y0 - p,
  x1: r.x1 + p,
  y1: r.y1 + p,
});

// ---------- interpretation ----------
interface ShowItem {
  bytes?: Uint8Array;
  adjust?: number;
  codes?: { code: number; len: number; glyph: number }[];
}
interface ShowOp {
  font: FontModel;
  size: number;
  tc: number;
  tw: number;
  items: ShowItem[];
}
interface Glyph {
  stream: StreamCtx;
  op: number;
  text: string;
  box: Rect;
  origin: [number, number];
  end: [number, number];
  em: number;
  removed: boolean;
}
interface Placement {
  stream: StreamCtx;
  op: number;
  name: string;
  ctm: M;
  box: Rect;
}
interface StreamCtx {
  kind: "page" | "form";
  ref: PDFRef | undefined;
  stream: PDFStream | undefined;
  data: Uint8Array;
  ops: Op[];
  resources: PDFDict | undefined;
  shows: Map<number, ShowOp>;
  /** Children drawn with Do, by resource name. */
  forms: Map<string, StreamCtx>;
  images: Map<string, PDFRef | undefined>;
  replace: Map<number, string>;
  /** Image resource name -> replacement ref (redacted copy). */
  newImages: Map<string, PDFRef>;
  dropImageOps: Set<number>;
}

function decodeStream(s: PDFStream): Uint8Array | null {
  try {
    return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
  } catch {
    return null;
  }
}

const numArg = (o: Operand | undefined) => (o && o.t === "num" ? o.v : 0);

class Interpreter {
  glyphs: Glyph[] = [];
  images: Placement[] = [];
  inline: Placement[] = [];
  fonts = new Map<string, FontModel>();
  failed = false;
  constructor(private doc: PDFDocument) {}

  font(resources: PDFDict | undefined, name: string): FontModel {
    const fd = resources ? this.doc.context.lookup(resources.get(PDFName.of("Font"))) : undefined;
    const raw = fd instanceof PDFDict ? fd.get(PDFName.of(name)) : undefined;
    const key = raw instanceof PDFRef ? raw.toString() : `${name}@${Math.random()}`;
    let m = this.fonts.get(key);
    if (!m) {
      m = fontModel(this.doc.context, raw);
      this.fonts.set(key, m);
    }
    return m;
  }

  run(ctx: StreamCtx, ctm0: M, depth = 0) {
    if (depth > 12) return;
    const c = this.doc.context;
    type GS = {
      ctm: M;
      tc: number;
      tw: number;
      th: number;
      tl: number;
      ts: number;
      font: FontModel | null;
      size: number;
    };
    let gs: GS = { ctm: ctm0, tc: 0, tw: 0, th: 1, tl: 0, ts: 0, font: null, size: 0 };
    const stack: GS[] = [];
    let tm: M = I,
      tlm: M = I;

    const show = (opIndex: number, items: ShowItem[]) => {
      const font = gs.font ?? fontModel(c, undefined);
      const rec: ShowOp = { font, size: gs.size, tc: gs.tc, tw: gs.tw, items };
      for (const it of items) {
        if (it.adjust !== undefined) {
          tm = mul([1, 0, 0, 1, (-it.adjust / 1000) * gs.size * gs.th, 0], tm);
          continue;
        }
        const codes = font.split(it.bytes!);
        it.codes = [];
        for (const { code, len } of codes) {
          const w =
            font.opaque && codes.length === 1
              ? Math.max(0.5, (it.bytes!.length / Math.max(1, len)) * 0.5)
              : font.width(code);
          const trm = mul([gs.size * gs.th, 0, 0, gs.size, 0, gs.ts], mul(tm, gs.ctm));
          const box = boxOf(trm, 0, font.descent, w, font.ascent);
          const origin = apply(trm, 0, 0);
          const end = apply(trm, w, 0);
          const em = Math.hypot(trm[2], trm[3]) || 1;
          this.glyphs.push({
            stream: ctx,
            op: opIndex,
            text: font.opaque ? "�" : font.text(code),
            box,
            origin,
            end,
            em,
            removed: false,
          });
          it.codes.push({ code, len, glyph: this.glyphs.length - 1 });
          const tx = (w * gs.size + gs.tc + (font.isSpace(code, len) ? gs.tw : 0)) * gs.th;
          tm = mul([1, 0, 0, 1, tx, 0], tm);
        }
      }
      ctx.shows.set(opIndex, rec);
    };
    const nextLine = () => {
      tlm = mul([1, 0, 0, 1, 0, -gs.tl], tlm);
      tm = tlm;
    };

    ctx.ops.forEach((o, i) => {
      const a = o.args;
      switch (o.op) {
        case "q":
          stack.push({ ...gs });
          break;
        case "Q":
          gs = stack.pop() ?? gs;
          break;
        case "cm":
          gs.ctm = mul(
            [numArg(a[0]), numArg(a[1]), numArg(a[2]), numArg(a[3]), numArg(a[4]), numArg(a[5])],
            gs.ctm,
          );
          break;
        case "BT":
          tm = tlm = I;
          break;
        case "Tc":
          gs.tc = numArg(a[0]);
          break;
        case "Tw":
          gs.tw = numArg(a[0]);
          break;
        case "Tz":
          gs.th = numArg(a[0]) / 100;
          break;
        case "TL":
          gs.tl = numArg(a[0]);
          break;
        case "Ts":
          gs.ts = numArg(a[0]);
          break;
        case "Tf":
          gs.font = a[0]?.t === "name" ? this.font(ctx.resources, a[0].v) : null;
          gs.size = numArg(a[1]);
          break;
        case "Td":
          tlm = mul([1, 0, 0, 1, numArg(a[0]), numArg(a[1])], tlm);
          tm = tlm;
          break;
        case "TD":
          gs.tl = -numArg(a[1]);
          tlm = mul([1, 0, 0, 1, numArg(a[0]), numArg(a[1])], tlm);
          tm = tlm;
          break;
        case "Tm":
          tlm = tm = [
            numArg(a[0]),
            numArg(a[1]),
            numArg(a[2]),
            numArg(a[3]),
            numArg(a[4]),
            numArg(a[5]),
          ];
          break;
        case "T*":
          nextLine();
          break;
        case "Tj":
          if (a[0]?.t === "str") show(i, [{ bytes: a[0].v }]);
          break;
        case "'":
          nextLine();
          if (a[0]?.t === "str") show(i, [{ bytes: a[0].v }]);
          break;
        case '"':
          gs.tw = numArg(a[0]);
          gs.tc = numArg(a[1]);
          nextLine();
          if (a[2]?.t === "str") show(i, [{ bytes: a[2].v }]);
          break;
        case "TJ":
          if (a[0]?.t === "arr")
            show(
              i,
              a[0].v.map((x): ShowItem =>
                x.t === "str" ? { bytes: x.v } : { adjust: x.t === "num" ? x.v : 0 },
              ),
            );
          break;
        case "BI":
          this.inline.push({
            stream: ctx,
            op: i,
            name: "",
            ctm: gs.ctm,
            box: boxOf(gs.ctm, 0, 0, 1, 1),
          });
          break;
        case "Do": {
          if (a[0]?.t !== "name") break;
          const name = a[0].v;
          const xd = ctx.resources ? c.lookup(ctx.resources.get(PDFName.of("XObject"))) : undefined;
          const raw = xd instanceof PDFDict ? xd.get(PDFName.of(name)) : undefined;
          const x = raw ? c.lookup(raw) : undefined;
          if (!(x instanceof PDFStream)) break;
          const sub = x.dict.get(PDFName.of("Subtype"));
          if (sub === PDFName.of("Image")) {
            ctx.images.set(name, raw instanceof PDFRef ? raw : undefined);
            this.images.push({
              stream: ctx,
              op: i,
              name,
              ctm: gs.ctm,
              box: boxOf(gs.ctm, 0, 0, 1, 1),
            });
          } else if (sub === PDFName.of("Form")) {
            let child = ctx.forms.get(name);
            if (!child) {
              const data = decodeStream(x);
              if (!data) {
                this.failed = true;
                break;
              }
              const res = c.lookup(x.dict.get(PDFName.of("Resources")));
              child = newCtx(
                "form",
                raw instanceof PDFRef ? raw : undefined,
                x,
                data,
                res instanceof PDFDict ? res : ctx.resources,
              );
              ctx.forms.set(name, child);
            }
            const mm = c.lookup(x.dict.get(PDFName.of("Matrix")));
            const fm: M =
              mm instanceof PDFArray && mm.size() === 6
                ? (mm.asArray().map((v) => (c.lookup(v) as PDFNumber).asNumber?.() ?? 0) as M)
                : I;
            this.run(child, mul(fm, gs.ctm), depth + 1);
          }
          break;
        }
      }
    });
  }
}

function newCtx(
  kind: "page" | "form",
  ref: PDFRef | undefined,
  stream: PDFStream | undefined,
  data: Uint8Array,
  resources: PDFDict | undefined,
): StreamCtx {
  return {
    kind,
    ref,
    stream,
    data,
    ops: parseContent(data),
    resources,
    shows: new Map(),
    forms: new Map(),
    images: new Map(),
    replace: new Map(),
    newImages: new Map(),
    dropImageOps: new Set(),
  };
}

// ---------- page text and matching ----------
function pageText(glyphs: Glyph[]) {
  let text = "";
  const map: number[] = []; // char index -> glyph index (-1 for inserted separators)
  let prev: Glyph | null = null;
  glyphs.forEach((g, gi) => {
    if (prev) {
      const dy = Math.abs(g.origin[1] - prev.origin[1]);
      const gap = g.origin[0] - prev.end[0];
      if (dy > prev.em * 0.5 || gap < -prev.em * 1.5) {
        text += "\n";
        map.push(-1);
      } else if (gap > prev.em * 0.18 && !text.endsWith(" ") && g.text !== " ") {
        text += " ";
        map.push(-1);
      }
    }
    for (let k = 0; k < g.text.length; k++) map.push(gi);
    text += g.text;
    prev = g;
  });
  return { text, map };
}

function findMatches(text: string, terms: string[], patterns: RegExp[]) {
  const out: [number, number][] = [];
  // Matching ignores how whitespace was reconstructed (spaces vs line breaks).
  const norm = text.toLowerCase().replace(/\s/g, " ");
  for (const t of terms) {
    const needle = t.toLowerCase().replace(/\s+/g, " ");
    if (!needle) continue;
    let k = norm.indexOf(needle);
    while (k >= 0) {
      out.push([k, k + needle.length]);
      k = norm.indexOf(needle, k + 1);
    }
  }
  for (const p of patterns)
    for (const m of text.matchAll(p)) if (m[0]) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

export function matchesIn(s: string, terms: string[], patterns: RegExp[]) {
  return findMatches(s, terms, patterns).length > 0;
}

// ---------- image pixels ----------
async function redactImage(
  doc: PDFDocument,
  ref: PDFRef,
  ctm: M,
  boxes: Rect[],
): Promise<PDFRef | null> {
  if (typeof document === "undefined") return null;
  const c = doc.context;
  const s = c.lookup(ref);
  if (!(s instanceof PDFRawStream)) return null;
  const d = s.dict;
  const num = (k: string) => {
    const v = c.lookup(d.get(PDFName.of(k)));
    return v instanceof PDFNumber ? v.asNumber() : undefined;
  };
  const w = num("Width"),
    h = num("Height");
  if (!w || !h || w * h > 40_000_000 || num("BitsPerComponent") !== 8) return null;
  const f = c.lookup(d.get(PDFName.of("Filter")));
  const filter =
    f instanceof PDFName
      ? f.decodeText()
      : f instanceof PDFArray && f.size() === 1
        ? (c.lookup(f.get(0)) as PDFName).decodeText?.()
        : undefined;
  const cs = c.lookup(d.get(PDFName.of("ColorSpace")));
  let comps = cs === PDFName.of("DeviceGray") ? 1 : cs === PDFName.of("DeviceRGB") ? 3 : 0;
  if (cs instanceof PDFArray && c.lookup(cs.get(0)) === PDFName.of("ICCBased")) {
    const icc = c.lookup(cs.get(1));
    const n = icc instanceof PDFStream ? c.lookup(icc.dict.get(PDFName.of("N"))) : undefined;
    comps = n instanceof PDFNumber ? n.asNumber() : 0;
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  if (filter === "DCTDecode" && (comps === 1 || comps === 3)) {
    try {
      const bmp = await createImageBitmap(
        new Blob([s.contents as BlobPart], { type: "image/jpeg" }),
      );
      g.drawImage(bmp, 0, 0, w, h);
      bmp.close();
    } catch {
      return null;
    }
  } else if (filter === "FlateDecode" && (comps === 1 || comps === 3)) {
    let raw: Uint8Array;
    try {
      raw = unzlibSync(s.contents);
    } catch {
      return null;
    }
    const parms = c.lookup(d.get(PDFName.of("DecodeParms")));
    if (parms instanceof PDFDict) {
      const pr = c.lookup(parms.get(PDFName.of("Predictor")));
      const p = pr instanceof PDFNumber ? pr.asNumber() : 1;
      if (p >= 10) raw = unPredict(raw, comps, w);
      else if (p !== 1) return null;
    }
    if (raw.length < w * h * comps) return null;
    const id = g.createImageData(w, h);
    for (let i = 0, j = 0; i < w * h; i++, j += comps) {
      id.data[i * 4] = raw[j]!;
      id.data[i * 4 + 1] = raw[comps === 1 ? j : j + 1]!;
      id.data[i * 4 + 2] = raw[comps === 1 ? j : j + 2]!;
      id.data[i * 4 + 3] = 255;
    }
    g.putImageData(id, 0, 0);
  } else return null;

  // Paint the redacted area in image pixel space.
  const inv = invert(ctm);
  if (!inv) return null;
  g.fillStyle = "#000";
  for (const b of boxes) {
    const pts = [
      apply(inv, b.x0, b.y0),
      apply(inv, b.x1, b.y0),
      apply(inv, b.x0, b.y1),
      apply(inv, b.x1, b.y1),
    ];
    const xs = pts.map((p) => p[0] * w),
      ys = pts.map((p) => (1 - p[1]) * h);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))),
      x1 = Math.min(w, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))),
      y1 = Math.min(h, Math.ceil(Math.max(...ys)));
    if (x1 > x0 && y1 > y0) g.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  const nd = d.clone(c);
  nd.delete(PDFName.of("DecodeParms"));
  let contents: Uint8Array;
  if (filter === "DCTDecode") {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
    if (!blob) return null;
    contents = new Uint8Array(await blob.arrayBuffer());
    nd.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
  } else {
    const px = g.getImageData(0, 0, w, h).data;
    const raw = new Uint8Array(w * h * comps);
    for (let i = 0, j = 0; i < w * h; i++) {
      raw[j++] = px[i * 4]!;
      if (comps === 3) {
        raw[j++] = px[i * 4 + 1]!;
        raw[j++] = px[i * 4 + 2]!;
      }
    }
    contents = zlibSync(raw, { level: 6 });
    nd.set(PDFName.of("ColorSpace"), PDFName.of(comps === 1 ? "DeviceGray" : "DeviceRGB"));
  }
  nd.set(PDFName.of("Filter"), PDFName.of(filter));
  nd.set(PDFName.of("Length"), PDFNumber.of(contents.length));
  return c.register(PDFRawStream.of(nd, contents));
}

// ---------- rewriting ----------
function rewriteShow(o: Op, rec: ShowOp, glyphs: Glyph[]): string {
  if (!rec.size) return ""; // nothing measurable: drop
  const parts: string[] = [];
  let pendingAdj = 0;
  const flushAdj = () => {
    if (Math.abs(pendingAdj) > 1e-6)
      parts.push(writeOperand({ t: "num", v: Math.round(pendingAdj * 1000) / 1000 }));
    pendingAdj = 0;
  };
  for (const it of rec.items) {
    if (it.adjust !== undefined) {
      pendingAdj += it.adjust;
      continue;
    }
    let kept: number[] = [];
    const flushKept = () => {
      if (!kept.length) return;
      flushAdj();
      parts.push(writeOperand({ t: "str", v: Uint8Array.from(kept) }));
      kept = [];
    };
    let offset = 0;
    for (const cd of it.codes ?? []) {
      const bytes = it.bytes!.subarray(offset, offset + cd.len);
      offset += cd.len;
      const g = glyphs[cd.glyph]!;
      if (!g.removed) {
        kept.push(...bytes);
        continue;
      }
      flushKept();
      const w =
        rec.font.opaque && (it.codes?.length ?? 0) === 1
          ? Math.max(0.5, (bytes.length / Math.max(1, cd.len)) * 0.5)
          : rec.font.width(cd.code);
      const spacing = rec.tc + (rec.font.isSpace(cd.code, cd.len) ? rec.tw : 0);
      pendingAdj -= w * 1000 + (spacing * 1000) / rec.size;
    }
    flushKept();
  }
  flushAdj();
  const tj = parts.length ? `[${parts.join(" ")}] TJ` : "";
  if (o.op === "'") return `T* ${tj}`;
  if (o.op === '"')
    return `${writeOperand(o.args[0] ?? { t: "num", v: 0 })} Tw ${writeOperand(o.args[1] ?? { t: "num", v: 0 })} Tc T* ${tj}`;
  return tj;
}

/** Rewrite a stream (and its children); returns the replacement ref for forms that changed. */
function finalize(
  doc: PDFDocument,
  ctx: StreamCtx,
  glyphs: Glyph[],
): { changed: boolean; ref?: PDFRef; resources?: PDFDict } {
  const c = doc.context;
  const childRefs = new Map<string, PDFRef>();
  for (const [name, child] of ctx.forms) {
    const r = finalize(doc, child, glyphs);
    if (r.changed && r.ref) childRefs.set(name, r.ref);
  }
  for (const [name, ref] of ctx.newImages) childRefs.set(name, ref);
  for (const [i, rec] of ctx.shows) {
    const removed = rec.items.some((it) => it.codes?.some((cd) => glyphs[cd.glyph]!.removed));
    if (removed) ctx.replace.set(i, rewriteShow(ctx.ops[i]!, rec, glyphs));
  }
  for (const i of ctx.dropImageOps) ctx.replace.set(i, "");
  const contentChanged = ctx.replace.size > 0;
  if (!contentChanged && !childRefs.size) return { changed: false };

  let resources = ctx.resources;
  if (childRefs.size) {
    resources = ctx.resources ? ctx.resources.clone(c) : c.obj({});
    const xo = c.lookup(resources.get(PDFName.of("XObject")));
    const xd = xo instanceof PDFDict ? xo.clone(c) : c.obj({});
    for (const [name, ref] of childRefs) xd.set(PDFName.of(name), ref);
    resources.set(PDFName.of("XObject"), xd);
  }
  const data = rebuild(ctx.data, ctx.ops, ctx.replace);
  if (ctx.kind === "page")
    return {
      changed: true,
      resources: resources ?? c.obj({}),
      ref: c.register(c.flateStream(data)),
    };
  const nd = ctx.stream!.dict.clone(c);
  if (resources) nd.set(PDFName.of("Resources"), resources);
  const z = zlibSync(data, { level: 6 });
  nd.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
  nd.delete(PDFName.of("DecodeParms"));
  nd.set(PDFName.of("Length"), PDFNumber.of(z.length));
  return { changed: true, ref: c.register(PDFRawStream.of(nd, z)) };
}

// ---------- strings everywhere else ----------
function scrubStrings(doc: PDFDocument, terms: string[], patterns: RegExp[]) {
  if (!terms.length && !patterns.length) return 0;
  const c = doc.context;
  let n = 0;
  const seen = new Set<PDFObject>();
  const fix = (v: PDFObject): PDFObject | null => {
    if (!(v instanceof PDFString || v instanceof PDFHexString)) return null;
    const s = v.decodeText();
    const ms = findMatches(s, terms, patterns);
    if (!ms.length) return null;
    let out = s;
    for (const [a, b] of [...ms].sort((x, y) => y[0] - x[0]))
      out = out.slice(0, a) + "[REDACTED]" + out.slice(b);
    n++;
    return PDFHexString.fromText(out);
  };
  const visit = (o: PDFObject | undefined, depth: number) => {
    if (!o || depth > 40) return;
    if (o instanceof PDFRef) o = c.lookup(o);
    if (!o || seen.has(o)) return;
    seen.add(o);
    const dict = o instanceof PDFStream ? o.dict : o;
    if (dict instanceof PDFDict) {
      for (const [k, v] of dict.entries()) {
        if (k === PDFName.of("Contents") && dict.get(PDFName.of("Type")) === PDFName.of("Sig"))
          continue;
        const r = fix(v);
        if (r) dict.set(k, r);
        else visit(v, depth + 1);
      }
    } else if (dict instanceof PDFArray) {
      for (let i = 0; i < dict.size(); i++) {
        const r = fix(dict.get(i));
        if (r) dict.set(i, r);
        else visit(dict.get(i), depth + 1);
      }
    }
  };
  visit(c.trailerInfo.Root, 0);
  visit(c.trailerInfo.Info, 0);
  return n;
}

function sanitize(doc: PDFDocument) {
  const c = doc.context;
  const cat = doc.catalog;
  for (const k of ["Metadata", "OpenAction", "AA", "PieceInfo", "SpiderInfo"])
    cat.delete(PDFName.of(k));
  const names = c.lookup(cat.get(PDFName.of("Names")));
  if (names instanceof PDFDict)
    for (const k of ["EmbeddedFiles", "JavaScript"]) names.delete(PDFName.of(k));
  const info = c.lookup(c.trailerInfo.Info as PDFObject);
  if (info instanceof PDFDict)
    for (const k of [...info.keys()]) if (k !== PDFName.of("Producer")) info.delete(k);
  for (const p of doc.getPages())
    for (const k of ["Thumb", "PieceInfo", "AA", "Metadata"]) p.node.delete(PDFName.of(k));
}

// ---------- main ----------
export async function redactPdf(input: Uint8Array, o: RedactOptions) {
  const doc = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  if (doc.isEncrypted)
    throw new Error("This PDF is password-protected. Unlock it first, then redact.");
  const c = doc.context;
  const terms = (o.terms ?? []).map((t) => t.trim()).filter(Boolean);
  const patterns = o.patterns ?? [];
  const report: RedactReport = {
    matches: 0,
    glyphsRemoved: 0,
    imagesRedacted: 0,
    imagesRemoved: 0,
    inlineImagesRemoved: 0,
    annotationsRemoved: 0,
    stringsScrubbed: 0,
    pages: [],
    failedPages: [],
  };
  const pages = doc.getPages();

  for (let pi = 0; pi < pages.length; pi++) {
    o.onProgress?.((pi / pages.length) * 90, `Redacting page ${pi + 1} of ${pages.length}`);
    const page = pages[pi]!;
    const contents = page.node.Contents();
    const chunks: Uint8Array[] = [];
    let ok = true;
    const list =
      contents instanceof PDFArray
        ? contents.asArray().map((r) => c.lookup(r))
        : contents
          ? [contents]
          : [];
    for (const s of list) {
      const d = s instanceof PDFStream ? decodeStream(s) : null;
      if (!d) {
        ok = false;
        break;
      }
      chunks.push(d, Uint8Array.of(0x0a));
    }
    const areas = [...(o.areas?.get(pi) ?? [])];
    if (!ok) {
      report.failedPages.push(pi);
      continue;
    }
    const data = new Uint8Array(chunks.reduce((s, x) => s + x.length, 0));
    let off = 0;
    for (const ch of chunks) {
      data.set(ch, off);
      off += ch.length;
    }
    const res = page.node.Resources();
    const root = newCtx("page", undefined, undefined, data, res);
    const it = new Interpreter(doc);
    try {
      it.run(root, I);
    } catch {
      it.failed = true;
    }
    if (it.failed) {
      report.failedPages.push(pi);
      continue;
    }

    // Term matches -> glyphs and boxes.
    const boxes: Rect[] = [...areas];
    let pageMatches = 0;
    if (terms.length || patterns.length) {
      const { text, map } = pageText(it.glyphs);
      for (const [a, b] of findMatches(text, terms, patterns)) {
        pageMatches++;
        let cur: Rect | null = null;
        let last: Glyph | null = null;
        for (let k = a; k < b; k++) {
          const gi = map[k];
          if (gi === undefined || gi < 0) continue;
          const g = it.glyphs[gi]!;
          if (g.removed && last === g) continue;
          g.removed = true;
          if (cur && last && Math.abs(g.origin[1] - last.origin[1]) <= last.em * 0.5)
            cur = union(cur, g.box);
          else {
            if (cur) boxes.push(pad(cur, 0.5));
            cur = g.box;
          }
          last = g;
        }
        if (cur) boxes.push(pad(cur, 0.5));
      }
      // Fonts without Unicode maps: fall back to the other extractor's areas.
      const hint = o.hints?.get(pi);
      if (hint && hint.count > pageMatches) boxes.push(...hint.rects);
    }
    report.matches += pageMatches;
    if (!boxes.length) continue;

    // Area-based glyph removal.
    for (const g of it.glyphs) {
      if (g.removed) continue;
      const ga = area(g.box);
      for (const b of boxes) {
        if (!overlaps(g.box, b)) continue;
        const cx = (g.box.x0 + g.box.x1) / 2,
          cy = (g.box.y0 + g.box.y1) / 2;
        if (
          (cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1) ||
          (ga > 0 && area(inter(g.box, b)) >= ga * 0.4)
        ) {
          g.removed = true;
          break;
        }
      }
    }
    report.glyphsRemoved += it.glyphs.filter((g) => g.removed).length;

    // Images under boxes.
    const doneImages = new Map<string, PDFRef | null>();
    for (const im of it.images) {
      const hits = boxes.filter((b) => overlaps(b, im.box)).map((b) => inter(b, im.box));
      if (!hits.length) continue;
      const key = `${im.name}@${im.stream.kind}${im.stream.ref?.toString() ?? ""}`;
      const ref = im.stream.images.get(im.name);
      let newRef = doneImages.get(key);
      if (newRef === undefined) {
        newRef = ref ? await redactImage(doc, ref, im.ctm, hits).catch(() => null) : null;
        doneImages.set(key, newRef);
        if (newRef) report.imagesRedacted++;
      }
      if (newRef) im.stream.newImages.set(im.name, newRef);
      else {
        im.stream.dropImageOps.add(im.op);
        report.imagesRemoved++;
        boxes.push(im.box); // the area the image covered is blacked out too
      }
    }
    for (const im of it.inline) {
      if (boxes.some((b) => overlaps(b, im.box))) {
        im.stream.dropImageOps.add(im.op);
        report.inlineImagesRemoved++;
      }
    }

    // Rewrite content (forms first, then the page).
    const fin = finalize(doc, root, it.glyphs);
    if (fin.changed) {
      page.node.set(PDFName.of("Contents"), fin.ref!);
      if (fin.resources) page.node.set(PDFName.of("Resources"), fin.resources);
    }

    // Annotations under boxes or containing matched text.
    const annots = page.node.Annots();
    if (annots) {
      const keep = annots.asArray().filter((r) => {
        const a = c.lookup(r);
        if (!(a instanceof PDFDict)) return true;
        const rc = c.lookup(a.get(PDFName.of("Rect")));
        if (rc instanceof PDFArray && rc.size() === 4) {
          const [x0, y0, x1, y1] = rc
            .asArray()
            .map((v) => (c.lookup(v) as PDFNumber).asNumber?.() ?? 0) as [
            number,
            number,
            number,
            number,
          ];
          const ar = {
            x0: Math.min(x0, x1),
            y0: Math.min(y0, y1),
            x1: Math.max(x0, x1),
            y1: Math.max(y0, y1),
          };
          if (boxes.some((b) => overlaps(b, ar))) {
            report.annotationsRemoved++;
            const parent = a.get(PDFName.of("FT")) ? a : c.lookup(a.get(PDFName.of("Parent")));
            if (parent instanceof PDFDict) {
              parent.delete(PDFName.of("V"));
              parent.delete(PDFName.of("AP"));
            }
            return false;
          }
        }
        return true;
      });
      page.node.set(PDFName.of("Annots"), c.obj(keep));
    }

    // Opaque boxes on top: wrap the page content in q/Q so its graphics state
    // can't move them, then fill the boxes in page user space.
    const cur = c.lookup(page.node.get(PDFName.of("Contents")));
    const existing =
      cur instanceof PDFArray ? cur.asArray() : [page.node.get(PDFName.of("Contents"))!];
    const fills = boxes
      .map(
        (b) =>
          `${b.x0.toFixed(2)} ${b.y0.toFixed(2)} ${(b.x1 - b.x0).toFixed(2)} ${(b.y1 - b.y0).toFixed(2)} re f`,
      )
      .join("\n");
    page.node.set(
      PDFName.of("Contents"),
      c.obj([
        c.register(c.stream("q\n")),
        ...existing,
        c.register(c.stream("Q\n")),
        c.register(c.flateStream(`q 0 g 0 G\n${fills}\nQ\n`)),
      ]),
    );
    report.pages.push(pi);
  }

  o.onProgress?.(92, "Removing hidden copies");
  report.stringsScrubbed = scrubStrings(doc, terms, patterns);
  if (o.sanitize) sanitize(doc);
  dropUnreachable(doc);
  const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  o.onProgress?.(100);
  return { bytes, report };
}
