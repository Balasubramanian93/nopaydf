// Document assembly via pdf-lib: page ops + standards-based annotations.
import {
  PDFDocument,
  PDFName,
  PDFString,
  PDFArray,
  PDFNumber,
  PDFDict,
  PDFRef,
  StandardFonts,
  degrees,
  rgb,
  PDFTextField,
  PDFCheckBox,
  PDFRadioGroup,
  PDFDropdown,
  PDFOptionList,
  type PDFPage,
  type PDFFont,
  type PDFImage,
} from "pdf-lib";
import type { Annotation, Decoration, PageRef, StandardFamily } from "./types";
import { anchorFor, decorationText, type DecorCtx } from "./decorations";
import { getSource } from "./render";

export interface ExportOptions {
  flatten?: boolean;
  /** user-entered values for existing fields, keyed by formKey(srcId, name) */
  formValues?: Record<string, string | boolean>;
  decorations?: Decoration[];
  fileName?: string;
}

const hexRgb = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] as const;
};

export const SUBTYPE: Partial<Record<Annotation["kind"], string>> = {
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "StrikeOut",
  squiggly: "Squiggly",
  ink: "Ink",
  rect: "Square",
  ellipse: "Circle",
  line: "Line",
  arrow: "Line",
  measure: "Line",
  callout: "FreeText",
  note: "Text",
  freetext: "FreeText",
  stamp: "Stamp",
};

export function measureLabel(a: Annotation) {
  const [p, q] = a.points ?? [];
  if (!p || !q) return "";
  const pt = Math.hypot(q.x - p.x, q.y - p.y);
  return `${((pt / 72) * 25.4).toFixed(1)} mm`;
}

const FONT_MAP: Record<
  StandardFamily,
  [StandardFonts, StandardFonts, StandardFonts, StandardFonts]
> = {
  Helvetica: [
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,
    StandardFonts.HelveticaBoldOblique,
  ],
  Times: [
    StandardFonts.TimesRoman,
    StandardFonts.TimesRomanBold,
    StandardFonts.TimesRomanItalic,
    StandardFonts.TimesRomanBoldItalic,
  ],
  Courier: [
    StandardFonts.Courier,
    StandardFonts.CourierBold,
    StandardFonts.CourierOblique,
    StandardFonts.CourierBoldOblique,
  ],
};

/** Replace characters the standard (WinAnsi) font can't encode. */
function safeText(font: PDFFont, s: string) {
  let out = "";
  for (const ch of s) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

async function embedDataUrl(doc: PDFDocument, url: string): Promise<PDFImage> {
  const bytes = Uint8Array.from(atob(url.split(",")[1] ?? ""), (c) => c.charCodeAt(0));
  return /^data:image\/jpe?g/i.test(url) ? doc.embedJpg(bytes) : doc.embedPng(bytes);
}

function applyFormValues(
  src: PDFDocument,
  srcId: string,
  values: Record<string, string | boolean>,
) {
  const prefix = `${srcId}:`;
  const entries = Object.entries(values).filter(([k]) => k.startsWith(prefix));
  if (!entries.length) return;
  const form = src.getForm();
  for (const [k, v] of entries) {
    const name = k.slice(prefix.length);
    try {
      const f = form.getField(name);
      if (f instanceof PDFTextField) f.setText(String(v));
      else if (f instanceof PDFCheckBox) {
        if (v) f.check();
        else f.uncheck();
      } else if (f instanceof PDFRadioGroup) {
        const opts = f.getOptions(),
          sv = String(v);
        // widgets may export an index ("0","1") that maps onto /Opt names
        const pick = opts.includes(sv) ? sv : /^\d+$/.test(sv) ? opts[+sv] : undefined;
        if (v && pick) f.select(pick);
        else if (!v) f.clear();
      } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
        if (v) f.select(String(v));
      }
    } catch {
      /* field missing or unsupported */
    }
  }
  try {
    form.updateFieldAppearances();
  } catch {
    /* exotic fonts: keep NeedAppearances */
  }
}

export async function buildPdf(pages: PageRef[], opts: ExportOptions = {}): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const fonts = new Map<StandardFonts, PDFFont>();
  const getFont = async (f: StandardFonts) =>
    fonts.get(f) ?? (fonts.set(f, await out.embedFont(f)), fonts.get(f)!);
  const loaded = new Map<string, PDFDocument>();

  // Copy each source's pages in one pass so shared form fields (e.g. radio groups) stay intact.
  const copied = new Map<string, PDFPage>(); // pageRef.id -> copied page
  const bySrc = new Map<string, PageRef[]>();
  for (const ref of pages)
    if (ref.srcId) bySrc.set(ref.srcId, [...(bySrc.get(ref.srcId) ?? []), ref]);
  for (const [srcId, refs] of bySrc) {
    const s = getSource(srcId);
    if (!s) throw new Error("Source document missing");
    if (s.encrypted)
      throw new Error(
        `"${s.name}" is password-protected; saving encrypted files arrives in a later release.`,
      );
    const src = await PDFDocument.load(s.bytes, { ignoreEncryption: true });
    loaded.set(srcId, src);
    if (opts.formValues) applyFormValues(src, srcId, opts.formValues);
    const seen = new Set<number>();
    const first = refs.filter((r) => !seen.has(r.srcIndex) && seen.add(r.srcIndex));
    const firstPages = await out.copyPages(
      src,
      first.map((r) => r.srcIndex),
    );
    first.forEach((r, i) => copied.set(r.id, firstPages[i]!));
    for (const r of refs)
      if (!copied.has(r.id)) copied.set(r.id, (await out.copyPages(src, [r.srcIndex]))[0]!);
  }

  const outPages: PDFPage[] = [];
  for (const ref of pages) {
    const page = copied.get(ref.id) ?? null;
    const p = page ? out.addPage(page) : out.addPage([ref.width, ref.height]);
    p.setRotation(degrees((ref.baseRotation + ref.rotation) % 360));
    if (page && ref.annotations.some((a) => a.imported)) stripLinks(p);
    outPages.push(p);
  }
  rebuildAcroForm(out, outPages);

  const ctxDate = new Date().toISOString().slice(0, 10);
  const radioGroups = new Map<string, PDFRadioGroup>();
  const usedNames = new Set(
    out
      .getForm()
      .getFields()
      .map((f) => f.getName()),
  );
  const uniqueName = (n: string, reuse = false) => {
    if (reuse && radioGroups.has(n)) return n;
    let name = n || "field",
      i = 2;
    while (usedNames.has(name)) name = `${n}_${i++}`;
    usedNames.add(name);
    return name;
  };

  for (let pi = 0; pi < pages.length; pi++) {
    const ref = pages[pi]!,
      page = outPages[pi]!;
    const box = page.getMediaBox();
    for (const a of ref.annotations) {
      if (a.kind === "image") await drawImageAnnot(out, page, a, box);
      else if (a.kind === "textedit") await drawTextEdit(page, a, box, getFont);
      else if (a.kind === "field") addField(out, page, a, box, font, radioGroups, uniqueName);
      else if (a.kind === "link") addLink(out, page, a, box, pages, outPages);
      else if (opts.flatten) drawFlat(page, a, box, font, bold);
      else addAnnot(out, page, a, box);
    }
    for (const d of opts.decorations ?? [])
      await drawDecoration(out, page, d, pages, pi, box, font, {
        file: opts.fileName ?? "",
        date: ctxDate,
      });
  }
  if (opts.flatten) {
    try {
      out.getForm().flatten();
    } catch {
      /* keep fields */
    }
  } else if (out.getForm().getFields().length) {
    try {
      out.getForm().updateFieldAppearances(font);
    } catch {
      /* NeedAppearances fallback */
    }
  }
  void loaded;
  return out.save();
}

function stripLinks(page: PDFPage) {
  const annots = page.node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const d = annots.lookup(i);
    if (d instanceof PDFDict && d.get(PDFName.of("Subtype"))?.toString() === "/Link")
      annots.remove(i);
  }
}

/** Point the output catalog's AcroForm at the root fields of every copied widget. */
function rebuildAcroForm(out: PDFDocument, pages: PDFPage[]) {
  const ctx = out.context;
  const roots: PDFRef[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    const annots = p.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const first = annots.get(i);
      if (!(first instanceof PDFRef)) continue;
      let ref: PDFRef = first;
      let dict = ctx.lookup(ref);
      if (!(dict instanceof PDFDict) || dict.get(PDFName.of("Subtype"))?.toString() !== "/Widget")
        continue;
      for (;;) {
        const parent = dict.get(PDFName.of("Parent"));
        if (!(parent instanceof PDFRef)) break;
        ref = parent;
        dict = ctx.lookup(parent);
        if (!(dict instanceof PDFDict)) break;
      }
      if (!seen.has(ref.toString())) {
        seen.add(ref.toString());
        roots.push(ref);
      }
    }
  }
  if (!roots.length) return;
  out.catalog.set(PDFName.of("AcroForm"), ctx.obj({ Fields: roots, NeedAppearances: true }));
}

async function drawImageAnnot(doc: PDFDocument, page: PDFPage, a: Annotation, box: Box) {
  if (a.cover) {
    const c = toPdf(box, a.cover.x, a.cover.y + a.cover.h);
    page.drawRectangle({
      x: c.x,
      y: c.y,
      width: a.cover.w,
      height: a.cover.h,
      color: rgb(1, 1, 1),
    });
  }
  if (!a.src) return;
  const img = await embedDataUrl(doc, a.src);
  const { x, y, w, h } = a.rect;
  const c = toPdf(box, x + w / 2, y + h / 2);
  const t = (-(a.rotation ?? 0) * Math.PI) / 180;
  const ax = c.x + (-w / 2) * Math.cos(t) - (-h / 2) * Math.sin(t);
  const ay = c.y + (-w / 2) * Math.sin(t) + (-h / 2) * Math.cos(t);
  page.drawImage(img, { x: ax, y: ay, width: w, height: h, rotate: degrees(-(a.rotation ?? 0)) });
}

async function drawTextEdit(
  page: PDFPage,
  a: Annotation,
  box: Box,
  getFont: (f: StandardFonts) => Promise<PDFFont>,
) {
  const te = a.textEdit;
  if (a.cover) {
    const c = toPdf(box, a.cover.x - 1, a.cover.y + a.cover.h);
    page.drawRectangle({
      x: c.x,
      y: c.y,
      width: a.cover.w + 2,
      height: a.cover.h,
      color: rgb(1, 1, 1),
    });
  }
  const variants = FONT_MAP[te?.family ?? "Helvetica"];
  const f = await getFont(variants[(te?.bold ? 1 : 0) + (te?.italic ? 2 : 0)]!);
  const size = a.fontSize ?? 12;
  const [r, g, b] = hexRgb(a.color);
  const base = toPdf(box, a.rect.x, a.rect.y + size * 0.95);
  page.drawText(safeText(f, a.text ?? ""), {
    x: base.x,
    y: base.y,
    size,
    font: f,
    color: rgb(r, g, b),
  });
}

function addField(
  doc: PDFDocument,
  page: PDFPage,
  a: Annotation,
  box: Box,
  font: PDFFont,
  radios: Map<string, PDFRadioGroup>,
  uniqueName: (n: string, reuse?: boolean) => string,
) {
  const fp = a.field;
  if (!fp) return;
  const form = doc.getForm();
  const bl = toPdf(box, a.rect.x, a.rect.y + a.rect.h);
  const o = { x: bl.x, y: bl.y, width: a.rect.w, height: a.rect.h, font };
  switch (fp.type) {
    case "text": {
      const f = form.createTextField(uniqueName(fp.name));
      if (fp.defaultValue) f.setText(fp.defaultValue);
      if (fp.required) f.enableRequired();
      f.addToPage(page, o);
      break;
    }
    case "checkbox": {
      const f = form.createCheckBox(uniqueName(fp.name));
      f.addToPage(page, o);
      if (fp.defaultValue === "true") f.check();
      if (fp.required) f.enableRequired();
      break;
    }
    case "radio": {
      let g = radios.get(fp.name);
      if (!g) {
        g = form.createRadioGroup(uniqueName(fp.name));
        radios.set(fp.name, g);
        if (fp.required) g.enableRequired();
      }
      const value = fp.option || `Option${g.getOptions().length + 1}`;
      g.addOptionToPage(value, page, o);
      if (fp.defaultValue && fp.defaultValue === value) g.select(value);
      break;
    }
    case "dropdown": {
      const f = form.createDropdown(uniqueName(fp.name));
      f.addOptions(fp.options.length ? fp.options : ["Option 1"]);
      if (fp.defaultValue && fp.options.includes(fp.defaultValue)) f.select(fp.defaultValue);
      if (fp.required) f.enableRequired();
      f.addToPage(page, o);
      break;
    }
    case "button": {
      const f = form.createButton(uniqueName(fp.name));
      f.addToPage(fp.label || "Button", page, o);
      break;
    }
  }
}

function addLink(
  doc: PDFDocument,
  page: PDFPage,
  a: Annotation,
  box: Box,
  refs: PageRef[],
  outPages: PDFPage[],
) {
  const p1 = toPdf(box, a.rect.x, a.rect.y + a.rect.h);
  const p2 = toPdf(box, a.rect.x + a.rect.w, a.rect.y);
  const ctx = doc.context;
  const dict: Record<string, unknown> = {
    Type: "Annot",
    Subtype: "Link",
    Rect: [p1.x, p1.y, p2.x, p2.y],
    Border: [0, 0, 0],
    F: 4,
  };
  if (a.href) dict["A"] = { Type: "Action", S: "URI", URI: PDFString.of(a.href) };
  else {
    const i = refs.findIndex((r) => r.id === a.targetPageId);
    if (i < 0) return;
    dict["Dest"] = [outPages[i]!.ref, "XYZ", null, null, null];
  }
  const ref = ctx.register(ctx.obj(dict as never));
  let annots = page.node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) {
    annots = ctx.obj([]);
    page.node.set(PDFName.of("Annots"), annots);
  }
  (annots as PDFArray).push(ref);
}

async function drawDecoration(
  doc: PDFDocument,
  page: PDFPage,
  d: Decoration,
  refs: PageRef[],
  index: number,
  box: Box,
  font: PDFFont,
  ctx: DecorCtx,
) {
  const ref = refs[index]!;
  const txt = decorationText(d, refs, index, ctx);
  if (txt === null) return;
  const [r, g, b] = hexRgb(d.color);
  const color = rgb(r, g, b);
  if (d.type === "watermark") {
    const opacity = d.opacity ?? 0.2,
      ang = d.angle ?? 45;
    const t = (ang * Math.PI) / 180;
    const c = toPdf(box, ref.width / 2, ref.height / 2);
    let w: number, h: number;
    if (d.image) {
      const img = await embedDataUrl(doc, d.image);
      w = ref.width * 0.6;
      h = w * (img.height / img.width);
      page.drawImage(img, {
        x: c.x - (w / 2) * Math.cos(t) + (h / 2) * Math.sin(t),
        y: c.y - (w / 2) * Math.sin(t) - (h / 2) * Math.cos(t),
        width: w,
        height: h,
        rotate: degrees(ang),
        opacity,
      });
    } else {
      const s = safeText(font, txt);
      w = font.widthOfTextAtSize(s, d.fontSize);
      h = d.fontSize * 0.7;
      page.drawText(s, {
        x: c.x - (w / 2) * Math.cos(t) + (h / 2) * Math.sin(t),
        y: c.y - (w / 2) * Math.sin(t) - (h / 2) * Math.cos(t),
        size: d.fontSize,
        font,
        color,
        rotate: degrees(ang),
        opacity,
      });
    }
    return;
  }
  const s = safeText(font, txt);
  const a = anchorFor(d, ref.width, ref.height, font.widthOfTextAtSize(s, d.fontSize));
  const p = toPdf(box, a.x, a.y);
  page.drawText(s, { x: p.x, y: p.y, size: d.fontSize, font, color });
}

type Box = { x: number; y: number; width: number; height: number };
const toPdf = (box: Box, x: number, y: number) => ({ x: box.x + x, y: box.y + box.height - y });

function addAnnot(doc: PDFDocument, page: PDFPage, a: Annotation, box: Box) {
  const ctx = doc.context;
  const [r, g, b] = hexRgb(a.color);
  const p1 = toPdf(box, a.rect.x, a.rect.y + a.rect.h);
  const p2 = toPdf(box, a.rect.x + a.rect.w, a.rect.y);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose PDF dictionary passed to pdf-lib
  const dict: Record<string, any> = {
    Type: "Annot",
    Subtype: SUBTYPE[a.kind] ?? "Square",
    Rect: [p1.x, p1.y, p2.x, p2.y],
    C: [r, g, b],
    F: 4,
    NM: PDFString.of(a.id),
    M: PDFString.fromDate(new Date()),
    T: PDFString.of("NoPayDF"),
    BS: { W: a.width, S: "S" },
  };
  if (["highlight", "underline", "strikeout", "squiggly"].includes(a.kind)) {
    dict["QuadPoints"] = [p1.x, p2.y, p2.x, p2.y, p1.x, p1.y, p2.x, p1.y];
    if (a.kind === "highlight") dict["CA"] = 0.45;
  }
  if (a.kind === "ink" && a.points) {
    dict["InkList"] = [
      a.points.flatMap((p) => {
        const q = toPdf(box, p.x, p.y);
        return [q.x, q.y];
      }),
    ];
  }
  if ((a.kind === "line" || a.kind === "arrow" || a.kind === "measure") && a.points?.length === 2) {
    const [s, e] = a.points.map((p) => toPdf(box, p.x, p.y)) as [
      { x: number; y: number },
      { x: number; y: number },
    ];
    dict["L"] = [s.x, s.y, e.x, e.y];
    if (a.kind === "arrow") dict["LE"] = ["None", "OpenArrow"];
    if (a.kind === "measure") {
      dict["IT"] = "LineDimension";
      dict["Contents"] = PDFString.of(measureLabel(a));
      dict["Cap"] = true;
    }
  }
  if (a.text) dict["Contents"] = PDFString.of(a.text);
  if (a.kind === "freetext" || a.kind === "callout") {
    dict["DA"] = PDFString.of(`/Helv ${a.fontSize ?? 12} Tf ${r} ${g} ${b} rg`);
    if (a.kind === "callout") dict["IT"] = "FreeTextCallout";
  }
  if (a.kind === "note") {
    dict["Name"] = "Comment";
    dict["Open"] = false;
  }
  if (a.kind === "stamp") dict["Name"] = "Approved";
  const ref = ctx.register(ctx.obj(dict as never));
  let annots = page.node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) {
    annots = ctx.obj([]);
    page.node.set(PDFName.of("Annots"), annots);
  }
  (annots as PDFArray).push(ref);
  void PDFNumber;
}

function drawFlat(page: PDFPage, a: Annotation, box: Box, font: PDFFont, bold: PDFFont) {
  const [r, g, b] = hexRgb(a.color);
  const color = rgb(r, g, b);
  const { x, y, w, h } = a.rect;
  const bl = toPdf(box, x, y + h);
  const line = (sx: number, sy: number, ex: number, ey: number, t = a.width) =>
    page.drawLine({ start: toPdf(box, sx, sy), end: toPdf(box, ex, ey), thickness: t, color });
  switch (a.kind) {
    case "highlight":
      page.drawRectangle({ x: bl.x, y: bl.y, width: w, height: h, color, opacity: 0.4 });
      break;
    case "underline":
      line(x, y + h, x + w, y + h, 1.2);
      break;
    case "strikeout":
      line(x, y + h / 2, x + w, y + h / 2, 1.2);
      break;
    case "squiggly":
      for (let i = 0; i < w; i += 4)
        line(x + i, y + h - (i % 8 ? 0 : 2), x + i + 4, y + h - (i % 8 ? 2 : 0), 0.8);
      break;
    case "rect":
      page.drawRectangle({
        x: bl.x,
        y: bl.y,
        width: w,
        height: h,
        borderColor: color,
        borderWidth: a.width,
      });
      break;
    case "ellipse":
      page.drawEllipse({
        x: bl.x + w / 2,
        y: bl.y + h / 2,
        xScale: w / 2,
        yScale: h / 2,
        borderColor: color,
        borderWidth: a.width,
      });
      break;
    case "ink": {
      const pts = a.points ?? [];
      for (let i = 1; i < pts.length; i++) line(pts[i - 1]!.x, pts[i - 1]!.y, pts[i]!.x, pts[i]!.y);
      break;
    }
    case "line":
    case "arrow":
    case "measure": {
      const [s, e] = a.points ?? [];
      if (!s || !e) break;
      line(s.x, s.y, e.x, e.y);
      if (a.kind === "arrow") {
        const ang = Math.atan2(e.y - s.y, e.x - s.x),
          L = 10;
        for (const d of [-0.45, 0.45])
          line(e.x, e.y, e.x - L * Math.cos(ang + d), e.y - L * Math.sin(ang + d));
      }
      if (a.kind === "measure") {
        const p = toPdf(box, (s.x + e.x) / 2, (s.y + e.y) / 2 - 4);
        page.drawText(measureLabel(a), { x: p.x, y: p.y, size: 9, font, color });
      }
      break;
    }
    case "freetext":
    case "callout":
    case "note": {
      if (a.kind !== "freetext")
        page.drawRectangle({
          x: bl.x,
          y: bl.y,
          width: w,
          height: h,
          borderColor: color,
          borderWidth: 1,
          color: rgb(1, 1, 0.92),
        });
      if (a.kind === "callout" && a.points?.[0])
        line(a.points[0].x, a.points[0].y, x, y + h / 2, 1);
      const size = a.fontSize ?? 12;
      const t = toPdf(box, x + 4, y + size + 2);
      page.drawText(a.text ?? "", {
        x: t.x,
        y: t.y,
        size,
        font,
        color,
        maxWidth: w - 8,
        lineHeight: size * 1.2,
      });
      break;
    }
    case "stamp": {
      page.drawRectangle({
        x: bl.x,
        y: bl.y,
        width: w,
        height: h,
        borderColor: color,
        borderWidth: 2.5,
      });
      const size = Math.min(h * 0.5, 28);
      const tw = bold.widthOfTextAtSize(a.text ?? "", size);
      page.drawText(a.text ?? "", {
        x: bl.x + (w - tw) / 2,
        y: bl.y + (h - size * 0.7) / 2,
        size,
        font: bold,
        color,
      });
      break;
    }
  }
}

/** Split helpers return groups of page indices. */
export function parseRanges(input: string, count: number): number[][] {
  return input
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [a, b] = part.split("-").map((n) => parseInt(n, 10));
      const start = Math.max(1, a || 1),
        end = Math.min(count, b === undefined ? start : b || count);
      const out: number[] = [];
      for (let i = start; i <= end; i++) out.push(i - 1);
      return out;
    })
    .filter((g) => g.length);
}

export function splitAtStarts(starts: number[], count: number): number[][] {
  const s = [...new Set([0, ...starts.filter((n) => n > 0 && n < count)])].sort((a, b) => a - b);
  return s.map((st, i) => Array.from({ length: (s[i + 1] ?? count) - st }, (_, k) => st + k));
}

export async function splitBySize(pages: PageRef[], maxBytes: number): Promise<number[][]> {
  const groups: number[][] = [];
  let cur: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    const trial = [...cur, i];
    const size = (await buildPdf(trial.map((k) => pages[k]!))).byteLength;
    if (size > maxBytes && cur.length) {
      groups.push(cur);
      cur = [i];
    } else cur = trial;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

export function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
