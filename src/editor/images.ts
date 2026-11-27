// Browser image helpers: normalise uploads, crop, grab regions from a rendered page.
import { useEffect, useState } from "react";

export const loadImg = (src: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });

const readAsDataUrl = (f: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = rej;
    r.readAsDataURL(f);
  });

/** PNG/JPEG data URL (other formats are converted to PNG) plus natural size. */
export async function fileToImage(f: File): Promise<{ src: string; w: number; h: number }> {
  let src = await readAsDataUrl(f);
  const img = await loadImg(src);
  if (!/^data:image\/(png|jpe?g)/i.test(src)) {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d")!.drawImage(img, 0, 0);
    src = c.toDataURL("image/png");
  }
  return { src, w: img.naturalWidth, h: img.naturalHeight };
}

export async function cropDataUrl(
  orig: string,
  crop: { l: number; t: number; r: number; b: number },
) {
  const img = await loadImg(orig);
  const sx = img.naturalWidth * crop.l,
    sy = img.naturalHeight * crop.t;
  const sw = Math.max(1, img.naturalWidth * (1 - crop.l - crop.r)),
    sh = Math.max(1, img.naturalHeight * (1 - crop.t - crop.b));
  const c = document.createElement("canvas");
  c.width = Math.round(sw);
  c.height = Math.round(sh);
  c.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return { src: c.toDataURL("image/png"), w: sw, h: sh };
}

/** Copy a region (page points) out of a rendered page canvas. */
export function canvasRegion(
  canvas: HTMLCanvasElement,
  pageW: number,
  r: { x: number; y: number; w: number; h: number },
) {
  const k = canvas.width / pageW;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(r.w * k));
  c.height = Math.max(1, Math.round(r.h * k));
  c.getContext("2d")!.drawImage(
    canvas,
    r.x * k,
    r.y * k,
    r.w * k,
    r.h * k,
    0,
    0,
    c.width,
    c.height,
  );
  return c.toDataURL("image/png");
}

/** Darkest pixel in a region — a good guess for the text colour. */
export function sampleTextColor(
  canvas: HTMLCanvasElement,
  pageW: number,
  r: { x: number; y: number; w: number; h: number },
) {
  const k = canvas.width / pageW;
  const w = Math.max(1, Math.round(r.w * k)),
    h = Math.max(1, Math.round(r.h * k));
  try {
    const data = canvas
      .getContext("2d")!
      .getImageData(Math.round(r.x * k), Math.round(r.y * k), w, h).data;
    let best = 765,
      rgb = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const s = data[i]! + data[i + 1]! + data[i + 2]!;
      if (data[i + 3]! > 0 && s < best) {
        best = s;
        rgb = [data[i]!, data[i + 1]!, data[i + 2]!];
      }
    }
    return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  } catch {
    return "#000000";
  }
}

export function pickImage(cb: (img: { src: string; w: number; h: number }) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp,image/gif";
  input.onchange = async () => {
    const f = input.files?.[0];
    if (f) cb(await fileToImage(f));
  };
  input.click();
}

// ---- reusable signatures: kept in memory for this tab only, never persisted ----
export interface SavedSig {
  id: string;
  kind: "signature" | "initials";
  src: string;
  w: number;
  h: number;
}
let memorySigs: SavedSig[] = [];
const listeners = new Set<() => void>();
export function getSavedSigs(): SavedSig[] {
  return memorySigs;
}
export function setSavedSigs(list: SavedSig[]) {
  memorySigs = list.slice(-12);
  listeners.forEach((l) => l());
}
export function useSavedSigs() {
  const [list, setList] = useState<SavedSig[]>([]);
  useEffect(() => {
    const l = () => setList(getSavedSigs());
    l();
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return list;
}
