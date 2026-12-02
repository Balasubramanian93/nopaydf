import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Lock,
  Maximize2,
  PenLine,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Logo } from "@/components/site/Logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PdfPages, boxStyle, toView } from "@/components/esign/PdfPages";
import { SignaturePad } from "@/components/esign/SignaturePad";
import { readFragment } from "@/esign/crypto";
import type { AgreementApi } from "@/esign/api";
import {
  AUTH_LABELS,
  FIELD_LABELS,
  formatSignDate,
  isSignatureFieldApplied,
  ROLE_BUTTON,
  ROLE_LABELS,
  ROLE_PAST,
  SYSTEM_FIELDS,
  VALIDATORS,
  type AgreementView,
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

type Ready = {
  phase: "ready";
  api: AgreementApi;
  view: AgreementView;
  payload: Payload;
  doc: Uint8Array | null;
  k: string;
  /** Earlier steps' submissions, already drawn onto `doc` (null where there is none). */
  earlier: (Submission | null)[];
};
type State =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "auth"; api: AgreementApi; view: AgreementView; k: string }
  | Ready;

function SignPage() {
  const { id } = Route.useParams();
  const [s, setS] = useState<State>({ phase: "loading" });
  const session = useRef("");

  const load = async () => {
    const { k, t } = readFragment();
    if (!k || !t)
      return setS({
        phase: "error",
        message: "This link is incomplete. Open the full link from your email.",
      });
    try {
      const { openAgreement, loadDocument, documentForSigner } = await import("@/esign/flow");
      const { api, view, payload } = await openAgreement(id, k, t, session.current);
      if (!payload) return setS({ phase: "auth", api, view, k });
      let v = view;
      const active =
        v.you.role === "recipient" &&
        v.status === "out_for_signature" &&
        v.recipients[v.you.index]?.status === "active";
      if (active && v.you.role === "recipient" && !v.recipients[v.you.index]?.viewedAt)
        v = await api.post("viewed");
      let doc: Uint8Array | null = ["out_for_signature", "completed"].includes(v.status)
        ? await loadDocument(api, k)
        : null;
      // Later steps see what earlier participants signed and filled in (read-only).
      let earlier: (Submission | null)[] = [];
      if (doc && active)
        ({ bytes: doc, subs: earlier } = await documentForSigner(doc, api, k, payload, v));
      setS({ phase: "ready", api, view: v, payload, doc, k, earlier });
    } catch (e) {
      setS({ phase: "error", message: (e as Error).message });
    }
  };
  useEffect(() => {
    void load();
    const onHash = () => {
      session.current = "";
      setS({ phase: "loading" });
      void load();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (s.phase === "ready") return <Esign {...s} reload={load} />;
  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <Logo />
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> End-to-end encrypted
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10">
        {s.phase === "loading" && (
          <p className="py-24 text-center text-muted-foreground">Opening agreement…</p>
        )}
        {s.phase === "error" && (
          <Notice title="Can't open this agreement" body={s.message}>
            <Button
              onClick={() => {
                setS({ phase: "loading" });
                void load();
              }}
            >
              Try again
            </Button>
          </Notice>
        )}
        {s.phase === "auth" && (
          <AuthGate
            api={s.api}
            method={s.view.authRequired!}
            onVerified={(sess) => {
              session.current = sess;
              setS({ phase: "loading" });
              void load();
            }}
          />
        )}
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
      <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{body}</p>
      {children && <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

function AuthGate({
  api,
  method,
  onVerified,
}: {
  api: AgreementApi;
  method: NonNullable<AgreementView["authRequired"]>;
  onVerified(session: string): void;
}) {
  const [value, setValue] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const go = async (start = false) => {
    setBusy(true);
    setMsg("");
    try {
      const { verify } = await import("@/esign/flow");
      const r = await verify(api, method, start ? "" : value.trim());
      if ("sent" in r && r.sent) setSent(true);
      else if (r.ok && api.session) onVerified(api.session);
      else
        setMsg(
          `That wasn't right.${"remaining" in r && r.remaining !== undefined ? ` ${r.remaining} attempt${r.remaining === 1 ? "" : "s"} left.` : ""}`,
        );
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-md rounded-2xl border bg-card p-8">
      <h1 className="text-xl font-semibold">Verify your identity</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {method === "password"
          ? "The sender protected this agreement with a password. Enter the password they gave you."
          : sent
            ? "We emailed you a 6-digit code. Enter it below."
            : "The sender requires a one-time password. We'll email a code to your address."}
      </p>
      {(method === "password" || sent) && (
        <form
          className="mt-5 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <Label htmlFor="auth">{AUTH_LABELS[method]}</Label>
          <Input
            id="auth"
            type={method === "password" ? "password" : "text"}
            inputMode={method === "otp_email" ? "numeric" : undefined}
            autoComplete="one-time-code"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" className="w-full" disabled={busy || !value.trim()}>
            Continue
          </Button>
        </form>
      )}
      {method === "otp_email" && (
        <Button
          className="mt-5 w-full"
          variant={sent ? "ghost" : "default"}
          disabled={busy}
          onClick={() => go(true)}
        >
          {sent ? "Send a new code" : "Email me a code"}
        </Button>
      )}
      {msg && <p className="mt-3 text-sm text-destructive">{msg}</p>}
    </div>
  );
}

// ---------- e-sign page ----------
const isMine = (f: Field, me: number) =>
  f.recipient === me && !SYSTEM_FIELDS.includes(f.type) && f.type !== "participation_stamp";

function Esign({ api, view, payload, doc, k, earlier, reload }: Ready & { reload(): void }) {
  const role = view.you.role;
  const me = role === "recipient" ? view.you.index : -1;
  const recipient = payload.recipients[me];
  const myView = view.recipients[me];
  const title = payload.agreementName;
  const active =
    role === "recipient" && view.status === "out_for_signature" && myView?.status === "active";
  const mine = useMemo(
    () => payload.fields.filter((f) => active && isMine(f, me)),
    [payload, me, active],
  );

  const [name, setName] = useState(recipient?.name ?? "");
  const [frameEmail, setFrameEmail] = useState("");
  const [company, setCompany] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [sig, setSig] = useState<{ src: string; method: "typed" | "drawn" | "image" }>();
  const [ini, setIni] = useState<string>();
  const [stamp, setStamp] = useState<string>();
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(payload.fields.filter((f) => f.prefill).map((f) => [f.id, f.prefill!])),
  );
  const [images, setImages] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, { name: string; type: string; data: string }>>(
    {},
  );
  const [pad, setPad] = useState<null | {
    kind: "signature" | "initials" | "stamp";
    field: string;
  }>(null);
  const [busy, setBusy] = useState("");
  const [dialog, setDialog] = useState<null | "decline" | "delegate" | "message" | "clear">(null);
  const [cur, setCur] = useState(-1);
  const [zoom, setZoom] = useState<number | undefined>(undefined);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [find, setFind] = useState("");
  const [hits, setHits] = useState<
    { page: number; x0: number; y0: number; x1: number; y1: number }[]
  >([]);
  const [hit, setHit] = useState(0);

  const groupValue = (f: Field) => (f.group ? values[f.group] : undefined);
  const done = (f: Field): boolean => {
    switch (f.type) {
      case "signature":
      case "signature_block":
      case "initials":
        return !f.required || !!applied[f.id];
      case "stamp":
        return !f.required || !!applied[f.id];
      case "checkbox":
        return !f.required || values[f.id] === "true";
      case "radio":
        return !f.required || !!groupValue(f);
      case "image":
        return !f.required || !!images[f.id];
      case "attachment":
        return !f.required || !!files[f.id];
      case "company":
        return !f.required || !!company.trim();
      case "title":
        return !f.required || !!jobTitle.trim();
      default: {
        const v = (values[f.id] ?? "").trim();
        if (!v) return !f.required;
        return VALIDATORS[
          f.validation ?? (f.type === "number" ? "number" : f.type === "date" ? "date" : "none")
        ](v);
      }
    }
  };
  const required = mine.filter((f) => f.required);
  const remaining = required.filter((f) => !done(f));
  const invalid = mine.filter((f) => !done(f) && !f.required);
  const needsName =
    active && !mine.some((f) => f.type === "signature" || f.type === "signature_block");
  const hasFrameFields =
    !!payload.settings.signatureFrame &&
    mine.some((f) => f.type === "signature" || f.type === "signature_block");

  const focusField = (i: number) => {
    const f = mine[i];
    if (!f) return;
    setCur(i);
    document.getElementById(`f-${f.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const nextRequired = () => {
    const i = mine.findIndex((f) => f.required && !done(f));
    if (i >= 0) focusField(i);
  };

  // Page tracking for the page controls.
  useEffect(() => {
    const onScroll = () => {
      let best = 1;
      for (let i = 0; i < (pdf?.numPages ?? 0); i++) {
        const el = document.getElementById(`pdf-page-${i}`);
        if (el && el.getBoundingClientRect().top < window.innerHeight / 2) best = i + 1;
      }
      setPage(best);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [pdf]);
  const goPage = (n: number) =>
    document
      .getElementById(`pdf-page-${Math.max(0, Math.min((pdf?.numPages ?? 1) - 1, n - 1))}`)
      ?.scrollIntoView({ behavior: "smooth" });

  async function runFind(q: string) {
    setFind(q);
    if (!pdf || q.trim().length < 2) return setHits([]);
    const out: typeof hits = [];
    const needle = q.toLowerCase();
    for (let i = 1; i <= pdf.numPages; i++) {
      const tc = await (await pdf.getPage(i)).getTextContent();
      for (const it of tc.items as { str?: string; transform?: number[]; width?: number }[]) {
        const str = it.str?.toLowerCase() ?? "";
        let at = str.indexOf(needle);
        while (at >= 0 && it.transform) {
          const cw = (it.width ?? 0) / Math.max(1, str.length);
          const h = Math.abs(it.transform[3] ?? 10);
          out.push({
            page: i - 1,
            x0: it.transform[4]! + at * cw,
            y0: it.transform[5]! - h * 0.25,
            x1: it.transform[4]! + (at + needle.length) * cw,
            y1: it.transform[5]! + h * 0.9,
          });
          at = str.indexOf(needle, at + 1);
        }
      }
    }
    setHits(out);
    setHit(0);
    if (out[0]) goPage(out[0].page + 1);
  }

  const readFile = (file: File) =>
    new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });

  async function finish() {
    if (needsName && !name.trim()) return void toast.error("Enter your name first.");
    if (remaining.length) {
      nextRequired();
      return void toast.error("Complete all required fields first.");
    }
    if (invalid.length) return void toast.error("Some fields don't have a valid value yet.");
    const framing =
      hasFrameFields &&
      mine.some((f) => (f.type === "signature" || f.type === "signature_block") && applied[f.id]);
    if (framing && (!name.trim() || !VALIDATORS.email(frameEmail.trim())))
      return void toast.error("Enter your name and email for the signature frame.");
    setBusy("Submitting");
    let submitted = false;
    try {
      const vals: Record<string, string> = { ...values };
      for (const f of payload.fields)
        if (f.recipient === me && f.type === "date_signed")
          vals[f.id] = formatSignDate(new Date(), payload.settings.locale);
      const sub: Submission = {
        version: 2,
        name: name.trim() || recipient!.name,
        ...(jobTitle.trim() ? { title: jobTitle.trim() } : {}),
        ...(company.trim() ? { company: company.trim() } : {}),
        ...(sig ? { signature: sig.src, signatureMethod: sig.method } : {}),
        ...(ini ? { initials: ini } : {}),
        ...(stamp ? { stamp } : {}),
        appliedFields: mine.filter((f) => applied[f.id]).map((f) => f.id),
        ...(framing
          ? { signatureFrame: { email: frameEmail.trim(), reference: crypto.randomUUID() } }
          : {}),
        values: vals,
        images,
        attachments: files,
        at: new Date().toISOString(),
        userAgent: navigator.userAgent.slice(0, 300),
      };
      if (framing) {
        if (!doc) throw new Error("The document is unavailable. Reload and try again.");
        const { validateSignatureFrames } = await import("@/esign/assemble");
        await validateSignatureFrames(doc, payload, sub, me);
      }
      const { submit, advance } = await import("@/esign/flow");
      const v = await submit(api, k, me, sub);
      submitted = true;
      await advance(api, k, payload, v, setBusy);
      reload();
    } catch (e) {
      toast.error((e as Error).message);
      if (submitted) reload();
    } finally {
      setBusy("");
    }
  }

  async function history() {
    const { eventNames, openPdf } = await import("@/esign/flow");
    const { buildAuditReport } = await import("@/esign/assemble");
    openPdf(await buildAuditReport(payload, view, await eventNames(k, payload, view)));
  }
  async function downloadCurrent() {
    const { download, loadFinal } = await import("@/esign/flow");
    if (view.status === "completed")
      return download(await loadFinal(api, k), `${title} - signed.pdf`);
    if (doc) download(doc, `${title}.pdf`);
  }

  // ---- states without a signing session ----
  const shell = (body: React.ReactNode) => (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <Logo />
          <span className="truncate text-sm font-medium">{title}</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10">{body}</main>
    </div>
  );
  if (role === "owner")
    return shell(
      <Notice title="This is your Manage link" body="Open the Manage page to track this agreement.">
        <Button asChild>
          <Link to="/envelope/$id" params={{ id: view.id }} hash={location.hash.slice(1)}>
            Open Manage page
          </Link>
        </Button>
      </Notice>,
    );
  if (view.status === "completed")
    return shell(
      <Notice
        title={`“${title}” is signed and filed`}
        body="Everyone has finished. Download the final agreement with its audit report."
      >
        <Button onClick={downloadCurrent}>
          <Download /> Download PDF
        </Button>
      </Notice>,
    );
  if (view.status === "canceled") {
    const decl = view.recipients.find((r) => r.status === "declined");
    return shell(
      <Notice
        title="This agreement has been canceled"
        body={
          decl
            ? `${payload.recipients[decl.index]?.name} declined to ${decl.role === "signer" ? "sign" : "participate"}.`
            : `${payload.sender.name} canceled this agreement.`
        }
      />,
    );
  }
  if (view.status === "expired")
    return shell(
      <Notice
        title="This agreement has expired"
        body={`Ask ${payload.sender.name} to send it again.`}
      />,
    );
  if (role === "viewer")
    return shell(
      <div className="space-y-6">
        <Notice
          title={`You're copied on “${title}”`}
          body={`${payload.sender.name} sent this agreement for signature. You'll receive the final copy when it's complete.`}
        >
          <Button variant="outline" onClick={downloadCurrent}>
            <Download /> Download PDF
          </Button>
        </Notice>
        {doc && <PdfPages bytes={doc} />}
      </div>,
    );
  if (myView?.status === "completed")
    return shell(
      <Notice
        title={`You've ${ROLE_PAST[recipient?.role ?? "signer"]} “${title}”`}
        body={
          view.recipients.every((r) => r.status === "completed")
            ? "Everyone has finished. The final agreement is being filed."
            : "You'll receive the final agreement by email when everyone has finished."
        }
      >
        {view.recipients.every((r) => r.status === "completed") && (
          <Button
            disabled={!!busy}
            onClick={async () => {
              setBusy("Filing");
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
            {busy || "Finish filing"}
          </Button>
        )}
        <Button variant="outline" onClick={history}>
          View document history
        </Button>
      </Notice>,
    );

  const waitingFor = view.recipients
    .filter((r) => r.status === "active")
    .map((r) => payload.recipients[r.index]?.name)
    .filter(Boolean);
  const isDelegator = recipient?.role === "delegator";

  return (
    <div className="min-h-screen bg-muted/40 pb-28">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Logo />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                Options <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => setDialog("message")}>Messages</DropdownMenuItem>
              <DropdownMenuSeparator />
              {active && recipient?.role !== "certified_recipient" && !isDelegator && (
                <DropdownMenuItem onClick={() => setDialog("decline")}>
                  Decline to sign
                </DropdownMenuItem>
              )}
              {active && (
                <DropdownMenuItem onClick={() => setDialog("delegate")}>
                  Delegate signing to another
                </DropdownMenuItem>
              )}
              {active && mine.length > 0 && (
                <DropdownMenuItem onClick={() => setDialog("clear")}>
                  Clear document data
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={downloadCurrent}>Download PDF</DropdownMenuItem>
              <DropdownMenuItem onClick={history}>View document history</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <h1 className="mx-auto max-w-[40%] truncate text-sm font-semibold" title={title}>
            {title}
          </h1>
          <div className="relative hidden md:block">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 w-48 pl-7 text-xs"
              placeholder="Find text in document"
              value={find}
              onChange={(e) => void runFind(e.target.value)}
              aria-label="Find text in document"
            />
            {find.length > 1 && (
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                {hits.length ? `${hit + 1}/${hits.length}` : "0"}
              </span>
            )}
          </div>
          {active && required.length > 0 && (
            <div className="flex items-center gap-1 text-sm">
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label="Previous field"
                onClick={() => focusField(Math.max(0, cur - 1))}
              >
                <ChevronLeft />
              </Button>
              <button type="button" className="font-medium text-primary" onClick={nextRequired}>
                {remaining.length ? `Next Required (${remaining.length})` : "All required done"}
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label="Next field"
                onClick={() => focusField(Math.min(mine.length - 1, cur + 1))}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {!active && (
          <p className="mx-auto mb-4 max-w-3xl rounded-xl border bg-card p-3 text-sm">
            This agreement is waiting for {waitingFor.join(", ") || "another participant"}. You'll
            be emailed when it's your turn — you can read it now.
          </p>
        )}
        {active && (payload.message || recipient?.privateMessage) && (
          <div className="mx-auto mb-4 max-w-3xl rounded-xl border bg-card p-4 text-sm">
            <p className="text-xs font-medium text-muted-foreground">
              Message from {payload.sender.name}
            </p>
            <p className="mt-1 whitespace-pre-wrap">
              {[payload.message, recipient?.privateMessage].filter(Boolean).join("\n\n")}
            </p>
          </div>
        )}
        {active && hasFrameFields && (
          <section className="mx-auto mb-4 max-w-3xl space-y-3 rounded-xl border bg-card p-4 text-sm">
            <h2 className="font-semibold">Signature frame details</h2>
            <p className="text-xs text-muted-foreground">
              Your name and email will appear in the signed document. The email is provided by you;
              the frame and reference ID do not independently verify your identity. Frame text
              currently supports Western European characters only.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="frame-name">Your name</Label>
                <Input id="frame-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="frame-email">Your email</Label>
                <Input
                  id="frame-email"
                  type="email"
                  value={frameEmail}
                  onChange={(e) => setFrameEmail(e.target.value)}
                />
              </div>
            </div>
          </section>
        )}
        {doc && (
          <PdfPages
            bytes={doc}
            width={zoom}
            onDoc={setPdf}
            overlay={(pg, vp) => (
              <>
                {hits
                  .filter((h) => h.page === pg)
                  .map((h, i) => (
                    <div
                      key={`h${i}`}
                      className="pointer-events-none absolute bg-yellow-300/50"
                      style={boxStyle(vp, toView(vp, h))}
                    />
                  ))}
                {payload.fields
                  .filter((f) => f.page === pg)
                  .map((f) => {
                    const box = toView(vp, f);
                    const style = boxStyle(vp, box);
                    const color =
                      f.recipient >= 0
                        ? (payload.recipients[f.recipient]?.color ?? "#888")
                        : "#6b7280";
                    if (f.type === "link")
                      return (
                        <a
                          key={f.id}
                          href={f.url}
                          target="_blank"
                          rel="noreferrer"
                          className="absolute flex items-center px-1 text-xs text-blue-700 underline"
                          style={style}
                          title={f.tooltip}
                        >
                          {f.displayText || f.url}
                        </a>
                      );
                    if (f.type === "transaction_number")
                      return (
                        <div
                          key={f.id}
                          className="absolute flex items-center px-1 text-[10px]"
                          style={style}
                        >
                          Transaction ID: {view.id}
                        </div>
                      );
                    const mineHere = f.recipient === me && active;
                    const by = earlier[f.recipient];
                    if (!mineHere && by && isSignatureFieldApplied(f, by))
                      // Already drawn onto the page (read-only); this only labels it.
                      return (
                        <div
                          key={f.id}
                          data-filled-by={f.recipient}
                          className="absolute"
                          style={style}
                          title={`${FIELD_LABELS[f.type]} — ${ROLE_PAST[payload.recipients[f.recipient]?.role ?? "signer"]} by ${by.name}`}
                        />
                      );
                    if (!mineHere)
                      return (
                        <div
                          key={f.id}
                          className="pointer-events-none absolute rounded-sm border border-dashed opacity-40"
                          style={{ ...style, borderColor: color }}
                          title={`${payload.recipients[f.recipient]?.name ?? ""}: ${FIELD_LABELS[f.type]}`}
                        />
                      );
                    const idx = mine.indexOf(f);
                    const ok = idx < 0 || done(f);
                    const base = cn(
                      "absolute flex items-center overflow-hidden rounded-sm border-2 text-xs",
                      idx === cur && "ring-2 ring-primary ring-offset-1",
                      f.required && !ok && "bg-amber-50",
                    );
                    const common = {
                      id: `f-${f.id}`,
                      title:
                        f.tooltip ||
                        (f.required ? `${FIELD_LABELS[f.type]} (required)` : FIELD_LABELS[f.type]),
                      style: { ...style, borderColor: color },
                      onFocus: () => idx >= 0 && setCur(idx),
                    };
                    const tag =
                      idx === cur || (cur < 0 && idx === 0) ? (
                        <button
                          type="button"
                          className="absolute -left-20 top-1/2 z-10 -translate-y-1/2 rounded-l-md rounded-r-sm bg-amber-400 px-2 py-1 text-[11px] font-semibold text-black shadow"
                          style={{ left: "-5.5rem" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            focusField(cur < 0 ? 0 : (cur + 1) % mine.length);
                          }}
                        >
                          {cur < 0 ? "Start ▸" : "Next ▸"}
                        </button>
                      ) : null;
                    switch (f.type) {
                      case "signature":
                      case "signature_block":
                      case "initials":
                      case "stamp": {
                        const img =
                          f.type === "initials" ? ini : f.type === "stamp" ? stamp : sig?.src;
                        const framed =
                          hasFrameFields &&
                          (f.type === "signature" || f.type === "signature_block");
                        return (
                          <div key={f.id} className="absolute" style={style}>
                            {tag}
                            <button
                              type="button"
                              {...common}
                              style={{ borderColor: color, inset: 0, position: "absolute" }}
                              className={cn(
                                base,
                                "justify-center bg-amber-50/70",
                                framed && "flex-col overflow-hidden",
                              )}
                              onClick={() => {
                                if (applied[f.id]) return setApplied({ ...applied, [f.id]: false });
                                if (img) return setApplied({ ...applied, [f.id]: true });
                                setPad({
                                  kind:
                                    f.type === "initials"
                                      ? "initials"
                                      : f.type === "stamp"
                                        ? "stamp"
                                        : "signature",
                                  field: f.id,
                                });
                              }}
                            >
                              {applied[f.id] && img ? (
                                <>
                                  <img
                                    src={img}
                                    alt={f.type}
                                    className={cn(
                                      "w-full object-contain",
                                      framed ? "min-h-0 flex-1" : "h-full",
                                    )}
                                  />
                                  {framed && (
                                    <span className="w-full px-1 text-left text-[6px] leading-tight text-black">
                                      NoPayDF Sign
                                      <br />
                                      Name: {name}
                                      <br />
                                      Email: {frameEmail || "(enter above)"}
                                      <br />
                                      Signing time and reference added on completion
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span
                                  className="flex items-center gap-1 font-medium"
                                  style={{ color }}
                                >
                                  <PenLine className="size-3.5" />{" "}
                                  {f.type === "initials"
                                    ? "Click here to initial"
                                    : f.type === "stamp"
                                      ? "Click here to add stamp"
                                      : framed
                                        ? "Click here to sign (with frame)"
                                        : "Click here to sign"}
                                </span>
                              )}
                            </button>
                          </div>
                        );
                      }
                      case "checkbox":
                        return (
                          <div key={f.id} className="absolute" style={style}>
                            {tag}
                            <input
                              type="checkbox"
                              {...common}
                              style={{
                                position: "absolute",
                                inset: 0,
                                width: "100%",
                                height: "100%",
                                accentColor: color,
                              }}
                              checked={values[f.id] === "true"}
                              onChange={(e) =>
                                setValues({ ...values, [f.id]: e.target.checked ? "true" : "" })
                              }
                            />
                          </div>
                        );
                      case "radio":
                        return (
                          <div key={f.id} className="absolute" style={style}>
                            {tag}
                            <input
                              type="radio"
                              {...common}
                              name={`g-${f.group}`}
                              style={{
                                position: "absolute",
                                inset: 0,
                                width: "100%",
                                height: "100%",
                                accentColor: color,
                              }}
                              checked={groupValue(f) === f.value}
                              onChange={() => setValues({ ...values, [f.group!]: f.value ?? "" })}
                            />
                          </div>
                        );
                      case "dropdown":
                        return (
                          <div key={f.id} className="absolute" style={style}>
                            {tag}
                            <select
                              {...common}
                              style={{ borderColor: color, position: "absolute", inset: 0 }}
                              className={cn(base, "w-full bg-white")}
                              value={values[f.id] ?? ""}
                              disabled={f.locked}
                              onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                            >
                              <option value="">Select…</option>
                              {(f.options ?? []).filter(Boolean).map((o) => (
                                <option key={o}>{o}</option>
                              ))}
                            </select>
                          </div>
                        );
                      case "image":
                      case "attachment":
                        return (
                          <label
                            key={f.id}
                            {...common}
                            className={cn(
                              base,
                              "cursor-pointer justify-center bg-white/90 px-1 text-center",
                            )}
                          >
                            {tag}
                            {f.type === "image" && images[f.id] ? (
                              <img
                                src={images[f.id]}
                                alt=""
                                className="h-full w-full object-contain"
                              />
                            ) : f.type === "attachment" && files[f.id] ? (
                              files[f.id]!.name
                            ) : (
                              f.displayText ||
                              (f.type === "image" ? "Click to add image" : "Click to attach file")
                            )}
                            <input
                              type="file"
                              className="sr-only"
                              accept={f.type === "image" ? "image/png,image/jpeg" : undefined}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                if (file.size > 2 * 1024 * 1024)
                                  return void toast.error("Files can be up to 2 MB.");
                                const data = await readFile(file);
                                if (f.type === "image") setImages({ ...images, [f.id]: data });
                                else
                                  setFiles({
                                    ...files,
                                    [f.id]: { name: file.name, type: file.type, data },
                                  });
                              }}
                            />
                          </label>
                        );
                      case "company":
                      case "title": {
                        const v = f.type === "company" ? company : jobTitle;
                        const set = f.type === "company" ? setCompany : setJobTitle;
                        return (
                          <div key={f.id} className="absolute" style={style}>
                            {tag}
                            <input
                              {...common}
                              style={{ borderColor: color, position: "absolute", inset: 0 }}
                              className={cn(base, "w-full bg-white/90 px-1 outline-none")}
                              placeholder={FIELD_LABELS[f.type]}
                              value={v}
                              onChange={(e) => set(e.target.value)}
                            />
                          </div>
                        );
                      }
                      case "name":
                      case "email":
                      case "date_signed":
                      case "participation_stamp":
                        return (
                          <div
                            key={f.id}
                            className={cn(base, "bg-white/80 px-1 text-[11px]")}
                            style={{ ...style, borderColor: color }}
                          >
                            {f.type === "name"
                              ? name
                              : f.type === "email"
                                ? recipient?.email
                                : f.type === "date_signed"
                                  ? formatSignDate(new Date(), payload.settings.locale)
                                  : `${name} · ${recipient?.email}`}
                          </div>
                        );
                      default: {
                        const v = values[f.id] ?? "";
                        const bad = v.trim() && !done(f);
                        const props = {
                          ...common,
                          style: {
                            borderColor: bad ? "#dc2626" : color,
                            position: "absolute" as const,
                            inset: 0,
                          },
                          className: cn(base, "w-full bg-white/90 px-1 outline-none"),
                          value: v,
                          readOnly: !!f.locked,
                          maxLength: f.maxLength,
                          placeholder: f.required ? "Required" : "",
                          onChange: (
                            e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
                          ) => setValues({ ...values, [f.id]: e.target.value }),
                        };
                        return (
                          <div key={f.id} className="absolute" style={style}>
                            {tag}
                            {f.multiline ? (
                              <textarea {...props} />
                            ) : (
                              <input
                                {...props}
                                type={f.type === "number" ? "text" : "text"}
                                inputMode={f.type === "number" ? "decimal" : undefined}
                              />
                            )}
                          </div>
                        );
                      }
                    }
                  })}
              </>
            )}
          />
        )}
      </main>

      {/* Page controls */}
      {pdf && (
        <div className="fixed right-4 top-1/3 z-20 flex flex-col items-center gap-1 rounded-xl border bg-card p-1.5 text-xs shadow-soft">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Previous page"
            onClick={() => goPage(page - 1)}
          >
            <ChevronUp />
          </Button>
          <input
            className="w-8 rounded border text-center"
            aria-label="Page number"
            value={page}
            onChange={(e) => Number(e.target.value) && goPage(Number(e.target.value))}
          />
          <span className="text-muted-foreground">{pdf.numPages}</span>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Next page"
            onClick={() => goPage(page + 1)}
          >
            <ChevronDown />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Fit width"
            onClick={() => setZoom(undefined)}
          >
            <Maximize2 />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(1800, (z ?? 768) * 1.2))}
          >
            <ZoomIn />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(320, (z ?? 768) / 1.2))}
          >
            <ZoomOut />
          </Button>
        </div>
      )}

      {/* Bottom action bar */}
      {active && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
            {(needsName || isDelegator) && !isDelegator && (
              <Input
                className="w-56"
                placeholder="Your full name"
                aria-label="Your full name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
            <p className="flex-1 text-xs text-muted-foreground">
              {isDelegator ? (
                <>As the delegator, choose who should take part in this agreement next.</>
              ) : (
                <>
                  By selecting <b>{ROLE_BUTTON[recipient!.role]}</b>, I agree to be legally bound by
                  this document and the{" "}
                  <Link to="/terms" target="_blank" className="underline">
                    Terms of Use
                  </Link>{" "}
                  and{" "}
                  <Link to="/consumer-disclosure" target="_blank" className="underline">
                    Consumer Disclosure
                  </Link>
                  , and to do business electronically.
                </>
              )}
            </p>
            {isDelegator ? (
              <Button onClick={() => setDialog("delegate")}>Delegate</Button>
            ) : (
              <Button size="lg" disabled={!!busy} onClick={finish}>
                {busy ? `${busy}…` : ROLE_BUTTON[recipient!.role]}
              </Button>
            )}
          </div>
        </div>
      )}

      {pad && (
        <SignaturePad
          open
          onOpenChange={(v) => !v && setPad(null)}
          kind={pad.kind}
          defaultName={name}
          onAdopt={(src, n, method) => {
            if (n) setName(n);
            if (pad.kind === "signature") setSig({ src, method });
            else if (pad.kind === "initials") setIni(src);
            else setStamp(src);
            setApplied((a) => ({ ...a, [pad.field]: true }));
          }}
        />
      )}

      <Dialog open={dialog === "message"} onOpenChange={(v) => !v && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Messages</DialogTitle>
            <DialogDescription>
              From {payload.sender.name} ({payload.sender.email})
            </DialogDescription>
          </DialogHeader>
          <p className="whitespace-pre-wrap text-sm">{payload.message || "No message."}</p>
          {recipient?.privateMessage && (
            <>
              <p className="text-xs font-semibold text-muted-foreground">Private message for you</p>
              <p className="whitespace-pre-wrap text-sm">{recipient.privateMessage}</p>
            </>
          )}
        </DialogContent>
      </Dialog>

      <DeclineDialog
        open={dialog === "decline"}
        onClose={() => setDialog(null)}
        onDecline={async (reason) => {
          const { decline } = await import("@/esign/flow");
          await decline(api, k, payload, reason);
          reload();
        }}
      />

      <DelegateDialog
        open={dialog === "delegate"}
        onClose={() => setDialog(null)}
        role={
          isDelegator
            ? ROLE_LABELS[recipient?.delegateRole ?? "signer"]
            : ROLE_LABELS[recipient?.role ?? "signer"]
        }
        onDelegate={async (d) => {
          const { delegate } = await import("@/esign/flow");
          const r = await delegate(api, k, payload, me, d);
          if (!r.emailed)
            toast.info(`Email isn't set up — send this link to ${d.name}: ${r.link}`, {
              duration: 30000,
            });
          reload();
        }}
      />

      <Dialog open={dialog === "clear"} onOpenChange={(v) => !v && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear document data?</DialogTitle>
            <DialogDescription>
              All the fields assigned to you will be reset. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setValues(
                  Object.fromEntries(
                    payload.fields.filter((f) => f.prefill).map((f) => [f.id, f.prefill!]),
                  ),
                );
                setApplied({});
                setImages({});
                setFiles({});
                setCompany("");
                setJobTitle("");
                setCur(-1);
                setDialog(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              Clear
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DeclineDialog({
  open,
  onClose,
  onDecline,
}: {
  open: boolean;
  onClose(): void;
  onDecline(reason: string): Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Decline to sign</DialogTitle>
          <DialogDescription>
            Declining cancels the agreement for everyone and notifies the sender. It can't be
            undone.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          placeholder="Reason for declining"
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onDecline(reason.trim());
                onClose();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Decline
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DelegateDialog({
  open,
  onClose,
  role,
  onDelegate,
}: {
  open: boolean;
  onClose(): void;
  role: string;
  onDelegate(d: { name: string; email: string; message: string }): Promise<void>;
}) {
  const [d, setD] = useState({ name: "", email: "", message: "" });
  const [busy, setBusy] = useState(false);
  const ok = d.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim());
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delegate signing to another</DialogTitle>
          <DialogDescription>
            They'll take your place as {role} and get their own link. You won't be able to act on
            this agreement afterwards.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            placeholder="Email"
            type="email"
            value={d.email}
            onChange={(e) => setD({ ...d, email: e.target.value })}
            aria-label="Delegate email"
          />
          <Input
            placeholder="Name"
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
            aria-label="Delegate name"
          />
          <Textarea
            placeholder="Message (optional)"
            value={d.message}
            maxLength={1000}
            onChange={(e) => setD({ ...d, message: e.target.value })}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ok || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onDelegate({
                  name: d.name.trim(),
                  email: d.email.trim(),
                  message: d.message.trim(),
                });
                onClose();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Delegate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
