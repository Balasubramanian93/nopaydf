// Envelope workflow, run entirely in the participants' browsers.
import { EnvelopeApi, createEnvelope, mailKey } from "./api";
import {
  b64,
  decrypt,
  decryptJSON,
  encrypt,
  encryptJSON,
  newKey,
  randomToken,
  sealForMail,
  sha256hex,
} from "./crypto";
import type { EnvelopeView, Field, OwnerData, Payload, Submission } from "./types";
import { SIGNER_COLORS } from "./types";

export interface NewEnvelope {
  pdf: Uint8Array;
  docName: string;
  title: string;
  message: string;
  sender: { name: string; email: string };
  signers: { name: string; email: string }[];
  routing: "sequential" | "parallel";
  fields: Field[];
  expiresDays: number;
}

export async function createAndSend(e: NewEnvelope) {
  const origin = location.origin;
  const k = newKey();
  const o = newKey();
  const ownerToken = randomToken();
  const signerTokens = e.signers.map(() => randomToken());
  const id = await createEnvelope({
    routing: e.routing,
    expiresDays: e.expiresDays,
    ownerTokenHash: await sha256hex(ownerToken),
    signerTokenHashes: await Promise.all(signerTokens.map(sha256hex)),
    docHash: await sha256hex(e.pdf),
  });
  const links = signerTokens.map((t) => `${origin}/sign/${id}#k=${k}&t=${t}`);
  const manageLink = `${origin}/envelope/${id}#k=${k}&t=${ownerToken}&o=${o}`;
  const spki = await mailKey();
  const payload: Payload = {
    version: 1,
    title: e.title,
    message: e.message,
    docName: e.docName,
    sender: e.sender,
    routing: e.routing,
    signers: await Promise.all(
      e.signers.map(async (s, i) => ({
        ...s,
        color: SIGNER_COLORS[i % SIGNER_COLORS.length]!,
        sealedLink: await sealForMail(spki, { name: s.name, email: s.email, link: links[i] }),
      })),
    ),
    ownerSealedLink: await sealForMail(spki, {
      name: e.sender.name,
      email: e.sender.email,
      link: manageLink,
    }),
    fields: e.fields,
  };
  const owner: OwnerData = { links, manageLink };
  const api = new EnvelopeApi(id, ownerToken);
  await api.putBlob("doc", await encrypt(k, e.pdf));
  await api.putBlob("payload", await encryptJSON(k, payload));
  await api.putBlob("owner", await encryptJSON(o, owner));
  await api.post("send");
  // Sequential: only the first signer is invited now; the rest when it's their turn.
  const first = e.routing === "sequential" ? [0] : e.signers.map((_, i) => i);
  const emailed = await api.sendMail({
    kind: "invite",
    title: e.title || e.docName,
    from: e.sender.name,
    message: e.message,
    to: first.map((i) => ({
      name: e.signers[i]!.name,
      email: e.signers[i]!.email,
      link: links[i]!,
    })),
  });
  return { id, links, manageLink, emailed };
}

export async function openEnvelope(id: string, k: string, token: string) {
  const api = new EnvelopeApi(id, token);
  const view = await api.view();
  const payload = await decryptJSON<Payload>(k, await api.getBlob("payload"));
  return { api, view, payload };
}

export async function loadDocument(api: EnvelopeApi, k: string) {
  return decrypt(k, await api.getBlob("doc"));
}

export async function loadFinal(api: EnvelopeApi, k: string) {
  return decrypt(k, await api.getBlob("final"));
}

export async function submit(api: EnvelopeApi, k: string, index: number, sub: Submission) {
  await api.putBlob(`sub-${index}`, await encryptJSON(k, sub));
  return api.post("signed");
}

/** After a signature: invite the next signer, or complete the envelope. */
export async function advance(
  api: EnvelopeApi,
  k: string,
  payload: Payload,
  view: EnvelopeView,
  onStep?: (s: string) => void,
) {
  const allSigned = view.signers.every((s) => s.status === "signed");
  if (!allSigned) {
    if (payload.routing === "sequential") {
      const next = view.signers.findIndex((s) => s.status !== "signed");
      const sealed = payload.signers[next]?.sealedLink;
      if (sealed)
        await api.sendMail({
          kind: "invite",
          title: payload.title || payload.docName,
          from: payload.sender.name,
          message: payload.message,
          to: [{ sealed }],
        });
    }
    return view;
  }
  return finalize(api, k, payload, view, onStep);
}

/** Build, seal, upload and announce the completed document. Safe to retry. */
export async function finalize(
  api: EnvelopeApi,
  k: string,
  payload: Payload,
  view: EnvelopeView,
  onStep?: (s: string) => void,
) {
  if (view.status === "completed") return view;
  onStep?.("Preparing the completed document");
  const original = await loadDocument(api, k);
  const subs = await Promise.all(
    payload.signers.map(async (_, i) => decryptJSON<Submission>(k, await api.getBlob(`sub-${i}`))),
  );
  const { buildFinal } = await import("./assemble");
  onStep?.("Sealing");
  const finalBytes = await buildFinal(original, payload, subs, view, {
    name: "NoPayDF Sign Seal",
    sign: async (digest) => {
      const r = await api.post<{ cms: string }>("seal", { digest: b64(digest) });
      return atob(r.cms);
    },
  });
  onStep?.("Uploading");
  await api.putBlob("final", await encrypt(k, finalBytes));
  const done = await api.post("complete");
  const to = [...payload.signers.map((s) => s.sealedLink), payload.ownerSealedLink]
    .filter((x): x is string => !!x)
    .map((sealed) => ({ sealed }));
  await api
    .sendMail({
      kind: "completed",
      title: payload.title || payload.docName,
      from: payload.sender.name,
      to,
    })
    .catch(() => false);
  return done;
}

export async function decline(api: EnvelopeApi, k: string, payload: Payload, reason: string) {
  const enc = reason ? b64(await encrypt(k, new TextEncoder().encode(reason))) : "";
  const v = await api.post("decline", enc ? { reason: enc } : {});
  if (payload.ownerSealedLink)
    await api
      .sendMail({
        kind: "declined",
        title: payload.title || payload.docName,
        from: payload.sender.name,
        to: [{ sealed: payload.ownerSealedLink }],
      })
      .catch(() => false);
  return v;
}

export async function declineReason(k: string, detail?: string) {
  if (!detail) return "";
  try {
    return new TextDecoder().decode(
      await decrypt(
        k,
        Uint8Array.from(atob(detail), (c) => c.charCodeAt(0)),
      ),
    );
  } catch {
    return "";
  }
}

export function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
