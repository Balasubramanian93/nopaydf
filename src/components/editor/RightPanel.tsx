import { useState } from "react";
import { useActiveDoc, useEditor } from "@/store/editor";
import { getTools } from "@/editor/registry";
import {
  pageOps,
  extractSelected,
  splitByBookmarks,
  splitByRanges,
  splitBySize,
  mergeFiles,
  pickFiles,
} from "@/editor/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  Combine,
  Copy,
  FileOutput,
  FilePlus2,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  ImageUp,
  AlertTriangle,
  Pencil,
  Heading,
  ListOrdered,
  Barcode,
  Droplets,
} from "lucide-react";
import type { Annotation, PageRef } from "@/engine/types";
import { cropDataUrl, pickImage } from "@/editor/images";

const SWATCHES = ["#e5484d", "#f76b15", "#ffd43b", "#2f9e44", "#0090ff", "#8e4ec6", "#1c1c1c"];

export function RightPanel() {
  const doc = useActiveDoc();
  const { tool, color, strokeWidth, selectedAnnot, set } = useEditor();
  const page = doc?.pages.find((p) => p.annotations.some((a) => a.id === selectedAnnot));
  const annot = page?.annotations.find((a) => a.id === selectedAnnot);
  const st = useEditor.getState;
  const toolDef = getTools().find((t) => t.id === tool);

  const curColor = annot?.color ?? color;
  const curWidth = annot?.width ?? strokeWidth;
  const setColor = (c: string) =>
    annot && page ? st().updateAnnotation(page.id, annot.id, { color: c }) : set("color", c);

  return (
    <aside
      className="flex h-full w-64 shrink-0 flex-col overflow-auto border-l bg-panel"
      aria-label="Properties"
    >
      <Section title={annot ? `Selected · ${annot.kind}` : (toolDef?.label ?? "Properties")}>
        {annot && page && <KindProps a={annot} page={page} />}
        {(!annot || !["image", "field", "link"].includes(annot.kind)) && (
          <>
            <Label className="text-xs text-muted-foreground">Color</Label>
            <div className="flex flex-wrap gap-1.5">
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  aria-label={`Color ${c}`}
                  onClick={() => setColor(c)}
                  className="size-6 rounded-full border-2 transition-transform hover:scale-110"
                  style={{
                    background: c,
                    borderColor: curColor === c ? "var(--foreground)" : "transparent",
                  }}
                />
              ))}
            </div>
            {annot?.kind !== "textedit" && (
              <>
                <Label className="mt-3 text-xs text-muted-foreground">Stroke · {curWidth}pt</Label>
                <Slider
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={[curWidth]}
                  onValueChange={([v = 1]) =>
                    annot && page
                      ? st().updateAnnotation(page.id, annot.id, { width: v })
                      : set("strokeWidth", v)
                  }
                />
              </>
            )}
          </>
        )}
        {annot && page && annot.text !== undefined && annot.kind !== "textedit" && (
          <>
            <Label className="mt-3 text-xs text-muted-foreground">Text</Label>
            <Textarea
              key={annot.id}
              defaultValue={annot.text}
              rows={3}
              onBlur={(e) =>
                e.target.value !== annot.text &&
                st().updateAnnotation(page.id, annot.id, { text: e.target.value })
              }
            />
            {annot.fontSize && (
              <>
                <Label className="mt-3 text-xs text-muted-foreground">Font size</Label>
                <Input
                  type="number"
                  min={6}
                  max={72}
                  defaultValue={annot.fontSize}
                  key={annot.id + "fs"}
                  onBlur={(e) =>
                    st().updateAnnotation(page.id, annot.id, { fontSize: +e.target.value || 12 })
                  }
                />
              </>
            )}
            <Label className="mt-3 text-xs text-muted-foreground">Box width</Label>
            <Input
              type="number"
              min={10}
              defaultValue={Math.round(annot.rect.w)}
              key={annot.id + "w"}
              onBlur={(e) =>
                st().updateAnnotation(page.id, annot.id, {
                  rect: { ...annot.rect, w: +e.target.value || annot.rect.w },
                })
              }
            />
          </>
        )}
        {annot && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3 w-full text-destructive"
            onClick={() => st().deleteAnnotation(annot.id)}
          >
            <Trash2 className="size-4" /> Delete annotation
          </Button>
        )}
      </Section>
      {doc && <MarksSection />}
      {doc && <PageSection />}
    </aside>
  );
}

function PageSection() {
  const doc = useActiveDoc()!;
  const [ranges, setRanges] = useState("1-2, 3-");
  const [mb, setMb] = useState(5);
  const n = doc.selected.length || 1;
  return (
    <>
      <Separator />
      <Section title={`Pages · ${n} selected`}>
        <div className="grid grid-cols-2 gap-1.5">
          <Op icon={RotateCcw} label="Rotate left" onClick={() => pageOps.rotate(-90)} />
          <Op icon={RotateCw} label="Rotate right" onClick={() => pageOps.rotate(90)} />
          <Op icon={Copy} label="Duplicate" onClick={pageOps.duplicate} />
          <Op icon={FilePlus2} label="Blank page" onClick={pageOps.insertBlank} />
          <Op icon={FileOutput} label="Extract" onClick={extractSelected} />
          <Op icon={Trash2} label="Delete" onClick={pageOps.remove} />
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="mt-1 w-full"
          onClick={() => pickFiles(mergeFiles)}
        >
          <Combine className="size-4" /> Merge PDFs into this one
        </Button>
      </Section>
      <Separator />
      <Section title="Split">
        <Label className="text-xs text-muted-foreground">By page ranges</Label>
        <div className="flex gap-1.5">
          <Input
            value={ranges}
            onChange={(e) => setRanges(e.target.value)}
            aria-label="Page ranges"
          />
          <Button
            size="icon"
            variant="secondary"
            onClick={() => splitByRanges(ranges)}
            aria-label="Split by ranges"
          >
            <Scissors className="size-4" />
          </Button>
        </div>
        <Label className="mt-3 text-xs text-muted-foreground">By max file size (MB)</Label>
        <div className="flex gap-1.5">
          <Input
            type="number"
            min={0.1}
            step={0.5}
            value={mb}
            onChange={(e) => setMb(+e.target.value)}
            aria-label="Max size in MB"
          />
          <Button
            size="icon"
            variant="secondary"
            onClick={() => splitBySize(mb)}
            aria-label="Split by size"
          >
            <Scissors className="size-4" />
          </Button>
        </div>
        <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={splitByBookmarks}>
          Split at bookmarks
        </Button>
      </Section>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 p-4">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      {children}
    </div>
  );
}
function Op({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Copy;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button variant="outline" size="sm" className="justify-start text-xs" onClick={onClick}>
      <Icon className="size-3.5" />
      {label}
    </Button>
  );
}

function KindProps({ a, page }: { a: Annotation; page: PageRef }) {
  const st = useEditor.getState;
  const up = (patch: Partial<Annotation>) => st().updateAnnotation(page.id, a.id, patch);
  const doc = useActiveDoc()!;
  if (a.kind === "image") {
    const crop = a.crop ?? { l: 0, t: 0, r: 0, b: 0 };
    const setCrop = async (k: keyof typeof crop, v: number) => {
      const next = { ...crop, [k]: v };
      if (next.l + next.r > 0.9 || next.t + next.b > 0.9 || !a.origSrc) return;
      const r = await cropDataUrl(a.origSrc, next);
      up({ crop: next, src: r.src, rect: { ...a.rect, h: a.rect.w * (r.h / r.w) } });
    };
    return (
      <div className="mb-2 grid gap-2">
        <Label className="text-xs text-muted-foreground">Rotate · {a.rotation ?? 0}°</Label>
        <Slider
          min={-180}
          max={180}
          step={1}
          value={[a.rotation ?? 0]}
          onValueCommit={([v = 0]) => up({ rotation: v })}
        />
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            aria-label="Rotate image left 90°"
            onClick={() => up({ rotation: (((a.rotation ?? 0) - 90 + 540) % 360) - 180 })}
          >
            <RotateCcw className="size-3.5" />
            90°
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            aria-label="Rotate image right 90°"
            onClick={() => up({ rotation: (((a.rotation ?? 0) + 90 + 540) % 360) - 180 })}
          >
            <RotateCw className="size-3.5" />
            90°
          </Button>
        </div>
        <Label className="mt-1 text-xs text-muted-foreground">Crop (%)</Label>
        <div className="grid grid-cols-2 gap-1.5">
          {(["l", "r", "t", "b"] as const).map((k) => (
            <label key={k} className="flex items-center gap-1 text-xs text-muted-foreground">
              {{ l: "Left", r: "Right", t: "Top", b: "Bottom" }[k]}
              <Input
                type="number"
                min={0}
                max={45}
                key={a.id + k + crop[k]}
                defaultValue={Math.round(crop[k] * 100)}
                className="h-7 px-1.5"
                onBlur={(e) =>
                  void setCrop(k, Math.min(45, Math.max(0, +e.target.value || 0)) / 100)
                }
              />
            </label>
          ))}
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            pickImage((img) =>
              up({
                src: img.src,
                origSrc: img.src,
                crop: { l: 0, t: 0, r: 0, b: 0 },
                rect: { ...a.rect, h: a.rect.w * (img.h / img.w) },
              }),
            )
          }
        >
          <ImageUp className="size-4" /> Replace image
        </Button>
        {a.cover && (
          <p className="text-xs text-muted-foreground">
            The original image is covered with white when you save.
          </p>
        )}
      </div>
    );
  }
  if (a.kind === "textedit" && a.textEdit) {
    const te = a.textEdit;
    return (
      <div className="mb-2 grid gap-2 text-xs">
        <p className="text-muted-foreground">Original: “{te.original}”</p>
        {!te.fontAvailable && (
          <p className="flex gap-1.5 rounded-md bg-destructive/10 p-2 text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            Font “{te.fontName.replace(/^[A-Z]{6}\+/, "")}” isn't available; using {te.family}
            {te.bold ? " Bold" : ""}.
          </p>
        )}
        <Label className="text-muted-foreground">Text</Label>
        <Input
          key={a.id + a.text}
          defaultValue={a.text}
          onBlur={(e) => e.target.value !== a.text && up({ text: e.target.value })}
        />
        <Label className="text-muted-foreground">Font size</Label>
        <Input
          type="number"
          min={4}
          max={96}
          step={0.5}
          key={a.id + "fs"}
          defaultValue={a.fontSize}
          onBlur={(e) => up({ fontSize: +e.target.value || a.fontSize })}
        />
        <p className="flex items-center gap-1 text-muted-foreground">
          <Pencil className="size-3" />
          Double-click the text on the page to edit inline.
        </p>
      </div>
    );
  }
  if (a.kind === "link") {
    const internal = a.href === undefined;
    const target = doc.pages.findIndex((p) => p.id === a.targetPageId);
    return (
      <div className="mb-2 grid gap-2">
        <div className="flex gap-1">
          <Button
            size="sm"
            variant={!internal ? "default" : "outline"}
            className="flex-1"
            onClick={() => up({ href: a.href ?? "https://", targetPageId: undefined })}
          >
            Web address
          </Button>
          <Button
            size="sm"
            variant={internal ? "default" : "outline"}
            className="flex-1"
            onClick={() =>
              up({ href: undefined, targetPageId: a.targetPageId ?? doc.pages[0]!.id })
            }
          >
            Page
          </Button>
        </div>
        {internal ? (
          <>
            <Label className="text-xs text-muted-foreground">
              Go to page (1–{doc.pages.length})
            </Label>
            <Input
              type="number"
              min={1}
              max={doc.pages.length}
              key={a.id + target}
              defaultValue={target + 1}
              onBlur={(e) => {
                const i = Math.min(doc.pages.length, Math.max(1, +e.target.value || 1)) - 1;
                up({ targetPageId: doc.pages[i]!.id });
              }}
            />
          </>
        ) : (
          <>
            <Label className="text-xs text-muted-foreground">URL</Label>
            <Input
              key={a.id + a.href}
              defaultValue={a.href}
              placeholder="https://example.com"
              onBlur={(e) => {
                let v = e.target.value.trim();
                if (v && !/^[a-z]+:/i.test(v)) v = "https://" + v;
                if (v !== a.href) up({ href: v });
              }}
            />
            {a.href && a.href !== "https://" && (
              <a
                href={a.href}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-primary underline"
              >
                Open link
              </a>
            )}
          </>
        )}
      </div>
    );
  }
  if (a.kind === "field" && a.field) {
    const f = a.field;
    const upF = (p: Partial<typeof f>) => up({ field: { ...f, ...p } });
    return (
      <div className="mb-2 grid gap-2">
        <Label className="text-xs text-muted-foreground">
          {f.type === "radio" ? "Group name" : "Field name"}
        </Label>
        <Input
          key={a.id + "n" + f.name}
          defaultValue={f.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== f.name &&
            upF({ name: e.target.value.trim() })
          }
        />
        {f.type === "radio" && (
          <>
            <Label className="text-xs text-muted-foreground">This option's value</Label>
            <Input
              key={a.id + "o" + f.option}
              defaultValue={f.option}
              onBlur={(e) => e.target.value !== f.option && upF({ option: e.target.value })}
            />
          </>
        )}
        {f.type === "button" && (
          <>
            <Label className="text-xs text-muted-foreground">Caption</Label>
            <Input
              key={a.id + "l" + f.label}
              defaultValue={f.label}
              onBlur={(e) => upF({ label: e.target.value })}
            />
          </>
        )}
        {f.type === "dropdown" && (
          <>
            <Label className="text-xs text-muted-foreground">Choices (one per line)</Label>
            <Textarea
              key={a.id + "c" + f.options.join("|")}
              rows={3}
              defaultValue={f.options.join("\n")}
              onBlur={(e) =>
                upF({
                  options: e.target.value
                    .split("\n")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
          </>
        )}
        {f.type !== "button" && (
          <label className="flex items-center justify-between text-sm">
            Required <Switch checked={f.required} onCheckedChange={(v) => upF({ required: v })} />
          </label>
        )}
        {f.type === "checkbox" && (
          <label className="flex items-center justify-between text-sm">
            Checked by default{" "}
            <Switch
              checked={f.defaultValue === "true"}
              onCheckedChange={(v) => upF({ defaultValue: v ? "true" : "" })}
            />
          </label>
        )}
        {f.type === "radio" && (
          <label className="flex items-center justify-between text-sm">
            Selected by default{" "}
            <Switch
              checked={!!f.option && f.defaultValue === f.option}
              onCheckedChange={(v) => {
                st().commit((pages) =>
                  pages.map((p) => ({
                    ...p,
                    annotations: p.annotations.map((x) =>
                      x.field?.type === "radio" && x.field.name === f.name
                        ? { ...x, field: { ...x.field, defaultValue: v ? (f.option ?? "") : "" } }
                        : x,
                    ),
                  })),
                );
              }}
            />
          </label>
        )}
        {(f.type === "text" || f.type === "dropdown") && (
          <>
            <Label className="text-xs text-muted-foreground">Default value</Label>
            <Input
              key={a.id + "d" + f.defaultValue}
              defaultValue={f.defaultValue}
              onBlur={(e) =>
                e.target.value !== f.defaultValue && upF({ defaultValue: e.target.value })
              }
            />
          </>
        )}
      </div>
    );
  }
  return null;
}

function MarksSection() {
  const doc = useActiveDoc()!;
  const set = useEditor((s) => s.set);
  const label = (t: string) =>
    ({
      header: "Header",
      footer: "Footer",
      pagenum: "Page numbers",
      bates: "Bates",
      watermark: "Watermark",
    })[t] ?? t;
  return (
    <>
      <Separator />
      <Section title="Headers, numbers & watermarks">
        <div className="grid grid-cols-2 gap-1.5">
          <Op
            icon={Heading}
            label="Header/footer"
            onClick={() => set("decorDialog", { type: "header" })}
          />
          <Op
            icon={ListOrdered}
            label="Page numbers"
            onClick={() => set("decorDialog", { type: "pagenum" })}
          />
          <Op icon={Barcode} label="Bates" onClick={() => set("decorDialog", { type: "bates" })} />
          <Op
            icon={Droplets}
            label="Watermark"
            onClick={() => set("decorDialog", { type: "watermark" })}
          />
        </div>
        {doc.decorations.map((d) => (
          <div key={d.id} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
            <button
              className="min-w-0 flex-1 truncate text-left"
              onClick={() => set("decorDialog", { type: d.type, editId: d.id })}
            >
              <span className="font-medium">{label(d.type)}</span>{" "}
              <span className="text-muted-foreground">
                · {d.pages === "all" ? "all pages" : `${d.pages.length} page(s)`}
              </span>
            </button>
            <button
              aria-label={`Remove ${label(d.type)}`}
              onClick={() => useEditor.getState().removeDecoration(d.id)}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
      </Section>
    </>
  );
}
