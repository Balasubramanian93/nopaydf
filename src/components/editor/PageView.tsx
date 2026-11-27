import {
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as RPE,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { formKey, type Annotation, type FieldType, type PageRef, type Rect } from "@/engine/types";
import { MARGIN, decorationText } from "@/engine/decorations";
import { useActiveDoc, useEditor } from "@/store/editor";
import { canvasRegion, pickImage, sampleTextColor } from "@/editor/images";
import { cn } from "@/lib/utils";

interface Props {
  page: PageRef;
  scale: number;
  rotation: number; // total display rotation
  interactive?: boolean;
  className?: string;
}

export function PageView({ page, scale, rotation, interactive = true, className }: Props) {
  const rot = ((rotation % 360) + 360) % 360;
  const sideways = rot === 90 || rot === 270;
  const w = page.width * scale,
    h = page.height * scale;
  const outerW = sideways ? h : w,
    outerH = sideways ? w : h;
  const holder = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), {
      rootMargin: "600px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !page.srcId) return;
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    (async () => {
      const { getSource, getPdfjs } = await import("@/engine/render");
      const pdfjs = await getPdfjs();
      const src = getSource(page.srcId!);
      const canvas = canvasRef.current;
      if (!src || !canvas || cancelled) return;
      const p = await src.doc.getPage(page.srcIndex + 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = p.getViewport({ scale: scale * dpr, rotation: 0 });
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      // Form widgets are drawn by our own fillable layer instead of the canvas.
      task = p.render({
        canvasContext: canvas.getContext("2d", { willReadFrequently: true })!,
        viewport: vp,
        annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
      });
      await task.promise.catch(() => {});
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, page.srcId, page.srcIndex, scale]);

  return (
    <div
      ref={holder}
      className={cn("relative shrink-0", className)}
      style={{ width: outerW, height: outerH }}
      data-page-id={page.id}
    >
      <div
        className="absolute left-1/2 top-1/2 overflow-hidden bg-paper shadow-page"
        style={{ width: w, height: h, transform: `translate(-50%, -50%) rotate(${rot}deg)` }}
      >
        {page.srcId && (
          <canvas
            ref={canvasRef}
            className="absolute inset-0 h-full w-full"
            aria-label="PDF page"
          />
        )}
        <AnnotationLayer page={page} interactive={interactive} canvasRef={canvasRef} />
        {!!page.widgets?.length && (
          <FormLayer page={page} scale={scale} interactive={interactive} />
        )}
      </div>
    </div>
  );
}

const DRAG_TOOLS = new Set([
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
  "ink",
  "rect",
  "ellipse",
  "line",
  "arrow",
  "measure",
  "link",
]);
const RESIZABLE = new Set([
  "image",
  "field",
  "link",
  "freetext",
  "stamp",
  "callout",
  "rect",
  "ellipse",
  "textedit",
]);
const FIELD_SIZE: Record<FieldType, [number, number]> = {
  text: [160, 22],
  checkbox: [14, 14],
  radio: [14, 14],
  dropdown: [140, 22],
  button: [90, 24],
};

interface EditState {
  annotId?: string;
  rect: Rect;
  cover: Rect;
  text: string;
  fontSize: number;
  color: string;
  te: NonNullable<Annotation["textEdit"]>;
}

function AnnotationLayer({
  page,
  interactive,
  canvasRef,
}: {
  page: PageRef;
  interactive: boolean;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const tool = useEditor((s) => s.tool);
  const color = useEditor((s) => s.color);
  const strokeWidth = useEditor((s) => s.strokeWidth);
  const selectedId = useEditor((s) => s.selectedAnnot);
  const hits = useEditor((s) => s.hits);
  const hitIndex = useEditor((s) => s.hitIndex);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    sx: number;
    sy: number;
    dx: number;
    dy: number;
  } | null>(null);
  const [resize, setResize] = useState<{
    id: string;
    sx: number;
    sy: number;
    dw: number;
    dh: number;
    keep: number | null;
  } | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [imgBoxes, setImgBoxes] = useState<Rect[]>([]);
  const start = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!interactive || tool !== "image" || !page.srcId) {
      setImgBoxes([]);
      return;
    }
    let alive = true;
    import("@/engine/render")
      .then((m) => m.getPageImages(page.srcId!, page.srcIndex))
      .then((b) => alive && setImgBoxes(b))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tool, interactive, page.srcId, page.srcIndex]);

  const toLocal = (e: { clientX: number; clientY: number }) => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(el.getScreenCTM()!.inverse());
    return {
      x: Math.max(0, Math.min(page.width, p.x)),
      y: Math.max(0, Math.min(page.height, p.y)),
    };
  };
  const inside = (r: Rect, p: { x: number; y: number }) =>
    p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

  async function startTextEdit(p: { x: number; y: number }) {
    const existing = page.annotations.find((a) => a.kind === "textedit" && inside(a.rect, p));
    if (existing?.textEdit) {
      setEditing({
        annotId: existing.id,
        rect: existing.rect,
        cover: existing.cover ?? existing.rect,
        text: existing.text ?? "",
        fontSize: existing.fontSize ?? 12,
        color: existing.color,
        te: existing.textEdit,
      });
      return;
    }
    if (!page.srcId) {
      toast.info("There's no original text on this page");
      return;
    }
    const { getPageText, getFontName } = await import("@/engine/render");
    const { matchStandardFont } = await import("@/engine/decorations");
    const items = await getPageText(page.srcId, page.srcIndex);
    const it = items.find((t) => t.str.trim() && inside(t, p));
    if (!it) {
      toast.info("No editable text here", {
        description: "Double-click directly on a line of text.",
      });
      return;
    }
    const fontName = it.fontName
      ? await getFontName(page.srcId, page.srcIndex, it.fontName)
      : "Unknown";
    const m = matchStandardFont(fontName);
    const cover = { x: it.x, y: it.y, w: it.w, h: it.h };
    const c = canvasRef.current ? sampleTextColor(canvasRef.current, page.width, cover) : "#000000";
    if (!m.available)
      toast.warning(`Font “${fontName.replace(/^[A-Z]{6}\+/, "")}” isn't available`, {
        description: `Edited text will use ${m.family}${m.bold ? " Bold" : ""} at the same size and colour.`,
      });
    setEditing({
      rect: cover,
      cover,
      text: it.str,
      fontSize: +(it.size ?? 12).toFixed(1),
      color: c,
      te: {
        original: it.str,
        fontName,
        family: m.family,
        bold: m.bold,
        italic: m.italic,
        fontAvailable: m.available,
      },
    });
  }

  function commitEdit(text: string) {
    const e = editing;
    setEditing(null);
    if (!e) return;
    const st = useEditor.getState();
    const w = Math.max(e.cover.w, text.length * e.fontSize * 0.52);
    if (e.annotId) {
      if (
        text !==
        useEditor
          .getState()
          .docs.flatMap((d) => d.pages)
          .flatMap((pg) => pg.annotations)
          .find((a) => a.id === e.annotId)?.text
      )
        st.updateAnnotation(page.id, e.annotId, { text, rect: { ...e.rect, w } });
      return;
    }
    if (text === e.te.original) return;
    st.set(
      "selectedAnnot",
      st.addAnnotation(page.id, {
        kind: "textedit",
        color: e.color,
        width: 0,
        rect: { ...e.rect, w },
        cover: e.cover,
        text,
        fontSize: e.fontSize,
        textEdit: e.te,
      }),
    );
  }

  const onDown = (e: RPE) => {
    if (!interactive || e.button !== 0 || editing) return;
    const p = toLocal(e);
    const st = useEditor.getState();
    const target = e.target as Element;
    if (tool === "select") {
      const handle = target.closest("[data-handle]")?.getAttribute("data-handle");
      if (handle) {
        const a = page.annotations.find((x) => x.id === handle);
        setResize({
          id: handle,
          sx: p.x,
          sy: p.y,
          dw: 0,
          dh: 0,
          keep: a?.kind === "image" && a.rect.w ? a.rect.h / a.rect.w : null,
        });
        svg.current!.setPointerCapture(e.pointerId);
        return;
      }
      const id = target.closest("[data-annot]")?.getAttribute("data-annot") ?? null;
      st.set("selectedAnnot", id);
      if (id) {
        setDrag({ id, sx: p.x, sy: p.y, dx: 0, dy: 0 });
        svg.current!.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (tool === "edit-text") {
      void startTextEdit(p);
      return;
    }
    if (tool === "image") {
      const box = imgBoxes.find((b) => inside(b, p));
      if (box && canvasRef.current) {
        const src = canvasRegion(canvasRef.current, page.width, box);
        const id = st.addAnnotation(page.id, {
          kind: "image",
          role: "image",
          color: "#000000",
          width: 0,
          rect: box,
          cover: box,
          src,
          origSrc: src,
          rotation: 0,
          crop: { l: 0, t: 0, r: 0, b: 0 },
        });
        st.set("selectedAnnot", id);
        st.set("tool", "select");
        toast.success("Image ready to edit", {
          description: "Move, resize, rotate, crop or replace it. The original is covered on save.",
        });
        return;
      }
      pickImage((img) => {
        const w = Math.min(220, img.w, page.width - p.x),
          h = w * (img.h / img.w);
        const s2 = useEditor.getState();
        s2.set(
          "selectedAnnot",
          s2.addAnnotation(page.id, {
            kind: "image",
            role: "image",
            color: "#000000",
            width: 0,
            rect: { x: p.x, y: p.y, w, h },
            src: img.src,
            origSrc: img.src,
            rotation: 0,
            crop: { l: 0, t: 0, r: 0, b: 0 },
          }),
        );
        s2.set("tool", "select");
      });
      return;
    }
    if (tool === "sign" || tool === "initials") {
      st.set("pending", { tool, pageId: page.id, x: p.x, y: p.y });
      return;
    }
    if (tool.startsWith("field-")) {
      const type = tool.slice(6) as FieldType;
      const [w, h] = FIELD_SIZE[type];
      const n = page.annotations.filter((a) => a.field?.type === type).length + 1;
      const name = type === "radio" ? "Group1" : `${type[0]!.toUpperCase()}${type.slice(1)}${n}`;
      const id = st.addAnnotation(page.id, {
        kind: "field",
        color: "#0090ff",
        width: 1,
        rect: { x: p.x, y: p.y, w, h },
        field: {
          type,
          name,
          required: false,
          defaultValue: "",
          options: type === "dropdown" ? ["Option 1", "Option 2"] : [],
          option: type === "radio" ? `Choice${n}` : undefined,
          label: type === "button" ? "Submit" : undefined,
        },
      });
      st.set("selectedAnnot", id);
      return;
    }
    const today = new Date().toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    const click: Partial<Record<string, Omit<Annotation, "id">>> = {
      note: {
        kind: "note",
        color: "#f5a524",
        width: 1,
        rect: { x: p.x, y: p.y, w: 22, h: 22 },
        text: "Note",
      },
      freetext: {
        kind: "freetext",
        color,
        width: 1,
        rect: { x: p.x, y: p.y, w: 180, h: 28 },
        text: "Text",
        fontSize: 14,
      },
      date: {
        kind: "freetext",
        color: "#1c1c1c",
        width: 1,
        rect: { x: p.x, y: p.y, w: 120, h: 22 },
        text: today,
        fontSize: 12,
      },
      stamp: {
        kind: "stamp",
        color: "#2f9e44",
        width: 2,
        rect: { x: p.x, y: p.y, w: 150, h: 46 },
        text: "APPROVED",
      },
      callout: {
        kind: "callout",
        color,
        width: 1,
        rect: { x: p.x + 40, y: p.y - 50, w: 160, h: 36 },
        points: [p],
        text: "Callout",
        fontSize: 12,
      },
    };
    if (click[tool]) {
      const id = st.addAnnotation(page.id, click[tool]!);
      st.set("selectedAnnot", id);
      st.set("tool", "select");
      return;
    }
    if (!DRAG_TOOLS.has(tool)) return;
    start.current = p;
    svg.current!.setPointerCapture(e.pointerId);
    setDraft({
      id: "draft",
      kind: tool as Annotation["kind"],
      color: tool === "highlight" ? "#ffd43b" : tool === "link" ? "#0090ff" : color,
      width: strokeWidth,
      rect: { x: p.x, y: p.y, w: 0, h: 0 },
      points: [p, p],
    });
  };

  const onMove = (e: RPE) => {
    if (resize) {
      const p = toLocal(e);
      setResize({ ...resize, dw: p.x - resize.sx, dh: p.y - resize.sy });
      return;
    }
    if (drag) {
      const p = toLocal(e);
      setDrag({ ...drag, dx: p.x - drag.sx, dy: p.y - drag.sy });
      return;
    }
    if (!draft || !start.current) return;
    const p = toLocal(e),
      s = start.current;
    const rect = {
      x: Math.min(s.x, p.x),
      y: Math.min(s.y, p.y),
      w: Math.abs(p.x - s.x),
      h: Math.abs(p.y - s.y),
    };
    if (draft.kind === "ink") {
      const pts = [...(draft.points ?? []), p];
      const xs = pts.map((q) => q.x),
        ys = pts.map((q) => q.y);
      setDraft({
        ...draft,
        points: pts,
        rect: {
          x: Math.min(...xs),
          y: Math.min(...ys),
          w: Math.max(...xs) - Math.min(...xs),
          h: Math.max(...ys) - Math.min(...ys),
        },
      });
    } else setDraft({ ...draft, rect, points: [s, p] });
  };

  const resized = (a: Annotation): Rect => {
    if (!resize || resize.id !== a.id) return a.rect;
    const w = Math.max(8, a.rect.w + resize.dw);
    return { ...a.rect, w, h: resize.keep ? w * resize.keep : Math.max(8, a.rect.h + resize.dh) };
  };

  const onUp = () => {
    const st = useEditor.getState();
    if (resize) {
      const a = page.annotations.find((x) => x.id === resize.id);
      if (a && (Math.abs(resize.dw) > 1 || Math.abs(resize.dh) > 1))
        st.updateAnnotation(page.id, a.id, { rect: resized(a) });
      setResize(null);
      return;
    }
    if (drag) {
      const a = page.annotations.find((x) => x.id === drag.id);
      if (a && (Math.abs(drag.dx) > 1 || Math.abs(drag.dy) > 1)) {
        st.updateAnnotation(page.id, a.id, {
          rect: { ...a.rect, x: a.rect.x + drag.dx, y: a.rect.y + drag.dy },
          ...(a.points
            ? { points: a.points.map((q) => ({ x: q.x + drag.dx, y: q.y + drag.dy })) }
            : {}),
        });
      }
      setDrag(null);
      return;
    }
    if (draft && (draft.rect.w > 3 || draft.rect.h > 3)) {
      const { id: _id, ...rest } = draft;
      void _id;
      let r =
        rest.kind === "ink"
          ? {
              ...rest,
              rect: { ...rest.rect, w: Math.max(rest.rect.w, 1), h: Math.max(rest.rect.h, 1) },
            }
          : rest;
      if (r.kind === "link") {
        const { points: _p, ...noPts } = r;
        void _p;
        r = { ...noPts, href: "https://" };
      }
      st.set("selectedAnnot", st.addAnnotation(page.id, r));
      if (r.kind === "link") st.set("tool", "select");
    }
    setDraft(null);
    start.current = null;
  };

  const onDouble = (e: React.MouseEvent) => {
    if (!interactive || tool !== "select") return;
    const target = (e.target as Element).closest("[data-annot]")?.getAttribute("data-annot");
    const a = target ? page.annotations.find((x) => x.id === target) : null;
    if (a && a.kind !== "textedit") return;
    void startTextEdit(toLocal(e));
  };

  const pageHits = hits.map((h, i) => ({ ...h, i })).filter((h) => h.pageId === page.id);
  const list = draft ? [...page.annotations, draft] : page.annotations;

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${page.width} ${page.height}`}
      className={cn(
        "absolute inset-0 h-full w-full touch-none",
        interactive && tool !== "select" && "cursor-crosshair",
        interactive && tool === "edit-text" && "cursor-text",
      )}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onDoubleClick={onDouble}
    >
      <DecorationLayer page={page} />
      {pageHits.map((h) => (
        <rect
          key={h.i}
          x={h.x}
          y={h.y}
          width={h.w}
          height={h.h}
          className={cn("search-hit", h.i === hitIndex && "stroke-primary")}
          strokeWidth={1.5}
          fill="currentColor"
          style={{ color: "var(--mark)" }}
        />
      ))}
      {imgBoxes.map((b, i) => (
        <rect
          key={i}
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          fill="var(--primary)"
          fillOpacity={0.08}
          className="stroke-primary cursor-pointer"
          strokeDasharray="5 3"
          strokeWidth={1}
        >
          <title>Click to edit this image</title>
        </rect>
      ))}
      <defs>
        <marker
          id={`arr-${page.id}`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10" fill="none" stroke="context-stroke" strokeWidth="1.6" />
        </marker>
      </defs>
      {list.map((a) => {
        const off = drag?.id === a.id ? `translate(${drag.dx} ${drag.dy})` : undefined;
        const shown = { ...a, rect: resized(a) };
        if (editing?.annotId === a.id) return null;
        return (
          <g
            key={a.id}
            data-annot={a.id === "draft" ? undefined : a.id}
            transform={off}
            className={cn(interactive && tool === "select" && "cursor-move")}
          >
            <AnnotShape a={shown} markerId={`arr-${page.id}`} />
            {a.id === selectedId && (
              <>
                <rect
                  x={shown.rect.x - 3}
                  y={shown.rect.y - 3}
                  width={shown.rect.w + 6}
                  height={shown.rect.h + 6}
                  fill="none"
                  className="stroke-primary"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                />
                {interactive && RESIZABLE.has(a.kind) && (
                  <rect
                    data-handle={a.id}
                    x={shown.rect.x + shown.rect.w - 2}
                    y={shown.rect.y + shown.rect.h - 2}
                    width={7}
                    height={7}
                    className="fill-primary cursor-nwse-resize"
                    aria-label="Resize"
                  />
                )}
              </>
            )}
          </g>
        );
      })}
      {editing && (
        <g>
          <rect
            x={editing.cover.x - 1}
            y={editing.cover.y}
            width={editing.cover.w + 2}
            height={editing.cover.h}
            fill="#ffffff"
          />
          <foreignObject
            x={editing.rect.x - 2}
            y={editing.rect.y - 2}
            width={Math.max(editing.rect.w * 1.6, 120)}
            height={editing.rect.h + 4}
          >
            <input
              autoFocus
              defaultValue={editing.text}
              aria-label="Edit text"
              onPointerDown={(e) => e.stopPropagation()}
              onBlur={(e) => commitEdit(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setEditing(null);
                e.stopPropagation();
              }}
              style={{
                font: `${editing.te.italic ? "italic " : ""}${editing.te.bold ? 700 : 400} ${editing.fontSize}px ${fontCss(editing.te.family)}`,
                color: editing.color,
                width: "100%",
                height: "100%",
                padding: "0 2px",
                background: "rgba(255,255,200,.9)",
                border: "1px solid var(--primary)",
                outline: "none",
              }}
            />
          </foreignObject>
        </g>
      )}
    </svg>
  );
}

const fontCss = (f: string) =>
  f === "Times"
    ? "'Times New Roman', Times, serif"
    : f === "Courier"
      ? "'Courier New', Courier, monospace"
      : "Helvetica, Arial, sans-serif";

function DecorationLayer({ page }: { page: PageRef }) {
  const doc = useActiveDoc();
  if (!doc?.decorations.length) return null;
  const index = doc.pages.findIndex((p) => p.id === page.id);
  if (index < 0) return null;
  const ctx = { file: doc.name, date: new Date().toISOString().slice(0, 10) };
  return (
    <g pointerEvents="none">
      {doc.decorations.map((d) => {
        const txt = decorationText(d, doc.pages, index, ctx);
        if (txt === null) return null;
        if (d.type === "watermark") {
          const cx = page.width / 2,
            cy = page.height / 2,
            size = page.width * 0.6;
          return d.image ? (
            <image
              key={d.id}
              href={d.image}
              x={cx - size / 2}
              y={cy - size / 2}
              width={size}
              height={size}
              opacity={d.opacity ?? 0.2}
              transform={`rotate(${-(d.angle ?? 45)} ${cx} ${cy})`}
            />
          ) : (
            <text
              key={d.id}
              x={cx}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={d.fontSize}
              fill={d.color}
              opacity={d.opacity ?? 0.2}
              fontFamily="Helvetica, Arial, sans-serif"
              transform={`rotate(${-(d.angle ?? 45)} ${cx} ${cy})`}
            >
              {txt}
            </text>
          );
        }
        const top =
          d.type === "header" ||
          ((d.type === "pagenum" || d.type === "bates") && d.vertical === "top");
        const y = top ? MARGIN + d.fontSize : page.height - MARGIN;
        const x =
          d.align === "left" ? MARGIN : d.align === "right" ? page.width - MARGIN : page.width / 2;
        return (
          <text
            key={d.id}
            x={x}
            y={y}
            fontSize={d.fontSize}
            fill={d.color}
            fontFamily="Helvetica, Arial, sans-serif"
            textAnchor={d.align === "left" ? "start" : d.align === "right" ? "end" : "middle"}
          >
            {txt}
          </text>
        );
      })}
    </g>
  );
}

/** Fillable overlay for the file's own AcroForm fields. */
function FormLayer({
  page,
  scale,
  interactive,
}: {
  page: PageRef;
  scale: number;
  interactive: boolean;
}) {
  const tool = useEditor((s) => s.tool);
  const values = useActiveDoc()?.formValues ?? {};
  const on = interactive && tool === "select";
  const layerId = useId(); // radio names must be unique per rendered copy (thumbnails share the page)
  const st = useEditor.getState;
  const pct = (r: Rect) => ({
    left: `${(r.x / page.width) * 100}%`,
    top: `${(r.y / page.height) * 100}%`,
    width: `${(r.w / page.width) * 100}%`,
    height: `${(r.h / page.height) * 100}%`,
  });
  return (
    <div
      className={cn("pointer-events-none absolute inset-0", on && "[&>*]:pointer-events-auto")}
      inert={!interactive}
      aria-hidden={!interactive || undefined}
    >
      {page.widgets!.map((w) => {
        const key = formKey(page.srcId, w.name);
        const v = values[key] ?? w.initial;
        const fs = Math.max(6, Math.min(w.rect.h * 0.7, 12)) * scale;
        const common =
          "absolute border border-primary/40 bg-primary/10 text-[#111] focus:outline-2 focus:outline-primary disabled:opacity-70";
        const style = { ...pct(w.rect), fontSize: fs };
        const label = `${w.name}${w.type === "radio" ? ` · ${w.exportValue}` : ""}`;
        if (w.type === "text")
          return w.multiline ? (
            <textarea
              key={w.id}
              aria-label={w.name}
              title={w.name}
              className={cn(common, "resize-none p-0.5 leading-tight")}
              style={style}
              disabled={w.readOnly}
              value={String(v)}
              onChange={(e) => st().setFormValue(key, e.target.value)}
            />
          ) : (
            <input
              key={w.id}
              aria-label={w.name}
              title={w.name}
              className={cn(common, "px-0.5")}
              style={style}
              disabled={w.readOnly}
              value={String(v)}
              onChange={(e) => st().setFormValue(key, e.target.value)}
            />
          );
        if (w.type === "checkbox")
          return (
            <input
              key={w.id}
              type="checkbox"
              aria-label={w.name}
              title={w.name}
              className={cn(common, "m-0 accent-primary")}
              style={pct(w.rect)}
              disabled={w.readOnly}
              checked={!!v}
              onChange={(e) => st().setFormValue(key, e.target.checked)}
            />
          );
        if (w.type === "radio")
          return (
            <input
              key={w.id}
              type="radio"
              name={`${layerId}-${key}`}
              aria-label={label}
              title={label}
              className={cn(common, "m-0 accent-primary")}
              style={pct(w.rect)}
              disabled={w.readOnly}
              checked={v === w.exportValue}
              onChange={() => st().setFormValue(key, w.exportValue ?? "")}
            />
          );
        if (w.type === "dropdown")
          return (
            <select
              key={w.id}
              aria-label={w.name}
              title={w.name}
              className={common}
              style={style}
              disabled={w.readOnly}
              value={String(v)}
              onChange={(e) => st().setFormValue(key, e.target.value)}
            >
              <option value="" />
              {w.options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          );
        return (
          <button
            key={w.id}
            type="button"
            className={cn(common, "text-xs font-semibold text-primary")}
            style={style}
            onClick={() =>
              st().set("pending", {
                tool: "sign",
                pageId: page.id,
                x: w.rect.x,
                y: w.rect.y,
                fit: w.rect,
              })
            }
          >
            Sign here
          </button>
        );
      })}
    </div>
  );
}

function AnnotShape({ a, markerId }: { a: Annotation; markerId: string }) {
  const { x, y, w, h } = a.rect;
  const c = a.color;
  const hitPad = <rect x={x} y={y} width={w} height={h} fill="transparent" />;
  switch (a.kind) {
    case "highlight":
      return (
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          fill={c}
          opacity={0.4}
          style={{ mixBlendMode: "multiply" }}
        />
      );
    case "underline":
      return (
        <g>
          {hitPad}
          <line x1={x} y1={y + h} x2={x + w} y2={y + h} stroke={c} strokeWidth={1.4} />
        </g>
      );
    case "strikeout":
      return (
        <g>
          {hitPad}
          <line x1={x} y1={y + h / 2} x2={x + w} y2={y + h / 2} stroke={c} strokeWidth={1.4} />
        </g>
      );
    case "squiggly": {
      let d = `M${x},${y + h}`;
      for (let i = 0; i < w; i += 4) d += ` L${x + i + 4},${y + h - ((i / 4) % 2 ? 0 : 2)}`;
      return (
        <g>
          {hitPad}
          <path d={d} fill="none" stroke={c} strokeWidth={0.9} />
        </g>
      );
    }
    case "rect":
      return (
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          fill="transparent"
          stroke={c}
          strokeWidth={a.width}
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={x + w / 2}
          cy={y + h / 2}
          rx={w / 2}
          ry={h / 2}
          fill="transparent"
          stroke={c}
          strokeWidth={a.width}
        />
      );
    case "ink":
      return (
        <polyline
          points={(a.points ?? []).map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke={c}
          strokeWidth={a.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "line":
    case "arrow":
    case "measure": {
      const [s, e] = a.points ?? [];
      if (!s || !e) return null;
      const label =
        a.kind === "measure"
          ? `${((Math.hypot(e.x - s.x, e.y - s.y) / 72) * 25.4).toFixed(1)} mm`
          : null;
      return (
        <g>
          <line x1={s.x} y1={s.y} x2={e.x} y2={e.y} stroke="transparent" strokeWidth={10} />
          <line
            x1={s.x}
            y1={s.y}
            x2={e.x}
            y2={e.y}
            stroke={c}
            strokeWidth={a.width}
            markerEnd={a.kind !== "line" ? `url(#${markerId})` : undefined}
            markerStart={a.kind === "measure" ? `url(#${markerId})` : undefined}
          />
          {label && (
            <text
              x={(s.x + e.x) / 2}
              y={(s.y + e.y) / 2 - 5}
              fontSize={10}
              fill={c}
              textAnchor="middle"
              fontFamily="sans-serif"
            >
              {label}
            </text>
          )}
        </g>
      );
    }
    case "note":
      return (
        <g>
          <title>{a.text}</title>
          <rect x={x} y={y} width={w} height={h} rx={3} fill={c} />
          <path
            d={`M${x + 5},${y + 7} h12 M${x + 5},${y + 11} h12 M${x + 5},${y + 15} h8`}
            stroke="#5c3d00"
            strokeWidth={1.2}
          />
        </g>
      );
    case "freetext":
    case "callout":
      return (
        <g>
          {a.kind === "callout" && a.points?.[0] && (
            <line
              x1={a.points[0].x}
              y1={a.points[0].y}
              x2={x}
              y2={y + h / 2}
              stroke={c}
              strokeWidth={1}
            />
          )}
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill={a.kind === "callout" ? "#fffbea" : "transparent"}
            stroke={a.kind === "callout" ? c : "transparent"}
            strokeWidth={1}
          />
          <foreignObject x={x} y={y} width={w} height={h}>
            <div
              style={{
                color: c,
                fontSize: a.fontSize ?? 12,
                lineHeight: 1.2,
                padding: 4,
                fontFamily: "Helvetica, Arial, sans-serif",
                overflow: "hidden",
                height: "100%",
                wordBreak: "break-word",
              }}
            >
              {a.text}
            </div>
          </foreignObject>
        </g>
      );
    case "image": {
      const r = a.rotation ?? 0;
      return (
        <g>
          {a.cover && (
            <rect x={a.cover.x} y={a.cover.y} width={a.cover.w} height={a.cover.h} fill="#ffffff" />
          )}
          <image
            href={a.src}
            x={x}
            y={y}
            width={w}
            height={h}
            preserveAspectRatio="none"
            transform={r ? `rotate(${r} ${x + w / 2} ${y + h / 2})` : undefined}
          />
          <rect x={x} y={y} width={w} height={h} fill="transparent" />
        </g>
      );
    }
    case "textedit": {
      const te = a.textEdit;
      return (
        <g>
          {a.cover && (
            <rect
              x={a.cover.x - 1}
              y={a.cover.y}
              width={a.cover.w + 2}
              height={a.cover.h}
              fill="#ffffff"
            />
          )}
          <rect x={x} y={y} width={w} height={h} fill="transparent" />
          <text
            x={x}
            y={y + (a.fontSize ?? 12) * 0.95}
            fontSize={a.fontSize ?? 12}
            fill={c}
            fontFamily={fontCss(te?.family ?? "Helvetica")}
            fontWeight={te?.bold ? 700 : 400}
            fontStyle={te?.italic ? "italic" : undefined}
            xmlSpace="preserve"
          >
            {a.text}
          </text>
        </g>
      );
    }
    case "link":
      return (
        <g>
          <title>{a.href ? a.href : "Go to page"}</title>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill="#0090ff"
            fillOpacity={0.08}
            stroke="#0090ff"
            strokeDasharray="3 2"
            strokeWidth={0.8}
          />
        </g>
      );
    case "field": {
      const f = a.field!;
      return (
        <g>
          <title>{`${f.type} · ${f.name}${f.required ? " (required)" : ""}`}</title>
          {f.type === "radio" ? (
            <ellipse
              cx={x + w / 2}
              cy={y + h / 2}
              rx={w / 2}
              ry={h / 2}
              fill="#e6f4ff"
              stroke="#0090ff"
              strokeWidth={1}
            />
          ) : (
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={f.type === "button" ? 3 : 0}
              fill={f.type === "button" ? "#cfe8ff" : "#e6f4ff"}
              stroke="#0090ff"
              strokeWidth={1}
              strokeDasharray={f.required ? undefined : "3 2"}
            />
          )}
          {f.type === "checkbox" && f.defaultValue === "true" && (
            <path
              d={`M${x + w * 0.2},${y + h * 0.55} L${x + w * 0.42},${y + h * 0.78} L${x + w * 0.82},${y + h * 0.25}`}
              fill="none"
              stroke="#0b3d91"
              strokeWidth={1.5}
            />
          )}
          {(f.type === "text" || f.type === "dropdown" || f.type === "button") && (
            <text
              x={f.type === "button" ? x + w / 2 : x + 3}
              y={y + h / 2}
              dominantBaseline="central"
              textAnchor={f.type === "button" ? "middle" : "start"}
              fontSize={Math.min(h * 0.55, 11)}
              fill="#0b3d91"
              fontFamily="Helvetica, Arial, sans-serif"
            >
              {f.type === "button" ? f.label : f.defaultValue || f.name}
              {f.type === "dropdown" ? " ▾" : ""}
            </text>
          )}
        </g>
      );
    }
    case "stamp":
      return (
        <g transform={`rotate(-6 ${x + w / 2} ${y + h / 2})`}>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx={4}
            fill="transparent"
            stroke={c}
            strokeWidth={2.5}
          />
          <text
            x={x + w / 2}
            y={y + h / 2}
            dominantBaseline="central"
            textAnchor="middle"
            fontSize={Math.min(h * 0.5, 28)}
            fontWeight={800}
            fill={c}
            fontFamily="Helvetica, Arial, sans-serif"
            letterSpacing={2}
          >
            {a.text}
          </text>
        </g>
      );
  }
}
