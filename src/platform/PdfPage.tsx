import { useEffect, useRef, useState, type ReactNode } from "react";
export function PdfPage({
  bytes,
  page,
  children,
  onPlace,
}: {
  bytes: Uint8Array;
  page: number;
  children?: ReactNode;
  onPlace?(x: number, y: number, width: number, height: number): void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 612, height: 792 });
  useEffect(() => {
    let canceled = false;
    let dispose = () => {};
    (async () => {
      const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
      const js = await getPdfjs();
      const task = js.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS });
      dispose = () => {
        void task.destroy();
      };
      const doc = await task.promise;
      const p = await doc.getPage(page + 1);
      if (canceled || !ref.current) return;
      const vp = p.getViewport({ scale: 1 });
      setSize({ width: vp.width, height: vp.height });
      const canvas = ref.current;
      canvas.width = vp.width;
      canvas.height = vp.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      await p.render({ viewport: vp, canvasContext: ctx }).promise;
    })().catch(() => {});
    return () => {
      canceled = true;
      dispose();
    };
  }, [bytes, page]);
  return (
    <div
      className="relative mx-auto w-full max-w-2xl bg-paper shadow-page"
      onClick={(e) => {
        if (!onPlace || e.target !== ref.current) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onPlace(
          ((e.clientX - rect.left) / rect.width) * size.width,
          ((e.clientY - rect.top) / rect.height) * size.height,
          size.width,
          size.height,
        );
      }}
    >
      <canvas ref={ref} className="block h-auto w-full" />
      {children}
    </div>
  );
}
