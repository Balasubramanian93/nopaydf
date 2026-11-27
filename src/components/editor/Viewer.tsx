import { useEffect, useMemo, useRef, useState } from "react";
import { useActiveDoc, useEditor } from "@/store/editor";
import { PageView } from "./PageView";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { openFiles, pickFiles } from "@/editor/actions";

const GAP = 24;

export function Viewer() {
  const doc = useActiveDoc();
  const { zoom, fit, viewMode, viewRotation, scrollRequest } = useEditor();
  const scroller = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(
      ([e]) => e && setSize({ w: e.contentRect.width, h: e.contentRect.height }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc?.id]);

  const scale = useMemo(() => {
    if (!doc?.pages.length) return 1;
    const p = (doc.pages[doc.current] ?? doc.pages[0])!;
    const sideways = ((p.baseRotation + p.rotation + viewRotation) / 90) % 2 === 1;
    const pw =
      (sideways ? p.height : p.width) * (viewMode === "two-page" ? 2 : 1) +
      (viewMode === "two-page" ? GAP : 0);
    const ph = sideways ? p.width : p.height;
    if (fit === "width") return Math.max(0.2, (size.w - 2 * GAP) / pw);
    if (fit === "page")
      return Math.max(0.2, Math.min((size.w - 2 * GAP) / pw, (size.h - 2 * GAP) / ph));
    return zoom;
  }, [doc, fit, zoom, size, viewMode, viewRotation]);

  useEffect(() => {
    if (fit) useEditor.setState({ zoom: +scale.toFixed(2) });
  }, [scale, fit]);

  // scroll to requested page
  useEffect(() => {
    if (!doc || viewMode === "single") return;
    const el = scroller.current?.querySelector(`[data-page-id="${doc.pages[doc.current]?.id}"]`);
    el?.scrollIntoView({ block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRequest]);

  const onScroll = () => {
    if (!doc || viewMode === "single") return;
    const box = scroller.current!.getBoundingClientRect();
    const els = scroller.current!.querySelectorAll<HTMLElement>("[data-page-id]");
    let best = 0,
      bestD = Infinity;
    els.forEach((el, i) => {
      const d = Math.abs(el.getBoundingClientRect().top - box.top - GAP);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    useEditor.getState().setCurrentQuiet(best);
  };

  if (!doc) return <EmptyState />;

  const pages =
    viewMode === "single"
      ? [doc.pages[doc.current]].filter((x): x is NonNullable<typeof x> => !!x)
      : doc.pages;
  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      className="relative h-full overflow-auto bg-canvas"
      role="region"
      aria-label="Document viewer"
    >
      <div
        className={
          viewMode === "two-page"
            ? "mx-auto grid w-max grid-cols-2 items-center gap-6 p-6"
            : "mx-auto flex w-max flex-col items-center gap-6 p-6"
        }
      >
        {pages.map((p) => (
          <PageView
            key={p.id}
            page={p}
            scale={scale}
            rotation={p.baseRotation + p.rotation + viewRotation}
          />
        ))}
      </div>
    </div>
  );
}

function EmptyState() {
  const [over, setOver] = useState(false);
  return (
    <div className="flex h-full items-center justify-center bg-canvas p-8">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          openFiles(e.dataTransfer.files);
        }}
        className={`flex w-full max-w-lg flex-col items-center gap-4 rounded-2xl border-2 border-dashed p-12 text-center transition-colors ${over ? "border-primary bg-primary/5" : "border-border bg-panel"}`}
      >
        <div className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <FileUp className="size-7" />
        </div>
        <div>
          <h2 className="font-display text-3xl">Drop a PDF to begin</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Files stay on your device. Nothing is uploaded.
          </p>
        </div>
        <Button onClick={() => pickFiles(openFiles)}>Choose files</Button>
      </div>
    </div>
  );
}
