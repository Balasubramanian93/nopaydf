// Rendering + text extraction via pdf.js. Browser-only: imported dynamically.
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { FormWidget, Rect } from "./types";

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
export function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

export interface Source {
  id: string;
  name: string;
  bytes: Uint8Array; // pristine copy
  doc: PDFDocumentProxy;
  encrypted: boolean;
}

/** pdf.js support files, self-hosted (see vite.config.ts) so no request leaves the origin. */
export const PDFJS_ASSETS = {
  cMapUrl: "/vendor/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
  isEvalSupported: false,
} as const;

const sources = new Map<string, Source>();
export const getSource = (id: string) => sources.get(id);

export class PasswordRequiredError extends Error {
  constructor(public incorrect: boolean) {
    super(incorrect ? "Incorrect password" : "Password required");
  }
}
export class CorruptPdfError extends Error {}

export async function loadSource(id: string, name: string, bytes: Uint8Array, password?: string) {
  const pdfjs = await getPdfjs();
  const copy = bytes.slice();
  try {
    const doc = await pdfjs.getDocument({ data: bytes.slice(), password, ...PDFJS_ASSETS }).promise;
    const src: Source = { id, name, bytes: copy, doc, encrypted: !!password };
    sources.set(id, src);
    return src;
  } catch (e: unknown) {
    const err = e as { name?: string; code?: number };
    if (err?.name === "PasswordException") throw new PasswordRequiredError(err.code === 2);
    throw new CorruptPdfError("This file is damaged or isn't a valid PDF.");
  }
}

export interface TextItemBox {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontName?: string | undefined;
  size?: number | undefined;
}
const textCache = new Map<string, TextItemBox[]>();

/** Text items in unrotated top-left point coordinates. */
export async function getPageText(srcId: string, index: number): Promise<TextItemBox[]> {
  const key = `${srcId}:${index}`;
  const hit = textCache.get(key);
  if (hit) return hit;
  const src = sources.get(srcId);
  if (!src) return [];
  const page = await src.doc.getPage(index + 1);
  const vp = page.getViewport({ scale: 1, rotation: 0 });
  const tc = await page.getTextContent();
  const items: TextItemBox[] = [];
  for (const it of tc.items as Array<{
    str?: string;
    transform?: number[];
    width?: number;
    height?: number;
    fontName?: string;
  }>) {
    if (!it.str || !it.transform) continue;
    const [, , , d = 10, e = 0, f = 0] = it.transform;
    const h = Math.abs(it.height || d || 10);
    const [x, y] = vp.convertToViewportPoint(e, f);
    items.push({
      str: it.str,
      x,
      y: y - h,
      w: it.width ?? 0,
      h: h * 1.15,
      fontName: it.fontName,
      size: h,
    });
  }
  textCache.set(key, items);
  return items;
}

export interface OutlineNode {
  title: string;
  pageIndex: number | null;
  children: OutlineNode[];
}
export async function getOutline(srcId: string): Promise<OutlineNode[]> {
  const src = sources.get(srcId);
  if (!src) return [];
  const raw = await src.doc.getOutline();
  if (!raw) return [];
  const walk = async (nodes: typeof raw): Promise<OutlineNode[]> =>
    Promise.all(
      nodes.map(async (n) => {
        let pageIndex: number | null = null;
        try {
          const dest = typeof n.dest === "string" ? await src.doc.getDestination(n.dest) : n.dest;
          if (dest && dest[0]) pageIndex = await src.doc.getPageIndex(dest[0]);
        } catch {
          /* ignore */
        }
        return { title: n.title, pageIndex, children: await walk(n.items ?? []) };
      }),
    );
  return walk(raw);
}

/** Real font name of a pdf.js font id (available after the page rendered). */
export async function getFontName(srcId: string, index: number, fontId: string): Promise<string> {
  const src = sources.get(srcId);
  if (!src) return "Unknown";
  const page = await src.doc.getPage(index + 1);
  try {
    const f = page.commonObjs.get(fontId) as { name?: string; loadedName?: string } | undefined;
    return f?.name || "Unknown";
  } catch {
    return "Unknown";
  }
}

export interface PageExtras {
  widgets: FormWidget[];
  links: { rect: Rect; url?: string | undefined; destPage?: number | undefined }[];
}

/** Existing AcroForm widgets and link annotations of a source page. */
export async function getPageExtras(srcId: string, index: number): Promise<PageExtras> {
  const src = sources.get(srcId);
  if (!src) return { widgets: [], links: [] };
  const page = await src.doc.getPage(index + 1);
  const vp = page.getViewport({ scale: 1, rotation: 0 });
  const toRect = (r: number[]): Rect => {
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(r);
    return {
      x: Math.min(x1!, x2!),
      y: Math.min(y1!, y2!),
      w: Math.abs(x2! - x1!),
      h: Math.abs(y2! - y1!),
    };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const annots = (await page.getAnnotations()) as any[];
  const widgets: FormWidget[] = [];
  const links: PageExtras["links"] = [];
  for (const a of annots) {
    if (a.subtype === "Widget" && a.fieldName) {
      const opts: string[] = (a.options ?? []).map(
        (o: { exportValue?: string; displayValue?: string }) =>
          o.exportValue ?? o.displayValue ?? "",
      );
      let type: FormWidget["type"] | null = null;
      let initial: string | boolean = "";
      if (a.fieldType === "Tx") {
        type = "text";
        initial = a.fieldValue ?? "";
      } else if (a.fieldType === "Ch") {
        type = "dropdown";
        initial = Array.isArray(a.fieldValue) ? (a.fieldValue[0] ?? "") : (a.fieldValue ?? "");
      } else if (a.fieldType === "Btn" && a.checkBox) {
        type = "checkbox";
        initial = !!a.fieldValue && a.fieldValue !== "Off";
      } else if (a.fieldType === "Btn" && a.radioButton) {
        type = "radio";
        initial = a.fieldValue && a.fieldValue !== "Off" ? String(a.fieldValue) : "";
      } else if (a.fieldType === "Sig") type = "signature";
      if (!type) continue;
      widgets.push({
        id: `${a.id}`,
        name: a.fieldName,
        type,
        rect: toRect(a.rect),
        initial,
        options: opts,
        exportValue: a.buttonValue ?? a.exportValue,
        multiline: !!a.multiLine,
        readOnly: !!a.readOnly,
      });
    } else if (a.subtype === "Link") {
      let destPage: number | undefined;
      if (!a.url && a.dest) {
        try {
          const dest = typeof a.dest === "string" ? await src.doc.getDestination(a.dest) : a.dest;
          if (dest?.[0])
            destPage = typeof dest[0] === "number" ? dest[0] : await src.doc.getPageIndex(dest[0]);
        } catch {
          /* unresolved */
        }
      }
      if (a.url || destPage !== undefined)
        links.push({ rect: toRect(a.rect), url: a.url, destPage });
    }
  }
  return { widgets, links };
}

/** Bounding boxes of images painted on a page (top-left point coordinates). */
export async function getPageImages(srcId: string, index: number): Promise<Rect[]> {
  const src = sources.get(srcId);
  if (!src) return [];
  const pdfjs = await getPdfjs();
  const page = await src.doc.getPage(index + 1);
  const vp = page.getViewport({ scale: 1, rotation: 0 });
  const ops = await page.getOperatorList();
  const O = pdfjs.OPS;
  const mul = (m: number[], n: number[]) => [
    m[0]! * n[0]! + m[2]! * n[1]!,
    m[1]! * n[0]! + m[3]! * n[1]!,
    m[0]! * n[2]! + m[2]! * n[3]!,
    m[1]! * n[2]! + m[3]! * n[3]!,
    m[0]! * n[4]! + m[2]! * n[5]! + m[4]!,
    m[1]! * n[4]! + m[3]! * n[5]! + m[5]!,
  ];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const out: Rect[] = [];
  ops.fnArray.forEach((fn, i) => {
    if (fn === O.save) stack.push(ctm);
    else if (fn === O.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === O.transform) ctm = mul(ctm, ops.argsArray[i] as number[]);
    else if (
      fn === O.paintImageXObject ||
      fn === O.paintInlineImageXObject ||
      fn === O.paintImageMaskXObject
    ) {
      const pts = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([u, v]) =>
        vp.convertToViewportPoint(
          ctm[0]! * u! + ctm[2]! * v! + ctm[4]!,
          ctm[1]! * u! + ctm[3]! * v! + ctm[5]!,
        ),
      );
      const xs = pts.map((p) => p[0]!),
        ys = pts.map((p) => p[1]!);
      const r = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys),
      };
      if (r.w > 8 && r.h > 8) out.push(r);
    }
  });
  return out;
}
