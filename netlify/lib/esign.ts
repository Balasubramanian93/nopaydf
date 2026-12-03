// NoPayDF e-sign server: a relay for END-TO-END ENCRYPTED agreements that
// follows the Adobe Acrobat Sign workflow (roles, sequential / parallel /
// hybrid order, authentication, delegation, replacement, reminders, CC).
//
// Stored per agreement:
//  - meta: status, recipients (order, role, hashed access tokens, auth state),
//    reminders, settings and the audit events (server timestamps, IPs, hashes);
//  - opaque ciphertext blobs: document, payload (names, emails, fields),
//    submissions, delegation records, owner notes, the final PDF.
// Never stored in readable form: documents, names, emails, keys. Keys live in
// the "#..." part of links, which browsers never send.
//
// Sender opt-ins (disclosed in the UI and on the Privacy page) that let the
// server act on its own, like Acrobat Sign does:
//  - automatic reminders: each pending recipient's link, sealed to the server
//    mail key, is kept until they act or the agreement ends;
//  - One-Time Password via email: the recipient's address, sealed the same way;
//  - PDF attached to the completion email: the final PDF passes through the
//    server and email provider in transit.
import forge from "node-forge";
import { buildCms, credentialFromPem, type Credential } from "../../src/engine/sign";

// ---------- storage ----------
export interface KV {
  getBytes(key: string): Promise<Uint8Array | null>;
  putBytes(key: string, data: Uint8Array): Promise<void>;
  getJSON<T>(key: string): Promise<{ value: T; etag: string } | null>;
  /** Returns false when the condition fails (concurrent update). */
  putJSON(
    key: string,
    value: unknown,
    cond?: { ifMatch?: string; ifNew?: boolean },
  ): Promise<boolean>;
  delete(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

export function memoryKV(): KV {
  const m = new Map<string, { data: Uint8Array | string; etag: string }>();
  let n = 0;
  return {
    async getBytes(k) {
      const v = m.get(k);
      return v && typeof v.data !== "string" ? v.data : null;
    },
    async putBytes(k, data) {
      m.set(k, { data: data.slice(), etag: String(++n) });
    },
    async getJSON<T>(k: string) {
      const v = m.get(k);
      return v && typeof v.data === "string"
        ? { value: JSON.parse(v.data) as T, etag: v.etag }
        : null;
    },
    async putJSON(k, value, cond) {
      const cur = m.get(k);
      if (cond?.ifNew && cur) return false;
      if (cond?.ifMatch && cur?.etag !== cond.ifMatch) return false;
      m.set(k, { data: JSON.stringify(value), etag: String(++n) });
      return true;
    },
    async delete(k) {
      m.delete(k);
    },
    async keys(prefix) {
      return [...m.keys()].filter((k) => k.startsWith(prefix));
    },
  };
}

// ---------- model ----------
export const ROLES = [
  "signer",
  "approver",
  "acceptor",
  "form_filler",
  "certified_recipient",
  "delegator",
] as const;
export type RecipientRole = (typeof ROLES)[number];
export type AuthMethod = "email" | "password" | "otp_email";
export type ReminderFrequency =
  "daily" | "business_daily" | "every_2_days" | "every_3_days" | "every_5_days" | "weekly";
export const FREQUENCIES: ReminderFrequency[] = [
  "daily",
  "business_daily",
  "every_2_days",
  "every_3_days",
  "every_5_days",
  "weekly",
];
const FREQ_DAYS: Record<ReminderFrequency, number> = {
  daily: 1,
  business_daily: 1,
  every_2_days: 2,
  every_3_days: 3,
  every_5_days: 5,
  weekly: 7,
};
/** Daily reminders live 10 days, all others 60 days (as in Acrobat Sign). */
const lifespanDays = (f: ReminderFrequency) => (f === "daily" || f === "business_daily" ? 10 : 60);

export type RecipientStatus = "waiting" | "active" | "completed" | "declined";
export type AgreementStatus = "draft" | "out_for_signature" | "completed" | "canceled" | "expired";
/** What completing means for each role. */
export const ROLE_ACTION: Record<RecipientRole, string> = {
  signer: "signed",
  approver: "approved",
  acceptor: "accepted",
  form_filler: "filled",
  certified_recipient: "acknowledged",
  delegator: "delegated",
};

export interface RecipientMeta {
  order: number;
  role: RecipientRole;
  /** Primary token first; alternates may be added by the sender. */
  tokenHashes: string[];
  status: RecipientStatus;
  activeSince?: string;
  viewedAt?: string;
  completedAt?: string;
  declinedAt?: string;
  delegations: number;
  auth: {
    method: AuthMethod;
    /** password: SHA-256 of the client-side password hash. */
    secretHash?: string;
    /** otp_email: recipient address sealed to the mail key. */
    sealedEmail?: string;
    otp?: { hash: string; exp: string; tries: number };
    sessions: { hash: string; exp: string }[];
    failures: number;
  };
  /** Automatic reminders (opt-in): this recipient's link sealed to the mail key. */
  sealedLink?: string;
  remindersSent: number;
}
export interface Reminder {
  id: string;
  kind: "recurring" | "once";
  frequency?: ReminderFrequency;
  recipients: number[];
  /** recipient index -> sealed {email, name, link} */
  sealed: Record<string, string>;
  /** Optional note, sealed to the mail key (the server must read it to email it). */
  sealedNote?: string;
  createdAt: string;
  nextAt: string;
  endAt: string;
  status: "active" | "canceled" | "ended";
  sent: number;
}
export interface AuditEvent {
  type: string;
  at: string;
  recipient?: number;
  ip?: string;
  hash?: string;
  /** Free text the server may show (no personal data). */
  detail?: string;
  /** Detail encrypted with the agreement key (names, reasons) — only clients can read it. */
  enc?: string;
}
export interface Meta {
  id: string;
  status: AgreementStatus;
  createdAt: string;
  sentAt?: string;
  expiresAt: string;
  completedAt?: string;
  ownerTokenHash: string;
  viewerTokenHashes: string[];
  docHash: string;
  recipients: RecipientMeta[];
  reminders: Reminder[];
  settings: { attachPdf: boolean; autoReminder?: ReminderFrequency };
  blobs: string[];
  events: AuditEvent[];
  mailCount: number;
  sealCount: number;
}

export interface Mail {
  to: string;
  subject: string;
  html: string;
  attachments?: { filename: string; content: string /* base64 */ }[];
}
export interface MailKey {
  publicSpki: string; // base64
  unseal(b64: string): Promise<string>;
}
export interface Env {
  kv: KV;
  now?: () => Date;
  ip?: string;
  /** Unset when no email provider is configured. */
  sendMail?: ((m: Mail) => Promise<void>) | undefined;
  seal: () => Promise<Credential>;
  mailKey: () => Promise<MailKey>;
  maxBlobBytes?: number;
  /** Public site origin, for links the server builds itself (stop-reminder links). */
  origin?: string;
}

const LIMITS = {
  recipients: 25,
  viewers: 25,
  envelopesPerIpPerDay: 30,
  blobBytes: 5_500_000,
  mailsPerRecipient: 12,
  seals: 5,
  maxDays: 365,
  authFailures: 5,
  otpTtlMin: 10,
  sessionHours: 12,
  reminders: 20,
};

// ---------- helpers ----------
const enc = new TextEncoder();
export async function sha256hex(data: Uint8Array | string) {
  const b = typeof data === "string" ? enc.encode(data) : data;
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
  return Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("");
}
function randomId(bytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, status);
const isHex64 = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const isSealed = (s: unknown): s is string =>
  typeof s === "string" && s.length < 4000 && /^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/.test(s);
const isB64 = (s: unknown, max = 20000): s is string =>
  typeof s === "string" && s.length <= max && /^[A-Za-z0-9+/=]*$/.test(s);
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/**
 * Opt-in features keep data sealed to the mail key (links for automatic
 * reminders, addresses for email OTP, reminder notes). Drop it the moment it
 * is no longer needed: when a recipient is done, a reminder stops, or the
 * agreement leaves "out for signature".
 */
export function scrub(m: Meta) {
  const open = m.status === "out_for_signature" || m.status === "draft";
  for (const r of m.recipients) {
    const waiting = open && (r.status === "active" || r.status === "waiting");
    if (!waiting) {
      delete r.sealedLink;
      delete r.auth.sealedEmail;
      delete r.auth.otp;
    }
  }
  for (const rem of m.reminders) {
    if (open && rem.status === "active") continue;
    rem.sealed = {};
    delete rem.sealedNote;
  }
}

type Who = { role: "owner" } | { role: "recipient"; index: number } | { role: "viewer" };
async function whoIs(meta: Meta, token: string | null): Promise<Who | null> {
  if (!token || token.length < 16 || token.length > 200) return null;
  const h = await sha256hex(token);
  if (h === meta.ownerTokenHash) return { role: "owner" };
  const i = meta.recipients.findIndex((r) => r.tokenHashes.includes(h));
  if (i >= 0) return { role: "recipient", index: i };
  if (meta.viewerTokenHashes.includes(h)) return { role: "viewer" };
  return null;
}

/** Recipients whose turn it is: the lowest order among those not yet done. */
export function activeStep(meta: Meta) {
  const pending = meta.recipients.filter((r) => r.status !== "completed");
  if (!pending.length) return null;
  return Math.min(...pending.map((r) => r.order));
}
/**
 * Who may download recipient `idx`'s submission (`sub-N`, still encrypted with
 * the agreement key). Acrobat Sign shows earlier participants' fields to later
 * ones, so a recipient whose step is active may read submissions of completed
 * earlier steps — never those of their own parallel group, later steps, or
 * anyone while they are still waiting. Once everyone has finished, the
 * participant filing the final PDF needs all of them. CC viewers never do.
 */
export function canReadSubmission(meta: Meta, who: Who, idx: number) {
  const target = meta.recipients[idx];
  if (!target) return false;
  if (who.role === "owner") return true;
  if (who.role !== "recipient") return false;
  if (who.index === idx) return true;
  if (target.status !== "completed") return false;
  if (meta.recipients.every((r) => r.status === "completed")) return true;
  const me = meta.recipients[who.index];
  return (
    meta.status === "out_for_signature" &&
    me?.status === "active" &&
    activeStep(meta) === me.order &&
    target.order < me.order
  );
}

function activate(meta: Meta, iso: string) {
  const step = activeStep(meta);
  const newly: number[] = [];
  meta.recipients.forEach((r, i) => {
    if (r.status === "waiting" && r.order === step) {
      r.status = "active";
      r.activeSince = iso;
      newly.push(i);
    }
  });
  return newly;
}

function view(meta: Meta, who: Who, authed: boolean) {
  return {
    id: meta.id,
    status: meta.status,
    createdAt: meta.createdAt,
    sentAt: meta.sentAt,
    expiresAt: meta.expiresAt,
    completedAt: meta.completedAt,
    docHash: meta.docHash,
    blobs: meta.blobs,
    you: who,
    authRequired:
      who.role === "recipient" && !authed ? meta.recipients[who.index]!.auth.method : null,
    settings: meta.settings,
    recipients: meta.recipients.map((r, index) => ({
      index,
      order: r.order,
      role: r.role,
      status: r.status,
      viewedAt: r.viewedAt,
      completedAt: r.completedAt,
      declinedAt: r.declinedAt,
      delegations: r.delegations,
      alternates: r.tokenHashes.length - 1,
      auth: r.auth.method,
      autoReminders: !!r.sealedLink,
    })),
    reminders:
      who.role === "owner"
        ? meta.reminders.map(({ sealed: _s, sealedNote: _n, ...rest }) => rest)
        : [],
    events: meta.events,
  };
}

function mailHtml(
  heading: string,
  body: string,
  link: string | undefined,
  button: string,
  footer = "",
) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Segoe UI,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:14px;color:#e45c3c;font-weight:600">NoPayDF Sign</td></tr>
<tr><td style="padding-top:12px;font-size:22px;font-weight:600">${heading}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.55;color:#3f3f46">${body}</td></tr>
${link ? `<tr><td style="padding-top:24px"><a href="${esc(link)}" style="display:inline-block;background:#e45c3c;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${button}</a></td></tr>` : ""}
<tr><td style="padding-top:28px;font-size:12px;color:#71717a;line-height:1.5">${footer}This link is private: it contains the key that decrypts the document. Don't forward it unless you want the recipient to see the document.</td></tr>
</table></td></tr></table></body></html>`;
}

const ACTION_VERB: Record<RecipientRole, string> = {
  signer: "sign",
  approver: "approve",
  acceptor: "accept",
  form_filler: "fill in",
  certified_recipient: "review",
  delegator: "review and forward",
};

type MailKind =
  | "invite"
  | "reminder"
  | "completed"
  | "declined"
  | "canceled"
  | "cc_sent"
  | "cc_completed"
  | "delegated"
  | "otp";
function buildMail(
  kind: MailKind,
  o: {
    title: string;
    from: string;
    name: string;
    link?: string | undefined;
    note?: string;
    role?: RecipientRole;
    code?: string;
    stopLink?: string;
    between?: string;
  },
): { subject: string; html: string } {
  const title = esc(o.title.slice(0, 160));
  const from = esc(o.from.slice(0, 80));
  const nm = esc(o.name.slice(0, 80));
  const note = o.note ? `<br><br><i>${esc(o.note.slice(0, 10000)).replace(/\n/g, "<br>")}</i>` : "";
  const verb = ACTION_VERB[o.role ?? "signer"];
  switch (kind) {
    case "invite":
    case "reminder":
      return {
        subject: `${kind === "reminder" ? "Reminder: " : ""}Please ${verb} ${o.title.slice(0, 160)}`,
        html: mailHtml(
          `${nm ? `${nm}, ` : ""}${from} has requested you to ${verb} “${title}”`,
          `Open the document to review it${o.role === "signer" || !o.role ? " and sign" : ""}.${note}`,
          o.link,
          "Review and sign",
          o.stopLink
            ? `<a href="${esc(o.stopLink)}" style="color:#71717a">Stop these reminders</a><br>`
            : "",
        ),
      };
    case "completed":
      return {
        subject: `${o.title.slice(0, 160)} between ${(o.between || `${o.from} and others`).slice(0, 200)} is Signed and Filed!`,
        html: mailHtml(
          `“${title}” is signed and filed`,
          `All parties have finished. Download the final agreement with its audit report.${note}`,
          o.link,
          "Download the agreement",
        ),
      };
    case "declined":
      return {
        subject: `${o.title.slice(0, 160)} was declined`,
        html: mailHtml(
          `“${title}” was declined`,
          `A recipient declined the agreement, so it has been canceled. Open it to see the reason.`,
          o.link,
          "View agreement",
        ),
      };
    case "canceled":
      return {
        subject: `${o.title.slice(0, 160)} has been canceled`,
        html: mailHtml(
          `“${title}” has been canceled`,
          `${from} canceled this agreement.${note}`,
          undefined,
          "",
        ),
      };
    case "cc_sent":
      return {
        subject: `${o.title.slice(0, 160)} has been sent out for signature`,
        html: mailHtml(
          `“${title}” was sent for signature`,
          `You're copied on this agreement from ${from}. You'll get the final copy when it's complete.`,
          o.link,
          "View agreement",
        ),
      };
    case "cc_completed":
      return {
        subject: `${o.title.slice(0, 160)} is Signed and Filed!`,
        html: mailHtml(
          `“${title}” is signed and filed`,
          `You're copied on this agreement from ${from}.${note}`,
          o.link,
          "Download the agreement",
        ),
      };
    case "delegated":
      return {
        subject: `Please ${verb} ${o.title.slice(0, 160)}`,
        html: mailHtml(
          `${nm ? `${nm}, ` : ""}an agreement was delegated to you`,
          `“${title}” from ${from} was delegated to you to ${verb}.${note}`,
          o.link,
          "Review and sign",
        ),
      };
    case "otp":
      return {
        subject: `Your verification code for ${o.title.slice(0, 120) || "an agreement"}`,
        html: mailHtml(
          "Your verification code",
          `Enter this code to open the agreement: <b style="font-size:22px;letter-spacing:4px">${esc(o.code ?? "")}</b><br>It expires in ${LIMITS.otpTtlMin} minutes.`,
          undefined,
          "",
        ),
      };
  }
}

// ---------- seal + mail key ----------
export function generateSeal(): { keyPem: string; certPem: string } {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(8));
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86_400_000);
  const attrs = [
    { name: "commonName", value: "NoPayDF Sign Seal" },
    { name: "organizationName", value: "NoPayDF" },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return {
    keyPem: forge.pki.privateKeyToPem(keys.privateKey),
    certPem: forge.pki.certificateToPem(cert),
  };
}
export function sealFrom(
  kv: KV,
  env: { keyPem?: string | undefined; certPem?: string | undefined },
) {
  let cached: Credential | null = null;
  return async () => {
    if (cached) return cached;
    if (env.keyPem && env.certPem) return (cached = credentialFromPem(env.keyPem, env.certPem));
    let s = (await kv.getJSON<{ keyPem: string; certPem: string }>("config/seal"))?.value;
    if (!s) {
      await kv.putJSON("config/seal", generateSeal(), { ifNew: true });
      s = (await kv.getJSON<{ keyPem: string; certPem: string }>("config/seal"))!.value;
    }
    return (cached = credentialFromPem(s.keyPem, s.certPem));
  };
}
export function mailKeyFrom(kv: KV) {
  let cached: MailKey | null = null;
  const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
  const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const alg = { name: "RSA-OAEP", hash: "SHA-256" } as const;
  return async () => {
    if (cached) return cached;
    let s = (await kv.getJSON<{ spki: string; pkcs8: string }>("config/mailkey"))?.value;
    if (!s) {
      const kp = (await crypto.subtle.generateKey(
        { ...alg, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
        true,
        ["encrypt", "decrypt"],
      )) as CryptoKeyPair;
      await kv.putJSON(
        "config/mailkey",
        {
          spki: b64(await crypto.subtle.exportKey("spki", kp.publicKey)),
          pkcs8: b64(await crypto.subtle.exportKey("pkcs8", kp.privateKey)),
        },
        { ifNew: true },
      );
      s = (await kv.getJSON<{ spki: string; pkcs8: string }>("config/mailkey"))!.value;
    }
    const priv = await crypto.subtle.importKey(
      "pkcs8",
      unb64(s.pkcs8) as BufferSource,
      alg,
      false,
      ["decrypt"],
    );
    cached = {
      publicSpki: s.spki,
      // Hybrid: "<RSA-OAEP(aes key)>.<AES-GCM(iv + data)>"
      unseal: async (c) => {
        const [wrapped, body] = c.split(".");
        if (!wrapped || !body) throw new Error("Bad sealed value");
        const raw = await crypto.subtle.decrypt(alg, priv, unb64(wrapped) as BufferSource);
        const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
        const data = unb64(body);
        return new TextDecoder().decode(
          await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: data.subarray(0, 12) as BufferSource },
            key,
            data.subarray(12) as BufferSource,
          ),
        );
      },
    };
    return cached;
  };
}

/** Codes for "stop these reminders" links: HMAC(server secret, agreement + target). */
async function stopCode(kv: KV, id: string, target: string) {
  let secret = (await kv.getJSON<string>("config/stopsecret"))?.value;
  if (!secret) {
    await kv.putJSON("config/stopsecret", randomId(32), { ifNew: true });
    secret = (await kv.getJSON<string>("config/stopsecret"))!.value;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(`${id}:${target}`) as BufferSource),
  );
  return btoa(String.fromCharCode(...sig.subarray(0, 18)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
const stopLink = async (kv: KV, origin: string, id: string, target: string) =>
  origin
    ? `${origin}/api/envelopes/${id}/reminders/stop?t=${encodeURIComponent(target)}&code=${await stopCode(kv, id, target)}`
    : "";

type Sealed = {
  name?: string;
  email?: string;
  link?: string;
  title?: string;
  from?: string;
  role?: RecipientRole;
  note?: string;
};
async function unsealJSON(env: Env, s: string): Promise<Sealed> {
  try {
    return JSON.parse(await (await env.mailKey()).unseal(s)) as Sealed;
  } catch {
    return {};
  }
}
const emailOk = (e: unknown): e is string =>
  typeof e === "string" && e.length < 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// ---------- handler ----------
export async function handle(req: Request, env: Env): Promise<Response> {
  const now = env.now?.() ?? new Date();
  const iso = now.toISOString();
  const url = new URL(req.url);
  const parts = url.pathname
    .replace(/^\/api\/?/, "")
    .split("/")
    .filter(Boolean);
  const token = req.headers.get("x-token");
  const session = req.headers.get("x-session");
  const kv = env.kv;
  const maxBlob = env.maxBlobBytes ?? LIMITS.blobBytes;
  const ipPart = env.ip ? { ip: env.ip } : {};

  try {
    if (parts[0] === "mailkey" && req.method === "GET")
      return json({ spki: (await env.mailKey()).publicSpki });

    // POST /api/envelopes — create a draft agreement.
    if (parts[0] === "envelopes" && parts.length === 1 && req.method === "POST") {
      const b = (await req.json().catch(() => null)) as {
        deadline?: string;
        ownerTokenHash?: string;
        viewerTokenHashes?: string[];
        docHash?: string;
        attachPdf?: boolean;
        recipients?: {
          order?: number;
          role?: string;
          tokenHash?: string;
          auth?: { method?: string; secretHash?: string; sealedEmail?: string };
        }[];
      } | null;
      if (!b) return fail(400, "Invalid agreement.");
      const rs = b.recipients ?? [];
      const viewers = b.viewerTokenHashes ?? [];
      if (
        !isHex64(b.ownerTokenHash) ||
        !isHex64(b.docHash) ||
        !rs.length ||
        rs.length > LIMITS.recipients ||
        viewers.length > LIMITS.viewers ||
        !viewers.every(isHex64)
      )
        return fail(400, "Invalid agreement.");
      const recipients: RecipientMeta[] = [];
      for (const r of rs) {
        const role = ROLES.includes(r.role as RecipientRole) ? (r.role as RecipientRole) : null;
        const method =
          (["email", "password", "otp_email"] as const).find((m) => m === r.auth?.method) ?? null;
        if (
          !role ||
          !method ||
          !isHex64(r.tokenHash) ||
          !Number.isInteger(r.order) ||
          r.order! < 1 ||
          r.order! > 100
        )
          return fail(400, "Invalid recipient.");
        if (method === "password" && !isHex64(r.auth?.secretHash))
          return fail(400, "Missing password.");
        if (method === "otp_email" && !isSealed(r.auth?.sealedEmail))
          return fail(400, "Missing email for one-time password.");
        recipients.push({
          order: r.order!,
          role,
          tokenHashes: [r.tokenHash],
          status: "waiting",
          delegations: 0,
          remindersSent: 0,
          auth: {
            method,
            ...(method === "password" ? { secretHash: await sha256hex(r.auth!.secretHash!) } : {}),
            ...(method === "otp_email" ? { sealedEmail: r.auth!.sealedEmail! } : {}),
            sessions: [],
            failures: 0,
          },
        });
      }
      const day = iso.slice(0, 10);
      const ipKey = `rate/${day}/${await sha256hex(env.ip ?? "unknown")}`;
      const rate = await kv.getJSON<number>(ipKey);
      if ((rate?.value ?? 0) >= LIMITS.envelopesPerIpPerDay)
        return fail(429, "Daily limit reached. Try again tomorrow.");
      await kv.putJSON(ipKey, (rate?.value ?? 0) + 1);
      const maxDeadline = addDays(now, LIMITS.maxDays);
      let deadline = b.deadline ? new Date(b.deadline) : maxDeadline;
      if (Number.isNaN(deadline.getTime()) || deadline <= now)
        return fail(400, "The completion deadline must be in the future.");
      if (deadline > maxDeadline) deadline = maxDeadline;
      const id = randomId(12);
      const meta: Meta = {
        id,
        status: "draft",
        createdAt: iso,
        expiresAt: deadline.toISOString(),
        ownerTokenHash: b.ownerTokenHash,
        viewerTokenHashes: viewers,
        docHash: b.docHash,
        recipients,
        reminders: [],
        settings: { attachPdf: !!b.attachPdf },
        blobs: [],
        events: [{ type: "created", at: iso, ...ipPart }],
        mailCount: 0,
        sealCount: 0,
      };
      await kv.putJSON(`env/${id}/meta`, meta, { ifNew: true });
      return json({ id }, 201);
    }

    if (parts[0] !== "envelopes" || !parts[1] || !/^[A-Za-z0-9_-]{8,40}$/.test(parts[1]))
      return fail(404, "Not found.");
    const id = parts[1];
    const metaKey = `env/${id}/meta`;

    // "Stop these reminders" links from reminder emails (no token: an HMAC code).
    if (parts[2] === "reminders" && parts[3] === "stop" && req.method === "GET") {
      const target = url.searchParams.get("t") ?? "";
      const code = url.searchParams.get("code") ?? "";
      const r = await kv.getJSON<Meta>(metaKey);
      const page = (msg: string, status = 200) =>
        new Response(
          `<!doctype html><meta charset=utf-8><title>Reminders</title><p style="font:16px system-ui;margin:40px">${esc(msg)}</p>`,
          { status, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      if (!r || !code || code !== (await stopCode(kv, id, target)))
        return page("This link is no longer valid.", 404);
      const m = r.value;
      if (target.startsWith("a:")) delete m.recipients[Number(target.slice(2))]?.sealedLink;
      else if (target.startsWith("r:")) {
        const rem = m.reminders.find((x) => x.id === target.slice(2));
        if (rem) rem.status = "canceled";
      }
      m.events.push({ type: "reminder_canceled", at: iso, detail: "by recipient" });
      scrub(m);
      await kv.putJSON(metaKey, m, { ifMatch: r.etag });
      return page("You won't receive more reminders for this agreement.");
    }

    const load = async () => {
      const r = await kv.getJSON<Meta>(metaKey);
      if (!r) return null;
      const m = r.value;
      if (m.status === "out_for_signature" && iso > m.expiresAt) {
        m.status = "expired";
        m.events.push({ type: "expired", at: iso });
        scrub(m);
        await kv.putJSON(metaKey, m, { ifMatch: r.etag });
        return kv.getJSON<Meta>(metaKey);
      }
      return r;
    };
    const first = await load();
    if (!first) return fail(404, "This agreement doesn't exist or has been deleted.");
    const who = await whoIs(first.value, token);
    if (!who)
      return fail(
        403,
        "This link isn't valid. If you were replaced or delegated, use your new link.",
      );
    const rIndex = who.role === "recipient" ? who.index : -1;
    const authed = await (async () => {
      if (who.role !== "recipient") return true;
      const a = first.value.recipients[rIndex]!.auth;
      if (a.method === "email") return true;
      if (!session) return false;
      const h = await sha256hex(session);
      return a.sessions.some((s) => s.hash === h && s.exp > iso);
    })();

    const mutate = async (fn: (m: Meta) => Response | null): Promise<Response> => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const r = attempt === 0 ? first : await load();
        if (!r) return fail(404, "Not found.");
        const m = structuredClone(r.value);
        const res = fn(m);
        if (res && res.status >= 400) return res;
        scrub(m);
        if (await kv.putJSON(metaKey, m, { ifMatch: r.etag }))
          return res ?? json(view(m, who, authed));
      }
      return fail(409, "Please try again.");
    };
    const action = parts[2];
    const needAuth = () =>
      authed
        ? null
        : fail(401, "Verify your identity first.", {
            authRequired: first.value.recipients[rIndex]!.auth.method,
          });

    if (!action && req.method === "GET") return json(view(first.value, who, authed));

    // ---- authentication ----
    if (action === "auth" && who.role === "recipient" && req.method === "POST") {
      const rec = first.value.recipients[rIndex]!;
      const b = (await req.json().catch(() => ({}))) as {
        step?: string;
        secret?: string;
        code?: string;
        title?: string;
      };
      if (rec.auth.failures >= LIMITS.authFailures)
        return fail(423, "Too many failed attempts. Ask the sender to reset your access.");
      if (b.step === "start") {
        if (rec.auth.method !== "otp_email") return json({ ok: true, method: rec.auth.method });
        if (!env.sendMail)
          return fail(
            501,
            "Email isn't set up on this server, so one-time passwords can't be sent.",
          );
        const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(
          6,
          "0",
        );
        const dest = await unsealJSON(env, rec.auth.sealedEmail!);
        if (!emailOk(dest.email)) return fail(500, "Couldn't read the recipient address.");
        const mail = buildMail("otp", { title: String(b.title ?? ""), from: "", name: "", code });
        await env.sendMail({ to: dest.email, ...mail });
        const codeHash = await sha256hex(`${id}:${code}`);
        return mutate((m) => {
          m.recipients[rIndex]!.auth.otp = {
            hash: codeHash,
            exp: new Date(now.getTime() + LIMITS.otpTtlMin * 60_000).toISOString(),
            tries: 0,
          };
          m.events.push({ type: "otp_sent", at: iso, recipient: rIndex });
          return json({ ok: true, method: "otp_email" });
        });
      }
      if (b.step === "verify") {
        let ok = false;
        if (rec.auth.method === "password" && typeof b.secret === "string")
          ok = (await sha256hex(b.secret)) === rec.auth.secretHash;
        if (
          rec.auth.method === "otp_email" &&
          typeof b.code === "string" &&
          rec.auth.otp &&
          rec.auth.otp.exp > iso
        )
          ok = (await sha256hex(`${id}:${b.code.trim()}`)) === rec.auth.otp.hash;
        const sess = randomId(24);
        const sessHash = await sha256hex(sess);
        return mutate((m) => {
          const a = m.recipients[rIndex]!.auth;
          if (!ok) {
            a.failures++;
            m.events.push({
              type: "auth_failed",
              at: iso,
              recipient: rIndex,
              detail: a.method,
              ...ipPart,
            });
            return json({ ok: false, remaining: Math.max(0, LIMITS.authFailures - a.failures) });
          }
          a.failures = 0;
          delete a.otp;
          a.sessions = [
            ...a.sessions.filter((s) => s.exp > iso).slice(-4),
            {
              hash: sessHash,
              exp: new Date(now.getTime() + LIMITS.sessionHours * 3_600_000).toISOString(),
            },
          ];
          m.events.push({
            type: "auth_verified",
            at: iso,
            recipient: rIndex,
            detail: a.method,
            ...ipPart,
          });
          return json({ ok: true, session: sess });
        });
      }
      return fail(400, "Invalid request.");
    }

    // ---- blobs ----
    if (action === "blobs" && parts[3]) {
      const name = parts[3];
      if (!/^(doc|payload|owner|final|sub-\d{1,2}|del-\d{1,2}-\d{1,2})$/.test(name))
        return fail(400, "Invalid name.");
      const key = `env/${id}/${name}`;
      const m = first.value;
      if (req.method === "GET") {
        const gate = needAuth();
        if (gate) return gate;
        if (name === "owner" && who.role !== "owner") return fail(403, "Not allowed.");
        if (name === "final" && m.status !== "completed") return fail(409, "Not completed yet.");
        if (
          ["canceled", "expired"].includes(m.status) &&
          who.role !== "owner" &&
          name !== "payload"
        )
          return fail(410, `This agreement was ${m.status}.`);
        if (name.startsWith("sub-") && !canReadSubmission(m, who, Number(name.slice(4))))
          return fail(403, "Not allowed.");
        const data = await kv.getBytes(key);
        if (!data) return fail(404, "Not found.");
        return new Response(data as BodyInit, {
          headers: { "content-type": "application/octet-stream", "cache-control": "no-store" },
        });
      }
      if (req.method === "PUT") {
        const data = new Uint8Array(await req.arrayBuffer());
        if (!data.length || data.length > maxBlob)
          return fail(413, "This file is too large for signing requests (limit about 5 MB).");
        if (name === "doc" && !(who.role === "owner" && m.status === "draft"))
          return fail(403, "Not allowed.");
        if (
          name === "payload" &&
          !(who.role === "owner" && ["draft", "out_for_signature"].includes(m.status))
        )
          return fail(403, "Not allowed.");
        if (name === "owner" && who.role !== "owner") return fail(403, "Not allowed.");
        if (name.startsWith("sub-")) {
          const gate = needAuth();
          if (gate) return gate;
          const idx = Number(name.slice(4));
          const rec = m.recipients[idx];
          if (idx !== rIndex || m.status !== "out_for_signature" || !rec || rec.status !== "active")
            return fail(403, "Not allowed.");
        }
        if (name.startsWith("del-")) return fail(403, "Use the delegate action.");
        if (
          name === "final" &&
          !(m.status === "out_for_signature" && m.recipients.every((r) => r.status === "completed"))
        )
          return fail(409, "Not everyone has finished yet.");
        await kv.putBytes(key, data);
        const hash = await sha256hex(data);
        return mutate((mm) => {
          if (!mm.blobs.includes(name)) mm.blobs.push(name);
          if (name === "final") mm.events.push({ type: "final_uploaded", at: iso, hash });
          return json({ ok: true, hash });
        });
      }
    }

    if (req.method !== "POST") return fail(405, "Method not allowed.");
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    switch (action) {
      case "send": {
        if (who.role !== "owner") return fail(403, "Not allowed.");
        // Optional automatic reminders: frequency + each recipient's sealed link.
        const freq = FREQUENCIES.find((f) => f === body["reminder"]);
        const sealedLinks = Array.isArray(body["sealedLinks"])
          ? (body["sealedLinks"] as unknown[])
          : [];
        return mutate((m) => {
          if (m.status !== "draft") return fail(409, "Already sent.");
          if (!m.blobs.includes("doc") || !m.blobs.includes("payload"))
            return fail(409, "Upload the document first.");
          m.status = "out_for_signature";
          m.sentAt = iso;
          if (freq) {
            m.settings.autoReminder = freq;
            m.recipients.forEach((r, i) => {
              const s = sealedLinks[i];
              if (isSealed(s)) r.sealedLink = s;
            });
          }
          const newly = activate(m, iso);
          m.events.push({ type: "sent", at: iso, ...ipPart });
          for (const i of newly) m.events.push({ type: "notified", at: iso, recipient: i });
          return json({ ...view(m, who, authed), active: newly });
        });
      }
      case "viewed": {
        if (who.role !== "recipient") return json({ ok: true });
        const gate = needAuth();
        if (gate) return gate;
        return mutate((m) => {
          const r = m.recipients[rIndex]!;
          if (m.status === "out_for_signature" && !r.viewedAt) {
            r.viewedAt = iso;
            m.events.push({ type: "viewed", at: iso, recipient: rIndex, ...ipPart });
          }
          return null;
        });
      }
      case "complete": {
        if (who.role !== "recipient") return fail(403, "Not allowed.");
        const gate = needAuth();
        if (gate) return gate;
        const sub = await kv.getBytes(`env/${id}/sub-${rIndex}`);
        if (!sub) return fail(409, "Upload your entries first.");
        const hash = await sha256hex(sub);
        return mutate((m) => {
          if (m.status !== "out_for_signature")
            return fail(409, `This agreement is ${m.status.replace(/_/g, " ")}.`);
          const r = m.recipients[rIndex]!;
          if (r.status === "completed") return null;
          if (r.status !== "active") return fail(409, "It's not your turn yet.");
          if (r.role === "delegator")
            return fail(409, "As a delegator, choose who should take part next.");
          r.status = "completed";
          r.completedAt = iso;
          delete r.sealedLink;
          m.events.push({ type: ROLE_ACTION[r.role], at: iso, recipient: rIndex, hash, ...ipPart });
          const newly = activate(m, iso);
          for (const i of newly) m.events.push({ type: "notified", at: iso, recipient: i });
          return json({ ...view(m, who, authed), active: newly });
        });
      }
      case "decline": {
        if (who.role !== "recipient") return fail(403, "Not allowed.");
        const gate = needAuth();
        if (gate) return gate;
        return mutate((m) => {
          if (m.status !== "out_for_signature")
            return fail(409, `This agreement is ${m.status.replace(/_/g, " ")}.`);
          const r = m.recipients[rIndex]!;
          if (r.status !== "active") return fail(409, "You can't decline at this point.");
          if (r.role === "certified_recipient")
            return fail(409, "Certified recipients can acknowledge or delegate, but not decline.");
          r.status = "declined";
          r.declinedAt = iso;
          m.status = "canceled";
          m.recipients.forEach((x) => delete x.sealedLink);
          m.events.push({
            type: "declined",
            at: iso,
            recipient: rIndex,
            ...ipPart,
            ...(isB64(body["reason"]) && body["reason"] ? { enc: body["reason"] as string } : {}),
          });
          return null;
        });
      }
      case "delegate": {
        if (who.role !== "recipient") return fail(403, "Not allowed.");
        const gate = needAuth();
        if (gate) return gate;
        const newTokenHash = body["tokenHash"];
        const record = body["record"];
        if (!isHex64(newTokenHash) || !isB64(record, 40000))
          return fail(400, "Invalid delegation.");
        const cur = first.value.recipients[rIndex]!;
        const n = cur.delegations + 1;
        await kv.putBytes(
          `env/${id}/del-${rIndex}-${n}`,
          Uint8Array.from(atob(record), (c) => c.charCodeAt(0)),
        );
        const role = ROLES.find((x) => x === body["role"] && x !== "delegator");
        const res = await mutate((m) => {
          if (m.status !== "out_for_signature")
            return fail(409, `This agreement is ${m.status.replace(/_/g, " ")}.`);
          const r = m.recipients[rIndex]!;
          if (r.status !== "active")
            return fail(409, "You can delegate only while it's your turn.");
          r.tokenHashes = [newTokenHash];
          r.delegations = n;
          if (r.role === "delegator") r.role = role ?? "signer";
          delete r.viewedAt;
          r.auth = { method: "email", sessions: [], failures: 0 };
          if (isSealed(body["sealedLink"]) && r.sealedLink)
            r.sealedLink = body["sealedLink"] as string;
          if (!m.blobs.includes(`del-${rIndex}-${n}`)) m.blobs.push(`del-${rIndex}-${n}`);
          m.events.push({
            type: "delegated",
            at: iso,
            recipient: rIndex,
            detail: String(n),
            ...ipPart,
            ...(isB64(body["enc"]) ? { enc: body["enc"] as string } : {}),
          });
          return null;
        });
        // The delegator's link stops working at this point, so the server sends
        // the new person their invitation (from the link sealed to the mail key).
        let emailed = false;
        if (res.ok && env.sendMail && isSealed(body["sealedLink"])) {
          const t = await unsealJSON(env, body["sealedLink"] as string);
          if (emailOk(t.email) && (!t.link || t.link.startsWith(`${url.origin}/`))) {
            await env.sendMail({
              to: t.email,
              ...buildMail("delegated", {
                title: t.title ?? "an agreement",
                from: t.from ?? "Someone",
                name: t.name ?? "",
                link: t.link,
                role: t.role ?? "signer",
                ...(t.note ? { note: t.note } : {}),
              }),
            });
            emailed = true;
          }
        }
        return res.ok ? json({ ...((await res.json()) as object), emailed }) : res;
      }
      case "cancel": {
        if (who.role !== "owner") return fail(403, "Not allowed.");
        return mutate((m) => {
          if (m.status !== "out_for_signature" && m.status !== "draft")
            return fail(409, `This agreement is ${m.status.replace(/_/g, " ")}.`);
          m.status = "canceled";
          m.recipients.forEach((x) => delete x.sealedLink);
          m.reminders.forEach((x) => x.status === "active" && (x.status = "canceled"));
          m.events.push({
            type: "canceled",
            at: iso,
            ...ipPart,
            ...(isB64(body["reason"]) && body["reason"] ? { enc: body["reason"] as string } : {}),
          });
          return null;
        });
      }
      case "replace": {
        if (who.role !== "owner") return fail(403, "Not allowed.");
        const idx = Number(body["index"]);
        const th = body["tokenHash"];
        const alternate = !!body["alternate"];
        if (!isHex64(th)) return fail(400, "Invalid recipient.");
        return mutate((m) => {
          const r = m.recipients[idx];
          if (m.status !== "out_for_signature" || !r)
            return fail(409, "This agreement can't be changed.");
          if (r.status === "completed" || r.status === "declined")
            return fail(409, "You can only replace recipients who haven't acted yet.");
          if (r.role === "delegator")
            return fail(409, "Recipients with the Delegator role can't be replaced.");
          if (alternate) r.tokenHashes.push(th);
          else {
            r.tokenHashes = [th];
            r.auth = { method: "email", sessions: [], failures: 0 };
            delete r.viewedAt;
          }
          if (isSealed(body["sealedLink"]) && m.settings.autoReminder)
            r.sealedLink = body["sealedLink"] as string;
          m.events.push({
            type: alternate ? "alternate_added" : "replaced",
            at: iso,
            recipient: idx,
            ...ipPart,
            ...(isB64(body["enc"]) ? { enc: body["enc"] as string } : {}),
          });
          return null;
        });
      }
      case "expiration": {
        if (who.role !== "owner") return fail(403, "Not allowed.");
        const d = new Date(String(body["expiresAt"]));
        if (Number.isNaN(d.getTime()) || d <= now) return fail(400, "Pick a date in the future.");
        return mutate((m) => {
          if (m.status !== "out_for_signature")
            return fail(409, "Only agreements out for signature can be changed.");
          const max = addDays(new Date(m.sentAt ?? m.createdAt), LIMITS.maxDays);
          m.expiresAt = (d > max ? max : d).toISOString();
          m.events.push({ type: "expiration_changed", at: iso, detail: m.expiresAt });
          return null;
        });
      }
      case "reset-auth": {
        if (who.role !== "owner") return fail(403, "Not allowed.");
        const idx = Number(body["index"]);
        const secretHash = body["secretHash"];
        if (!isHex64(secretHash)) return fail(400, "Invalid password.");
        const h = await sha256hex(secretHash);
        return mutate((m) => {
          const r = m.recipients[idx];
          if (!r || r.status === "completed")
            return fail(409, "This recipient has already finished.");
          r.auth = { method: "password", secretHash: h, sessions: [], failures: 0 };
          m.events.push({ type: "auth_reset", at: iso, recipient: idx });
          return null;
        });
      }
      case "reminders": {
        if (who.role !== "owner") return fail(403, "Not allowed.");
        if (body["cancel"]) {
          return mutate((m) => {
            const r = m.reminders.find((x) => x.id === body["cancel"]);
            if (!r) return fail(404, "Reminder not found.");
            r.status = "canceled";
            m.events.push({ type: "reminder_canceled", at: iso });
            return null;
          });
        }
        const kind = body["kind"] === "recurring" ? "recurring" : "once";
        const frequency = FREQUENCIES.find((f) => f === body["frequency"]);
        const sealed = (body["sealed"] ?? {}) as Record<string, unknown>;
        const recipients = Object.keys(sealed)
          .map(Number)
          .filter((i) => Number.isInteger(i) && isSealed(sealed[String(i)]));
        if (!recipients.length || (kind === "recurring" && !frequency))
          return fail(400, "Choose recipients and a frequency.");
        const start = body["at"] ? new Date(String(body["at"])) : now;
        return mutate((m) => {
          if (m.status !== "out_for_signature" && kind === "recurring")
            return fail(409, "Recurring reminders need an agreement that's out for signature.");
          if (["canceled", "expired", "draft"].includes(m.status))
            return fail(409, "You can't create reminders for this agreement.");
          if (m.reminders.filter((x) => x.status === "active").length >= LIMITS.reminders)
            return fail(429, "Too many reminders.");
          const first = Number.isNaN(start.getTime()) || start < now ? now : start;
          m.reminders.push({
            id: randomId(8),
            kind,
            ...(frequency ? { frequency } : {}),
            recipients,
            sealed: Object.fromEntries(
              recipients.map((i) => [String(i), sealed[String(i)] as string]),
            ),
            ...(isSealed(body["sealedNote"]) ? { sealedNote: body["sealedNote"] as string } : {}),
            createdAt: iso,
            nextAt: first.toISOString(),
            endAt:
              kind === "recurring"
                ? addDays(first, lifespanDays(frequency!)).toISOString()
                : first.toISOString(),
            status: "active",
            sent: 0,
          });
          m.events.push({
            type: "reminder_created",
            at: iso,
            detail: kind === "recurring" ? frequency! : "once",
          });
          return json({ ok: true });
        }).then(async (res) => {
          // Send due reminders right away (one-time "now").
          if (res.ok) await runReminders(kv, { ...env, origin: env.origin ?? url.origin }, now, id);
          return res;
        });
      }
      case "seal": {
        const m = first.value;
        const gate = needAuth();
        if (gate) return gate;
        if (
          m.status !== "out_for_signature" ||
          !m.recipients.every((r) => r.status === "completed")
        )
          return fail(409, "Not everyone has finished yet.");
        if (m.sealCount >= LIMITS.seals) return fail(429, "Too many attempts.");
        const digest =
          typeof body["digest"] === "string"
            ? Uint8Array.from(atob(body["digest"] as string), (c) => c.charCodeAt(0))
            : null;
        if (!digest || digest.length !== 32) return fail(400, "Invalid digest.");
        const cred = await env.seal();
        const cms = buildCms(String.fromCharCode(...digest), cred);
        const res = await mutate((mm) => {
          mm.sealCount++;
          return json({ ok: true });
        });
        if (res.status >= 400) return res;
        return json({ cms: btoa(cms), name: cred.name });
      }
      case "finish":
        return mutate((m) => {
          if (m.status === "completed") return null;
          if (
            m.status !== "out_for_signature" ||
            !m.recipients.every((r) => r.status === "completed")
          )
            return fail(409, "Not everyone has finished yet.");
          if (!m.blobs.includes("final")) return fail(409, "Upload the completed document first.");
          m.status = "completed";
          m.completedAt = iso;
          m.recipients.forEach((x) => delete x.sealedLink);
          m.reminders.forEach((x) => x.status === "active" && (x.status = "ended"));
          m.events.push({ type: "completed", at: iso });
          return null;
        });
      case "mail": {
        if (!env.sendMail)
          return fail(501, "Email isn't set up on this server. Copy the links instead.");
        const kinds: MailKind[] = [
          "invite",
          "reminder",
          "completed",
          "declined",
          "canceled",
          "cc_sent",
          "cc_completed",
          "delegated",
        ];
        const kind = kinds.find((k) => k === body["kind"]);
        const m = first.value;
        const raw = Array.isArray(body["to"])
          ? (body["to"] as Record<string, unknown>[]).slice(
              0,
              LIMITS.recipients + LIMITS.viewers + 1,
            )
          : [];
        const to: Sealed[] = [];
        for (const t of raw)
          to.push(
            isSealed(t["sealed"]) ? await unsealJSON(env, t["sealed"] as string) : (t as Sealed),
          );
        const valid = to.filter(
          (t) => emailOk(t.email) && (!t.link || t.link.startsWith(`${url.origin}/`)),
        );
        if (!kind || !valid.length || valid.length !== to.length)
          return fail(400, "Invalid email request.");
        const cap =
          (m.recipients.length + m.viewerTokenHashes.length + 1) * LIMITS.mailsPerRecipient;
        if (m.mailCount + valid.length > cap)
          return fail(429, "Email limit for this agreement reached.");
        if (
          (kind === "invite" || kind === "reminder" || kind === "delegated") &&
          m.status !== "out_for_signature"
        )
          return fail(409, `This agreement is ${m.status.replace(/_/g, " ")}.`);
        if ((kind === "completed" || kind === "cc_completed") && m.status !== "completed")
          return fail(409, "Not completed yet.");
        // Opt-in: attach the final PDF (sent by the completing browser).
        let attachments: Mail["attachments"];
        if (
          (kind === "completed" || kind === "cc_completed") &&
          m.settings.attachPdf &&
          isB64(body["pdf"], 7_000_000) &&
          body["pdf"]
        )
          attachments = [
            {
              filename: String(body["filename"] ?? "agreement.pdf")
                .replace(/[^\w .()-]/g, "_")
                .slice(0, 120),
              content: body["pdf"] as string,
            },
          ];
        try {
          for (const t of valid) {
            const mail = buildMail(kind, {
              title: String(t.title ?? body["title"] ?? "an agreement"),
              from: String(t.from ?? body["from"] ?? "Someone"),
              name: String(t.name ?? ""),
              link: t.link,
              ...(t.note || body["message"] ? { note: String(t.note ?? body["message"]) } : {}),
              role: ROLES.find((r) => r === (t.role ?? body["role"])) ?? "signer",
              ...(typeof body["between"] === "string" ? { between: body["between"] } : {}),
            });
            await env.sendMail({ to: t.email!, ...mail, ...(attachments ? { attachments } : {}) });
          }
        } catch (e) {
          // The mail provider refused the send. Surface its (controlled) status
          // so the sender can fall back to sharing the links by hand.
          return fail(502, (e as Error).message);
        }
        return mutate((mm) => {
          mm.mailCount += valid.length;
          mm.events.push({
            type: "emailed",
            at: iso,
            detail: `${kind} ×${valid.length}`,
            ...(typeof body["recipient"] === "number"
              ? { recipient: body["recipient"] as number }
              : {}),
          });
          return json({ ok: true, sent: valid.length });
        });
      }
    }
    return fail(404, "Not found.");
  } catch (e) {
    // Don't leak internal exception text to the client; log it server-side.
    console.error("esign relay error", e);
    return fail(500, "Server error.");
  }
}

// ---------- scheduled work ----------
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
function nextDue(from: Date, f: ReminderFrequency) {
  let d = addDays(from, FREQ_DAYS[f]);
  if (f === "business_daily") while (isWeekend(d)) d = addDays(d, 1);
  return d;
}

/** Send due reminders (automatic per-recipient ones and Manage-page ones). */
export async function runReminders(kv: KV, env: Env, now = new Date(), onlyId?: string) {
  if (!env.sendMail) return 0;
  let sent = 0;
  const keys = onlyId
    ? [`env/${onlyId}/meta`]
    : (await kv.keys("env/")).filter((k) => k.endsWith("/meta"));
  for (const key of keys) {
    const r = await kv.getJSON<Meta>(key);
    if (!r) continue;
    const m = r.value;
    if (m.status !== "out_for_signature") continue;
    let changed = false;
    const origin = env.origin ?? "";
    // Automatic reminders: every `frequency` after a recipient became active, within the lifespan.
    const f = m.settings.autoReminder;
    if (f) {
      for (const [i, rec] of m.recipients.entries()) {
        if (rec.status !== "active" || !rec.sealedLink || !rec.activeSince) continue;
        const since = new Date(rec.activeSince);
        if (now > addDays(since, lifespanDays(f))) continue;
        let due = since;
        for (let k = 0; k <= rec.remindersSent; k++) due = nextDue(due, f);
        if (due > now) continue;
        const t = await unsealJSON(env, rec.sealedLink);
        if (!emailOk(t.email)) continue;
        const stop = await stopLink(kv, origin, m.id, `a:${i}`);
        const mail = buildMail("reminder", {
          title: t.title ?? "an agreement",
          from: t.from ?? "Someone",
          name: t.name ?? "",
          link: t.link,
          role: rec.role,
          ...(t.note ? { note: t.note } : {}),
          ...(stop ? { stopLink: stop } : {}),
        });
        await env.sendMail({ to: t.email, ...mail });
        rec.remindersSent++;
        m.mailCount++;
        m.events.push({ type: "reminder_sent", at: now.toISOString(), recipient: i });
        changed = true;
        sent++;
      }
    }
    // Manage-page reminders.
    for (const rem of m.reminders) {
      if (rem.status !== "active" || new Date(rem.nextAt) > now) continue;
      for (const i of rem.recipients) {
        const rec = m.recipients[i];
        if (rem.kind === "recurring" && rec?.status !== "active") continue;
        const t = await unsealJSON(env, rem.sealed[String(i)]!);
        if (!emailOk(t.email)) continue;
        const note = rem.sealedNote ? (await unsealJSON(env, rem.sealedNote)).note : undefined;
        const stop =
          rem.kind === "recurring" ? await stopLink(kv, origin, m.id, `r:${rem.id}`) : "";
        const mail = buildMail("reminder", {
          title: t.title ?? "an agreement",
          from: t.from ?? "Someone",
          name: t.name ?? "",
          link: t.link,
          role: rec?.role ?? "signer",
          ...(note ? { note } : {}),
          ...(stop ? { stopLink: stop } : {}),
        });
        await env.sendMail({ to: t.email, ...mail });
        m.mailCount++;
        m.events.push({ type: "reminder_sent", at: now.toISOString(), recipient: i });
        sent++;
      }
      rem.sent++;
      if (rem.kind === "once") rem.status = "ended";
      else {
        const next = nextDue(new Date(rem.nextAt), rem.frequency!);
        if (next > new Date(rem.endAt)) rem.status = "ended";
        else rem.nextAt = next.toISOString();
      }
      changed = true;
    }
    if (changed) {
      scrub(m);
      await kv.putJSON(key, m, { ifMatch: r.etag });
    }
  }
  return sent;
}

/** Delete agreements past their retention period. */
export async function cleanup(kv: KV, now = new Date()) {
  let removed = 0;
  for (const key of await kv.keys("env/")) {
    if (!key.endsWith("/meta")) continue;
    const m = (await kv.getJSON<Meta>(key))?.value;
    if (!m) continue;
    const t = now.getTime();
    const days = (d?: string) => (d ? (t - Date.parse(d)) / 86_400_000 : 0);
    const last = m.events.at(-1)?.at;
    const expired =
      (m.status === "completed" && days(m.completedAt) > 30) ||
      (["canceled", "expired"].includes(m.status) && days(last) > 7) ||
      (m.status === "draft" && days(m.createdAt) > 2) ||
      (m.status === "out_for_signature" && t > Date.parse(m.expiresAt) + 7 * 86_400_000);
    if (!expired) continue;
    for (const k of await kv.keys(`env/${m.id}/`)) await kv.delete(k);
    removed++;
  }
  for (const k of await kv.keys("rate/"))
    if (k.split("/")[1]! < now.toISOString().slice(0, 10)) await kv.delete(k);
  return removed;
}
