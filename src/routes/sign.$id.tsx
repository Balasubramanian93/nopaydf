import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Download, Lock, PenLine } from "lucide-react";
import { Logo } from "@/components/site/Logo";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { PdfPages, boxStyle, toView } from "@/components/esign/PdfPages";
import { SignaturePad } from "@/components/esign/SignaturePad";
import { readFragment } from "@/esign/crypto";
import type { EnvelopeApi } from "@/esign/api";
import {
  FIELD_LABELS,
  type EnvelopeView,
  type Field,
  type Payload,
  type Submission,
} from "@/esign/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/sign/$id")({
  head: () => ({
    meta: [{ title: "Review and sign — NoPayDF Sign" }, { name: "robots", content: "noindex" }],
  }),
  component: SignPage,
});

type State =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | {
      phase: "ready";
      api: EnvelopeApi;
      view: EnvelopeView;
      payload: Payload;
      doc: Uint8Array | null;
      k: string;
    };

function SignPage() {
  const { id } = Route.useParams();
  const [s, setS] = useState<State>({ phase: "loading" });

  const load = async () => {
    const { k, t } = readFragment();
    if (!k || !t)
      return setS({
        phase: "error",
        message: "This link is incomplete. Open the full link from your email.",
      });
    try {
      const { openEnvelope, loadDocument } = await import("@/esign/flow");
      const { api, view, payload } = await openEnvelope(id, k, t);
      let v = view;
      if (
        v.you.role === "signer" &&
        v.status === "sent" &&
        v.signers[v.you.index]?.status === "pending"
      )
        v = await api.post("viewed");
      const doc = ["sent", "completed"].includes(v.status) ? await loadDocument(api, k) : null;
      setS({ phase: "ready", api, view: v, payload, doc, k });
    } catch (e) {
      setS({ phase: "error", message: (e as Error).message });
    }
  };
  useEffect(() => {
    void load();
    // A different link (same page, new #key/token) must load fresh state.
    const onHash = () => {
      setS({ phase: "loading" });
      void load();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="sticky top-0 z-20 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <Logo />
          <span className="text-sm text-muted-foreground">Sign</span>
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> End-to-end encrypted
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">
        {s.phase === "loading" && (
          <p className="py-24 text-center text-muted-foreground">Opening document…</p>
        )}
        {s.phase === "error" && <Notice title="Can't open this request" body={s.message} />}
        {s.phase === "ready" && <Signer {...s} reload={load} />}
      </main>
    </div>
  );
}

function Notice({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border bg-card p-8 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      {children && <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

function Signer({
  api,
  view,
  payload,
  doc,
  k,
  reload,
}: Extract<State, { phase: "ready" }> & { reload(): void }) {
  const me = view.you.role === "signer" ? view.you.index : -1;
  const mine = useMemo(() => payload.fields.filter((f) => f.signer === me), [payload, me]);
  const [name, setName] = useState(payload.signers[me]?.name ?? "");
  const [sig, setSig] = useState<string>();
  const [ini, setIni] = useState<string>();
  const [values, setValues] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const [consent, setConsent] = useState(false);
  const [pad, setPad] = useState<null | { kind: "signature" | "initials"; field: string }>(null);
  const [busy, setBusy] = useState("");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const title = payload.title || payload.docName;
  const today = new Date().toLocaleDateString();

  const done = (f: Field) =>
    f.type === "signature" || f.type === "initials"
      ? !!applied[f.id]
      : f.type === "checkbox"
        ? !f.required || values[f.id] === "true"
        : f.type === "text"
          ? !f.required || !!values[f.id]?.trim()
          : true;
  const remaining = mine.filter((f) => !done(f));

  const downloadFinal = async () => {
    const { loadFinal, download } = await import("@/esign/flow");
    download(await loadFinal(api, k), `${payload.docName.replace(/\.pdf$/i, "")}-signed.pdf`);
  };
  const downloadDoc = async () => {
    if (!doc) return;
    const { download } = await import("@/esign/flow");
    download(doc, payload.docName);
  };

  if (view.you.role === "owner")
    return (
      <Notice title="This is your sender link" body="Open the tracking page to see who has signed.">
        <Button asChild>
          <a href={`/envelope/${view.id}${location.hash}`}>Open tracking page</a>
        </Button>
      </Notice>
    );
  if (view.status === "completed")
    return (
      <Notice
        title="Everyone has signed"
        body={`“${title}” is complete. Download the sealed PDF with its certificate of completion.`}
      >
        <Button onClick={downloadFinal}>
          <Download /> Download signed PDF
        </Button>
      </Notice>
    );
  if (view.status === "voided")
    return (
      <Notice
        title="This request was cancelled"
        body={`${payload.sender.name} cancelled the signing request for “${title}”.`}
      />
    );
  if (view.status === "expired")
    return (
      <Notice
        title="This request has expired"
        body={`Ask ${payload.sender.name} to send it again.`}
      />
    );
  if (view.status === "declined")
    return (
      <Notice
        title="This request was declined"
        body="A signer declined, so the document can't be completed."
      />
    );

  const my = view.signers[me]!;
  if (my.status === "signed") {
    const all = view.signers.every((x) => x.status === "signed");
    return (
      <Notice
        title="You've signed"
        body={
          all
            ? "Everyone has signed. The completed document is being finalized."
            : "You'll get the completed document by email once everyone has signed."
        }
      >
        {all && (
          <Button
            disabled={!!busy}
            onClick={async () => {
              setBusy("Finishing");
              try {
                const { finalize } = await import("@/esign/flow");
                await finalize(api, k, payload, view, setBusy);
                reload();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy("");
              }
            }}
          >
            {busy || "Finish and download"}
          </Button>
        )}
        <Button variant="outline" onClick={downloadDoc}>
          <Download /> Original document
        </Button>
      </Notice>
    );
  }
  const waitingFor =
    payload.routing === "sequential" ? view.signers.findIndex((x) => x.status !== "signed") : me;
  const notMyTurn = waitingFor !== me;

  async function finish() {
    if (remaining.length) {
      toast.error("Complete all required fields first.");
      return;
    }
    if (!consent) {
      toast.error("Please agree to sign electronically.");
      return;
    }
    setBusy("Signing");
    try {
      const vals: Record<string, string> = { ...values };
      for (const f of mine) if (f.type === "date") vals[f.id] = today;
      const sub: Submission = {
        version: 1,
        name: name.trim() || payload.signers[me]!.name,
        ...(sig ? { signature: sig } : {}),
        ...(ini ? { initials: ini } : {}),
        values: vals,
        consentAt: new Date().toISOString(),
        userAgent: navigator.userAgent.slice(0, 300),
      };
      const { submit, advance } = await import("@/esign/flow");
      const v = await submit(api, k, me, sub);
      await advance(api, k, payload, v, setBusy);
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border bg-card p-5">
        <p className="text-sm text-muted-foreground">
          {payload.sender.name} ({payload.sender.email}) sent you a document to sign
        </p>
        <h1 className="mt-1 text-2xl font-semibold">{title}</h1>
        {payload.message && <p className="mt-2 whitespace-pre-wrap text-sm">{payload.message}</p>}
        {notMyTurn && (
          <p className="mt-3 rounded-lg bg-muted p-3 text-sm">
            Waiting for <b>{payload.signers[waitingFor]?.name}</b> to sign first. You'll get an
            email when it's your turn — you can review the document now.
          </p>
        )}
      </div>

      {!notMyTurn && (
        <div className="sticky top-16 z-10 flex flex-wrap items-center gap-3 rounded-2xl border bg-card/95 p-4 shadow-soft backdrop-blur">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={consent}
              onCheckedChange={(v) => setConsent(!!v)}
              className="mt-0.5"
            />
            <span>I agree to use electronic records and signatures for this document.</span>
          </label>
          <span className="ml-auto text-sm text-muted-foreground">
            {remaining.length
              ? `${remaining.length} field${remaining.length > 1 ? "s" : ""} left`
              : "All fields done"}
          </span>
          {remaining[0] && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                document
                  .getElementById(`f-${remaining[0]!.id}`)
                  ?.scrollIntoView({ behavior: "smooth", block: "center" })
              }
            >
              Next field
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setDeclining(true)}>
            Decline
          </Button>
          <Button onClick={finish} disabled={!!busy || !!remaining.length || !consent}>
            {busy ? `${busy}…` : "Finish"}
          </Button>
        </div>
      )}

      {doc && (
        <PdfPages
          bytes={doc}
          overlay={(page, vp) =>
            payload.fields
              .filter((f) => f.page === page)
              .map((f) => {
                const box = toView(vp, f);
                const ours = f.signer === me && !notMyTurn;
                const color = payload.signers[f.signer]?.color ?? "#888";
                const style = {
                  ...boxStyle(vp, box),
                  borderColor: color,
                  background: ours ? `${color}18` : "transparent",
                };
                if (!ours)
                  return (
                    <div
                      key={f.id}
                      className="pointer-events-none absolute rounded border border-dashed opacity-40"
                      style={style}
                      title={`${payload.signers[f.signer]?.name}: ${FIELD_LABELS[f.type]}`}
                    />
                  );
                const ok = done(f);
                const cls = cn(
                  "absolute flex items-center overflow-hidden rounded border-2 text-xs",
                  !ok && "animate-pulse",
                );
                if (f.type === "signature" || f.type === "initials") {
                  const img = f.type === "signature" ? sig : ini;
                  return (
                    <button
                      key={f.id}
                      id={`f-${f.id}`}
                      type="button"
                      className={cn(cls, "justify-center")}
                      style={style}
                      onClick={() => {
                        if (applied[f.id]) return setApplied({ ...applied, [f.id]: false });
                        if (img) return setApplied({ ...applied, [f.id]: true });
                        setPad({ kind: f.type as "signature" | "initials", field: f.id });
                      }}
                    >
                      {applied[f.id] && img ? (
                        <img src={img} alt={f.type} className="h-full w-full object-contain" />
                      ) : (
                        <span className="flex items-center gap-1 font-medium" style={{ color }}>
                          <PenLine className="size-3.5" />{" "}
                          {f.type === "signature" ? "Sign" : "Initial"}
                        </span>
                      )}
                    </button>
                  );
                }
                if (f.type === "checkbox")
                  return (
                    <button
                      key={f.id}
                      id={`f-${f.id}`}
                      type="button"
                      aria-label="Checkbox"
                      className={cn(cls, "justify-center bg-white")}
                      style={style}
                      onClick={() =>
                        setValues({ ...values, [f.id]: values[f.id] === "true" ? "" : "true" })
                      }
                    >
                      {values[f.id] === "true" && <Check className="size-3" />}
                    </button>
                  );
                if (f.type === "text")
                  return (
                    <input
                      key={f.id}
                      id={`f-${f.id}`}
                      aria-label={f.label ?? "Text"}
                      className={cn(cls, "bg-white/90 px-1 outline-none")}
                      style={style}
                      value={values[f.id] ?? ""}
                      placeholder={f.required ? "Required" : "Optional"}
                      onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                    />
                  );
                const auto =
                  f.type === "date"
                    ? today
                    : f.type === "name"
                      ? name
                      : (payload.signers[me]?.email ?? "");
                return (
                  <div
                    key={f.id}
                    id={`f-${f.id}`}
                    className={cn(cls, "bg-white/90 px-1")}
                    style={style}
                  >
                    {auto}
                  </div>
                );
              })
          }
        />
      )}

      {pad && (
        <SignaturePad
          open
          onOpenChange={(v) => !v && setPad(null)}
          kind={pad.kind}
          defaultName={name}
          onAdopt={(src, n) => {
            if (n) setName(n);
            if (pad.kind === "signature") setSig(src);
            else setIni(src);
            setApplied((a) => ({ ...a, [pad.field]: true }));
          }}
        />
      )}

      <Dialog open={declining} onOpenChange={setDeclining}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline to sign?</DialogTitle>
            <DialogDescription>
              The sender will be told you declined. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            placeholder="Reason (optional, shared with the sender)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeclining(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                try {
                  const { decline } = await import("@/esign/flow");
                  await decline(api, k, payload, reason.trim());
                  setDeclining(false);
                  reload();
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              Decline
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <p className="pb-8 text-center text-xs text-muted-foreground">
        Your name for this document:{" "}
        <Input
          className="inline-block h-7 w-56 text-xs"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Your full name"
        />
      </p>
    </div>
  );
}
