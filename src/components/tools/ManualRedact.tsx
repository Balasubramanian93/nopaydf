import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PdfPage } from "@/platform/PdfPage";
import { toast } from "sonner";
import type { OutFile } from "@/tools/runners";

/** A box in the page's displayed coordinates (pdf.js viewport at scale 1, origin top-left). */
type Box = { page: number; x: number; y: number; width: number; height: number };

export function ManualRedact({ file, onResult }: { file: File; onResult(f: OutFile): void }) {
  const [bytes, setBytes] = useState<Uint8Array>();
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [page, setPage] = useState(0);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [start, setStart] = useState<{ x: number; y: number }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let canceled = false;
    (async () => {
      const b = new Uint8Array(await file.arrayBuffer());
      const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
      const js = await getPdfjs();
      const doc = await js.getDocument({ data: b.slice(), ...PDFJS_ASSETS }).promise;
      const s: { width: number; height: number }[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
        s.push({ width: vp.width, height: vp.height });
      }
      await doc.destroy();
      if (canceled) return;
      setBytes(b);
      setSizes(s);
    })().catch((e) => toast.error((e as Error).message));
    return () => {
      canceled = true;
    };
  }, [file]);

  async function apply() {
    if (!bytes) return;
    setBusy(true);
    try {
      const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
      const js = await getPdfjs();
      const doc = await js.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
      // Displayed boxes -> PDF user space (handles crop boxes and rotation).
      const areas = new Map<number, { x0: number; y0: number; x1: number; y1: number }[]>();
      try {
        for (const b of boxes) {
          const vp = (await doc.getPage(b.page + 1)).getViewport({ scale: 1 });
          const pts = [
            vp.convertToPdfPoint(b.x, b.y),
            vp.convertToPdfPoint(b.x + b.width, b.y + b.height),
          ] as [number, number][];
          const r = {
            x0: Math.min(pts[0]![0], pts[1]![0]),
            y0: Math.min(pts[0]![1], pts[1]![1]),
            x1: Math.max(pts[0]![0], pts[1]![0]),
            y1: Math.max(pts[0]![1], pts[1]![1]),
          };
          areas.set(b.page, [...(areas.get(b.page) ?? []), r]);
        }
      } finally {
        await doc.destroy();
      }
      const { redactFile } = await import("@/tools/runners");
      const r = await redactFile(file, { areas });
      if (r.rasterized.length)
        toast.info(
          `Page ${r.rasterized.map((p) => p + 1).join(", ")} was converted to an image to make sure nothing under the boxes remains.`,
        );
      onResult({
        name: file.name.replace(/\.pdf$/i, "") + "-redacted.pdf",
        blob: new Blob([r.bytes as BlobPart], { type: "application/pdf" }),
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const size = sizes[page];
  return (
    <div className="mt-6 space-y-4 border-t pt-5">
      <p className="text-sm text-muted-foreground">
        Or draw boxes over anything you want removed — text, images or signatures. Text outside the
        boxes stays selectable.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <span className="text-sm">
          {page + 1}/{sizes.length}
        </span>
        <Button
          variant="outline"
          disabled={page >= sizes.length - 1}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
        <Button
          variant="outline"
          disabled={!boxes.length}
          onClick={() => setBoxes((b) => b.slice(0, -1))}
        >
          Undo box
        </Button>
        <Button disabled={!boxes.length || busy} onClick={apply}>
          {busy ? "Removing content…" : "Apply permanent redactions"}
        </Button>
      </div>
      {bytes && size && (
        <div
          className="relative"
          onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            e.currentTarget.setPointerCapture(e.pointerId);
            setStart({
              x: ((e.clientX - r.left) / r.width) * size.width,
              y: ((e.clientY - r.top) / r.height) * size.height,
            });
          }}
          onPointerUp={(e) => {
            if (!start) return;
            const r = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - r.left) / r.width) * size.width,
              y = ((e.clientY - r.top) / r.height) * size.height;
            const box = {
              page,
              x: Math.min(x, start.x),
              y: Math.min(y, start.y),
              width: Math.abs(x - start.x),
              height: Math.abs(y - start.y),
            };
            if (box.width > 2 && box.height > 2) setBoxes((b) => [...b, box]);
            setStart(undefined);
          }}
        >
          <PdfPage bytes={bytes} page={page} />
          {boxes
            .filter((b) => b.page === page)
            .map((b, i) => (
              <div
                key={i}
                className="pointer-events-none absolute bg-ink"
                style={{
                  left: `${(b.x / size.width) * 100}%`,
                  top: `${(b.y / size.height) * 100}%`,
                  width: `${(b.width / size.width) * 100}%`,
                  height: `${(b.height / size.height) * 100}%`,
                }}
              />
            ))}
        </div>
      )}
    </div>
  );
}
