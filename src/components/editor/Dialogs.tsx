import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useActiveDoc, useEditor } from "@/store/editor";
import { uid, type Decoration, type DecorationType, type HAlign } from "@/engine/types";
import {
  getSavedSigs,
  pickImage,
  setSavedSigs,
  useSavedSigs,
  type SavedSig,
} from "@/editor/images";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Trash2, Upload } from "lucide-react";

const INK = "#1d3b8f";

/** Draw / type / upload a signature or initials, then place it where the user clicked. */
export function SignatureDialog() {
  const pending = useEditor((s) => s.pending);
  const set = useEditor((s) => s.set);
  const saved = useSavedSigs();
  const kind = pending?.tool === "initials" ? "initials" : "signature";
  const [typed, setTyped] = useState("");
  const [font, setFont] = useState<"Caveat" | "Homemade Apple">("Caveat");
  const [remember, setRemember] = useState(true);
  const [tab, setTab] = useState("draw");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    if (pending) {
      setTyped("");
      setHasInk(false);
    }
  }, [pending]);

  const close = () => set("pending", null);

  function place(sig: { src: string; w: number; h: number }, save: boolean) {
    const st = useEditor.getState();
    const p = useEditor.getState().pending;
    if (!p) return;
    const baseW = kind === "initials" ? 70 : 180;
    let rect = { x: p.x, y: p.y, w: baseW, h: baseW * (sig.h / sig.w) };
    if (p.fit) {
      const k = Math.min(p.fit.w / sig.w, p.fit.h / sig.h);
      rect = { x: p.fit.x, y: p.fit.y, w: sig.w * k, h: sig.h * k };
    }
    const id = st.addAnnotation(p.pageId, {
      kind: "image",
      role: kind,
      color: "#000000",
      width: 0,
      rect,
      src: sig.src,
      origSrc: sig.src,
      rotation: 0,
      crop: { l: 0, t: 0, r: 0, b: 0 },
    });
    if (save && remember && !getSavedSigs().some((s) => s.src === sig.src))
      setSavedSigs([...getSavedSigs(), { id: uid(), kind, ...sig }]);
    st.set("selectedAnnot", id);
    st.set("tool", "select");
    close();
  }

  /** Trim transparent edges so the placed signature hugs the ink. */
  function trimmed(c: HTMLCanvasElement) {
    const ctx = c.getContext("2d")!;
    const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
    let x0 = width,
      y0 = height,
      x1 = 0,
      y1 = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (data[(y * width + x) * 4 + 3]! > 8) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
    if (x1 <= x0) return null;
    const pad = 6,
      w = x1 - x0 + pad * 2,
      h = y1 - y0 + pad * 2;
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    out.getContext("2d")!.drawImage(c, x0 - pad, y0 - pad, w, h, 0, 0, w, h);
    return { src: out.toDataURL("image/png"), w, h };
  }

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      (e.clientX - r.left) * (e.currentTarget.width / r.width),
      (e.clientY - r.top) * (e.currentTarget.height / r.height),
    ] as const;
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = e.currentTarget.getContext("2d")!;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.moveTo(...pos(e));
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    ctx.lineTo(...pos(e));
    ctx.stroke();
    setHasInk(true);
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
  };

  async function typedImage() {
    await document.fonts.load(`80px "${font}"`).catch(() => {});
    const c = document.createElement("canvas");
    c.width = 1400;
    c.height = 300;
    const ctx = c.getContext("2d")!;
    ctx.font = `${font === "Caveat" ? 150 : 100}px "${font}"`;
    ctx.fillStyle = INK;
    ctx.textBaseline = "middle";
    ctx.fillText(typed, 20, 150);
    return trimmed(c);
  }

  async function apply() {
    if (tab === "draw") {
      const t = canvas.current && trimmed(canvas.current);
      if (!t) return toast.error("Draw your signature first");
      return place(t, true);
    }
    if (tab === "type") {
      if (!typed.trim()) return toast.error("Type your name first");
      const t = await typedImage();
      if (t) place(t, true);
    }
  }

  const mine = saved.filter((s) => s.kind === kind);
  const title = kind === "initials" ? "Add initials" : "Add signature";

  return (
    <Dialog open={!!pending} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Signatures are kept in memory for this tab only and are never stored.
          </DialogDescription>
        </DialogHeader>
        {mine.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {mine.map((s: SavedSig) => (
              <div key={s.id} className="group relative">
                <button
                  onClick={() => place(s, false)}
                  className="flex h-14 w-32 items-center justify-center rounded-md border bg-paper p-1 hover:border-primary"
                  aria-label="Use saved signature"
                >
                  <img src={s.src} alt="Saved signature" className="max-h-full max-w-full" />
                </button>
                <button
                  aria-label="Remove saved signature"
                  onClick={() => setSavedSigs(getSavedSigs().filter((x) => x.id !== s.id))}
                  className="absolute -right-1.5 -top-1.5 hidden rounded-full bg-destructive p-0.5 text-destructive-foreground group-hover:block"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="draw">Draw</TabsTrigger>
            <TabsTrigger value="type">Type</TabsTrigger>
            <TabsTrigger value="upload">Upload</TabsTrigger>
          </TabsList>
          <TabsContent value="draw">
            <canvas
              ref={canvas}
              width={900}
              height={300}
              aria-label="Signature pad"
              className="h-40 w-full touch-none rounded-md border bg-paper"
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={() => {
                drawing.current = false;
              }}
            />
            <Button variant="ghost" size="sm" className="mt-1" onClick={clear} disabled={!hasInk}>
              Clear
            </Button>
          </TabsContent>
          <TabsContent value="type" className="space-y-2">
            <Input
              autoFocus
              placeholder={kind === "initials" ? "Your initials" : "Your full name"}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-2">
              {(["Caveat", "Homemade Apple"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFont(f)}
                  className={`h-16 truncate rounded-md border bg-paper px-2 text-2xl ${font === f ? "border-primary ring-1 ring-primary" : ""}`}
                  style={{ fontFamily: `"${f}"`, color: INK }}
                >
                  {typed || (kind === "initials" ? "AB" : "Your name")}
                </button>
              ))}
            </div>
          </TabsContent>
          <TabsContent value="upload">
            <Button
              variant="outline"
              className="h-24 w-full border-dashed"
              onClick={() => pickImage((img) => place(img, true))}
            >
              <Upload className="size-4" /> Choose an image of your signature
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              A PNG with a transparent background looks best.
            </p>
          </TabsContent>
        </Tabs>
        <DialogFooter className="items-center gap-3 sm:justify-between">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={remember} onCheckedChange={setRemember} /> Save for reuse
          </label>
          {tab !== "upload" && <Button onClick={apply}>Place on page</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const TITLES: Record<DecorationType, string> = {
  header: "Header / footer",
  footer: "Header / footer",
  pagenum: "Page numbers",
  bates: "Bates numbering",
  watermark: "Watermark",
};

function defaults(type: DecorationType): Decoration {
  const base = {
    id: uid(),
    type,
    align: "center" as HAlign,
    vertical: "bottom" as const,
    fontSize: 10,
    color: "#333333",
    pages: "all" as const,
  };
  if (type === "pagenum") return { ...base, text: "Page {page} of {total}" };
  if (type === "bates")
    return { ...base, text: "", align: "right", prefix: "ABC", start: 1, digits: 6 };
  if (type === "watermark")
    return {
      ...base,
      text: "CONFIDENTIAL",
      fontSize: 64,
      color: "#e5484d",
      opacity: 0.2,
      angle: 45,
    };
  return { ...base, type: "header", text: "{file}", align: "left" };
}

export function DecorationDialog() {
  const dlg = useEditor((s) => s.decorDialog);
  const set = useEditor((s) => s.set);
  const doc = useActiveDoc();
  const [d, setD] = useState<Decoration | null>(null);
  const [scope, setScope] = useState<"all" | "selected">("all");

  useEffect(() => {
    if (!dlg) return;
    const existing = doc?.decorations.find((x) => x.id === dlg.editId);
    setD(existing ?? defaults(dlg.type));
    setScope(existing && existing.pages !== "all" ? "selected" : "all");
  }, [dlg]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc || !d) return null;
  const upd = (p: Partial<Decoration>) => setD({ ...d, ...p });
  const selectedIds = doc.selected.length ? doc.selected : [doc.pages[doc.current]!.id];
  const close = () => {
    set("decorDialog", null);
    setD(null);
  };
  const apply = () => {
    const pages =
      scope === "all" ? "all" : d.pages !== "all" && dlg?.editId ? d.pages : selectedIds;
    useEditor.getState().upsertDecoration({ ...d, pages });
    toast.success(`${TITLES[d.type]} applied`);
    close();
  };

  return (
    <Dialog open={!!dlg} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{TITLES[d.type]}</DialogTitle>
          <DialogDescription>
            Shown live on the pages and printed into the file when you save.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {(d.type === "header" || d.type === "footer") && (
            <Choice
              label="Position"
              value={d.type}
              options={[
                ["header", "Top"],
                ["footer", "Bottom"],
              ]}
              onChange={(v) => upd({ type: v as DecorationType })}
            />
          )}
          {(d.type === "pagenum" || d.type === "bates") && (
            <Choice
              label="Position"
              value={d.vertical}
              options={[
                ["top", "Top"],
                ["bottom", "Bottom"],
              ]}
              onChange={(v) => upd({ vertical: v as "top" | "bottom" })}
            />
          )}
          {d.type !== "watermark" && (
            <Choice
              label="Align"
              value={d.align}
              options={[
                ["left", "Left"],
                ["center", "Center"],
                ["right", "Right"],
              ]}
              onChange={(v) => upd({ align: v as HAlign })}
            />
          )}
          {d.type === "bates" ? (
            <div className="grid grid-cols-3 gap-2">
              <Field label="Prefix">
                <Input value={d.prefix} onChange={(e) => upd({ prefix: e.target.value })} />
              </Field>
              <Field label="Start at">
                <Input
                  type="number"
                  min={0}
                  value={d.start}
                  onChange={(e) => upd({ start: Math.max(0, +e.target.value || 0) })}
                />
              </Field>
              <Field label="Digits">
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={d.digits}
                  onChange={(e) => upd({ digits: Math.min(12, Math.max(1, +e.target.value || 6)) })}
                />
              </Field>
            </div>
          ) : d.type === "watermark" ? (
            <>
              <Choice
                label="Type"
                value={d.image ? "image" : "text"}
                options={[
                  ["text", "Text"],
                  ["image", "Image"],
                ]}
                onChange={(v) =>
                  v === "text"
                    ? upd({ image: undefined })
                    : pickImage((img) => upd({ image: img.src }))
                }
              />
              {d.image ? (
                <div className="flex items-center gap-2">
                  <img src={d.image} alt="Watermark" className="h-12 rounded border bg-paper" />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => pickImage((img) => upd({ image: img.src }))}
                  >
                    Change image
                  </Button>
                </div>
              ) : (
                <Field label="Text">
                  <Input value={d.text} onChange={(e) => upd({ text: e.target.value })} />
                </Field>
              )}
              <Field label={`Opacity · ${Math.round((d.opacity ?? 0.2) * 100)}%`}>
                <Slider
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={[d.opacity ?? 0.2]}
                  onValueChange={([v = 0.2]) => upd({ opacity: v })}
                />
              </Field>
              <Field label={`Angle · ${d.angle ?? 45}°`}>
                <Slider
                  min={-90}
                  max={90}
                  step={5}
                  value={[d.angle ?? 45]}
                  onValueChange={([v = 45]) => upd({ angle: v })}
                />
              </Field>
            </>
          ) : (
            <Field label="Text">
              <Input value={d.text} onChange={(e) => upd({ text: e.target.value })} />
              <span className="text-xs text-muted-foreground">
                Use {"{page}"}, {"{total}"}, {"{date}"}, {"{file}"}
              </span>
            </Field>
          )}
          {!d.image && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Font size">
                <Input
                  type="number"
                  min={6}
                  max={144}
                  value={d.fontSize}
                  onChange={(e) => upd({ fontSize: Math.max(6, +e.target.value || 10) })}
                />
              </Field>
              <Field label="Colour">
                <Input
                  type="color"
                  value={d.color}
                  onChange={(e) => upd({ color: e.target.value })}
                  className="h-9 p-1"
                />
              </Field>
            </div>
          )}
          <Choice
            label="Apply to"
            value={scope}
            options={[
              ["all", "All pages"],
              [
                "selected",
                `Selected (${dlg?.editId && d.pages !== "all" ? d.pages.length : selectedIds.length})`,
              ],
            ]}
            onChange={(v) => setScope(v as "all" | "selected")}
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button onClick={apply}>Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange(v: string): void;
}) {
  return (
    <Field label={label}>
      <div className="flex gap-1">
        {options.map(([v, l]) => (
          <Button
            key={v}
            type="button"
            size="sm"
            variant={value === v ? "default" : "outline"}
            className="flex-1"
            onClick={() => onChange(v)}
          >
            {l}
          </Button>
        ))}
      </div>
    </Field>
  );
}
