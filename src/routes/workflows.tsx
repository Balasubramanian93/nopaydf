import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, Download, Plus, Trash2, Play } from "lucide-react";
import { toast } from "sonner";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { pageMeta } from "@/platform/meta";
import { templates, type WorkflowStep } from "@/platform/workflows";
import { TOOLS, defaultOptions } from "@/tools/catalog";
import { useHandoff } from "@/tools/handoff";
import type { OutFile } from "@/tools/runners";
export const Route = createFileRoute("/workflows")({
  head: () =>
    pageMeta(
      "PDF workflows",
      "Batch PDF workflows for signing, anonymizing, archiving and review.",
    ),
  component: Workflows,
});
function Workflows() {
  const navigate = useNavigate();
  const [selected, setSelected] = useState("contract");
  const [steps, setSteps] = useState<WorkflowStep[]>(templates[0]?.steps ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [results, setResults] = useState<OutFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [status, setStatus] = useState("");
  const [saved, setSaved] = useState<{ name: string; steps: WorkflowStep[] }[]>([]);
  const [name, setName] = useState("");
  const eligible = TOOLS.filter(
    (t) =>
      t.runtime === "browser" &&
      !t.multiInput &&
      ["optimize", "edit", "security"].includes(t.category) &&
      !["compare-pdf", "verify-signatures"].includes(t.slug) &&
      !t.options.some((o) => o.type === "file"),
  );
  async function run() {
    setBusy(true);
    setResults([]);
    try {
      const { runTool, zipOutputs } = await import("@/tools/runners");
      const output: OutFile[] = [];
      for (const [i, file] of files.entries()) {
        let current = file;
        for (const [j, step] of steps.entries()) {
          const tool = TOOLS.find((t) => t.slug === step.tool);
          if (!tool) throw new Error("Unknown workflow tool");
          setStatus(`${file.name} · ${tool.name}`);
          const result = await runTool(
            step.tool,
            [current],
            { ...defaultOptions(tool), ...step.options },
            (p) => setPct(((i + (j + p / 100) / steps.length) / files.length) * 100),
          );
          const next = result[0];
          if (!next) throw new Error("Step produced no output");
          current = new File([next.blob], next.name, { type: next.blob.type });
        }
        output.push({ name: current.name, blob: current });
      }
      setResults(
        output.length > 1 ? [await zipOutputs(output, "workflow-results.zip"), ...output] : output,
      );
      setPct(100);
      setStatus("Complete");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function saveTemplate() {
    if (!name.trim()) return;
    const next = [...saved, { name: name.trim(), steps }];
    setSaved(next);
    setName("");
    toast.success("Template kept for this session (not stored)");
  }
  return (
    <SiteLayout>
      <div className="mx-auto max-w-6xl px-6 py-10">
        <h1 className="font-display text-3xl font-bold">PDF workflows</h1>
        <div className="mt-8 grid gap-8 md:grid-cols-[260px_1fr]">
          <nav className="space-y-2">
            {templates.map((t) => (
              <Button
                key={t.id}
                variant={selected === t.id ? "secondary" : "ghost"}
                className="h-auto w-full justify-start whitespace-normal py-3 text-left"
                onClick={() => {
                  setSelected(t.id);
                  setSteps(t.steps);
                  setResults([]);
                }}
              >
                {t.name}
              </Button>
            ))}
            {saved.map((t, i) => (
              <Button
                key={i}
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setSelected("custom");
                  setSteps(t.steps);
                }}
              >
                {t.name}
              </Button>
            ))}
          </nav>
          <section className="space-y-5">
            <Input
              type="file"
              accept=".pdf"
              multiple
              aria-label="Workflow PDFs"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            <p className="text-sm text-muted-foreground">{files.length} files selected</p>
            <ol className="space-y-3">
              {steps.map((s, i) => (
                <li className="flex flex-wrap items-center gap-3 border-b pb-3" key={i}>
                  <span className="text-sm text-muted-foreground">{i + 1}</span>
                  <Select
                    value={s.tool}
                    onValueChange={(tool) =>
                      setSteps((st) => st.map((s, k) => (k === i ? { tool, options: {} } : s)))
                    }
                  >
                    <SelectTrigger className="w-56">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {eligible.map((t) => (
                        <SelectItem key={t.slug} value={t.slug}>
                          {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {s.tool === "redact-pdf" && (
                    <Input
                      className="w-56"
                      aria-label="Redaction keywords"
                      placeholder="Keywords, separated by commas"
                      value={String(s.options["terms"] ?? "")}
                      onChange={(e) =>
                        setSteps((st) =>
                          st.map((s, k) =>
                            k === i
                              ? {
                                  ...s,
                                  options: {
                                    ...s.options,
                                    terms: e.target.value,
                                    emails: true,
                                    numbers: true,
                                  },
                                }
                              : s,
                          ),
                        )
                      }
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove workflow step"
                    onClick={() => setSteps((st) => st.filter((_, k) => k !== i))}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ol>
            <Button
              variant="outline"
              onClick={() =>
                setSteps((s) => [...s, { tool: "edit-metadata", options: { strip: true } }])
              }
            >
              <Plus />
              Add step
            </Button>
            <div className="flex gap-2">
              <Input
                aria-label="Template name"
                placeholder="Template name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Button variant="outline" disabled={!name.trim()} onClick={saveTemplate}>
                Save template
              </Button>
            </div>
            <Button disabled={busy || !files.length || !steps.length} onClick={run}>
              <Play />
              {busy ? "Processing…" : "Run workflow"}
            </Button>
            {busy && (
              <>
                <Progress value={pct} />
                <p className="text-sm">{status}</p>
              </>
            )}
            {results.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-3 border-t py-3">
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <Button
                  variant="outline"
                  onClick={() => {
                    const url = URL.createObjectURL(r.blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = r.name;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 3000);
                  }}
                >
                  <Download />
                  Download
                </Button>
                {r.name.endsWith(".pdf") && (
                  <Button
                    onClick={() => {
                      useHandoff
                        .getState()
                        .put([new File([r.blob], r.name, { type: "application/pdf" })], "workflow");
                      navigate({ to: "/editor" });
                    }}
                  >
                    Open editor
                    <ArrowRight />
                  </Button>
                )}
              </div>
            ))}
          </section>
        </div>
      </div>
    </SiteLayout>
  );
}
