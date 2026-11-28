// Structural PDF optimizer: shrinks files without touching text, vectors,
// links, forms or bookmarks. Browser-only (decodes/encodes images with canvas).
//
//  - Images (DCTDecode / FlateDecode, 8-bit Gray or RGB) are downsampled to a
//    target resolution and re-encoded; a re-encode is kept only when smaller.
//  - Other streams are (re)compressed with maximum Flate; XMP metadata is left
//    uncompressed (PDF/A requires that).
//  - Byte-identical images and embedded fonts are de-duplicated.
//  - Objects no longer reachable from the trailer are dropped.
//  - The file is written with object streams.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from "pdf-lib";
import { unzlibSync, zlibSync } from "fflate";

export interface OptimizeOptions {
  /** Target image resolution relative to the largest page. */
  dpi: number;
  /** JPEG quality 0..1 for re-encoded photos. */
  quality: number;
  /** Render images in grayscale. */
  gray?: boolean;
  onProgress?: (pct: number, label?: string) => void;
}

export interface OptimizeReport {
  imagesSeen: number;
  imagesRecompressed: number;
  streamsRecompressed: number;
  duplicatesMerged: number;
  objectsRemoved: number;
}

const MAX_PIXELS = 40_000_000; // larger images are left alone (canvas/memory limits)

const name = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);
const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

function filterOf(dict: PDFDict, doc: PDFDocument): string | null | "complex" {
  const f = doc.context.lookup(dict.get(PDFName.of("Filter")));
  if (!f) return null;
  if (f instanceof PDFName) return f.decodeText();
  if (f instanceof PDFArray) {
    if (f.size() === 0) return null;
    if (f.size() === 1) return name(doc.context.lookup(f.get(0))) ?? "complex";
  }
  return "complex";
}

/** Number of colour components for the colour spaces we can safely round-trip. */
function components(dict: PDFDict, doc: PDFDocument): 1 | 3 | null {
  const cs = doc.context.lookup(dict.get(PDFName.of("ColorSpace")));
  const n = name(cs);
  if (n === "DeviceGray" || n === "CalGray") return 1;
  if (n === "DeviceRGB" || n === "CalRGB") return 3;
  if (cs instanceof PDFArray && name(doc.context.lookup(cs.get(0))) === "ICCBased") {
    const icc = doc.context.lookup(cs.get(1));
    const N = icc instanceof PDFStream ? num(icc.dict.get(PDFName.of("N"))) : undefined;
    if (N === 1) return 1;
    if (N === 3) return 3;
  }
  return null;
}

/** Undo PNG row predictors (Predictor >= 10) for 8-bit samples. */
export function unPredict(data: Uint8Array, colors: number, columns: number): Uint8Array {
  const rowLen = colors * columns;
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]!;
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const raw = data[src + i]!;
      const left = i >= colors ? out[dst + i - colors]! : 0;
      const up = r > 0 ? out[dst - rowLen + i]! : 0;
      const ul = r > 0 && i >= colors ? out[dst - rowLen + i - colors]! : 0;
      let v: number;
      switch (type) {
        case 1:
          v = raw + left;
          break;
        case 2:
          v = raw + up;
          break;
        case 3:
          v = raw + ((left + up) >> 1);
          break;
        case 4: {
          const p = left + up - ul;
          const pa = Math.abs(p - left),
            pb = Math.abs(p - up),
            pc = Math.abs(p - ul);
          v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
          break;
        }
        default:
          v = raw;
      }
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

function toBlob(c: HTMLCanvasElement, type: string, q?: number) {
  return new Promise<Blob | null>((r) => c.toBlob(r, type, q));
}

/** Rough "is this a photo" test: many distinct colours in a sample. */
function looksPhotographic(px: Uint8ClampedArray) {
  const seen = new Set<number>();
  const step = Math.max(4, Math.floor(px.length / 4 / 20000) * 4);
  for (let i = 0; i < px.length; i += step) {
    seen.add(((px[i]! >> 3) << 10) | ((px[i + 1]! >> 3) << 5) | (px[i + 2]! >> 3));
    if (seen.size > 600) return true;
  }
  return false;
}

function grayscale(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(id, 0, 0);
}

interface Encoded {
  contents: Uint8Array;
  filter: "DCTDecode" | "FlateDecode";
  w: number;
  h: number;
  comps: 1 | 3;
}

async function recompressImage(
  stream: PDFRawStream,
  doc: PDFDocument,
  maxPx: number,
  o: OptimizeOptions,
  /** Soft masks (transparency) must stay lossless and keep their colour space. */
  isSoftMask = false,
): Promise<Encoded | null> {
  const d = stream.dict;
  if (isSoftMask && d.has(PDFName.of("Matte"))) return null; // pre-multiplied: leave exact
  if (doc.context.lookup(d.get(PDFName.of("ImageMask")))?.toString() === "true") return null;
  if (d.has(PDFName.of("Decode"))) return null;
  if (doc.context.lookup(d.get(PDFName.of("Mask"))) instanceof PDFArray) return null; // colour-key mask
  if (num(d.get(PDFName.of("BitsPerComponent"))) !== 8) return null;
  const w = num(doc.context.lookup(d.get(PDFName.of("Width"))));
  const h = num(doc.context.lookup(d.get(PDFName.of("Height"))));
  if (!w || !h || w * h > MAX_PIXELS) return null;
  const comps = components(d, doc);
  if (!comps) return null;
  const filter = filterOf(d, doc);
  if (filter !== "DCTDecode" && filter !== "FlateDecode") return null;
  if (isSoftMask && (filter !== "FlateDecode" || comps !== 1)) return null;

  const scale = Math.min(1, maxPx / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));
  // Small images aren't worth touching unless we're downsampling them.
  if (scale === 1 && stream.contents.length < 20_000) return null;

  const canvas = document.createElement("canvas");
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  let photo = true;
  if (filter === "DCTDecode") {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(
        new Blob([stream.contents as BlobPart], { type: "image/jpeg" }),
        {
          resizeWidth: tw,
          resizeHeight: th,
          resizeQuality: "high",
        },
      );
    } catch {
      return null;
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
  } else {
    let raw: Uint8Array;
    try {
      raw = unzlibSync(stream.contents);
    } catch {
      return null;
    }
    const parms = doc.context.lookup(d.get(PDFName.of("DecodeParms")));
    if (parms instanceof PDFDict) {
      const pred = num(parms.get(PDFName.of("Predictor"))) ?? 1;
      if (pred >= 10) raw = unPredict(raw, comps, num(parms.get(PDFName.of("Columns"))) ?? w);
      else if (pred !== 1) return null; // TIFF predictor: leave alone
    } else if (parms) return null;
    if (raw.length < w * h * comps) return null;
    const full = new ImageData(w, h);
    const px = full.data;
    for (let i = 0, j = 0; i < w * h; i++, j += comps) {
      const k = i * 4;
      if (comps === 1) px[k] = px[k + 1] = px[k + 2] = raw[j]!;
      else {
        px[k] = raw[j]!;
        px[k + 1] = raw[j + 1]!;
        px[k + 2] = raw[j + 2]!;
      }
      px[k + 3] = 255;
    }
    photo = !isSoftMask && looksPhotographic(px);
    const src = document.createElement("canvas");
    src.width = w;
    src.height = h;
    src.getContext("2d")!.putImageData(full, 0, 0);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, tw, th);
  }
  if (o.gray && !isSoftMask) grayscale(ctx, tw, th);

  if (photo) {
    const blob = await toBlob(canvas, "image/jpeg", o.quality);
    if (!blob) return null;
    return {
      contents: new Uint8Array(await blob.arrayBuffer()),
      filter: "DCTDecode",
      w: tw,
      h: th,
      comps: 3,
    };
  }
  // Graphics / screenshots: stay lossless, just smaller and better compressed.
  const id = ctx.getImageData(0, 0, tw, th).data;
  const outComps: 1 | 3 = comps === 1 || o.gray ? 1 : 3;
  const raw = new Uint8Array(tw * th * outComps);
  for (let i = 0, j = 0; i < tw * th; i++) {
    const k = i * 4;
    if (outComps === 1) raw[j++] = id[k]!;
    else {
      raw[j++] = id[k]!;
      raw[j++] = id[k + 1]!;
      raw[j++] = id[k + 2]!;
    }
  }
  return {
    contents: zlibSync(raw, { level: 9 }),
    filter: "FlateDecode",
    w: tw,
    h: th,
    comps: outComps,
  };
}

/** Visit every PDFRef reachable from `root`, calling `fn` on each container. */
function walk(doc: PDFDocument, roots: PDFObject[], fn?: (o: PDFDict | PDFArray) => void) {
  const seen = new Set<string>();
  const stack: PDFObject[] = [...roots];
  while (stack.length) {
    let o = stack.pop()!;
    if (o instanceof PDFRef) {
      const key = o.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      const t = doc.context.lookup(o);
      if (!t) continue;
      o = t;
    }
    if (o instanceof PDFStream) o = o.dict;
    if (o instanceof PDFDict) {
      fn?.(o);
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      fn?.(o);
      for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    }
  }
  return seen;
}

async function sha(bytes: Uint8Array) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(h.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function optimizePdf(input: Uint8Array, o: OptimizeOptions) {
  const doc = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  if (doc.isEncrypted)
    throw new Error("This PDF is password-protected. Unlock it first, then compress.");
  const ctx = doc.context;
  const report: OptimizeReport = {
    imagesSeen: 0,
    imagesRecompressed: 0,
    streamsRecompressed: 0,
    duplicatesMerged: 0,
    objectsRemoved: 0,
  };

  // Target pixel size: the largest page side at the requested DPI.
  const maxSide = Math.max(
    ...doc.getPages().map((p) => Math.max(p.getWidth(), p.getHeight())),
    612,
  );
  const maxPx = Math.round((maxSide / 72) * o.dpi);

  const objects = ctx.enumerateIndirectObjects();
  const smasks = new Set<string>();
  for (const [, obj] of objects) {
    if (obj instanceof PDFRawStream) {
      const sm = obj.dict.get(PDFName.of("SMask"));
      if (sm instanceof PDFRef) smasks.add(sm.toString());
    }
  }

  // 1. Images and other streams.
  let done = 0;
  for (const [ref, obj] of objects) {
    done++;
    if (done % 20 === 0)
      o.onProgress?.((done / objects.length) * 85, "Optimizing images and streams");
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    const subtype = name(d.get(PDFName.of("Subtype")));
    if (subtype === "Image") {
      report.imagesSeen++;
      const enc = await recompressImage(obj, doc, maxPx, o, smasks.has(ref.toString())).catch(
        () => null,
      );
      if (!enc || enc.contents.length >= obj.contents.length * 0.92) continue;
      const nd = d.clone(ctx);
      nd.set(PDFName.of("Filter"), PDFName.of(enc.filter));
      nd.delete(PDFName.of("DecodeParms"));
      nd.set(PDFName.of("Width"), PDFNumber.of(enc.w));
      nd.set(PDFName.of("Height"), PDFNumber.of(enc.h));
      nd.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
      nd.set(PDFName.of("ColorSpace"), PDFName.of(enc.comps === 1 ? "DeviceGray" : "DeviceRGB"));
      nd.set(PDFName.of("Length"), PDFNumber.of(enc.contents.length));
      ctx.assign(ref, PDFRawStream.of(nd, enc.contents));
      report.imagesRecompressed++;
      continue;
    }
    if (name(d.get(PDFName.of("Type"))) === "Metadata") continue;
    const filter = filterOf(d, doc);
    let raw: Uint8Array | null = null;
    if (filter === null) raw = obj.contents;
    else if (filter === "FlateDecode" && !d.has(PDFName.of("DecodeParms"))) {
      try {
        raw = unzlibSync(obj.contents);
      } catch {
        raw = null;
      }
    }
    if (!raw || raw.length < 64) continue;
    const z = zlibSync(raw, { level: 9 });
    if (z.length >= obj.contents.length) continue;
    const nd = d.clone(ctx);
    nd.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
    nd.set(PDFName.of("Length"), PDFNumber.of(z.length));
    ctx.assign(ref, PDFRawStream.of(nd, z));
    report.streamsRecompressed++;
  }

  // 2. De-duplicate identical images and font programs.
  o.onProgress?.(88, "Merging duplicates");
  const canon = new Map<string, PDFRef>();
  const remap = new Map<string, PDFRef>();
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    const isImage = name(d.get(PDFName.of("Subtype"))) === "Image";
    const isFont =
      d.has(PDFName.of("Length1")) ||
      d.has(PDFName.of("Length2")) ||
      ["Type1C", "CIDFontType0C", "OpenType"].includes(name(d.get(PDFName.of("Subtype"))) ?? "");
    if (!isImage && !isFont) continue;
    const key = `${await sha(obj.contents)}|${d.toString().replace(/\/Length \d+/, "")}`;
    const first = canon.get(key);
    if (first) remap.set(ref.toString(), first);
    else canon.set(key, ref);
  }
  if (remap.size) {
    const fix = (c: PDFDict | PDFArray) => {
      if (c instanceof PDFDict) {
        for (const [k, v] of c.entries())
          if (v instanceof PDFRef && remap.has(v.toString())) c.set(k, remap.get(v.toString())!);
      } else {
        for (let i = 0; i < c.size(); i++) {
          const v = c.get(i);
          if (v instanceof PDFRef && remap.has(v.toString())) c.set(i, remap.get(v.toString())!);
        }
      }
    };
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict || obj instanceof PDFArray) walkDirect(obj, fix);
      else if (obj instanceof PDFStream) walkDirect(obj.dict, fix);
    }
    report.duplicatesMerged = remap.size;
  }

  // 3. Drop unreachable objects.
  o.onProgress?.(92, "Removing unused objects");
  report.objectsRemoved = dropUnreachable(doc);

  o.onProgress?.(96, "Writing file");
  const bytes = await doc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  o.onProgress?.(100);
  return { bytes, report };
}

/** Delete every indirect object that can no longer be reached from the trailer. */
export function dropUnreachable(doc: PDFDocument) {
  const t = doc.context.trailerInfo;
  const roots = [t.Root, t.Info, t.ID].filter((x): x is PDFObject => !!x);
  const reachable = walk(doc, roots);
  let removed = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      doc.context.delete(ref);
      removed++;
    }
  }
  return removed;
}

/** Apply `fn` to a container and every direct (non-reference) container inside it. */
function walkDirect(o: PDFDict | PDFArray, fn: (c: PDFDict | PDFArray) => void) {
  fn(o);
  const kids: PDFObject[] = [];
  if (o instanceof PDFDict) for (const [, v] of o.entries()) kids.push(v);
  else for (let i = 0; i < o.size(); i++) kids.push(o.get(i));
  for (const k of kids) {
    if (k instanceof PDFDict || k instanceof PDFArray) walkDirect(k, fn);
    else if (k instanceof PDFStream) walkDirect(k.dict, fn);
  }
}
