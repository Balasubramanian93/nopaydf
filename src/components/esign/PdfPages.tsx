import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PageViewport, PDFDocumentProxy } from "pdfjs-dist";
import { cn } from "@/lib/utils";

/**
 * Renders every page of a PDF once (shared pdf.js document) and lets callers
 * overlay content per page. Overlay coordinates are in the page's viewport at
 * scale 1 (top-left origin); `viewport` converts to/from PDF user space.
 */
export function PdfPages({
  bytes,
  overlay,
  onPageClick,
  width,
  onDoc,
}: {
  bytes: Uint8Array;
  overlay?: (page: number, viewport: PageViewport) => ReactNode;
  onPageClick?: (page: number, x: number, y: number, viewport: PageViewport) => void;
  /** Page width in CSS pixels (zoom); defaults to fitting the column. */
  width?: number | undefined;
  onDoc?: ((doc: PDFDocumentProxy) => void) | undefined;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  // Latest callback without re-loading the document when it changes.
  const onDocRef = useRef(onDoc);
  useEffect(() => {
    onDocRef.current = onDoc;
  });
  useEffect(() => {
    let cancel = false;
    let d: PDFDocumentProxy | null = null;
    (async () => {
      const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
      const js = await getPdfjs();
      d = await js.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
      if (cancel) void d.destroy();
      else {
        setDoc(d);
        onDocRef.current?.(d);
      }
    })().catch((e) => setError((e as Error).message));
    return () => {
      cancel = true;
      void d?.destroy();
    };
  }, [bytes]);
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!doc)
    return <p className="py-20 text-center text-sm text-muted-foreground">Loading document…</p>;
  return (
    <div className="space-y-6">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <Page
          key={i}
          doc={doc}
          index={i}
          overlay={overlay}
          onPageClick={onPageClick}
          width={width}
        />
      ))}
    </div>
  );
}

function Page({
  doc,
  index,
  overlay,
  onPageClick,
  width,
}: {
  doc: PDFDocumentProxy;
  index: number;
  overlay?: ((page: number, viewport: PageViewport) => ReactNode) | undefined;
  onPageClick?: ((page: number, x: number, y: number, viewport: PageViewport) => void) | undefined;
  width?: number | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [vp, setVp] = useState<PageViewport | null>(null);
  useEffect(() => {
    let cancel = false;
    (async () => {
      const p = await doc.getPage(index + 1);
      const v = p.getViewport({ scale: 1 });
      if (cancel || !canvas.current) return;
      setVp(v);
      const dpr = Math.min(2, window.devicePixelRatio || 1) * 1.5;
      const rv = p.getViewport({ scale: dpr });
      const c = canvas.current;
      c.width = rv.width;
      c.height = rv.height;
      await p.render({ canvasContext: c.getContext("2d")!, viewport: rv }).promise;
    })().catch(() => {});
    return () => {
      cancel = true;
    };
  }, [doc, index]);
  return (
    <div
      id={`pdf-page-${index}`}
      className={cn("relative mx-auto bg-white shadow-page", !width && "w-full max-w-3xl")}
      style={{
        ...(vp ? { aspectRatio: `${vp.width} / ${vp.height}` } : { aspectRatio: "612 / 792" }),
        ...(width ? { width, maxWidth: "none" } : {}),
      }}
      onClick={(e) => {
        if (!onPageClick || !vp) return;
        const r = e.currentTarget.getBoundingClientRect();
        onPageClick(
          index,
          ((e.clientX - r.left) / r.width) * vp.width,
          ((e.clientY - r.top) / r.height) * vp.height,
          vp,
        );
      }}
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      {vp && overlay && <div className="absolute inset-0">{overlay(index, vp)}</div>}
      <span className="absolute -bottom-5 right-0 text-xs text-muted-foreground">
        Page {index + 1}
      </span>
    </div>
  );
}

/** Viewport (scale 1, top-left) rect <-> PDF user-space rect. */
export function toUser(vp: PageViewport, x: number, y: number, w: number, h: number) {
  const [ax, ay] = vp.convertToPdfPoint(x, y) as [number, number];
  const [bx, by] = vp.convertToPdfPoint(x + w, y + h) as [number, number];
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}
export function toView(vp: PageViewport, r: { x0: number; y0: number; x1: number; y1: number }) {
  const [ax, ay] = vp.convertToViewportPoint(r.x0, r.y0) as [number, number];
  const [bx, by] = vp.convertToViewportPoint(r.x1, r.y1) as [number, number];
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}
/** Percent-based CSS for an overlay box. */
export const boxStyle = (vp: PageViewport, b: { x: number; y: number; w: number; h: number }) => ({
  left: `${(b.x / vp.width) * 100}%`,
  top: `${(b.y / vp.height) * 100}%`,
  width: `${(b.w / vp.width) * 100}%`,
  height: `${(b.h / vp.height) * 100}%`,
});
