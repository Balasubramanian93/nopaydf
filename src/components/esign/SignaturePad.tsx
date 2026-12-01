import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const INK = "#1d3b8f";

/** Crop to the drawn pixels and return a PNG data URL. */
function trimmed(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d")!;
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width,
    y0 = height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3]! > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad);
  y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

export function SignaturePad({
  open,
  onOpenChange,
  kind,
  defaultName,
  onAdopt,
}: {
  open: boolean;
  onOpenChange(v: boolean): void;
  kind: "signature" | "initials" | "stamp";
  defaultName: string;
  onAdopt(dataUrl: string, name: string, method: "typed" | "drawn" | "image"): void;
}) {
  const [tab, setTab] = useState(kind === "stamp" ? "upload" : "type");
  const [name, setName] = useState(defaultName);
  const [font, setFont] = useState<"Caveat" | "Homemade Apple">("Caveat");
  const [upload, setUpload] = useState<string | null>(null);
  const draw = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => setName(defaultName), [defaultName]);

  const text =
    kind === "initials"
      ? name
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => w[0]!.toUpperCase())
          .join("")
      : name;

  async function typed() {
    await document.fonts.load(`80px "${font}"`).catch(() => {});
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 300;
    const ctx = c.getContext("2d")!;
    ctx.font = `${font === "Caveat" ? 150 : 100}px "${font}"`;
    ctx.fillStyle = INK;
    ctx.textBaseline = "middle";
    ctx.fillText(text, 30, 150, 1140);
    return trimmed(c);
  }

  async function adopt() {
    let src: string | null = null;
    if (tab === "type") src = text.trim() ? await typed() : null;
    else if (tab === "draw") src = draw.current ? trimmed(draw.current) : null;
    else src = upload;
    if (!src) return;
    onAdopt(src, name.trim(), tab === "type" ? "typed" : tab === "draw" ? "drawn" : "image");
    onOpenChange(false);
  }

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - r.left) / r.width) * e.currentTarget.width,
      ((e.clientY - r.top) / r.height) * e.currentTarget.height,
    ] as const;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {kind === "stamp"
              ? "Upload your stamp"
              : kind === "initials"
                ? "Your initials"
                : "Your signature"}
          </DialogTitle>
          <DialogDescription>
            Used for every {kind} field you're asked to fill in this document.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <label className="text-sm font-medium" htmlFor="sig-name">
            Full name
          </label>
          <Input id="sig-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="type">Type</TabsTrigger>
            <TabsTrigger value="draw">Draw</TabsTrigger>
            <TabsTrigger value="upload">Image</TabsTrigger>
          </TabsList>
          <TabsContent value="type" className="space-y-3">
            {(["Caveat", "Homemade Apple"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFont(f)}
                className={`flex h-20 w-full items-center rounded-lg border px-4 text-left text-4xl ${font === f ? "border-primary ring-2 ring-primary/30" : ""}`}
                style={{ fontFamily: `"${f}"`, color: INK, fontSize: f === "Caveat" ? 40 : 28 }}
              >
                {text || "Your name"}
              </button>
            ))}
          </TabsContent>
          <TabsContent value="draw">
            <canvas
              ref={draw}
              width={900}
              height={260}
              className="h-40 w-full touch-none rounded-lg border bg-white"
              aria-label={`Draw your ${kind}`}
              onPointerDown={(e) => {
                drawing.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                const ctx = e.currentTarget.getContext("2d")!;
                const [x, y] = pos(e);
                ctx.beginPath();
                ctx.moveTo(x, y);
              }}
              onPointerMove={(e) => {
                if (!drawing.current) return;
                const ctx = e.currentTarget.getContext("2d")!;
                const [x, y] = pos(e);
                ctx.lineTo(x, y);
                ctx.strokeStyle = INK;
                ctx.lineWidth = 5;
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                ctx.stroke();
                setDrawn(true);
              }}
              onPointerUp={() => {
                drawing.current = false;
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              className="mt-1"
              onClick={() => {
                draw.current?.getContext("2d")?.clearRect(0, 0, 900, 260);
                setDrawn(false);
              }}
            >
              Clear
            </Button>
          </TabsContent>
          <TabsContent value="upload" className="space-y-2">
            <Input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const img = new Image();
                img.src = URL.createObjectURL(f);
                await img.decode();
                const c = document.createElement("canvas");
                c.width = img.naturalWidth;
                c.height = img.naturalHeight;
                c.getContext("2d")!.drawImage(img, 0, 0);
                setUpload(c.toDataURL("image/png"));
              }}
            />
            {upload && (
              <img
                src={upload}
                alt="Uploaded signature"
                className="max-h-24 rounded border bg-white"
              />
            )}
          </TabsContent>
        </Tabs>
        <p className="text-xs text-muted-foreground">
          By selecting Adopt, you agree that this {kind} is the electronic representation of your{" "}
          {kind} for all purposes when you use it on documents.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={adopt}
            disabled={
              (tab === "type" && !text.trim()) ||
              (tab === "draw" && !drawn) ||
              (tab === "upload" && !upload)
            }
          >
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
