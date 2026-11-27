import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { PdfPage } from "@/platform/PdfPage";
import { toast } from "sonner";
import type { OutFile } from "@/tools/runners";
type Box = { page: number; x: number; y: number; width: number; height: number };
export function ManualRedact({ file, onResult }: { file: File; onResult(f: OutFile): void }) {
  const [bytes, setBytes] = useState<Uint8Array>();
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [page, setPage] = useState(0);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [start, setStart] = useState<{ x: number; y: number }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    file
      .arrayBuffer()
      .then(async (b) => {
        setBytes(new Uint8Array(b));
        const { PDFDocument } = await import("pdf-lib");
        const pdf = await PDFDocument.load(b);
        setSizes(pdf.getPages().map((p) => p.getSize()));
      })
      .catch((e) => toast.error(e.message));
  }, [file]);
  async function apply() {
    if (!bytes) return;
    setBusy(true);
    try {
      const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
      const { PDFDocument } = await import("pdf-lib");
      const js = await getPdfjs();
      const source = await js.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
      const out = await PDFDocument.create();
      try {
        for (let i = 0; i < source.numPages; i++) {
          const p = await source.getPage(i + 1);
          const vp = p.getViewport({ scale: 2 });
          const c = document.createElement("canvas");
          c.width = vp.width;
          c.height = vp.height;
          const ctx = c.getContext("2d");
          if (!ctx) throw new Error("Canvas unavailable");
          await p.render({ canvasContext: ctx, viewport: vp }).promise;
          ctx.fillStyle = "black";
          boxes
            .filter((b) => b.page === i)
            .forEach((b) => ctx.fillRect(b.x * 2, b.y * 2, b.width * 2, b.height * 2));
          const image = await out.embedPng(c.toDataURL("image/png"));
          const size = p.getViewport({ scale: 1 });
          out
            .addPage([size.width, size.height])
            .drawImage(image, { x: 0, y: 0, width: size.width, height: size.height });
        }
        const result = await out.save();
        onResult({
          name: file.name.replace(/\.pdf$/i, "-redacted.pdf"),
          blob: new Blob([result as BlobPart], { type: "application/pdf" }),
        });
      } finally {
        await source.destroy();
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const size = sizes[page];
  return (
    <div className="mt-6 space-y-4 border-t pt-5">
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
