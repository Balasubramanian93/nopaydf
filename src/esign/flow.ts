// Agreement workflow, run entirely in the participants' browsers.
import { AgreementApi, createAgreement, mailKey } from "./api";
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
import type {
  AgreementView,
  AuthMethod,
  Delegation,
  Field,
  OwnerData,
  Payload,
  ReminderFrequency,
  Recipient,
  Role,
  Submission,
} from "./types";
import { SIGNER_COLORS } from "./types";

/** Client-side password hash (the server stores a hash of this). */
export const passwordHash = (pw: string) => sha256hex(`nopaydf-pw:${pw}`);
const encDetail = async (k: string, v: unknown) => b64(await encryptJSON(k, v));
export async function decDetail<T>(k: string, s?: string): Promise<T | null> {
  if (!s) return null;
  try {
    return await decryptJSON<T>(
      k,
      Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

export interface NewRecipient {
  name: string;
  email: string;
  role: Role;
  order: number;
  auth: AuthMethod;
  password?: string;
  privateMessage?: string;
  cc: string[];
  delegateRole?: Role;
}
export interface NewAgreement {
  pdf: Uint8Array;
  files: { name: string; pages: number }[];
  agreementName: string;
  message: string;
  sender: { name: string; email: string };
  recipients: NewRecipient[];
  cc: string[];
  fields: Field[];
  deadline: string;
  reminder: ReminderFrequency | "none";
  attachPdf: boolean;
  signatureFrame?: boolean;
  /** Date format for "Date of signing"; defaults to the sender's browser locale. */
  locale?: string;
}

const noteFor = (msg: string, priv?: string) => [msg, priv].filter(Boolean).join("\n\n");

export async function sendAgreement(a: NewAgreement) {
  const origin = location.origin;
  const k = newKey();
  const o = newKey();
  const ownerToken = randomToken();
  const tokens = a.recipients.map(() => randomToken());
  // Everyone CC'd (globally or on a recipient record) gets a view-only link.
  const ccEmails = [
    ...new Set(
      [...a.cc, ...a.recipients.flatMap((r) => r.cc)]
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const viewerTokens = ccEmails.map(() => randomToken());
  const spki = await mailKey();
  const recipientsForServer = await Promise.all(
    a.recipients.map(async (r, i) => ({
      order: r.order,
      role: r.role,
      tokenHash: await sha256hex(tokens[i]!),
      auth: {
        method: r.auth,
        ...(r.auth === "password" ? { secretHash: await passwordHash(r.password ?? "") } : {}),
        ...(r.auth === "otp_email"
          ? { sealedEmail: await sealForMail(spki, { email: r.email }) }
          : {}),
      },
    })),
  );
  const id = await createAgreement({
    deadline: a.deadline,
    ownerTokenHash: await sha256hex(ownerToken),
    viewerTokenHashes: await Promise.all(viewerTokens.map(sha256hex)),
    docHash: await sha256hex(a.pdf),
    attachPdf: a.attachPdf,
    recipients: recipientsForServer,
  });
  const links = tokens.map((t) => `${origin}/sign/${id}#k=${k}&t=${t}`);
  const ccLinks = viewerTokens.map((t) => `${origin}/sign/${id}#k=${k}&t=${t}`);
  const manageLink = `${origin}/envelope/${id}#k=${k}&t=${ownerToken}&o=${o}`;
  const title = a.agreementName;
  const recipients: Recipient[] = await Promise.all(
    a.recipients.map(async (r, i) => ({
      name: r.name,
      email: r.email,
      role: r.role,
      order: r.order,
      auth: r.auth,
      cc: r.cc,
      color: SIGNER_COLORS[i % SIGNER_COLORS.length]!,
      ...(r.privateMessage ? { privateMessage: r.privateMessage } : {}),
      ...(r.delegateRole ? { delegateRole: r.delegateRole } : {}),
      sealedLink: await sealForMail(spki, {
        name: r.name,
        email: r.email,
        link: links[i],
        title,
        from: a.sender.name,
        role: r.role,
        note: noteFor(a.message, r.privateMessage),
      }),
    })),
  );
  const payload: Payload = {
    version: 2,
    agreementName: title,
    message: a.message,
    files: a.files,
    sender: a.sender,
    recipients,
    cc: await Promise.all(
      ccEmails.map(async (email, i) => ({
        email,
        sealedLink: await sealForMail(spki, {
          email,
          link: ccLinks[i],
          title,
          from: a.sender.name,
        }),
      })),
    ),
    ownerSealedLink: await sealForMail(spki, {
      name: a.sender.name,
      email: a.sender.email,
      link: manageLink,
      title,
      from: a.sender.name,
    }),
    fields: a.fields,
    settings: {
      deadline: a.deadline,
      reminder: a.reminder,
      attachPdf: a.attachPdf,
      ...(a.signatureFrame ? { signatureFrame: true } : {}),
      locale: a.locale ?? navigator.language,
    },
  };
  const owner: OwnerData = { links, ccLinks, manageLink, notes: "" };
  const api = new AgreementApi(id, ownerToken);
  await api.putBlob("doc", await encrypt(k, a.pdf));
  await api.putBlob("payload", await encryptJSON(k, payload));
  await api.putBlob("owner", await encryptJSON(o, owner));
  const sent = await api.post<AgreementView & { active: number[] }>(
    "send",
    a.reminder !== "none"
      ? { reminder: a.reminder, sealedLinks: recipients.map((r) => r.sealedLink) }
      : {},
  );
  // The agreement is out for signature now. If email fails from here on, the
  // sender still needs the links (their keys exist only in this browser), so
  // report the failure instead of throwing them away.
  let emailed = false;
  let mailError: string | undefined;
  try {
    emailed = await api.sendMail({
      kind: "invite",
      title,
      from: a.sender.name,
      to: sent.active.map((i) => ({
        name: a.recipients[i]!.name,
        email: a.recipients[i]!.email,
        link: links[i]!,
        role: a.recipients[i]!.role,
        note: noteFor(a.message, a.recipients[i]!.privateMessage),
      })),
    });
    if (emailed && ccEmails.length)
      emailed = await api.sendMail({
        kind: "cc_sent",
        title,
        from: a.sender.name,
        to: ccEmails.map((email, i) => ({ email, link: ccLinks[i]! })),
      });
  } catch (e) {
    emailed = false;
    mailError = (e as Error).message;
  }
  return { id, links, ccLinks, manageLink, emailed, mailError, recipients: a.recipients };
}

// ---------- opening ----------
export async function openAgreement(id: string, k: string, token: string, session = "") {
  const api = new AgreementApi(id, token);
  api.session = session;
  const view = await api.view();
  if (view.authRequired) return { api, view, payload: null as Payload | null };
  const payload = await decryptJSON<Payload>(k, await api.getBlob("payload"));
  return { api, view, payload: await resolveDelegations(api, k, payload, view) };
}

/** Apply delegations: the delegatee takes the recipient slot (name, email, role). */
export async function resolveDelegations(
  api: AgreementApi,
  k: string,
  payload: Payload,
  view: AgreementView,
) {
  const p: Payload = structuredClone(payload);
  for (const r of view.recipients) {
    if (!r.delegations) continue;
    try {
      const d = await decryptJSON<Delegation>(
        k,
        await api.getBlob(`del-${r.index}-${r.delegations}`),
      );
      const cur = p.recipients[r.index]!;
      p.recipients[r.index] = {
        ...cur,
        name: d.name,
        email: d.email,
        role: d.role,
        ...(d.sealedLink ? { sealedLink: d.sealedLink } : {}),
        privateMessage: d.message || cur.privateMessage || "",
      };
    } catch {
      /* keep the original */
    }
  }
  return p;
}

export async function verify(api: AgreementApi, method: AuthMethod, secret: string, title = "") {
  if (method === "otp_email" && secret === "") {
    await api.post("auth", { step: "start", title });
    return { ok: false, sent: true };
  }
  const r = await api.post<{ ok: boolean; session?: string; remaining?: number }>(
    "auth",
    method === "password"
      ? { step: "verify", secret: await passwordHash(secret) }
      : { step: "verify", code: secret },
  );
  if (r.ok && r.session) api.session = r.session;
  return r;
}

export const loadDocument = async (api: AgreementApi, k: string) =>
  decrypt(k, await api.getBlob("doc"));
export const loadFinal = async (api: AgreementApi, k: string) =>
  decrypt(k, await api.getBlob("final"));

async function loadSubmission(api: AgreementApi, k: string, index: number): Promise<Submission> {
  try {
    const sub = await decryptJSON<Submission>(k, await api.getBlob(`sub-${index}`));
    if (
      !sub ||
      typeof sub !== "object" ||
      sub.version !== 2 ||
      typeof sub.name !== "string" ||
      !sub.values ||
      typeof sub.values !== "object" ||
      Array.isArray(sub.values) ||
      Object.values(sub.values).some((value) => typeof value !== "string") ||
      !sub.images ||
      typeof sub.images !== "object" ||
      Array.isArray(sub.images) ||
      Object.values(sub.images).some((value) => typeof value !== "string") ||
      !sub.attachments ||
      typeof sub.attachments !== "object" ||
      Array.isArray(sub.attachments) ||
      Object.values(sub.attachments).some(
        (attachment) =>
          !attachment ||
          typeof attachment !== "object" ||
          typeof attachment.name !== "string" ||
          typeof attachment.type !== "string" ||
          typeof attachment.data !== "string",
      ) ||
      (sub.appliedFields !== undefined &&
        (!Array.isArray(sub.appliedFields) ||
          sub.appliedFields.some((field) => typeof field !== "string"))) ||
      (sub.signatureFrame !== undefined &&
        (!sub.signatureFrame ||
          typeof sub.signatureFrame !== "object" ||
          typeof sub.signatureFrame.email !== "string" ||
          typeof sub.signatureFrame.reference !== "string")) ||
      [sub.title, sub.company, sub.signature, sub.initials, sub.stamp].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    )
      throw new Error("The participant's submission is invalid.");
    return sub;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown error.";
    throw new Error(
      `Could not load participant ${index + 1}'s submission: ${detail} Please try again or contact the sender.`,
      { cause: error },
    );
  }
}

/**
 * What earlier steps entered, for the recipient whose turn it is (as in Acrobat
 * Sign, later participants see earlier signatures and values). The relay only
 * serves these to the active step; each stays encrypted with the agreement key
 * until it is decrypted here. Others get `null` (their slot is left empty).
 */
export async function loadEarlierSubmissions(
  api: AgreementApi,
  k: string,
  payload: Payload,
  view: AgreementView,
): Promise<(Submission | null)[]> {
  const me = view.you.role === "recipient" ? view.recipients[view.you.index] : undefined;
  const active = view.status === "out_for_signature" && me?.status === "active";
  return Promise.all(
    payload.recipients.map(async (_, i) => {
      const r = view.recipients[i];
      if (!active || !r || r.status !== "completed" || r.order >= me.order) return null;
      if (!r.completedAt)
        throw new Error(`Participant ${i + 1}'s completion time is missing. Please try again.`);
      return loadSubmission(api, k, i);
    }),
  );
}

/** The document with earlier steps' fields drawn on (read-only), or the original. */
export async function documentForSigner(
  original: Uint8Array,
  api: AgreementApi,
  k: string,
  payload: Payload,
  view: AgreementView,
) {
  const subs = await loadEarlierSubmissions(api, k, payload, view);
  if (!subs.some(Boolean)) return { bytes: original, subs };
  const { stampEarlier } = await import("./assemble");
  return { bytes: await stampEarlier(original, payload, subs, view), subs };
}

// ---------- recipient actions ----------
export async function submit(api: AgreementApi, k: string, index: number, sub: Submission) {
  await api.putBlob(`sub-${index}`, await encryptJSON(k, sub));
  return api.post<AgreementView & { active: number[] }>("complete");
}

/** After a recipient acts: invite the next step, or finish the agreement. */
export async function advance(
  api: AgreementApi,
  k: string,
  payload: Payload,
  view: AgreementView & { active?: number[] },
  onStep?: (s: string) => void,
) {
  if (view.recipients.every((r) => r.status === "completed"))
    return finalize(api, k, payload, view, onStep);
  const to = (view.active ?? [])
    .map((i) => payload.recipients[i]?.sealedLink)
    .filter((s): s is string => !!s)
    .map((sealed) => ({ sealed }));
  if (to.length)
    await api
      .sendMail({ kind: "invite", title: payload.agreementName, from: payload.sender.name, to })
      .catch(() => false);
  return view;
}

export async function decline(api: AgreementApi, k: string, payload: Payload, reason: string) {
  const v = await api.post("decline", reason ? { reason: await encDetail(k, { reason }) } : {});
  if (payload.ownerSealedLink)
    await api
      .sendMail({
        kind: "declined",
        title: payload.agreementName,
        from: payload.sender.name,
        to: [{ sealed: payload.ownerSealedLink }],
      })
      .catch(() => false);
  return v;
}

export async function delegate(
  api: AgreementApi,
  k: string,
  payload: Payload,
  index: number,
  d: { name: string; email: string; message: string },
) {
  const me = payload.recipients[index]!;
  const role: Role = me.role === "delegator" ? (me.delegateRole ?? "signer") : me.role;
  const token = randomToken();
  const link = `${location.origin}/sign/${api.id}#k=${k}&t=${token}`;
  const spki = await mailKey();
  const sealedLink = await sealForMail(spki, {
    name: d.name,
    email: d.email,
    link,
    title: payload.agreementName,
    from: payload.sender.name,
    role,
    note: noteFor(payload.message, d.message),
  });
  const record: Delegation = { ...d, role, from: me.name, sealedLink };
  // The server emails the new person (this link stops working right after).
  const v = await api.post<AgreementView & { emailed: boolean }>("delegate", {
    tokenHash: await sha256hex(token),
    record: b64(await encryptJSON(k, record)),
    role,
    sealedLink,
    enc: await encDetail(k, { from: me.name, to: d.name, toEmail: d.email }),
  });
  return { view: v, link, emailed: v.emailed };
}

// ---------- completion ----------
export async function finalize(
  api: AgreementApi,
  k: string,
  payload: Payload,
  view: AgreementView,
  onStep?: (s: string) => void,
) {
  if (view.status === "completed") return view;
  if (
    view.status !== "out_for_signature" ||
    !view.recipients.length ||
    payload.recipients.length !== view.recipients.length ||
    view.recipients.some((r) => r.status !== "completed" || !r.completedAt)
  )
    throw new Error("Cannot file the agreement until every participant has completed their part.");
  onStep?.("Preparing the final agreement");
  const original = await loadDocument(api, k);
  const subs = await Promise.all(payload.recipients.map((_, i) => loadSubmission(api, k, i)));
  const names = await eventNames(k, payload, view);
  const { buildFinal } = await import("./assemble");
  onStep?.("Certifying");
  const finalBytes = await buildFinal(original, payload, subs, view, names, {
    name: "NoPayDF Sign Seal",
    sign: async (digest) =>
      atob((await api.post<{ cms: string }>("seal", { digest: b64(digest) })).cms),
  });
  onStep?.("Filing");
  await api.putBlob("final", await encrypt(k, finalBytes));
  const done = await api.post("finish");
  const title = payload.agreementName;
  const filename = `${title.replace(/[^\w .()-]/g, "_").slice(0, 100) || "agreement"} - signed.pdf`;
  const pdf =
    view.settings.attachPdf && finalBytes.length < 4_400_000 ? b64(finalBytes) : undefined;
  const people = [...new Set([payload.sender.name, ...payload.recipients.map((r) => r.name)])];
  const between =
    people.length <= 2
      ? people.join(" and ")
      : `${people.slice(0, -1).join(", ")} and ${people.at(-1)}`;
  const parties = [...payload.recipients.map((r) => r.sealedLink), payload.ownerSealedLink]
    .filter((x): x is string => !!x)
    .map((sealed) => ({ sealed }));
  await api
    .sendMail({
      kind: "completed",
      title,
      between,
      from: payload.sender.name,
      to: parties,
      ...(pdf ? { pdf, filename } : {}),
    })
    .catch(() => false);
  const ccs = payload.cc
    .map((c) => c.sealedLink)
    .filter((x): x is string => !!x)
    .map((sealed) => ({ sealed }));
  if (ccs.length)
    await api
      .sendMail({
        kind: "cc_completed",
        title,
        from: payload.sender.name,
        to: ccs,
        ...(pdf ? { pdf, filename } : {}),
      })
      .catch(() => false);
  return done;
}

/** Names for audit events, including delegation / replacement details. */
export async function eventNames(k: string, payload: Payload, view: AgreementView) {
  const out: Record<number, string> = {};
  for (const [i, e] of view.events.entries()) {
    if (!e.enc) continue;
    const d = await decDetail<{
      from?: string;
      to?: string;
      toEmail?: string;
      reason?: string;
      old?: string;
    }>(k, e.enc);
    if (d) out[i] = JSON.stringify(d);
  }
  return {
    details: out,
    recipients: payload.recipients.map((r) => ({ name: r.name, email: r.email, role: r.role })),
  };
}
export type EventNames = Awaited<ReturnType<typeof eventNames>>;

// ---------- sender (Manage) actions ----------
export async function loadOwner(api: AgreementApi, o: string) {
  return decryptJSON<OwnerData>(o, await api.getBlob("owner"));
}
export async function saveOwner(api: AgreementApi, o: string, data: OwnerData) {
  await api.putBlob("owner", await encryptJSON(o, data));
}

export async function cancel(
  api: AgreementApi,
  k: string,
  payload: Payload,
  reason: string,
  notify: boolean,
) {
  const v = await api.post("cancel", reason ? { reason: await encDetail(k, { reason }) } : {});
  if (notify) {
    const to = [
      ...payload.recipients.map((r) => ({ name: r.name, email: r.email })),
      ...payload.cc.map((c) => ({ email: c.email })),
    ];
    await api
      .sendMail({
        kind: "canceled",
        title: payload.agreementName,
        from: payload.sender.name,
        message: reason,
        to,
      })
      .catch(() => false);
  }
  return v;
}

export async function replaceRecipient(
  api: AgreementApi,
  k: string,
  o: string,
  payload: Payload,
  owner: OwnerData,
  view: AgreementView,
  index: number,
  who: { name: string; email: string; message: string },
  alternate: boolean,
) {
  const token = randomToken();
  const link = `${location.origin}/sign/${api.id}#k=${k}&t=${token}`;
  const cur = payload.recipients[index]!;
  const spki = await mailKey();
  const sealedLink = await sealForMail(spki, {
    name: who.name,
    email: who.email,
    link,
    title: payload.agreementName,
    from: payload.sender.name,
    role: cur.role,
    note: noteFor(payload.message, who.message),
  });
  if (!alternate) {
    // The payload carries the current recipient for everyone else's view.
    const next: Payload = structuredClone(payload);
    next.recipients[index] = {
      ...cur,
      name: who.name,
      email: who.email,
      sealedLink,
      privateMessage: who.message || cur.privateMessage || "",
    };
    await api.putBlob("payload", await encryptJSON(k, next));
  }
  await saveOwner(api, o, {
    ...owner,
    ...(alternate ? {} : { links: owner.links.map((l, i) => (i === index ? link : l)) }),
    extra: [...(owner.extra ?? []), { index, link, name: who.name, email: who.email, alternate }],
  });
  const v = await api.post("replace", {
    index,
    tokenHash: await sha256hex(token),
    alternate,
    sealedLink,
    enc: await encDetail(k, { from: cur.name, to: who.name, toEmail: who.email }),
  });
  const isActive = view.recipients[index]?.status === "active";
  const emailed = isActive
    ? await api.sendMail({
        kind: "invite",
        title: payload.agreementName,
        from: payload.sender.name,
        to: [
          {
            name: who.name,
            email: who.email,
            link,
            role: cur.role,
            note: noteFor(payload.message, who.message),
          },
        ],
      })
    : false;
  return { view: v, link, emailed };
}

export async function remind(
  api: AgreementApi,
  payload: Payload,
  owner: OwnerData,
  recipients: number[],
  kind: "once" | "recurring",
  frequency: ReminderFrequency | undefined,
  note: string,
  at?: string,
) {
  const spki = await mailKey();
  const sealed: Record<string, string> = {};
  for (const i of recipients) {
    const r = payload.recipients[i]!;
    sealed[String(i)] = await sealForMail(spki, {
      name: r.name,
      email: r.email,
      link: owner.links[i],
      title: payload.agreementName,
      from: payload.sender.name,
      role: r.role,
      note: payload.message,
    });
  }
  return api.post<{ ok: boolean }>("reminders", {
    kind,
    ...(frequency ? { frequency } : {}),
    sealed,
    ...(note ? { sealedNote: await sealForMail(spki, { note }) } : {}),
    ...(at ? { at } : {}),
  });
}

export const resetPassword = async (api: AgreementApi, index: number, password: string) =>
  api.post("reset-auth", { index, secretHash: await passwordHash(password) });
export const setExpiration = (api: AgreementApi, date: string) =>
  api.post("expiration", { expiresAt: date });

// ---------- downloads ----------
export function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function openPdf(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The original files, split back out of the combined agreement PDF. */
export async function individualFiles(
  original: Uint8Array,
  files: { name: string; pages: number }[],
) {
  const { PDFDocument } = await import("pdf-lib");
  const src = await PDFDocument.load(original, { updateMetadata: false });
  const out: { name: string; bytes: Uint8Array }[] = [];
  let start = 0;
  for (const f of files) {
    const d = await PDFDocument.create();
    (
      await d.copyPages(
        src,
        Array.from({ length: f.pages }, (_, i) => start + i),
      )
    ).forEach((p) => d.addPage(p));
    out.push({ name: f.name.replace(/\.[^.]+$/, "") + ".pdf", bytes: await d.save() });
    start += f.pages;
  }
  return out;
}
