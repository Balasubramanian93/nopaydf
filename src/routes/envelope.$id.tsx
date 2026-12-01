import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Bell,
  Download,
  FileText,
  History,
  Lock,
  NotebookPen,
  Pencil,
  RefreshCw,
  Trash2,
  UserRoundCog,
  XCircle,
} from "lucide-react";
import { Logo } from "@/components/site/Logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CopyRow } from "@/components/esign/CopyRow";
import { PdfPages } from "@/components/esign/PdfPages";
import { readFragment } from "@/esign/crypto";
import type { AgreementApi } from "@/esign/api";
import type { EventNames } from "@/esign/flow";
import {
  AUTH_LABELS,
  REMINDER_LABELS,
  ROLE_LABELS,
  ROLE_PAST,
  type AgreementView,
  type OwnerData,
  type Payload,
  type ReminderFrequency,
} from "@/esign/types";

export const Route = createFileRoute("/envelope/$id")({
  head: () => ({
    meta: [{ title: "Manage agreement — NoPayDF Sign" }, { name: "robots", content: "noindex" }],
  }),
  component: ManagePage,
});

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "");
export const STATUS_LABEL: Record<AgreementView["status"], string> = {
  draft: "Draft",
  out_for_signature: "Out for signature",
  completed: "Completed",
  canceled: "Canceled",
  expired: "Expired",
};

interface Loaded {
  api: AgreementApi;
  view: AgreementView;
  payload: Payload;
  owner: OwnerData | null;
  k: string;
  o: string;
  names: EventNames;
  lines: { text: string; sub?: string; at: string }[];
}

function ManagePage() {
  const { id } = Route.useParams();
  const [st, setSt] = useState<{ error?: string; data?: Loaded }>({});
  const [busy, setBusy] = useState("");
  const [dialog, setDialog] = useState<
    | null
    | "cancel"
    | "remind"
    | "expiry"
    | "notes"
    | "view"
    | { replace: number; alternate: boolean }
    | { reset: number }
  >(null);

  const load = async () => {
    const { k, t, o } = readFragment();
    if (!k || !t) return setSt({ error: "This Manage link is incomplete." });
    try {
      const { openAgreement, loadOwner, eventNames } = await import("@/esign/flow");
      const { auditLines } = await import("@/esign/assemble");
      const { api, view, payload } = await openAgreement(id, k, t);
      if (!payload)
        return setSt({
          error: "This link needs identity verification — open it as a recipient link instead.",
        });
      const owner =
        view.you.role === "owner" && o ? await loadOwner(api, o).catch(() => null) : null;
      const names = await eventNames(k, payload, view);
      setSt({
        data: { api, view, payload, owner, k, o, names, lines: auditLines(payload, view, names) },
      });
    } catch (e) {
      setSt({ error: (e as Error).message });
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    const onHash = () => void load();
    window.addEventListener("hashchange", onHash);
    return () => {
      clearInterval(t);
      window.removeEventListener("hashchange", onHash);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const run = async (label: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(label);
    try {
      await fn();
      if (ok) toast.success(ok);
      await load();
      setDialog(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const d = st.data;
  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Logo />
          <span className="text-sm text-muted-foreground">Manage</span>
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> End-to-end encrypted
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        {!d && <p className="py-24 text-center text-muted-foreground">{st.error ?? "Loading…"}</p>}
        {d &&
          (() => {
            const { api, view, payload, owner, k, o } = d;
            const isOwner = view.you.role === "owner";
            const title = payload.agreementName;
            const outFor = view.status === "out_for_signature";
            const allDone = view.recipients.every((r) => r.status === "completed");
            const step = Math.min(
              ...view.recipients.filter((r) => r.status !== "completed").map((r) => r.order),
              Infinity,
            );
            const completedCount = view.recipients.filter((r) => r.status === "completed").length;
            const canceledBy = view.events.find(
              (e) => e.type === "declined" || e.type === "canceled",
            );
            return (
              <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
                <div className="space-y-6">
                  <section className="rounded-2xl border bg-card p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h1 className="text-2xl font-semibold">{title}</h1>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Created {when(view.createdAt)}
                        </p>
                      </div>
                      <Badge variant={view.status === "completed" ? "default" : "secondary"}>
                        {STATUS_LABEL[view.status]}
                      </Badge>
                    </div>
                    {outFor && (
                      <p className="mt-3 flex items-center gap-2 text-sm">
                        Expiration date: {new Date(view.expiresAt).toLocaleDateString()}
                        {isOwner && (
                          <button
                            type="button"
                            aria-label="Edit expiration date"
                            onClick={() => setDialog("expiry")}
                          >
                            <Pencil className="size-3.5" />
                          </button>
                        )}
                      </p>
                    )}
                    {canceledBy && view.status === "canceled" && (
                      <p className="mt-3 text-sm text-destructive">
                        {canceledBy.type === "declined"
                          ? `Declined by ${payload.recipients[canceledBy.recipient ?? -1]?.name}`
                          : "Canceled by the sender"}
                        {d.names.details[view.events.indexOf(canceledBy)] &&
                          ` — “${(JSON.parse(d.names.details[view.events.indexOf(canceledBy)]!) as { reason?: string }).reason ?? ""}”`}
                      </p>
                    )}
                    {payload.message && (
                      <p className="mt-3 whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm">
                        {payload.message}
                      </p>
                    )}
                  </section>

                  <section className="rounded-2xl border bg-card p-6">
                    <h2 className="mb-1 font-semibold">Participants</h2>
                    <p className="mb-4 text-xs text-muted-foreground">
                      {completedCount} of {view.recipients.length} completed
                    </p>
                    <ol className="space-y-4">
                      {payload.recipients.map((r, i) => {
                        const v = view.recipients[i]!;
                        const state =
                          v.status === "completed"
                            ? ROLE_PAST[v.role]
                            : v.status === "active"
                              ? v.viewedAt
                                ? "viewed"
                                : "waiting for action"
                              : v.status === "declined"
                                ? "declined"
                                : "not yet sent";
                        return (
                          <li key={i} className="space-y-2 border-b pb-4 last:border-0 last:pb-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {view.recipients.some((x) => x.order > 1) && (
                                <span className="w-5 text-sm font-semibold text-muted-foreground">
                                  {r.order}
                                </span>
                              )}
                              <span
                                className="size-2.5 rounded-full"
                                style={{ background: r.color }}
                              />
                              <span className="font-medium">{r.name}</span>
                              <span className="text-sm text-muted-foreground">{r.email}</span>
                              <Badge variant="outline">{ROLE_LABELS[v.role]}</Badge>
                              {v.auth !== "email" && (
                                <Badge variant="outline" className="gap-1">
                                  <Lock className="size-3" /> {AUTH_LABELS[v.auth]}
                                </Badge>
                              )}
                              <span
                                className={`ml-auto text-sm capitalize ${v.status === "active" && v.order === step ? "text-primary" : "text-muted-foreground"}`}
                              >
                                {state}
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {[
                                v.viewedAt && `Viewed ${when(v.viewedAt)}`,
                                v.completedAt &&
                                  `${ROLE_PAST[v.role].replace(/^./, (c) => c.toUpperCase())} ${when(v.completedAt)}`,
                                v.delegations > 0 && "delegated",
                                v.alternates > 0 &&
                                  `${v.alternates} alternate${v.alternates > 1 ? "s" : ""}`,
                                v.autoReminders &&
                                  `automatic reminders ${REMINDER_LABELS[view.settings.autoReminder ?? "daily"].toLowerCase()}`,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                            {isOwner &&
                              owner &&
                              outFor &&
                              v.status !== "completed" &&
                              v.status !== "declined" && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <div className="min-w-0 flex-1">
                                    <CopyRow value={owner.links[i]!} />
                                  </div>
                                  {v.role !== "delegator" && (
                                    <>
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setDialog({ replace: i, alternate: false })}
                                      >
                                        <UserRoundCog /> Replace recipient
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => setDialog({ replace: i, alternate: true })}
                                      >
                                        Add alternate
                                      </Button>
                                    </>
                                  )}
                                  {v.auth === "password" && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => setDialog({ reset: i })}
                                    >
                                      Reset password
                                    </Button>
                                  )}
                                </div>
                              )}
                          </li>
                        );
                      })}
                    </ol>
                    {payload.cc.length > 0 && (
                      <p className="mt-4 text-xs text-muted-foreground">
                        CC: {payload.cc.map((c) => c.email).join(", ")}
                      </p>
                    )}
                  </section>

                  <section className="rounded-2xl border bg-card p-6">
                    <h2 className="mb-3 flex items-center gap-2 font-semibold">
                      <History className="size-4" /> Activity
                    </h2>
                    <ul className="space-y-2 text-sm">
                      {[...d.lines].reverse().map((l, i) => (
                        <li key={i}>
                          <p>{l.text}</p>
                          {l.sub && <p className="text-xs text-muted-foreground">{l.sub}</p>}
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>

                <aside className="space-y-3 lg:sticky lg:top-6 lg:self-start">
                  <div className="space-y-2 rounded-2xl border bg-card p-4">
                    <p className="text-xs font-semibold text-muted-foreground">Actions</p>
                    {outFor && allDone && (
                      <Button
                        className="w-full"
                        disabled={!!busy}
                        onClick={() =>
                          run("Filing", async () => {
                            const { finalize } = await import("@/esign/flow");
                            await finalize(api, k, payload, view, setBusy);
                          })
                        }
                      >
                        {busy || "File the completed agreement"}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => setDialog("view")}
                    >
                      <FileText /> Open agreement
                    </Button>
                    {isOwner && outFor && (
                      <Button
                        variant="outline"
                        className="w-full justify-start"
                        onClick={() => setDialog("remind")}
                      >
                        <Bell /> Remind
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      className="w-full justify-start"
                      onClick={async () => {
                        const { download, loadFinal, loadDocument } = await import("@/esign/flow");
                        if (view.status === "completed")
                          download(await loadFinal(api, k), `${title} - signed.pdf`);
                        else download(await loadDocument(api, k), `${title}.pdf`);
                      }}
                    >
                      <Download /> Download PDF
                    </Button>
                    {payload.files.length > 1 && (
                      <Button
                        variant="outline"
                        className="w-full justify-start"
                        onClick={async () => {
                          const { download, individualFiles, loadDocument } =
                            await import("@/esign/flow");
                          for (const f of await individualFiles(
                            await loadDocument(api, k),
                            payload.files,
                          ))
                            download(f.bytes, f.name);
                        }}
                      >
                        <Download /> Download individual files
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      className="w-full justify-start"
                      onClick={async () => {
                        const { download } = await import("@/esign/flow");
                        const { buildAuditReport } = await import("@/esign/assemble");
                        download(
                          await buildAuditReport(payload, view, d.names),
                          `${title} - audit report.pdf`,
                        );
                      }}
                    >
                      <Download /> Download audit report
                    </Button>
                    {isOwner && owner && (
                      <Button
                        variant="outline"
                        className="w-full justify-start"
                        onClick={() => setDialog("notes")}
                      >
                        <NotebookPen /> Notes {owner.notes ? "•" : ""}
                      </Button>
                    )}
                    {isOwner && outFor && (
                      <Button
                        variant="outline"
                        className="w-full justify-start text-destructive"
                        onClick={() => setDialog("cancel")}
                      >
                        <XCircle /> Cancel
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      className="w-full justify-start"
                      onClick={() => void load()}
                    >
                      <RefreshCw /> Refresh
                    </Button>
                  </div>
                  {isOwner && view.reminders.length > 0 && (
                    <div className="space-y-2 rounded-2xl border bg-card p-4 text-xs">
                      <p className="font-semibold text-muted-foreground">Reminders</p>
                      {view.reminders.map((r) => (
                        <div key={r.id} className="flex items-center gap-2">
                          <span className="flex-1">
                            {r.kind === "once"
                              ? "One-time"
                              : REMINDER_LABELS[r.frequency ?? "daily"]}{" "}
                            · {r.recipients.map((i) => payload.recipients[i]?.name).join(", ")}
                            <span className="block text-muted-foreground">
                              {r.status === "active" ? `next ${when(r.nextAt)}` : r.status} · sent{" "}
                              {r.sent}
                            </span>
                          </span>
                          {r.status === "active" && (
                            <button
                              type="button"
                              aria-label="Cancel reminder"
                              onClick={() =>
                                run(
                                  "Canceling",
                                  () => api.post("reminders", { cancel: r.id }),
                                  "Reminder canceled",
                                )
                              }
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </aside>

                {/* Dialogs */}
                <Dialog open={dialog === "view"} onOpenChange={(v) => !v && setDialog(null)}>
                  <DialogContent className="max-h-[90vh] max-w-4xl overflow-auto">
                    <DialogHeader>
                      <DialogTitle>{title}</DialogTitle>
                    </DialogHeader>
                    <ViewDoc api={api} k={k} completed={view.status === "completed"} />
                  </DialogContent>
                </Dialog>

                <CancelDialog
                  open={dialog === "cancel"}
                  onClose={() => setDialog(null)}
                  onCancel={(reason, notify) =>
                    run(
                      "Canceling",
                      async () => {
                        const { cancel } = await import("@/esign/flow");
                        await cancel(api, k, payload, reason, notify);
                      },
                      "Agreement canceled",
                    )
                  }
                />

                {owner && (
                  <RemindDialog
                    open={dialog === "remind"}
                    onClose={() => setDialog(null)}
                    recipients={payload.recipients.map((r, i) => ({
                      i,
                      name: r.name,
                      active: view.recipients[i]?.status === "active",
                    }))}
                    onCreate={(sel, kind, freq, note, at) =>
                      run(
                        "Saving",
                        async () => {
                          const { remind } = await import("@/esign/flow");
                          await remind(api, payload, owner, sel, kind, freq, note, at);
                        },
                        kind === "once" && !at ? "Reminder sent" : "Reminder scheduled",
                      )
                    }
                  />
                )}

                <Dialog open={dialog === "expiry"} onOpenChange={(v) => !v && setDialog(null)}>
                  <ExpiryDialog
                    current={view.expiresAt}
                    onSave={(date) =>
                      run(
                        "Saving",
                        async () => {
                          const { setExpiration } = await import("@/esign/flow");
                          await setExpiration(api, date);
                        },
                        "Expiration date updated",
                      )
                    }
                  />
                </Dialog>

                {owner && (
                  <Dialog open={dialog === "notes"} onOpenChange={(v) => !v && setDialog(null)}>
                    <NotesDialog
                      initial={owner.notes}
                      onSave={(notes) =>
                        run(
                          "Saving",
                          async () => {
                            const { saveOwner } = await import("@/esign/flow");
                            await saveOwner(api, o, { ...owner, notes });
                          },
                          "Note saved",
                        )
                      }
                    />
                  </Dialog>
                )}

                {owner && dialog && typeof dialog === "object" && "replace" in dialog && (
                  <ReplaceDialog
                    alternate={dialog.alternate}
                    current={payload.recipients[dialog.replace]!.name}
                    onClose={() => setDialog(null)}
                    onReplace={(who) =>
                      run(
                        "Saving",
                        async () => {
                          const { replaceRecipient } = await import("@/esign/flow");
                          const r = await replaceRecipient(
                            api,
                            k,
                            o,
                            payload,
                            owner,
                            view,
                            dialog.replace,
                            who,
                            dialog.alternate,
                          );
                          if (!r.emailed && view.recipients[dialog.replace]?.status === "active")
                            toast.info(
                              `Email isn't set up — send this link to ${who.name}: ${r.link}`,
                              { duration: 30000 },
                            );
                        },
                        dialog.alternate
                          ? `${who.name} added as an alternate recipient`
                          : `Recipient replaced with ${who.name}`,
                      )
                    }
                  />
                )}

                {dialog && typeof dialog === "object" && "reset" in dialog && (
                  <Dialog open onOpenChange={(v) => !v && setDialog(null)}>
                    <ResetDialog
                      name={payload.recipients[dialog.reset]!.name}
                      onSave={(pw) =>
                        run(
                          "Saving",
                          async () => {
                            const { resetPassword } = await import("@/esign/flow");
                            await resetPassword(api, dialog.reset, pw);
                          },
                          "Password reset — share the new password with the recipient",
                        )
                      }
                    />
                  </Dialog>
                )}
              </div>
            );
          })()}
      </main>
    </div>
  );
}

function ViewDoc({ api, k, completed }: { api: AgreementApi; k: string; completed: boolean }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  useEffect(() => {
    void (async () => {
      const { loadDocument, loadFinal } = await import("@/esign/flow");
      setBytes(completed ? await loadFinal(api, k) : await loadDocument(api, k));
    })();
  }, [api, k, completed]);
  return bytes ? (
    <PdfPages bytes={bytes} />
  ) : (
    <p className="text-sm text-muted-foreground">Loading…</p>
  );
}

function CancelDialog({
  open,
  onClose,
  onCancel,
}: {
  open: boolean;
  onClose(): void;
  onCancel(reason: string, notify: boolean): void;
}) {
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel agreement</DialogTitle>
          <DialogDescription>
            Canceling ends the agreement immediately. It can't be undone.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          placeholder="Reason for canceling"
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={notify} onCheckedChange={(v) => setNotify(!!v)} /> Notify all
          participants
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep agreement
          </Button>
          <Button variant="destructive" onClick={() => onCancel(reason.trim(), notify)}>
            Cancel Agreement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemindDialog({
  open,
  onClose,
  recipients,
  onCreate,
}: {
  open: boolean;
  onClose(): void;
  recipients: { i: number; name: string; active: boolean }[];
  onCreate(
    sel: number[],
    kind: "once" | "recurring",
    freq: ReminderFrequency | undefined,
    note: string,
    at?: string,
  ): void;
}) {
  const [sel, setSel] = useState<number[]>(recipients.filter((r) => r.active).map((r) => r.i));
  const [kind, setKind] = useState<"once" | "recurring">("once");
  const [freq, setFreq] = useState<ReminderFrequency>("daily");
  const [note, setNote] = useState("");
  const [later, setLater] = useState("");
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add reminder</DialogTitle>
          <DialogDescription>
            To send it on schedule, our server keeps the chosen recipients' links — which include
            the document key — sealed until the reminder ends.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1">
            <Label className="text-xs">Remind</Label>
            {recipients.map((r) => (
              <label key={r.i} className="flex items-center gap-2">
                <Checkbox
                  checked={sel.includes(r.i)}
                  onCheckedChange={(v) => setSel(v ? [...sel, r.i] : sel.filter((x) => x !== r.i))}
                />
                {r.name}{" "}
                {!r.active && (
                  <span className="text-xs text-muted-foreground">(not their turn)</span>
                )}
              </label>
            ))}
          </div>
          <Select value={kind} onValueChange={(v) => setKind(v as "once" | "recurring")}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="once">One-time</SelectItem>
              <SelectItem value="recurring">Recurring</SelectItem>
            </SelectContent>
          </Select>
          {kind === "recurring" ? (
            <Select value={freq} onValueChange={(v) => setFreq(v as ReminderFrequency)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(REMINDER_LABELS) as (ReminderFrequency | "none")[])
                  .filter((f) => f !== "none")
                  .map((f) => (
                    <SelectItem key={f} value={f}>
                      {REMINDER_LABELS[f]}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="space-y-1">
              <Label className="text-xs">Send on (leave empty to send now)</Label>
              <Input
                type="date"
                value={later}
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setLater(e.target.value)}
              />
            </div>
          )}
          <Textarea
            placeholder="Message (optional)"
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!sel.length}
            onClick={() =>
              onCreate(
                sel,
                kind,
                kind === "recurring" ? freq : undefined,
                note.trim(),
                kind === "once" && later ? new Date(`${later}T09:00:00`).toISOString() : undefined,
              )
            }
          >
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExpiryDialog({ current, onSave }: { current: string; onSave(date: string): void }) {
  const [date, setDate] = useState(current.slice(0, 10));
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Expiration date</DialogTitle>
        <DialogDescription>
          The agreement is canceled automatically if it isn't completed by this date.
        </DialogDescription>
      </DialogHeader>
      <Input
        type="date"
        value={date}
        min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}
        onChange={(e) => setDate(e.target.value)}
      />
      <DialogFooter>
        <Button onClick={() => onSave(new Date(`${date}T23:59:59`).toISOString())}>Save</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function NotesDialog({ initial, onSave }: { initial: string; onSave(notes: string): void }) {
  const [notes, setNotes] = useState(initial);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Notes</DialogTitle>
        <DialogDescription>
          Private to you — encrypted with your Manage link's key.
        </DialogDescription>
      </DialogHeader>
      <Textarea
        rows={6}
        value={notes}
        maxLength={5000}
        onChange={(e) => setNotes(e.target.value)}
      />
      <DialogFooter>
        <Button onClick={() => onSave(notes)}>Save</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function ReplaceDialog({
  alternate,
  current,
  onClose,
  onReplace,
}: {
  alternate: boolean;
  current: string;
  onClose(): void;
  onReplace(who: { name: string; email: string; message: string }): void;
}) {
  const [who, setWho] = useState({ name: "", email: "", message: "" });
  const ok = who.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who.email.trim());
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{alternate ? "Add alternate recipient" : "Replace recipient"}</DialogTitle>
          <DialogDescription>
            {alternate
              ? `The new person can act in place of ${current}; ${current} keeps access too.`
              : `${current} will lose access. The new person gets their own link right away.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            placeholder="Email"
            type="email"
            value={who.email}
            onChange={(e) => setWho({ ...who, email: e.target.value })}
          />
          <Input
            placeholder="Name"
            value={who.name}
            onChange={(e) => setWho({ ...who, name: e.target.value })}
          />
          <Textarea
            placeholder="Message (optional)"
            value={who.message}
            onChange={(e) => setWho({ ...who, message: e.target.value })}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ok}
            onClick={() =>
              onReplace({
                name: who.name.trim(),
                email: who.email.trim(),
                message: who.message.trim(),
              })
            }
          >
            {alternate ? "Add" : "Replace"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResetDialog({ name, onSave }: { name: string; onSave(pw: string): void }) {
  const [pw, setPw] = useState("");
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Reset password</DialogTitle>
        <DialogDescription>
          Set a new password for {name}. Share it with them separately.
        </DialogDescription>
      </DialogHeader>
      <Input
        type="password"
        value={pw}
        onChange={(e) => setPw(e.target.value.replace(/[^A-Za-z0-9]/g, ""))}
        placeholder="Letters and numbers"
      />
      <DialogFooter>
        <Button disabled={pw.length < 4} onClick={() => onSave(pw)}>
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
