// Font model for content-stream text: how bytes split into codes, each code's
// advance width and its Unicode text. Enough for exact glyph positioning in
// redaction; fonts we can't model reliably are marked `opaque`.
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFStream,
  decodePDFRawStream,
  PDFRawStream,
} from "pdf-lib";
import type { PDFContext } from "pdf-lib";
import { Encodings, Font as StdFont, type IFontNames } from "@pdf-lib/standard-fonts";

export interface FontModel {
  /** Split a shown string into character codes (with their byte lengths). */
  split(bytes: Uint8Array): { code: number; len: number }[];
  /** Horizontal advance in text-space units for a font size of 1. */
  width(code: number): number;
  /** Unicode text for a code ("�" when unknown). */
  text(code: number): string;
  /** Word spacing (Tw) applies to single-byte code 32. */
  isSpace(code: number, len: number): boolean;
  ascent: number;
  descent: number;
  /** Codes can't be split or measured reliably: treat whole strings as one unit. */
  opaque: boolean;
}

const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);
const nm = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);

// ---- glyph names -> Unicode (common subset of the Adobe Glyph List) ----
const AGL: Record<string, string> = {
  space: " ",
  exclam: "!",
  quotedbl: '"',
  numbersign: "#",
  dollar: "$",
  percent: "%",
  ampersand: "&",
  quotesingle: "'",
  quoteright: "’",
  quoteleft: "‘",
  parenleft: "(",
  parenright: ")",
  asterisk: "*",
  plus: "+",
  comma: ",",
  hyphen: "-",
  minus: "−",
  period: ".",
  slash: "/",
  colon: ":",
  semicolon: ";",
  less: "<",
  equal: "=",
  greater: ">",
  question: "?",
  at: "@",
  bracketleft: "[",
  backslash: "\\",
  bracketright: "]",
  asciicircum: "^",
  underscore: "_",
  grave: "`",
  braceleft: "{",
  bar: "|",
  braceright: "}",
  asciitilde: "~",
  endash: "–",
  emdash: "—",
  bullet: "•",
  quotedblleft: "“",
  quotedblright: "”",
  ellipsis: "…",
  fi: "fi",
  fl: "fl",
  ff: "ff",
  ffi: "ffi",
  ffl: "ffl",
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  nbspace: " ",
  sterling: "£",
  yen: "¥",
  Euro: "€",
  euro: "€",
  copyright: "©",
  registered: "®",
  degree: "°",
  section: "§",
  paragraph: "¶",
  periodcentered: "·",
  trademark: "™",
};
function glyphToUnicode(name: string): string {
  const base = name.split(".")[0]!.split("_")[0]!;
  if (/^[A-Za-z]$/.test(base)) return base;
  if (AGL[base]) return AGL[base]!;
  let m = /^uni([0-9A-Fa-f]{4,})$/.exec(base);
  if (m) return String.fromCodePoint(...(m[1]!.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(base);
  if (m) return String.fromCodePoint(parseInt(m[1]!, 16));
  // Accented Latin letters: "eacute", "Udieresis"… -> decompose by letter.
  m =
    /^([A-Za-z])(acute|grave|circumflex|dieresis|tilde|ring|cedilla|caron|macron|breve|ogonek|dotaccent|slash)$/.exec(
      base,
    );
  if (m) {
    const marks: Record<string, string> = {
      acute: "́",
      grave: "̀",
      circumflex: "̂",
      dieresis: "̈",
      tilde: "̃",
      ring: "̊",
      cedilla: "̧",
      caron: "̌",
      macron: "̄",
      breve: "̆",
      ogonek: "̨",
      dotaccent: "̇",
      slash: "̸",
    };
    return (m[1]! + marks[m[2]!]!).normalize("NFC");
  }
  return "�";
}

const winAnsi = new TextDecoder("windows-1252");
let macRoman: TextDecoder | null = null;
try {
  macRoman = new TextDecoder("macintosh");
} catch {
  macRoman = null;
}

// WinAnsi code -> glyph name (for standard-14 widths).
let winAnsiNames: Map<number, string> | null = null;
function winAnsiName(code: number) {
  if (!winAnsiNames) {
    winAnsiNames = new Map();
    for (const cp of Encodings.WinAnsi.supportedCodePoints) {
      const { code: c, name } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp);
      if (!winAnsiNames.has(c)) winAnsiNames.set(c, name);
    }
  }
  return winAnsiNames.get(code);
}

const STD_ALIASES: Record<string, IFontNames> = {
  Arial: "Helvetica",
  "Arial,Bold": "Helvetica-Bold",
  "Arial-BoldMT": "Helvetica-Bold",
  ArialMT: "Helvetica",
  "Arial,Italic": "Helvetica-Oblique",
  "Arial,BoldItalic": "Helvetica-BoldOblique",
  TimesNewRoman: "Times-Roman",
  TimesNewRomanPSMT: "Times-Roman",
  "TimesNewRoman,Bold": "Times-Bold",
  "TimesNewRoman,Italic": "Times-Italic",
  "TimesNewRoman,BoldItalic": "Times-BoldItalic",
  CourierNew: "Courier",
  CourierNewPSMT: "Courier",
  "CourierNew,Bold": "Courier-Bold",
};
function standardFont(baseFont: string): StdFont | null {
  const clean = baseFont.replace(/^[A-Z]{6}\+/, "");
  const names: string[] = [
    "Courier",
    "Courier-Bold",
    "Courier-Oblique",
    "Courier-BoldOblique",
    "Helvetica",
    "Helvetica-Bold",
    "Helvetica-Oblique",
    "Helvetica-BoldOblique",
    "Times-Roman",
    "Times-Bold",
    "Times-Italic",
    "Times-BoldItalic",
    "Symbol",
    "ZapfDingbats",
  ];
  const name = names.includes(clean) ? (clean as IFontNames) : STD_ALIASES[clean];
  if (!name) return null;
  try {
    return StdFont.load(name);
  } catch {
    return null;
  }
}

// ---- ToUnicode CMaps ----
function streamBytes(ctx: PDFContext, o: PDFObject | undefined): Uint8Array | null {
  const s = ctx.lookup(o as never);
  if (!(s instanceof PDFStream)) return null;
  try {
    return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
  } catch {
    return null;
  }
}

function utf16(hex: string) {
  const units: number[] = [];
  for (let i = 0; i + 4 <= hex.length; i += 4) units.push(parseInt(hex.slice(i, i + 4), 16));
  if (hex.length % 4 === 2) units.push(parseInt(hex.slice(-2), 16));
  return String.fromCharCode(...units);
}

export function parseToUnicode(data: Uint8Array) {
  const text = new TextDecoder("latin1").decode(data);
  const map = new Map<number, string>();
  const lens = new Set<number>();
  for (const m of text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g))
    for (const h of m[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g))
      lens.add(h[1]!.length / 2);
  for (const m of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const h of m[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g))
      map.set(parseInt(h[1]!, 16), utf16(h[2]!));
  for (const m of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const h of m[1]!.matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])/g,
    )) {
      const lo = parseInt(h[1]!, 16),
        hi = parseInt(h[2]!, 16);
      if (hi - lo > 0xffff) continue;
      if (h[3]!.startsWith("[")) {
        const items = [...h[3]!.matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => x[1]!);
        items.forEach((d, i) => map.set(lo + i, utf16(d)));
      } else {
        const dst = h[3]!.slice(1, -1);
        const head = dst.slice(0, -4),
          last = parseInt(dst.slice(-4) || "0", 16);
        for (let c = lo; c <= hi; c++)
          map.set(c, utf16(head) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { map, lens };
}

// ---- model ----
export function fontModel(ctx: PDFContext, fontObj: PDFObject | undefined): FontModel {
  const dict = ctx.lookup(fontObj as never);
  const fallback: FontModel = {
    split: (b) => Array.from(b, (code) => ({ code, len: 1 })),
    width: () => 0.5,
    text: () => "�",
    isSpace: (c, l) => c === 32 && l === 1,
    ascent: 0.8,
    descent: -0.2,
    opaque: true,
  };
  if (!(dict instanceof PDFDict)) return fallback;
  const subtype = nm(dict.get(PDFName.of("Subtype")));
  const toU = streamBytes(ctx, dict.get(PDFName.of("ToUnicode")));
  const tu = toU ? parseToUnicode(toU) : null;

  if (subtype === "Type0") {
    const encoding = nm(ctx.lookup(dict.get(PDFName.of("Encoding")) as never));
    const kids = ctx.lookup(dict.get(PDFName.of("DescendantFonts")) as never);
    const cid = kids instanceof PDFArray ? ctx.lookup(kids.get(0)) : undefined;
    if (encoding !== "Identity-H" || !(cid instanceof PDFDict)) {
      return { ...fallback, split: (b) => [{ code: 0, len: b.length }], text: () => "�" };
    }
    const dw = num(cid.get(PDFName.of("DW"))) ?? 1000;
    const widths = new Map<number, number>();
    const W = ctx.lookup(cid.get(PDFName.of("W")) as never);
    if (W instanceof PDFArray) {
      const a = W.asArray().map((x) => ctx.lookup(x));
      for (let i = 0; i < a.length;) {
        const first = num(a[i] as PDFObject);
        const next = a[i + 1];
        if (first === undefined) break;
        if (next instanceof PDFArray) {
          next.asArray().forEach((w, k) => widths.set(first + k, num(ctx.lookup(w)) ?? dw));
          i += 2;
        } else {
          const last = num(next as PDFObject),
            w = num(a[i + 2] as PDFObject);
          if (last === undefined || w === undefined) break;
          for (let c = first; c <= last && c - first < 65536; c++) widths.set(c, w);
          i += 3;
        }
      }
    }
    const desc = ctx.lookup(cid.get(PDFName.of("FontDescriptor")) as never);
    const asc = desc instanceof PDFDict ? num(desc.get(PDFName.of("Ascent"))) : undefined;
    const dsc = desc instanceof PDFDict ? num(desc.get(PDFName.of("Descent"))) : undefined;
    return {
      split: (b) => {
        const out: { code: number; len: number }[] = [];
        for (let i = 0; i + 1 < b.length; i += 2)
          out.push({ code: (b[i]! << 8) | b[i + 1]!, len: 2 });
        return out;
      },
      width: (c) => (widths.get(c) ?? dw) / 1000,
      text: (c) => tu?.map.get(c) ?? "�",
      isSpace: () => false,
      ascent: asc ? asc / 1000 : 0.88,
      descent: dsc ? dsc / 1000 : -0.22,
      opaque: false,
    };
  }

  // Simple fonts (Type1, MMType1, TrueType, Type3).
  const first = num(dict.get(PDFName.of("FirstChar"))) ?? 0;
  const widthsArr = ctx.lookup(dict.get(PDFName.of("Widths")) as never);
  const widths =
    widthsArr instanceof PDFArray ? widthsArr.asArray().map((w) => num(ctx.lookup(w)) ?? 0) : null;
  const desc = ctx.lookup(dict.get(PDFName.of("FontDescriptor")) as never);
  const missing = desc instanceof PDFDict ? (num(desc.get(PDFName.of("MissingWidth"))) ?? 0) : 0;
  let scale = 1 / 1000;
  if (subtype === "Type3") {
    const fm = ctx.lookup(dict.get(PDFName.of("FontMatrix")) as never);
    scale = fm instanceof PDFArray ? (num(ctx.lookup(fm.get(0))) ?? 0.001) : 0.001;
  }
  const baseFont = nm(dict.get(PDFName.of("BaseFont"))) ?? "";
  const std = widths ? null : standardFont(baseFont);

  // Encoding: base + Differences.
  const encObj = ctx.lookup(dict.get(PDFName.of("Encoding")) as never);
  let baseEnc = nm(encObj as PDFObject);
  const diffs = new Map<number, string>();
  if (encObj instanceof PDFDict) {
    baseEnc = nm(encObj.get(PDFName.of("BaseEncoding")));
    const d = ctx.lookup(encObj.get(PDFName.of("Differences")) as never);
    if (d instanceof PDFArray) {
      let code = 0;
      for (const x of d.asArray().map((v) => ctx.lookup(v))) {
        if (x instanceof PDFNumber) code = x.asNumber();
        else if (x instanceof PDFName) diffs.set(code++, x.decodeText());
      }
    }
  }
  const nameOf = (c: number) =>
    diffs.get(c) ?? (baseEnc !== "MacRomanEncoding" ? winAnsiName(c) : undefined);
  const textOf = (c: number) => {
    const t = tu?.map.get(c);
    if (t !== undefined) return t;
    const d = diffs.get(c);
    if (d) return glyphToUnicode(d);
    if (baseEnc === "MacRomanEncoding" && macRoman) return macRoman.decode(Uint8Array.of(c));
    if (c < 32) return "�";
    return winAnsi.decode(Uint8Array.of(c));
  };
  const asc = desc instanceof PDFDict ? num(desc.get(PDFName.of("Ascent"))) : undefined;
  const dsc = desc instanceof PDFDict ? num(desc.get(PDFName.of("Descent"))) : undefined;
  return {
    split: (b) => Array.from(b, (code) => ({ code, len: 1 })),
    width: (c) => {
      if (widths) {
        const w = widths[c - first];
        return (w ?? missing) * scale;
      }
      if (std) {
        const n = nameOf(c);
        return ((n && (std.getWidthOfGlyph(n) as number | undefined)) || 500) / 1000;
      }
      return 0.5;
    },
    text: textOf,
    isSpace: (c, l) => c === 32 && l === 1,
    ascent: asc ? asc / 1000 : std?.Ascender ? (std.Ascender as number) / 1000 : 0.8,
    descent: dsc ? dsc / 1000 : std?.Descender ? (std.Descender as number) / 1000 : -0.2,
    // Without widths we only know standard-14 metrics; others are estimates.
    opaque: !widths && !std,
  };
}
