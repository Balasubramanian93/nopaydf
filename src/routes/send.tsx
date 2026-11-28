import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PageViewport } from "pdfjs-dist";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  FileUp,
  Lock,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PdfPages, boxStyle, toUser } from "@/components/esign/PdfPages";
import { CopyRow } from "@/components/esign/CopyRow";
import { FIELD_LABELS, FIELD_SIZE, SIGNER_COLORS, type Field, type FieldType } from "@/esign/types";
import { useHandoff } from "@/tools/handoff";
import { pageMeta } from "@/platform/meta";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/send")({
  head: () =>
    pageMeta(
      "Request signatures",
      "Send a PDF for signature — free. Place fields for each signer, they sign from a private link, and everyone gets the completed, sealed PDF with an audit trail. End-to-end encrypted.",
    ),
  component: SendPage,
});

type Step = "doc" | "people" | "fields" | "review" | "sent";
interface Draft {
  id: string;
  signer: number;
  page: number;
  type: FieldType;
  /** viewport (scale 1, top-left) */
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
}
const MAX_BYTES = 5 * 1024 * 1024;
const emailOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

function SendPage() {
  const [step, setStep] = useState<Step>("doc");
  const [file, setFile] = useState<File | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [sender, setSender] = useState({ name: "", email: "" });
  const [signers, setSigners] = useState([{ name: "", email: "" }]);
  const [ordered, setOrdered] = useState(true);
  const [fields, setFields] = useState<Draft[]>([]);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [days, setDays] = useState("30");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    links: string[];
    manageLink: string;
    emailed: boolean;
  } | null>(null);

  useEffect(() => {
    const [f] = useHandoff.getState().take();
    if (f) void pick(f);
  }, []);

  async function pick(f: File) {
    if (f.size > MAX_BYTES) {
      toast.error("Signing requests support PDFs up to 5 MB. Compress the file first.");
      return;
    }
    const b = new Uint8Array(await f.arrayBuffer());
    try {
      const { PDFDocument } = await import("pdf-lib");
      const d = await PDFDocument.load(b, { updateMetadata: false });
      if (d.isEncrypted) {
        toast.error("This PDF is password-protected. Unlock it first.");
        return;
      }
    } catch {
      {
        toast.error("That file isn't a readable PDF.");
        return;
      }
    }
    setFile(f);
    setBytes(b);
    setTitle(f.name.replace(/\.pdf$/i, ""));
    setFields([]);
    setStep("people");
  }

  const peopleValid =
    sender.name.trim() &&
    emailOk(sender.email) &&
    signers.length > 0 &&
    signers.every((s) => s.name.trim() && emailOk(s.email));
  const missingSig = signers.findIndex(
    (_, i) => !fields.some((f) => f.signer === i && f.type === "signature"),
  );

  return (
    <SiteLayout>
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl tracking-tight md:text-5xl">Request signatures</h1>
            <p className="mt-2 max-w-2xl text-muted-foreground">
              Like DocuSign — free. Signers get a private link, sign in their browser and everyone
              receives the sealed PDF with a certificate of completion.
            </p>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> End-to-end encrypted: our server can't read your document.
          </p>
        </div>
        <Steps step={step} />

        {step === "doc" && (
          <label
            className="mt-8 flex cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed bg-card p-16 text-center transition hover:border-primary/50"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) void pick(f);
            }}
          >
            <FileUp className="size-10 text-primary" />
            <span className="text-lg font-medium">Drop the PDF to be signed</span>
            <span className="text-sm text-muted-foreground">or click to choose · up to 5 MB</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])}
            />
          </label>
        )}

        {step === "people" && (
          <div className="mt-8 grid gap-8 md:grid-cols-2">
            <section className="space-y-4 rounded-2xl border bg-card p-6">
              <h2 className="font-semibold">You (sender)</h2>
              <div className="space-y-1.5">
                <Label htmlFor="sn">Your name</Label>
                <Input
                  id="sn"
                  value={sender.name}
                  onChange={(e) => setSender({ ...sender, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="se">Your email</Label>
                <Input
                  id="se"
                  type="email"
                  value={sender.email}
                  onChange={(e) => setSender({ ...sender, email: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  You'll get the completed document here.
                </p>
              </div>
            </section>
            <section className="space-y-4 rounded-2xl border bg-card p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Signers</h2>
                <div className="flex items-center gap-2 text-sm">
                  <Switch id="ord" checked={ordered} onCheckedChange={setOrdered} />
                  <Label htmlFor="ord">Sign in order</Label>
                </div>
              </div>
              {signers.map((s, i) => (
                <div key={i} className="flex items-end gap-2">
                  <span
                    className="mb-2.5 size-3 shrink-0 rounded-full"
                    style={{ background: SIGNER_COLORS[i] }}
                  />
                  <div className="grid flex-1 grid-cols-2 gap-2">
                    <Input
                      aria-label={`Signer ${i + 1} name`}
                      placeholder="Name"
                      value={s.name}
                      onChange={(e) =>
                        setSigners(
                          signers.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)),
                        )
                      }
                    />
                    <Input
                      aria-label={`Signer ${i + 1} email`}
                      placeholder="Email"
                      type="email"
                      value={s.email}
                      onChange={(e) =>
                        setSigners(
                          signers.map((x, k) => (k === i ? { ...x, email: e.target.value } : x)),
                        )
                      }
                    />
                  </div>
                  {ordered && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Move up"
                        disabled={!i}
                        onClick={() => setSigners(swap(signers, i, i - 1))}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Move down"
                        disabled={i === signers.length - 1}
                        onClick={() => setSigners(swap(signers, i, i + 1))}
                      >
                        <ArrowDown />
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove signer"
                    disabled={signers.length === 1}
                    onClick={() => {
                      setSigners(signers.filter((_, k) => k !== i));
                      setFields(
                        fields
                          .filter((f) => f.signer !== i)
                          .map((f) => (f.signer > i ? { ...f, signer: f.signer - 1 } : f)),
                      );
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={signers.length >= 10}
                  onClick={() => setSigners([...signers, { name: "", email: "" }])}
                >
                  <Plus /> Add signer
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!sender.name || signers.some((s) => s.email === sender.email)}
                  onClick={() =>
                    setSigners([...signers.filter((s) => s.name || s.email), { ...sender }])
                  }
                >
                  Add me as a signer
                </Button>
              </div>
            </section>
            <div className="flex justify-between md:col-span-2">
              <Button variant="ghost" onClick={() => setStep("doc")}>
                Back
              </Button>
              <Button disabled={!peopleValid} onClick={() => setStep("fields")}>
                Next: place fields
              </Button>
            </div>
          </div>
        )}

        {step === "fields" && bytes && (
          <FieldEditor
            bytes={bytes}
            signers={signers}
            fields={fields}
            setFields={setFields}
            onBack={() => setStep("people")}
            onNext={() => {
              if (missingSig >= 0) {
                toast.error(`Add a signature field for ${signers[missingSig]!.name}.`);
                return;
              }
              setStep("review");
            }}
          />
        )}

        {step === "review" && bytes && file && (
          <div className="mx-auto mt-8 max-w-2xl space-y-5 rounded-2xl border bg-card p-6">
            <div className="space-y-1.5">
              <Label htmlFor="ti">Email subject / document title</Label>
              <Input
                id="ti"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="msg">Message to signers (optional)</Label>
              <Textarea
                id="msg"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={1000}
                rows={3}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Expires after</Label>
              <Select value={days} onValueChange={setDays}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["7", "14", "30", "60", "90"].map((d) => (
                    <SelectItem key={d} value={d}>
                      {d} days
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ul className="space-y-1 rounded-xl bg-muted/50 p-4 text-sm">
              <li>
                <b>{file.name}</b> · {fields.length} field{fields.length === 1 ? "" : "s"}
              </li>
              {signers.map((s, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ background: SIGNER_COLORS[i] }}
                  />
                  {ordered && `${i + 1}. `}
                  {s.name} &lt;{s.email}&gt; — {fields.filter((f) => f.signer === i).length} fields
                </li>
              ))}
            </ul>
            <div className="flex justify-between">
              <Button variant="ghost" onClick={() => setStep("fields")}>
                Back
              </Button>
              <Button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
                    const js = await getPdfjs();
                    const doc = await js.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS })
                      .promise;
                    const vps = new Map<number, PageViewport>();
                    for (const f of fields)
                      if (!vps.has(f.page))
                        vps.set(f.page, (await doc.getPage(f.page + 1)).getViewport({ scale: 1 }));
                    await doc.destroy();
                    const out: Field[] = fields.map((f) => ({
                      id: f.id,
                      signer: f.signer,
                      page: f.page,
                      type: f.type,
                      required: f.required,
                      ...toUser(vps.get(f.page)!, f.x, f.y, f.w, f.h),
                    }));
                    const { createAndSend } = await import("@/esign/flow");
                    const r = await createAndSend({
                      pdf: bytes,
                      docName: file.name,
                      title: title.trim() || file.name,
                      message: message.trim(),
                      sender: { name: sender.name.trim(), email: sender.email.trim() },
                      signers: signers.map((s) => ({ name: s.name.trim(), email: s.email.trim() })),
                      routing: ordered && signers.length > 1 ? "sequential" : "parallel",
                      fields: out,
                      expiresDays: Number(days),
                    });
                    setResult(r);
                    setStep("sent");
                  } catch (e) {
                    toast.error((e as Error).message || "Something went wrong. Please try again.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "Encrypting and sending…" : "Send for signature"}
              </Button>
            </div>
          </div>
        )}

        {step === "sent" && result && (
          <div className="mx-auto mt-8 max-w-2xl space-y-5 rounded-2xl border bg-card p-6">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-full bg-success/15 text-success">
                <Check />
              </span>
              <div>
                <h2 className="text-xl font-semibold">Sent for signature</h2>
                <p className="text-sm text-muted-foreground">
                  {result.emailed
                    ? ordered && signers.length > 1
                      ? `${signers[0]!.name} has been emailed. Each next signer is emailed when it's their turn.`
                      : "Every signer has been emailed their private link."
                    : "Email isn't set up on this server — copy each signer's link below and send it to them."}
                </p>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-4">
              <p className="text-sm font-medium">Your private tracking link — save it</p>
              <p className="text-xs text-muted-foreground">
                It's the only way to see status, send reminders or cancel. NoPayDF keeps no account
                and can't recover it.
              </p>
              <CopyRow value={result.manageLink} open />
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Signer links (each one is personal)</p>
              {signers.map((s, i) => (
                <div key={i} className="space-y-1">
                  <p className="text-xs text-muted-foreground">{s.name}</p>
                  <CopyRow value={result.links[i]!} />
                </div>
              ))}
            </div>
            <Button variant="outline" asChild>
              <Link to="/send" reloadDocument>
                Send another document
              </Link>
            </Button>
          </div>
        )}
      </div>
    </SiteLayout>
  );
}

const swap = <T,>(a: T[], i: number, j: number) => {
  const b = [...a];
  [b[i], b[j]] = [b[j]!, b[i]!];
  return b;
};

function Steps({ step }: { step: Step }) {
  const order: Step[] = ["doc", "people", "fields", "review", "sent"];
  const names = ["Document", "Signers", "Fields", "Review & send"];
  const cur = order.indexOf(step);
  return (
    <ol className="mt-8 flex flex-wrap gap-2 text-sm">
      {names.map((n, i) => (
        <li
          key={n}
          className={cn(
            "flex items-center gap-2 rounded-full border px-3 py-1",
            i === cur && "border-primary bg-primary text-primary-foreground",
            i < cur && "border-primary text-primary",
          )}
        >
          {i < cur ? <Check className="size-3.5" /> : <span className="text-xs">{i + 1}</span>}
          {n}
        </li>
      ))}
    </ol>
  );
}

function FieldEditor({
  bytes,
  signers,
  fields,
  setFields,
  onBack,
  onNext,
}: {
  bytes: Uint8Array;
  signers: { name: string; email: string }[];
  fields: Draft[];
  setFields: (f: Draft[] | ((f: Draft[]) => Draft[])) => void;
  onBack(): void;
  onNext(): void;
}) {
  const [who, setWho] = useState(0);
  const [type, setType] = useState<FieldType>("signature");
  const [sel, setSel] = useState<string | null>(null);
  const drag = useRef<{
    id: string;
    dx: number;
    dy: number;
    vp: PageViewport;
    el: HTMLElement;
  } | null>(null);
  const selected = useMemo(() => fields.find((f) => f.id === sel), [fields, sel]);

  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-[260px_1fr]">
      <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
        <div className="space-y-2">
          <p className="text-sm font-semibold">Fields for</p>
          {signers.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setWho(i)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm",
                who === i && "border-primary bg-primary/5",
              )}
            >
              <span className="size-3 rounded-full" style={{ background: SIGNER_COLORS[i] }} />
              <span className="truncate">{s.name}</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {fields.filter((f) => f.signer === i).length}
              </span>
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold">Field type</p>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(FIELD_LABELS) as FieldType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={cn(
                  "rounded-lg border px-2 py-2 text-xs",
                  type === t && "border-primary bg-primary/5 font-medium",
                )}
              >
                {FIELD_LABELS[t]}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Click on the page to place it. Drag to move.
          </p>
        </div>
        {selected && (
          <div className="space-y-3 rounded-xl border p-3">
            <p className="text-sm font-medium">
              {FIELD_LABELS[selected.type]} · {signers[selected.signer]?.name}
            </p>
            <div className="flex items-center gap-2 text-sm">
              <Switch
                id="req"
                checked={selected.required}
                disabled={selected.type === "signature"}
                onCheckedChange={(v) =>
                  setFields((fs) =>
                    fs.map((f) => (f.id === selected.id ? { ...f, required: v } : f)),
                  )
                }
              />
              <Label htmlFor="req">Required</Label>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFields((fs) => fs.filter((f) => f.id !== selected.id));
                setSel(null);
              }}
            >
              <Trash2 /> Delete field
            </Button>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <Button variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button onClick={onNext} disabled={!fields.length}>
            Next: review
          </Button>
        </div>
      </aside>
      <div
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const r = d.el.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * d.vp.width - d.dx;
          const y = ((e.clientY - r.top) / r.height) * d.vp.height - d.dy;
          setFields((fs) =>
            fs.map((f) =>
              f.id === d.id
                ? {
                    ...f,
                    x: Math.max(0, Math.min(d.vp.width - f.w, x)),
                    y: Math.max(0, Math.min(d.vp.height - f.h, y)),
                  }
                : f,
            ),
          );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <PdfPages
          bytes={bytes}
          onPageClick={(page, x, y) => {
            if (drag.current) return;
            const [w, h] = FIELD_SIZE[type];
            const id = crypto.randomUUID();
            setFields((fs) => [
              ...fs,
              {
                id,
                signer: who,
                page,
                type,
                x: x - w / 2,
                y: y - h / 2,
                w,
                h,
                required: type !== "checkbox",
              },
            ]);
            setSel(id);
          }}
          overlay={(page, vp) =>
            fields
              .filter((f) => f.page === page)
              .map((f) => (
                <div
                  key={f.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${FIELD_LABELS[f.type]} for ${signers[f.signer]?.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSel(f.id);
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const el = e.currentTarget.parentElement!.parentElement!;
                    const r = el.getBoundingClientRect();
                    drag.current = {
                      id: f.id,
                      vp,
                      el,
                      dx: ((e.clientX - r.left) / r.width) * vp.width - f.x,
                      dy: ((e.clientY - r.top) / r.height) * vp.height - f.y,
                    };
                    setSel(f.id);
                  }}
                  className={cn(
                    "absolute flex cursor-move items-center justify-center overflow-hidden rounded border-2 text-[10px] font-medium select-none",
                    sel === f.id && "ring-2 ring-offset-1",
                  )}
                  style={{
                    ...boxStyle(vp, { x: f.x, y: f.y, w: f.w, h: f.h }),
                    borderColor: SIGNER_COLORS[f.signer],
                    background: `${SIGNER_COLORS[f.signer]}22`,
                    color: SIGNER_COLORS[f.signer],
                  }}
                >
                  {f.type === "checkbox" ? "☐" : FIELD_LABELS[f.type]}
                  {sel === f.id && (
                    <button
                      type="button"
                      aria-label="Delete field"
                      className="absolute right-0 top-0 rounded-bl bg-white/90 p-0.5"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setFields((fs) => fs.filter((x) => x.id !== f.id));
                        setSel(null);
                      }}
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
              ))
          }
        />
      </div>
    </div>
  );
}
