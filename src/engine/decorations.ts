// Pure helpers for headers/footers, page numbers, Bates numbering and watermarks.
import type { Decoration, PageRef, Rect, StandardFamily } from "./types";

export interface DecorCtx {
  file: string;
  date: string;
}

export const MARGIN = 24;

/** Indices (0-based) of pages a decoration applies to. */
export function appliedIndices(d: Decoration, pages: PageRef[]): number[] {
  return pages
    .map((p, i) => (d.pages === "all" || d.pages.includes(p.id) ? i : -1))
    .filter((i) => i >= 0);
}

export function batesLabel(prefix: string, start: number, digits: number, ordinal: number) {
  return `${prefix}${String(start + ordinal).padStart(digits, "0")}`;
}

export function fillTokens(tpl: string, page: number, total: number, ctx: DecorCtx) {
  return tpl
    .replaceAll("{page}", String(page))
    .replaceAll("{total}", String(total))
    .replaceAll("{date}", ctx.date)
    .replaceAll("{file}", ctx.file);
}

/** Text a decoration prints on the page at `index`, or null if it doesn't apply. */
export function decorationText(
  d: Decoration,
  pages: PageRef[],
  index: number,
  ctx: DecorCtx,
): string | null {
  const applied = appliedIndices(d, pages);
  const ord = applied.indexOf(index);
  if (ord < 0) return null;
  if (d.type === "bates") return batesLabel(d.prefix ?? "", d.start ?? 1, d.digits ?? 6, ord);
  return fillTokens(d.text, index + 1, pages.length, ctx);
}

/** Baseline anchor (top-left frame) for a line of text of width `tw`. */
export function anchorFor(d: Decoration, pageW: number, pageH: number, tw: number) {
  const top =
    d.type === "header" || ((d.type === "pagenum" || d.type === "bates") && d.vertical === "top");
  const y = top ? MARGIN + d.fontSize : pageH - MARGIN;
  const x =
    d.align === "left" ? MARGIN : d.align === "right" ? pageW - MARGIN - tw : (pageW - tw) / 2;
  return { x, y };
}

/** Map a PDF font name to the closest standard font. */
export function matchStandardFont(name: string): {
  family: StandardFamily;
  bold: boolean;
  italic: boolean;
  available: boolean;
} {
  const n = name.replace(/^[A-Z]{6}\+/, "");
  const low = n.toLowerCase();
  const family: StandardFamily = /courier|mono|consol/.test(low)
    ? "Courier"
    : /times|serif|roman|georgia|garamond|cambria|minion/.test(low) && !/sans/.test(low)
      ? "Times"
      : "Helvetica";
  const bold = /bold|black|heavy|semibold|demi/.test(low);
  const italic = /italic|oblique/.test(low);
  const available =
    /^(helvetica|arial|times|courier)/.test(low.replace(/[^a-z]/g, "")) ||
    /^(helv|tiro|cour)$/.test(low);
  return { family, bold, italic, available };
}

/** Keep `inner` (image box) aspect after crop insets are applied. */
export function croppedRect(
  rect: Rect,
  natural: { w: number; h: number },
  crop: { l: number; t: number; r: number; b: number },
): Rect {
  const cw = natural.w * (1 - crop.l - crop.r),
    ch = natural.h * (1 - crop.t - crop.b);
  return { ...rect, h: rect.w * (ch / Math.max(1, cw)) };
}
