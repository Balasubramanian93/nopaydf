import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PageViewport } from "pdfjs-dist";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FileUp,
  GripVertical,
  Lock,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  AUTH_LABELS,
  FIELD_GROUPS,
  FIELD_LABELS,
  FIELD_SIZE,
  REMINDER_LABELS,
  ROLE_LABELS,
  SIGNATURE_FRAME_SIZE,
  SIGNER_COLORS,
  UNASSIGNED,
  VALIDATION_LABELS,
  type AuthMethod,
  type Field,
  type FieldType,
  type ReminderFrequency,
  type Role,
  type Validation,
} from "@/esign/types";
import { useHandoff } from "@/tools/handoff";
import { pageMeta } from "@/platform/meta";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/send")({
  head: () =>
    pageMeta(
      "Request signatures",
      "Send documents for e-signature free, the way Adobe Acrobat Sign does it: recipient roles, signing order, authentication, reminders, an audit report and a certified final PDF. End-to-end encrypted.",
    ),
  component: SendPage,
});

type Phase = "files" | "compose" | "author" | "sent";
interface Doc {
  id: string;
  file: File;
  pages: number;
}
interface Rec {
  id: string;
  name: string;
  email: string;
  role: Role;
  auth: AuthMethod;
  password: string;
  privateMessage: string;
  cc: string;
  delegateRole: Role;
  open: boolean;
}
/** One row of the recipient list: an individual or a parallel group. */
interface RecordRow {
  id: string;
  group: boolean;
  members: Rec[];
}
interface Draft extends Omit<Field, "x0" | "y0" | "x1" | "y1"> {
  /** viewport (scale 1, top-left) */
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_BYTES = 5 * 1024 * 1024;
const uid = () => crypto.randomUUID().slice(0, 8);
const emailOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
const newRec = (o: Partial<Rec> = {}): Rec => ({
  id: uid(),
  name: "",
  email: "",
  role: "signer",
  auth: "email",
  password: "",
  privateMessage: "",
  cc: "",
  delegateRole: "signer",
  open: false,
  ...o,
});
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

function SendPage() {
  const [phase, setPhase] = useState<Phase>("files");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [merged, setMerged] = useState<Uint8Array | null>(null);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [sender, setSender] = useState({ name: "", email: "" });
  const [ordered, setOrdered] = useState(true);
  const [records, setRecords] = useState<RecordRow[]>([
    { id: uid(), group: false, members: [newRec()] },
  ]);
  const [cc, setCc] = useState("");
  const [deadlineOn, setDeadlineOn] = useState(false);
  const [deadline, setDeadline] = useState(isoDate(new Date(Date.now() + 30 * 86_400_000)));
  const [reminder, setReminder] = useState<ReminderFrequency | "none">("none");
  const [attachPdf, setAttachPdf] = useState(false);
  const [signatureFrame, setSignatureFrame] = useState(false);
  const [fields, setFields] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Awaited<
    ReturnType<typeof import("@/esign/flow").sendAgreement>
  > | null>(null);

  useEffect(() => {
    const handed = useHandoff.getState().take();
    if (handed.length) void addFiles(handed);
  }, []);

  async function addFiles(list: File[] | FileList) {
    const { PDFDocument } = await import("pdf-lib");
    const added: Doc[] = [];
    for (const f of Array.from(list)) {
      if (/^image\/(png|jpe?g)$/.test(f.type)) {
        added.push({ id: uid(), file: f, pages: 1 });
        continue;
      }
      try {
        const d = await PDFDocument.load(await f.arrayBuffer(), { updateMetadata: false });
        if (d.isEncrypted) {
          toast.error(`${f.name} is password-protected. Unlock it first.`);
          continue;
        }
        added.push({ id: uid(), file: f, pages: d.getPageCount() });
      } catch {
        toast.error(`${f.name} isn't a readable PDF or image.`);
      }
    }
    if (!added.length) return;
    setDocs((d) => {
      if (!d.length) setName(added[0]!.file.name.replace(/\.[^.]+$/, ""));
      return [...d, ...added];
    });
    setFields([]);
    setMerged(null);
    setPhase("compose");
  }

  const members = records.flatMap((r) => r.members);
  /** Recipient step numbers: each record is a step; group members share it. */
  const orders = records.flatMap((r, i) => r.members.map(() => (ordered ? i + 1 : 1)));
  const recipientsValid =
    members.length > 0 &&
    members.every(
      (m) =>
        m.name.trim() &&
        emailOk(m.email) &&
        (m.auth !== "password" || m.password.length >= 4) &&
        m.cc.split(",").every((e) => !e.trim() || emailOk(e)),
    ) &&
    cc.split(",").every((e) => !e.trim() || emailOk(e));
  const composeValid =
    docs.length > 0 &&
    name.trim() &&
    sender.name.trim() &&
    emailOk(sender.email) &&
    recipientsValid &&
    (!deadlineOn || new Date(deadline) > new Date());

  async function buildMerged() {
    const { PDFDocument } = await import("pdf-lib");
    const out = await PDFDocument.create();
    for (const d of docs) {
      const bytes = new Uint8Array(await d.file.arrayBuffer());
      if (d.file.type.startsWith("image/")) {
        const img =
          d.file.type === "image/png" ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        const s = Math.min(612 / img.width, 792 / img.height, 1);
        const p = out.addPage([612, 792]);
        p.drawImage(img, {
          x: (612 - img.width * s) / 2,
          y: (792 - img.height * s) / 2,
          width: img.width * s,
          height: img.height * s,
        });
      } else {
        const src = await PDFDocument.load(bytes, { updateMetadata: false });
        (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
      }
    }
    const bytes = await out.save();
    if (bytes.length > MAX_BYTES)
      throw new Error("The combined document is over 5 MB. Compress the files first.");
    return bytes;
  }

  async function toAuthoring() {
    try {
      setMerged(await buildMerged());
      setPhase("author");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function send() {
    if (!merged) return;
    // Every Signer needs a required signature field; otherwise a signature block
    // is added at the end of the document, as Acrobat Sign does.
    const missing = members
      .map((m, i) =>
        m.role === "signer" &&
        !fields.some(
          (f) =>
            f.recipient === i &&
            (f.type === "signature" || f.type === "signature_block") &&
            f.required,
        )
          ? i
          : -1,
      )
      .filter((i) => i >= 0);
    setBusy(true);
    try {
      let pdf = merged;
      const extra: Field[] = [];
      let extraPages = 0;
      if (missing.length) {
        const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
        const d = await PDFDocument.load(pdf, { updateMetadata: false });
        const font = await d.embedFont(StandardFonts.Helvetica);
        let page = d.addPage([612, 792]);
        extraPages++;
        const heading = () =>
          page.drawText("Signatures", {
            x: 54,
            y: 730,
            size: 16,
            font,
            color: rgb(0.1, 0.1, 0.12),
          });
        heading();
        missing.forEach((i, k) => {
          if (signatureFrame && k > 0 && k % 5 === 0) {
            page = d.addPage([612, 792]);
            extraPages++;
            heading();
          }
          const y = signatureFrame ? 620 - (k % 5) * 120 : 640 - k * 100;
          page.drawLine({
            start: { x: 54, y },
            end: { x: 300, y },
            thickness: 0.6,
            color: rgb(0.6, 0.6, 0.6),
          });
          extra.push({
            id: uid(),
            name: `Signature block ${i + 1}`,
            recipient: i,
            page: d.getPageCount() - 1,
            type: "signature_block",
            x0: 54,
            y0: y,
            x1: 300,
            y1: y + (signatureFrame ? SIGNATURE_FRAME_SIZE[1] : 64),
            required: true,
          });
        });
        pdf = await d.save();
      }
      const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
      const js = await getPdfjs();
      const doc = await js.getDocument({ data: pdf.slice(), ...PDFJS_ASSETS }).promise;
      const vps = new Map<number, PageViewport>();
      for (const f of fields)
        if (!vps.has(f.page))
          vps.set(f.page, (await doc.getPage(f.page + 1)).getViewport({ scale: 1 }));
      await doc.destroy();
      if (signatureFrame) {
        for (const f of fields) {
          if (f.type !== "signature" && f.type !== "signature_block") continue;
          const vp = vps.get(f.page)!;
          if (
            f.w < SIGNATURE_FRAME_SIZE[0] ||
            f.h < SIGNATURE_FRAME_SIZE[1] ||
            f.x < 0 ||
            f.y < 0 ||
            f.x + f.w > vp.width ||
            f.y + f.h > vp.height
          )
            throw new Error(
              `Signature frame "${f.name}" must fit on the page and be at least ${SIGNATURE_FRAME_SIZE[0]} × ${SIGNATURE_FRAME_SIZE[1]} points. Resize or move the field.`,
            );
        }
      }
      const out: Field[] = [
        ...fields.map(({ x, y, w, h, ...f }) => ({
          ...f,
          ...toUser(vps.get(f.page)!, x, y, w, h),
        })),
        ...extra,
      ];
      const { sendAgreement } = await import("@/esign/flow");
      const r = await sendAgreement({
        pdf,
        files: docs
          .map((d) => ({ name: d.file.name, pages: d.pages }))
          .concat(extra.length ? [{ name: "Signatures.pdf", pages: extraPages }] : []),
        agreementName: name.trim(),
        message: message.trim(),
        sender: { name: sender.name.trim(), email: sender.email.trim() },
        recipients: members.map((m, i) => ({
          name: m.name.trim(),
          email: m.email.trim(),
          role: m.role,
          order: orders[i]!,
          auth: m.auth,
          ...(m.auth === "password" ? { password: m.password } : {}),
          ...(m.privateMessage.trim() ? { privateMessage: m.privateMessage.trim() } : {}),
          cc: m.cc
            .split(",")
            .map((e) => e.trim())
            .filter(Boolean),
          ...(m.role === "delegator" ? { delegateRole: m.delegateRole } : {}),
        })),
        cc: cc
          .split(",")
          .map((e) => e.trim())
          .filter(Boolean),
        fields: out,
        deadline: deadlineOn
          ? new Date(`${deadline}T23:59:59`).toISOString()
          : new Date(Date.now() + 365 * 86_400_000).toISOString(),
        reminder,
        attachPdf,
        signatureFrame,
      });
      setResult(r);
      setPhase("sent");
    } catch (e) {
      toast.error((e as Error).message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const updateMember = (id: string, patch: Partial<Rec>) =>
    setRecords((rs) =>
      rs.map((r) => ({
        ...r,
        members: r.members.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      })),
    );

  return (
    <SiteLayout>
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl tracking-tight md:text-5xl">Request signatures</h1>
            <p className="mt-2 max-w-2xl text-muted-foreground">
              Send documents for signature, approval or acknowledgement. Free, no account, and
              end-to-end encrypted.
            </p>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Our server can't read your documents.
          </p>
        </div>

        {phase === "files" && (
          <label
            className="mt-8 flex cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed bg-card p-16 text-center transition hover:border-primary/50"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void addFiles(e.dataTransfer.files);
            }}
          >
            <FileUp className="size-10 text-primary" />
            <span className="text-lg font-medium">Drag and drop files here</span>
            <span className="text-sm text-muted-foreground">
              or choose files · PDF, PNG or JPG · up to 5 MB in total
            </span>
            <input
              type="file"
              multiple
              accept=".pdf,application/pdf,image/png,image/jpeg"
              className="sr-only"
              onChange={(e) => e.target.files && void addFiles(e.target.files)}
            />
          </label>
        )}

        {phase === "compose" && (
          <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_340px]">
            <div className="space-y-6">
              <section className="space-y-4 rounded-2xl border bg-card p-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold">Recipients</h2>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={ordered} onCheckedChange={(v) => setOrdered(!!v)} />
                    Recipients must sign in order
                  </label>
                </div>
                {records.map((rec, ri) => (
                  <div
                    key={rec.id}
                    className={cn("flex gap-3", rec.group && "rounded-xl border border-dashed p-3")}
                  >
                    {ordered && (
                      <div className="flex w-6 flex-col items-center gap-1 pt-2">
                        <button
                          type="button"
                          aria-label="Move up"
                          disabled={!ri}
                          className="disabled:opacity-30"
                          onClick={() => setRecords(move(records, ri, ri - 1))}
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <span className="text-sm font-semibold">{ri + 1}</span>
                        <button
                          type="button"
                          aria-label="Move down"
                          disabled={ri === records.length - 1}
                          className="disabled:opacity-30"
                          onClick={() => setRecords(move(records, ri, ri + 1))}
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="flex-1 space-y-3">
                      {rec.group && (
                        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <Users className="size-3.5" /> Group — everyone here receives it at the
                          same time
                        </p>
                      )}
                      {rec.members.map((m) => {
                        const gi = members.indexOf(m);
                        return (
                          <div key={m.id} className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className="size-3 shrink-0 rounded-full"
                                style={{ background: SIGNER_COLORS[gi % SIGNER_COLORS.length] }}
                              />
                              <Input
                                className="min-w-48 flex-1"
                                aria-label={`Recipient ${gi + 1} email`}
                                placeholder="Email"
                                type="email"
                                value={m.email}
                                onChange={(e) => updateMember(m.id, { email: e.target.value })}
                              />
                              <Input
                                className="w-44"
                                aria-label={`Recipient ${gi + 1} name`}
                                placeholder="Name"
                                value={m.name}
                                onChange={(e) => updateMember(m.id, { name: e.target.value })}
                              />
                              <Select
                                value={m.role}
                                onValueChange={(v) => updateMember(m.id, { role: v as Role })}
                              >
                                <SelectTrigger
                                  className="w-40"
                                  aria-label={`Recipient ${gi + 1} role`}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                                    <SelectItem key={r} value={r}>
                                      {ROLE_LABELS[r]}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => updateMember(m.id, { open: !m.open })}
                              >
                                Settings
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Remove recipient"
                                disabled={members.length === 1}
                                onClick={() => {
                                  setRecords((rs) =>
                                    rs
                                      .map((r) => ({
                                        ...r,
                                        members: r.members.filter((x) => x.id !== m.id),
                                      }))
                                      .filter((r) => r.members.length),
                                  );
                                  setFields((fs) =>
                                    fs
                                      .filter((f) => f.recipient !== gi)
                                      .map((f) =>
                                        f.recipient > gi ? { ...f, recipient: f.recipient - 1 } : f,
                                      ),
                                  );
                                }}
                              >
                                <Trash2 />
                              </Button>
                            </div>
                            {m.open && (
                              <div className="ml-5 grid gap-3 rounded-xl bg-muted/50 p-3 sm:grid-cols-2">
                                <div className="space-y-1">
                                  <Label className="text-xs">Authentication</Label>
                                  <Select
                                    value={m.auth}
                                    onValueChange={(v) =>
                                      updateMember(m.id, { auth: v as AuthMethod })
                                    }
                                  >
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {(Object.keys(AUTH_LABELS) as AuthMethod[]).map((a) => (
                                        <SelectItem key={a} value={a}>
                                          {AUTH_LABELS[a]}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {m.auth === "password" && (
                                    <Input
                                      type="password"
                                      placeholder="Password (share it separately)"
                                      value={m.password}
                                      onChange={(e) =>
                                        updateMember(m.id, {
                                          password: e.target.value.replace(/[^A-Za-z0-9]/g, ""),
                                        })
                                      }
                                    />
                                  )}
                                  {m.auth === "otp_email" && (
                                    <p className="text-xs text-muted-foreground">
                                      A code is emailed before they can open it. Our server keeps
                                      their address (sealed) until they finish.
                                    </p>
                                  )}
                                </div>
                                {m.role === "delegator" && (
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      The person they choose will be a
                                    </Label>
                                    <Select
                                      value={m.delegateRole}
                                      onValueChange={(v) =>
                                        updateMember(m.id, { delegateRole: v as Role })
                                      }
                                    >
                                      <SelectTrigger>
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {(Object.keys(ROLE_LABELS) as Role[])
                                          .filter((r) => r !== "delegator")
                                          .map((r) => (
                                            <SelectItem key={r} value={r}>
                                              {ROLE_LABELS[r]}
                                            </SelectItem>
                                          ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                )}
                                <div className="space-y-1 sm:col-span-2">
                                  <Label className="text-xs">
                                    Private message (only this recipient sees it)
                                  </Label>
                                  <Textarea
                                    rows={2}
                                    value={m.privateMessage}
                                    maxLength={10000}
                                    onChange={(e) =>
                                      updateMember(m.id, { privateMessage: e.target.value })
                                    }
                                  />
                                </div>
                                <div className="space-y-1 sm:col-span-2">
                                  <Label className="text-xs">CC (comma-separated)</Label>
                                  <Input
                                    value={m.cc}
                                    onChange={(e) => updateMember(m.id, { cc: e.target.value })}
                                    placeholder="assistant@example.com"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {rec.group && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setRecords((rs) =>
                              rs.map((r) =>
                                r.id === rec.id ? { ...r, members: [...r.members, newRec()] } : r,
                              ),
                            )
                          }
                        >
                          <Plus /> Add to group
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2 border-t pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={members.length >= 25}
                    onClick={() =>
                      setRecords([...records, { id: uid(), group: false, members: [newRec()] }])
                    }
                  >
                    <Plus /> Individual
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!sender.name || !emailOk(sender.email) || members.length >= 25}
                    onClick={() =>
                      setRecords([
                        ...records.filter((r) => r.members.some((m) => m.name || m.email)),
                        {
                          id: uid(),
                          group: false,
                          members: [newRec({ name: sender.name, email: sender.email })],
                        },
                      ])
                    }
                  >
                    <Plus /> Myself
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!ordered || members.length >= 24}
                    onClick={() =>
                      setRecords([
                        ...records,
                        { id: uid(), group: true, members: [newRec(), newRec()] },
                      ])
                    }
                  >
                    <Users /> Group
                  </Button>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cc" className="text-xs">
                    CC (comma-separated) — notified when it's sent and when it's completed
                  </Label>
                  <Input id="cc" value={cc} onChange={(e) => setCc(e.target.value)} />
                </div>
              </section>

              <section className="space-y-4 rounded-2xl border bg-card p-6">
                <h2 className="font-semibold">Files</h2>
                <ul className="space-y-2">
                  {docs.map((d, i) => (
                    <li
                      key={d.id}
                      className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                    >
                      <GripVertical className="size-4 text-muted-foreground" />
                      <span className="flex-1 truncate">{d.file.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {d.pages} page{d.pages > 1 ? "s" : ""}
                      </span>
                      <button
                        type="button"
                        aria-label="Move up"
                        disabled={!i}
                        className="disabled:opacity-30"
                        onClick={() => setDocs(move(docs, i, i - 1))}
                      >
                        <ArrowUp className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Move down"
                        disabled={i === docs.length - 1}
                        className="disabled:opacity-30"
                        onClick={() => setDocs(move(docs, i, i + 1))}
                      >
                        <ArrowDown className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Remove file"
                        onClick={() => setDocs(docs.filter((x) => x.id !== d.id))}
                      >
                        <X className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
                <label className="inline-flex cursor-pointer text-sm text-primary">
                  Choose more files
                  <input
                    type="file"
                    multiple
                    accept=".pdf,application/pdf,image/png,image/jpeg"
                    className="sr-only"
                    onChange={(e) => e.target.files && void addFiles(e.target.files)}
                  />
                </label>
                <div className="space-y-1.5">
                  <Label htmlFor="an">Agreement name</Label>
                  <Input
                    id="an"
                    value={name}
                    maxLength={255}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="msg">Message</Label>
                  <Textarea
                    id="msg"
                    rows={4}
                    value={message}
                    maxLength={10000}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Please review and complete this agreement."
                  />
                </div>
              </section>
            </div>

            <aside className="space-y-6">
              <section className="space-y-4 rounded-2xl border bg-card p-6">
                <h2 className="font-semibold">From</h2>
                <Input
                  aria-label="Your name"
                  placeholder="Your name"
                  value={sender.name}
                  onChange={(e) => setSender({ ...sender, name: e.target.value })}
                />
                <Input
                  aria-label="Your email"
                  placeholder="Your email"
                  type="email"
                  value={sender.email}
                  onChange={(e) => setSender({ ...sender, email: e.target.value })}
                />
              </section>
              <section className="space-y-4 rounded-2xl border bg-card p-6">
                <h2 className="font-semibold">Agreement settings</h2>
                <div className="space-y-1.5">
                  <label className="flex items-center justify-between text-sm">
                    Completion deadline
                    <Switch checked={deadlineOn} onCheckedChange={setDeadlineOn} />
                  </label>
                  {deadlineOn ? (
                    <Input
                      type="date"
                      value={deadline}
                      min={isoDate(new Date(Date.now() + 86_400_000))}
                      max={isoDate(new Date(Date.now() + 365 * 86_400_000))}
                      onChange={(e) => setDeadline(e.target.value)}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No deadline. All agreements expire after 365 days.
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label>Reminder frequency</Label>
                  <Select
                    value={reminder}
                    onValueChange={(v) => setReminder(v as ReminderFrequency | "none")}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(REMINDER_LABELS) as (ReminderFrequency | "none")[]).map((r) => (
                        <SelectItem key={r} value={r}>
                          {REMINDER_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {reminder !== "none" && (
                    <p className="text-xs text-muted-foreground">
                      To send reminders on its own, our server keeps each pending recipient's link —
                      which includes the document key — sealed until they act. Choose None for full
                      end-to-end encryption.{" "}
                      <a href="/privacy" target="_blank" rel="noreferrer" className="underline">
                        Details
                      </a>
                    </p>
                  )}
                </div>
                <label className="flex items-start justify-between gap-3 text-sm">
                  <span>
                    Attach the signed PDF to the completion email
                    <span className="block text-xs text-muted-foreground">
                      The final PDF then passes unencrypted through our server and email provider
                      once, in transit, and lands in every participant's inbox.
                    </span>
                  </span>
                  <Switch checked={attachPdf} onCheckedChange={setAttachPdf} />
                </label>
                <label className="flex items-start justify-between gap-3 text-sm">
                  <span>
                    Add a signature frame
                    <span className="block text-xs text-muted-foreground">
                      Show the signer-provided name and email, server signing time and a reference
                      ID on each signature. These details do not verify identity. The frame
                      currently supports Western European characters only.
                    </span>
                  </span>
                  <Switch checked={signatureFrame} onCheckedChange={setSignatureFrame} />
                </label>
              </section>
              <Button className="w-full" size="lg" disabled={!composeValid} onClick={toAuthoring}>
                Preview & add fields
              </Button>
              {!composeValid && (
                <p className="text-xs text-muted-foreground">
                  Add your name and email, and a name and email for every recipient.
                </p>
              )}
            </aside>
          </div>
        )}

        {phase === "author" && merged && (
          <Authoring
            bytes={merged}
            recipients={members.map((m, i) => ({
              name: m.name,
              email: m.email,
              color: SIGNER_COLORS[i % SIGNER_COLORS.length]!,
              role: m.role,
            }))}
            fields={fields}
            signatureFrame={signatureFrame}
            setFields={setFields}
            busy={busy}
            onBack={() => setPhase("compose")}
            onSend={send}
          />
        )}

        {phase === "sent" && result && (
          <div className="mx-auto mt-8 max-w-2xl space-y-5 rounded-2xl border bg-card p-6">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-full bg-success/15 text-success">
                <Check />
              </span>
              <div>
                <h2 className="text-xl font-semibold">Your agreement has been sent</h2>
                <p className="text-sm text-muted-foreground">
                  {result.emailed
                    ? "Recipients are emailed when it's their turn."
                    : result.mailError
                      ? `We couldn't email the first recipients (${result.mailError}). Copy each recipient's link below and send it to them.`
                      : "Email isn't set up on this server — copy each recipient's link below and send it to them."}
                </p>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-4">
              <p className="text-sm font-medium">Your private Manage link — save it</p>
              <p className="text-xs text-muted-foreground">
                Track status, send reminders, replace recipients or cancel. There's no account, so
                this link is the only way back.
              </p>
              <CopyRow value={result.manageLink} open />
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Recipient links (each one is personal)</p>
              {result.recipients.map((r, i) => (
                <div key={i} className="space-y-1">
                  <p className="text-xs text-muted-foreground">
                    {r.name} · {ROLE_LABELS[r.role]}
                  </p>
                  <CopyRow value={result.links[i]!} />
                </div>
              ))}
            </div>
            <Button variant="outline" asChild>
              <Link to="/send" reloadDocument>
                Send another agreement
              </Link>
            </Button>
          </div>
        )}
      </div>
    </SiteLayout>
  );
}

function move<T>(a: T[], i: number, j: number) {
  const b = [...a];
  const [x] = b.splice(i, 1);
  b.splice(j, 0, x!);
  return b;
}

// ---------- authoring ----------
function Authoring({
  bytes,
  recipients,
  fields,
  signatureFrame,
  setFields,
  busy,
  onBack,
  onSend,
}: {
  bytes: Uint8Array;
  recipients: { name: string; email: string; color: string; role: Role }[];
  fields: Draft[];
  signatureFrame: boolean;
  setFields: (f: Draft[] | ((f: Draft[]) => Draft[])) => void;
  busy: boolean;
  onBack(): void;
  onSend(): void;
}) {
  const [who, setWho] = useState(0);
  const [type, setType] = useState<FieldType>("signature");
  const [sel, setSel] = useState<string | null>(null);
  const drag = useRef<{
    id: string;
    mode: "move" | "resize";
    dx: number;
    dy: number;
    vp: PageViewport;
    el: HTMLElement;
  } | null>(null);
  const pagesRef = useRef(0);
  const selected = useMemo(() => fields.find((f) => f.id === sel), [fields, sel]);
  const update = (id: string, patch: Partial<Draft>) =>
    setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  /** Set a numeric property, or remove it when the input is cleared. */
  const setNum = (id: string, key: "maxLength" | "fontSize", raw: string) =>
    setFields((fs) =>
      fs.map((f) => {
        if (f.id !== id) return f;
        const next = { ...f };
        if (raw) next[key] = Number(raw);
        else delete next[key];
        return next;
      }),
    );
  const nextName = (t: FieldType) => {
    let n = 1;
    while (fields.some((f) => f.name === `${FIELD_LABELS[t]} ${n}`)) n++;
    return `${FIELD_LABELS[t]} ${n}`;
  };

  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-[240px_1fr_260px]">
      <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-auto">
        <div className="space-y-1">
          <Label className="text-xs">Recipient</Label>
          <Select value={String(who)} onValueChange={(v) => setWho(Number(v))}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {recipients.map((r, i) => (
                <SelectItem key={i} value={String(i)}>
                  <span
                    className="mr-2 inline-block size-2.5 rounded-full"
                    style={{ background: r.color }}
                  />
                  {r.name || r.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {FIELD_GROUPS.map((g) => (
          <div key={g.label} className="space-y-1.5">
            <p className="text-xs font-semibold text-muted-foreground">{g.label}</p>
            <div className="grid grid-cols-2 gap-1.5">
              {g.types.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={cn(
                    "rounded-md border px-2 py-1.5 text-left text-xs",
                    type === t && "font-medium",
                  )}
                  style={
                    type === t
                      ? {
                          borderColor: UNASSIGNED.includes(t) ? undefined : recipients[who]?.color,
                          background: `${UNASSIGNED.includes(t) ? "#888" : recipients[who]?.color}14`,
                        }
                      : {}
                  }
                >
                  {FIELD_LABELS[t]}
                </button>
              ))}
            </div>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          Click the document to place the field. Drag to move; drag the corner to resize.
        </p>
        {signatureFrame && (
          <p className="text-xs text-muted-foreground">
            Signature frames need at least {SIGNATURE_FRAME_SIZE[0]} × {SIGNATURE_FRAME_SIZE[1]}{" "}
            points.
          </p>
        )}
      </aside>

      <div
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const r = d.el.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * d.vp.width;
          const py = ((e.clientY - r.top) / r.height) * d.vp.height;
          setFields((fs) =>
            fs.map((f) => {
              if (f.id !== d.id) return f;
              if (d.mode === "resize")
                return {
                  ...f,
                  w: Math.max(10, Math.min(d.vp.width - f.x, px - f.x)),
                  h: Math.max(10, Math.min(d.vp.height - f.y, py - f.y)),
                };
              return {
                ...f,
                x: Math.max(0, Math.min(d.vp.width - f.w, px - d.dx)),
                y: Math.max(0, Math.min(d.vp.height - f.h, py - d.dy)),
              };
            }),
          );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <PdfPages
          bytes={bytes}
          onPageClick={(page, x, y, vp) => {
            if (drag.current) return;
            const framed = signatureFrame && (type === "signature" || type === "signature_block");
            const [w, h] = framed ? SIGNATURE_FRAME_SIZE : FIELD_SIZE[type];
            const id = uid();
            const unassigned = UNASSIGNED.includes(type);
            const radioGroup =
              type === "radio"
                ? (fields.findLast((f) => f.type === "radio" && f.recipient === who)?.group ??
                  `Radio group ${fields.filter((f) => f.type === "radio").length + 1}`)
                : undefined;
            setFields((fs) => [
              ...fs,
              {
                id,
                name: nextName(type),
                recipient: unassigned ? -1 : who,
                page,
                type,
                x: framed ? Math.max(0, Math.min(vp.width - w, x - w / 2)) : x - w / 2,
                y: framed ? Math.max(0, Math.min(vp.height - h, y - h / 2)) : y - h / 2,
                w,
                h,
                required: ![
                  "checkbox",
                  "link",
                  "transaction_number",
                  "participation_stamp",
                  "attachment",
                  "image",
                ].includes(type),
                ...(type === "radio"
                  ? {
                      group: radioGroup!,
                      value: `Choice ${fs.filter((f) => f.group === radioGroup).length + 1}`,
                    }
                  : {}),
                ...(type === "date"
                  ? {
                      validation: /^en-us$/i.test(navigator.language)
                        ? ("date" as const)
                        : ("date_dmy" as const),
                    }
                  : {}),
                ...(type === "dropdown" ? { options: ["Option 1", "Option 2"] } : {}),
                ...(type === "link" ? { url: "https://", displayText: "Link" } : {}),
              },
            ]);
            setSel(id);
          }}
          overlay={(page, vp) => {
            pagesRef.current = Math.max(pagesRef.current, page + 1);
            return fields
              .filter((f) => f.page === page)
              .map((f) => {
                const color =
                  f.recipient < 0 ? "#6b7280" : (recipients[f.recipient]?.color ?? "#888");
                return (
                  <div
                    key={f.id}
                    role="button"
                    tabIndex={0}
                    title={f.tooltip || f.name}
                    aria-label={`${FIELD_LABELS[f.type]} field`}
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
                        mode: "move",
                        vp,
                        el,
                        dx: ((e.clientX - r.left) / r.width) * vp.width - f.x,
                        dy: ((e.clientY - r.top) / r.height) * vp.height - f.y,
                      };
                      setSel(f.id);
                    }}
                    className={cn(
                      "absolute flex cursor-move select-none items-center justify-center overflow-hidden rounded-sm border-2 text-[10px] font-medium",
                      sel === f.id && "ring-2 ring-offset-1",
                    )}
                    style={{
                      ...boxStyle(vp, f),
                      borderColor: color,
                      background: `${color}1f`,
                      color,
                    }}
                  >
                    {signatureFrame && (f.type === "signature" || f.type === "signature_block")
                      ? `${FIELD_LABELS[f.type]} with frame${f.required ? " *" : ""}`
                      : f.type === "checkbox"
                        ? "☐"
                        : f.type === "radio"
                          ? "○"
                          : `${FIELD_LABELS[f.type]}${f.required ? " *" : ""}`}
                    <span
                      className="absolute bottom-0 right-0 size-2.5 cursor-se-resize"
                      style={{ background: color }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        drag.current = {
                          id: f.id,
                          mode: "resize",
                          vp,
                          el: e.currentTarget.parentElement!.parentElement!.parentElement!,
                          dx: 0,
                          dy: 0,
                        };
                      }}
                    />
                  </div>
                );
              });
          }}
        />
      </div>

      <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-auto">
        {selected ? (
          <div className="space-y-3 rounded-xl border bg-card p-4 text-sm">
            <p className="font-semibold">{FIELD_LABELS[selected.type]}</p>
            <div className="space-y-1">
              <Label className="text-xs">Field name</Label>
              <Input
                value={selected.name}
                onChange={(e) =>
                  update(selected.id, { name: e.target.value.replace(/^\.|\.$|\.{2,}/g, "") })
                }
              />
            </div>
            {!UNASSIGNED.includes(selected.type) && (
              <div className="space-y-1">
                <Label className="text-xs">Assigned to</Label>
                <Select
                  value={String(selected.recipient)}
                  onValueChange={(v) => update(selected.id, { recipient: Number(v) })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {recipients.map((r, i) => (
                      <SelectItem key={i} value={String(i)}>
                        {r.name || r.email}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {![
              "link",
              "transaction_number",
              "participation_stamp",
              "name",
              "email",
              "date_signed",
            ].includes(selected.type) && (
              <label className="flex items-center justify-between">
                Required
                <Switch
                  checked={selected.required}
                  onCheckedChange={(v) => update(selected.id, { required: v })}
                />
              </label>
            )}
            {["text", "number", "date", "company", "title", "dropdown"].includes(selected.type) && (
              <>
                <div className="space-y-1">
                  <Label className="text-xs">Prefilled text</Label>
                  <Input
                    value={selected.prefill ?? ""}
                    onChange={(e) => update(selected.id, { prefill: e.target.value })}
                  />
                </div>
                {selected.prefill && (
                  <label className="flex items-center justify-between">
                    Lock field value
                    <Switch
                      checked={!!selected.locked}
                      onCheckedChange={(v) => update(selected.id, { locked: v })}
                    />
                  </label>
                )}
              </>
            )}
            {["text", "number", "date"].includes(selected.type) && (
              <div className="space-y-1">
                <Label className="text-xs">Validation</Label>
                <Select
                  value={selected.validation ?? "none"}
                  onValueChange={(v) => update(selected.id, { validation: v as Validation })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(VALIDATION_LABELS) as Validation[]).map((v) => (
                      <SelectItem key={v} value={v}>
                        {VALIDATION_LABELS[v]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {["text", "number"].includes(selected.type) && (
              <div className="space-y-1">
                <Label className="text-xs">Maximum length</Label>
                <Input
                  type="number"
                  min={1}
                  value={selected.maxLength ?? ""}
                  onChange={(e) => setNum(selected.id, "maxLength", e.target.value)}
                />
              </div>
            )}
            {selected.type === "text" && (
              <label className="flex items-center justify-between">
                Multiline
                <Switch
                  checked={!!selected.multiline}
                  onCheckedChange={(v) => update(selected.id, { multiline: v })}
                />
              </label>
            )}
            {selected.type === "radio" && (
              <>
                <div className="space-y-1">
                  <Label className="text-xs">Radio group</Label>
                  <Input
                    value={selected.group ?? ""}
                    onChange={(e) => update(selected.id, { group: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Value when selected</Label>
                  <Input
                    value={selected.value ?? ""}
                    onChange={(e) => update(selected.id, { value: e.target.value })}
                  />
                </div>
              </>
            )}
            {selected.type === "dropdown" && (
              <div className="space-y-1">
                <Label className="text-xs">Options (one per line)</Label>
                <Textarea
                  rows={4}
                  value={(selected.options ?? []).join("\n")}
                  onChange={(e) => update(selected.id, { options: e.target.value.split("\n") })}
                />
              </div>
            )}
            {selected.type === "link" && (
              <div className="space-y-1">
                <Label className="text-xs">URL</Label>
                <Input
                  value={selected.url ?? ""}
                  onChange={(e) => update(selected.id, { url: e.target.value })}
                />
              </div>
            )}
            {["image", "attachment", "link"].includes(selected.type) && (
              <div className="space-y-1">
                <Label className="text-xs">Text to display</Label>
                <Input
                  value={selected.displayText ?? ""}
                  onChange={(e) => update(selected.id, { displayText: e.target.value })}
                />
              </div>
            )}
            {[
              "text",
              "number",
              "company",
              "title",
              "attachment",
              "checkbox",
              "radio",
              "stamp",
              "image",
              "link",
            ].includes(selected.type) && (
              <div className="space-y-1">
                <Label className="text-xs">Tooltip</Label>
                <Input
                  value={selected.tooltip ?? ""}
                  onChange={(e) => update(selected.id, { tooltip: e.target.value })}
                />
              </div>
            )}
            {[
              "text",
              "number",
              "date",
              "name",
              "email",
              "company",
              "title",
              "date_signed",
            ].includes(selected.type) && (
              <div className="space-y-1">
                <Label className="text-xs">Font size</Label>
                <Input
                  type="number"
                  min={6}
                  max={24}
                  value={selected.fontSize ?? ""}
                  placeholder="Auto"
                  onChange={(e) => setNum(selected.id, "fontSize", e.target.value)}
                />
              </div>
            )}
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const id = uid();
                  setFields((fs) => [
                    ...fs,
                    {
                      ...selected,
                      id,
                      name: nextName(selected.type),
                      x: selected.x + 12,
                      y: selected.y + 12,
                    },
                  ]);
                  setSel(id);
                }}
              >
                <Copy /> Copy
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setFields((fs) => [
                    ...fs,
                    ...Array.from({ length: pagesRef.current }, (_, p) => p)
                      .filter((p) => p !== selected.page)
                      .map((p, k) => ({
                        ...selected,
                        id: uid(),
                        page: p,
                        name: `${selected.name} (${k + 2})`,
                      })),
                  ])
                }
              >
                Repeat on all pages
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFields((fs) => fs.filter((f) => f.id !== selected.id));
                  setSel(null);
                }}
              >
                <Trash2 /> Delete
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            Select a field to edit its properties.
          </div>
        )}
        <div className="space-y-1 rounded-xl border bg-card p-4 text-xs">
          {recipients.map((r, i) => {
            const n = fields.filter((f) => f.recipient === i).length;
            const sig = fields.some(
              (f) =>
                f.recipient === i &&
                (f.type === "signature" || f.type === "signature_block") &&
                f.required,
            );
            return (
              <div key={i}>
                <p className="flex items-center gap-2">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: r.color }}
                  />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  <span className="shrink-0">
                    {n} field{n === 1 ? "" : "s"}
                  </span>
                </p>
                {r.role === "signer" && !sig && (
                  <p className="ml-4 text-amber-600">A signature block will be added at the end</p>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button className="flex-1" disabled={busy} onClick={onSend}>
            {busy ? "Sending…" : "Send"}
          </Button>
        </div>
      </aside>
    </div>
  );
}
