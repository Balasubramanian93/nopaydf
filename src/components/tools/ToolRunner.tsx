import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowRight,
  Check,
  Download,
  FileUp,
  Layers,
  Loader2,
  RotateCcw,
  X,
  Camera,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { chainTargets, defaultOptions, type ToolEntry } from "@/tools/catalog";
import { useHandoff } from "@/tools/handoff";
import type { OutFile, Opts } from "@/tools/runners";
import { VisualCompare } from "./VisualCompare";
import { ManualRedact } from "./ManualRedact";

type Step = "upload" | "options" | "working" | "done";

const fmt = (b: number) =>
  b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;

export function ToolRunner({ tool }: { tool: ToolEntry }) {
  const [files, setFiles] = useState<File[]>([]);
  const [opts, setOpts] = useState<Opts>(() => defaultOptions(tool));
  const [batch, setBatch] = useState(false);
  const [step, setStep] = useState<Step>("upload");
  const [pct, setPct] = useState(0);
  const [label, setLabel] = useState("");
  const [results, setResults] = useState<OutFile[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const multi = tool.multiInput || batch;

  // Reset when switching tools; pick up chained files.
  useEffect(() => {
    setOpts(defaultOptions(tool));
    setResults([]);
    setPct(0);
    setBatch(false);
    const handed = useHandoff.getState().take();
    setFiles(handed);
    setStep(
      handed.length
        ? tool.options.length || tool.runtime === "editor"
          ? "options"
          : "options"
        : "upload",
    );
  }, [tool.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const accepts = (f: File) =>
    tool.accept.split(",").some((a) => {
      a = a.trim().toLowerCase();
      if (a.startsWith(".")) return f.name.toLowerCase().endsWith(a);
      if (a.endsWith("/*")) return f.type.startsWith(a.slice(0, -1));
      return f.type === a;
    });
  const add = (list: FileList | File[] | null) => {
    if (!list) return;
    const ok = Array.from(list).filter(accepts);
    if (ok.length < Array.from(list).length)
      toast.error(`Some files were skipped — this tool takes ${tool.acceptLabel}.`);
    if (!ok.length) return;
    setFiles((prev) => (multi ? [...prev, ...ok] : ok.slice(0, 1)));
    setStep("options");
  };
  const move = (i: number, d: number) =>
    setFiles((f) => {
      const n = [...f];
      const [x] = n.splice(i, 1);
      n.splice(i + d, 0, x!);
      return n;
    });

  async function run() {
    if (tool.runtime === "editor" || tool.runtime === "page") {
      useHandoff.getState().put(files.slice(0, 1), tool.slug);
      navigate({ to: tool.runtime === "page" ? (tool.href ?? "/") : "/editor" });
      return;
    }
    setStep("working");
    setPct(0);
    setResults([]);
    try {
      const { runTool, zipOutputs } = await import("@/tools/runners");
      let out: OutFile[];
      if (tool.multiInput)
        out = await runTool(tool.slug, files, opts, (p, l) => {
          setPct(p);
          if (l) setLabel(l);
        });
      else {
        out = [];
        for (const [i, f] of files.entries()) {
          setLabel(files.length > 1 ? `File ${i + 1} of ${files.length}` : "Working…");
          out.push(
            ...(await runTool(tool.slug, [f], opts, (p, l) => {
              setPct(((i + p / 100) / files.length) * 100);
              if (l && files.length === 1) setLabel(l);
            })),
          );
        }
      }
      setResults(
        out.length > 1 ? [await zipOutputs(out, `${tool.slug}-results.zip`), ...out] : out,
      );
      setPct(100);
      setStep("done");
    } catch (e) {
      toast.error((e as Error).message || "Something went wrong.");
      setStep("options");
    }
  }

  const save = (f: OutFile) => {
    const url = URL.createObjectURL(f.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };
  const primary = results[0];
  const pdfOut = results.filter((r) => r.name.endsWith(".pdf"));
  const chain = (slug: string) => {
    const fs = pdfOut.map((r) => new File([r.blob], r.name, { type: "application/pdf" }));
    useHandoff.getState().put(fs.slice(0, 1), tool.slug);
    navigate({ to: "/tools/$slug", params: { slug } });
  };
  const openInEditor = () => {
    useHandoff
      .getState()
      .put(
        pdfOut.map((r) => new File([r.blob], r.name, { type: "application/pdf" })).slice(0, 1),
        tool.slug,
      );
    navigate({ to: "/editor" });
  };
  const reset = () => {
    setFiles([]);
    setResults([]);
    setStep("upload");
  };

  const visibleOpts = tool.options.filter(
    (o) => !o.showIf || String(opts[o.showIf[0]]) === o.showIf[1],
  );
  const canBatch = !tool.multiInput && tool.runtime === "browser";

  return (
    <div className="overflow-hidden rounded-3xl border bg-card shadow-soft">
      <ol className="flex border-b text-sm" aria-label="Progress">
        {(["Upload", "Options", "Download"] as const).map((s, i) => {
          const idx = step === "upload" ? 0 : step === "options" ? 1 : 2;
          return (
            <li
              key={s}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 py-3 font-medium text-muted-foreground",
                i === idx && "text-foreground",
                i < idx && "text-primary",
              )}
            >
              <span
                className={cn(
                  "flex size-6 items-center justify-center rounded-full border text-xs",
                  i === idx && "border-primary bg-primary text-primary-foreground",
                  i < idx && "border-primary text-primary",
                )}
              >
                {i < idx ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className="hidden sm:inline">{s}</span>
            </li>
          );
        })}
      </ol>

      <div className="p-5 sm:p-8">
        {step === "upload" && (
          <>
            <button
              type="button"
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                add(e.dataTransfer.files);
              }}
              className={cn(
                "flex w-full flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed px-6 py-16 text-center transition-colors",
                drag
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-primary/60 hover:bg-muted/50",
              )}
            >
              <span className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-glow">
                {tool.slug === "scan-to-pdf" ? (
                  <Camera className="size-6" />
                ) : (
                  <FileUp className="size-6" />
                )}
              </span>
              <span className="text-lg font-semibold">
                {tool.slug === "scan-to-pdf"
                  ? "Take photos or choose images"
                  : `Drop ${tool.acceptLabel} here`}
              </span>
              <span className="text-sm text-muted-foreground">
                or click to browse{multi ? " — you can add several files" : ""}
              </span>
            </button>
            {canBatch && <BatchToggle batch={batch} setBatch={setBatch} />}
          </>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept={tool.accept}
          multiple={multi}
          {...(tool.slug === "scan-to-pdf" ? { capture: "environment" as const } : {})}
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />

        {step === "options" && (
          <div className="grid gap-8 md:grid-cols-[1fr_1.1fr]">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  {files.length} file{files.length === 1 ? "" : "s"}
                </h3>
                {multi && (
                  <Button variant="ghost" size="sm" onClick={() => input.current?.click()}>
                    + Add more
                  </Button>
                )}
              </div>
              <ul className="space-y-2">
                {files.map((f, i) => (
                  <li
                    key={i}
                    className="flex items-center gap-3 rounded-xl border bg-background px-3 py-2.5 text-sm"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-[10px] font-bold uppercase text-muted-foreground">
                      {f.name.split(".").pop()}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-muted-foreground">{fmt(f.size)}</span>
                    {tool.multiInput && files.length > 1 && (
                      <>
                        <button
                          aria-label="Move up"
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                        >
                          <ArrowUp className="size-4" />
                        </button>
                        <button
                          aria-label="Move down"
                          disabled={i === files.length - 1}
                          onClick={() => move(i, 1)}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                        >
                          <ArrowDown className="size-4" />
                        </button>
                      </>
                    )}
                    <button
                      aria-label={`Remove ${f.name}`}
                      onClick={() => {
                        const n = files.filter((_, k) => k !== i);
                        setFiles(n);
                        if (!n.length) setStep("upload");
                      }}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
              {canBatch && (
                <BatchToggle
                  batch={batch}
                  setBatch={(v) => {
                    setBatch(v);
                    if (!v) setFiles((f) => f.slice(0, 1));
                  }}
                />
              )}
            </div>
            <div className="flex flex-col">
              <h3 className="mb-3 text-sm font-semibold">Options</h3>
              <div className="flex-1 space-y-4">
                {!visibleOpts.length && (
                  <p className="rounded-xl bg-muted/60 p-4 text-sm text-muted-foreground">
                    {tool.runtime === "editor"
                      ? "This tool opens your file in the full editor."
                      : tool.runtime === "page"
                        ? "Next you'll add signers and place their fields."
                        : "No settings needed — just run it."}
                  </p>
                )}
                {visibleOpts.map((o) => (
                  <div
                    key={o.key}
                    className={cn(
                      o.type === "toggle"
                        ? "flex items-center justify-between gap-4"
                        : "space-y-1.5",
                    )}
                  >
                    <Label htmlFor={`o-${o.key}`}>{o.label}</Label>
                    {o.type === "select" && (
                      <Select
                        value={String(opts[o.key])}
                        onValueChange={(v) => setOpts({ ...opts, [o.key]: v })}
                      >
                        <SelectTrigger id={`o-${o.key}`} className="capitalize">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {o.choices.map((c) => (
                            <SelectItem key={c.value} value={c.value} className="capitalize">
                              {c.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {(o.type === "text" || o.type === "password") && (
                      <Input
                        id={`o-${o.key}`}
                        type={o.type}
                        placeholder={o.placeholder}
                        value={String(opts[o.key])}
                        onChange={(e) => setOpts({ ...opts, [o.key]: e.target.value })}
                      />
                    )}
                    {o.type === "file" && (
                      <Input
                        id={`o-${o.key}`}
                        type="file"
                        accept={o.accept}
                        onChange={(e) => setOpts({ ...opts, [o.key]: e.target.files?.[0] ?? null })}
                      />
                    )}
                    {o.type === "number" && (
                      <Input
                        id={`o-${o.key}`}
                        type="number"
                        min={o.min}
                        max={o.max}
                        value={Number(opts[o.key])}
                        onChange={(e) => setOpts({ ...opts, [o.key]: Number(e.target.value) })}
                      />
                    )}
                    {o.type === "toggle" && (
                      <Switch
                        id={`o-${o.key}`}
                        checked={!!opts[o.key]}
                        onCheckedChange={(v) => setOpts({ ...opts, [o.key]: v })}
                      />
                    )}
                    {o.help && <p className="text-xs text-muted-foreground">{o.help}</p>}
                  </div>
                ))}
              </div>
              <Button
                size="lg"
                className="mt-6 w-full"
                onClick={run}
                disabled={!files.length || (tool.slug === "compare-pdf" && files.length < 2)}
              >
                {tool.runtime === "editor"
                  ? "Open in editor"
                  : tool.runtime === "page"
                    ? "Continue"
                    : tool.name}
                <ArrowRight className="size-4" />
              </Button>
            </div>
          </div>
        )}

        {step === "working" && (
          <div className="mx-auto max-w-md py-12 text-center">
            <Loader2 className="mx-auto size-10 animate-spin text-primary" />
            <p className="mt-5 font-semibold">{label || "Working…"}</p>
            <Progress value={pct} className="mt-4" />
            <p className="mt-2 text-xs tabular-nums text-muted-foreground">{Math.round(pct)}%</p>
          </div>
        )}
        {step === "options" && tool.slug === "compare-pdf" && <VisualCompare files={files} />}
        {step === "options" && tool.slug === "redact-pdf" && files[0] && !batch && (
          <ManualRedact
            file={files[0]}
            onResult={(r) => {
              setResults([r]);
              setStep("done");
            }}
          />
        )}

        {step === "done" && (
          <div className="space-y-8">
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-success/15 text-success">
                <Check className="size-7" />
              </span>
              <h3 className="text-xl font-semibold">Your file is ready</h3>
              {primary && (
                <Button size="lg" onClick={() => save(primary)}>
                  <Download className="size-4" />
                  Download {primary.name.endsWith(".zip") ? "all (ZIP)" : primary.name}
                </Button>
              )}
              {primary && files.length === 1 && primary.name.endsWith(".pdf") && (
                <p className="text-sm text-muted-foreground">
                  {fmt(files[0]!.size)} →{" "}
                  <b className="text-foreground">{fmt(primary.blob.size)}</b>
                </p>
              )}
              {results.length > 2 && (
                <ul className="flex max-w-lg flex-wrap justify-center gap-2">
                  {results.slice(1).map((r) => (
                    <li key={r.name}>
                      <Button variant="outline" size="sm" onClick={() => save(r)}>
                        {r.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <Button variant="ghost" size="sm" onClick={reset}>
                <RotateCcw className="size-4" />
                Start over
              </Button>
            </div>
            {pdfOut.length > 0 && (
              <div className="rounded-2xl border bg-muted/40 p-5">
                <p className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <Layers className="size-4 text-primary" />
                  Continue with…
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={openInEditor}>
                    Open in editor
                  </Button>
                  {[...tool.related, ...chainTargets(true, tool.slug).map((t) => t.slug)]
                    .filter((s, i, a) => a.indexOf(s) === i && s !== tool.slug)
                    .slice(0, 9)
                    .map((s) => {
                      const t = chainTargets(true, tool.slug).find((x) => x.slug === s);
                      return t ? (
                        <Button key={s} variant="outline" size="sm" onClick={() => chain(s)}>
                          <t.icon className="size-3.5" />
                          {t.name}
                        </Button>
                      ) : null;
                    })}
                  <Button variant="link" size="sm" asChild>
                    <Link to="/tools">All tools</Link>
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function BatchToggle({ batch, setBatch }: { batch: boolean; setBatch(v: boolean): void }) {
  return (
    <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl border bg-background px-4 py-3 text-sm">
      <span>
        <b>Batch mode</b>{" "}
        <span className="text-muted-foreground">— apply the same settings to many files</span>
      </span>
      <Switch checked={batch} onCheckedChange={setBatch} aria-label="Batch mode" />
    </label>
  );
}
