import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, Download, Lock, RefreshCw, XCircle } from "lucide-react";
import { Logo } from "@/components/site/Logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CopyRow } from "@/components/esign/CopyRow";
import { decryptJSON, readFragment } from "@/esign/crypto";
import type { EnvelopeApi } from "@/esign/api";
import type { EnvelopeView, OwnerData, Payload } from "@/esign/types";

export const Route = createFileRoute("/envelope/$id")({
  head: () => ({
    meta: [{ title: "Signing status — NoPayDF Sign" }, { name: "robots", content: "noindex" }],
  }),
  component: EnvelopePage,
});

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "");
const STATUS: Record<string, string> = {
  sent: "Waiting for signatures",
  completed: "Completed",
  declined: "Declined",
  voided: "Cancelled",
  expired: "Expired",
  draft: "Not sent",
};

function EnvelopePage() {
  const { id } = Route.useParams();
  const [st, setSt] = useState<
    | { ok: false; error?: string }
    | {
        ok: true;
        api: EnvelopeApi;
        view: EnvelopeView;
        payload: Payload;
        owner: OwnerData | null;
        k: string;
        reasons: Record<number, string>;
      }
  >({ ok: false });
  const [busy, setBusy] = useState("");

  const load = async () => {
    const { k, t, o } = readFragment();
    if (!k || !t) return setSt({ ok: false, error: "This tracking link is incomplete." });
    try {
      const { openEnvelope, declineReason } = await import("@/esign/flow");
      const { api, view, payload } = await openEnvelope(id, k, t);
      const owner =
        view.you.role === "owner" && o
          ? await decryptJSON<OwnerData>(o, await api.getBlob("owner")).catch(() => null)
          : null;
      const reasons: Record<number, string> = {};
      for (const e of view.events)
        if (e.type === "declined" && e.signer !== undefined)
          reasons[e.signer] = await declineReason(k, e.detail);
      setSt({ ok: true, api, view, payload, owner, k, reasons });
    } catch (e) {
      setSt({ ok: false, error: (e as Error).message });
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

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4">
          <Logo />
          <span className="text-sm text-muted-foreground">Signing status</span>
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> End-to-end encrypted
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        {!st.ok && (
          <p className="py-24 text-center text-muted-foreground">{st.error ?? "Loading…"}</p>
        )}
        {st.ok &&
          (() => {
            const { api, view, payload, owner, k, reasons } = st;
            const isOwner = view.you.role === "owner";
            const title = payload.title || payload.docName;
            const next = view.signers.findIndex((s) => s.status !== "signed");
            const allSigned = next < 0;
            return (
              <>
                <section className="rounded-2xl border bg-card p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h1 className="text-2xl font-semibold">{title}</h1>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Sent {when(view.events.find((e) => e.type === "sent")?.at)} · expires{" "}
                        {when(view.expiresAt)} ·{" "}
                        {view.routing === "sequential" ? "signed in order" : "any order"}
                      </p>
                    </div>
                    <Badge variant={view.status === "completed" ? "default" : "secondary"}>
                      {STATUS[view.status]}
                    </Badge>
                  </div>
                  <div className="mt-5 flex flex-wrap gap-2">
                    {view.status === "completed" && (
                      <Button
                        onClick={async () => {
                          const { loadFinal, download } = await import("@/esign/flow");
                          download(
                            await loadFinal(api, k),
                            `${payload.docName.replace(/\.pdf$/i, "")}-signed.pdf`,
                          );
                        }}
                      >
                        <Download /> Download signed PDF
                      </Button>
                    )}
                    {view.status === "sent" && allSigned && (
                      <Button
                        disabled={!!busy}
                        onClick={() =>
                          run("Finishing", async () => {
                            const { finalize } = await import("@/esign/flow");
                            await finalize(api, k, payload, view, setBusy);
                          })
                        }
                      >
                        {busy || "Finish document"}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      onClick={async () => {
                        const { loadDocument, download } = await import("@/esign/flow");
                        download(await loadDocument(api, k), payload.docName);
                      }}
                    >
                      <Download /> Original
                    </Button>
                    <Button variant="ghost" onClick={() => void load()}>
                      <RefreshCw /> Refresh
                    </Button>
                    {isOwner && view.status === "sent" && (
                      <Button
                        variant="ghost"
                        className="text-destructive"
                        disabled={!!busy}
                        onClick={() => {
                          if (
                            !confirm(
                              "Cancel this signing request? Signers will no longer be able to open it.",
                            )
                          )
                            return;
                          void run("Cancelling", async () => {
                            await api.post("void");
                            const to = payload.signers.map((s) => ({
                              name: s.name,
                              email: s.email,
                            }));
                            await api
                              .sendMail({ kind: "voided", title, from: payload.sender.name, to })
                              .catch(() => false);
                          });
                        }}
                      >
                        <XCircle /> Cancel request
                      </Button>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border bg-card p-6">
                  <h2 className="mb-4 font-semibold">Signers</h2>
                  <ol className="space-y-4">
                    {payload.signers.map((s, i) => {
                      const v = view.signers[i]!;
                      const turn = view.routing === "parallel" || i === next;
                      return (
                        <li key={i} className="space-y-2 border-b pb-4 last:border-0 last:pb-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="size-2.5 rounded-full"
                              style={{ background: s.color }}
                            />
                            <span className="font-medium">{s.name}</span>
                            <span className="text-sm text-muted-foreground">{s.email}</span>
                            <Badge variant="outline" className="ml-auto capitalize">
                              {v.status === "pending" && view.routing === "sequential" && !turn
                                ? "waiting"
                                : v.status}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {v.viewedAt && `Viewed ${when(v.viewedAt)}`}
                            {v.signedAt && ` · Signed ${when(v.signedAt)}`}
                            {v.declinedAt &&
                              ` · Declined ${when(v.declinedAt)}${reasons[i] ? ` — “${reasons[i]}”` : ""}`}
                          </p>
                          {isOwner && owner && view.status === "sent" && v.status !== "signed" && (
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="min-w-0 flex-1">
                                <CopyRow value={owner.links[i]!} />
                              </div>
                              {turn && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={!!busy}
                                  onClick={() =>
                                    run("Sending", async () => {
                                      const ok = await api.sendMail({
                                        kind: "reminder",
                                        title,
                                        from: payload.sender.name,
                                        message: payload.message,
                                        to: [
                                          { name: s.name, email: s.email, link: owner.links[i]! },
                                        ],
                                      });
                                      toast[ok ? "success" : "info"](
                                        ok
                                          ? `Reminder sent to ${s.name}`
                                          : "Email isn't set up — copy the link and send it yourself.",
                                      );
                                    })
                                  }
                                >
                                  <Bell /> Remind
                                </Button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </section>

                <section className="rounded-2xl border bg-card p-6">
                  <h2 className="mb-3 font-semibold">Activity</h2>
                  <ul className="space-y-1.5 text-sm">
                    {[...view.events].reverse().map((e, i) => (
                      <li key={i} className="flex flex-wrap gap-x-3 text-muted-foreground">
                        <span className="tabular-nums">{when(e.at)}</span>
                        <span className="text-foreground">
                          {e.type === "emailed"
                            ? `Email sent (${e.detail})`
                            : e.type.charAt(0).toUpperCase() + e.type.slice(1)}
                          {e.signer !== undefined && ` — ${payload.signers[e.signer]?.name}`}
                        </span>
                        {e.ip && <span>IP {e.ip}</span>}
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            );
          })()}
      </main>
    </div>
  );
}
