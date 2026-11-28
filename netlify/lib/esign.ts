// NoPayDF e-sign server: a relay for END-TO-END ENCRYPTED envelopes.
//
// What the server stores per envelope:
//  - meta.json: status, routing, expiry, hashed access tokens, and the audit
//    events (server timestamps, IP addresses, hashes of stored ciphertext);
//  - opaque ciphertext blobs: the document, the envelope payload (title,
//    signer names/emails, fields), each signer's submission, the final PDF.
// What it never stores: decryption keys, document text, names or emails.
// Keys live only in the "#..." part of links, which browsers don't send.
//
// The one exception is email: to email a link, the sender's/signer's browser
// passes the link (with its key) and the recipient address to /mail, which
// hands them to the email provider and forgets them.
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
export type SignerStatus = "pending" | "viewed" | "signed" | "declined";
export type EnvelopeStatus = "draft" | "sent" | "completed" | "declined" | "voided" | "expired";
export interface AuditEvent {
  type:
    | "created"
    | "sent"
    | "viewed"
    | "signed"
    | "declined"
    | "voided"
    | "expired"
    | "sealed"
    | "completed"
    | "emailed";
  at: string;
  signer?: number;
  ip?: string;
  /** SHA-256 of the stored ciphertext the event refers to. */
  hash?: string;
  detail?: string;
}
export interface Meta {
  id: string;
  status: EnvelopeStatus;
  routing: "sequential" | "parallel";
  createdAt: string;
  expiresAt: string;
  completedAt?: string;
  ownerTokenHash: string;
  /** Plaintext SHA-256 of the original PDF, declared by the sender. */
  docHash: string;
  signers: {
    tokenHash: string;
    status: SignerStatus;
    viewedAt?: string;
    signedAt?: string;
    declinedAt?: string;
  }[];
  blobs: string[];
  events: AuditEvent[];
  mailCount: number;
  sealCount: number;
}

export interface Mail {
  to: string;
  subject: string;
  html: string;
}
export interface Env {
  kv: KV;
  now?: () => Date;
  ip?: string;
  /** Unset when no email provider is configured. */
  sendMail?: ((m: Mail) => Promise<void>) | undefined;
  /** Seal certificate (from env vars, or generated once and stored). */
  seal: () => Promise<Credential>;
  maxBlobBytes?: number;
  /** RSA-OAEP key used to seal links that signers forward but must not read. */
  mailKey: () => Promise<MailKey>;
}

export interface MailKey {
  publicSpki: string; // base64
  unseal(b64: string): Promise<string>;
}

/** Mail key from the store, generated on first use (WebCrypto RSA-OAEP-256). */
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
      const g = {
        spki: b64(await crypto.subtle.exportKey("spki", kp.publicKey)),
        pkcs8: b64(await crypto.subtle.exportKey("pkcs8", kp.privateKey)),
      };
      await kv.putJSON("config/mailkey", g, { ifNew: true });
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
      // Hybrid: "<RSA-OAEP(aes key)>.<AES-GCM(iv + data)>" (RSA alone fits ~190 bytes).
      unseal: async (c) => {
        const [wrapped, body] = c.split(".");
        if (!wrapped || !body) throw new Error("Bad sealed value");
        const raw = await crypto.subtle.decrypt(alg, priv, unb64(wrapped) as BufferSource);
        const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
        const data = unb64(body);
        const pt = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: data.subarray(0, 12) as BufferSource },
          key,
          data.subarray(12) as BufferSource,
        );
        return new TextDecoder().decode(pt);
      },
    };
    return cached;
  };
}

const LIMITS = {
  signers: 10,
  envelopesPerIpPerDay: 30,
  blobBytes: 5_500_000,
  mailsPerSigner: 8,
  seals: 5,
  maxDays: 90,
};

// ---------- helpers ----------
const enc = new TextEncoder();
async function sha256hex(data: Uint8Array | string) {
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
const fail = (status: number, error: string) => json({ error }, status);
const isHex64 = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

type Role = { role: "owner" } | { role: "signer"; index: number };
async function roleOf(meta: Meta, token: string | null): Promise<Role | null> {
  if (!token || token.length < 16 || token.length > 200) return null;
  const h = await sha256hex(token);
  if (h === meta.ownerTokenHash) return { role: "owner" };
  const i = meta.signers.findIndex((s) => s.tokenHash === h);
  return i >= 0 ? { role: "signer", index: i } : null;
}

/** Public view of the envelope (no hashes). */
function view(meta: Meta, role: Role) {
  return {
    id: meta.id,
    status: meta.status,
    routing: meta.routing,
    createdAt: meta.createdAt,
    expiresAt: meta.expiresAt,
    completedAt: meta.completedAt,
    docHash: meta.docHash,
    blobs: meta.blobs,
    you: role,
    signers: meta.signers.map((s, index) => ({
      index,
      status: s.status,
      viewedAt: s.viewedAt,
      signedAt: s.signedAt,
      declinedAt: s.declinedAt,
    })),
    events: meta.events,
  };
}

/** Whose turn it is (sequential routing): the first signer who hasn't signed. */
const turn = (meta: Meta) => meta.signers.findIndex((s) => s.status !== "signed");

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
function mailHtml(heading: string, body: string, link: string | undefined, button: string) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Segoe UI,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:14px;color:#e45c3c;font-weight:600">NoPayDF Sign</td></tr>
<tr><td style="padding-top:12px;font-size:22px;font-weight:600">${heading}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.55;color:#3f3f46">${body}</td></tr>
${link ? `<tr><td style="padding-top:24px"><a href="${esc(link)}" style="display:inline-block;background:#e45c3c;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${button}</a></td></tr>` : ""}
<tr><td style="padding-top:28px;font-size:12px;color:#71717a;line-height:1.5">This link is private: it contains the key that decrypts the document. Don't forward it unless you want the recipient to see the document.<br>NoPayDF stores signing documents encrypted and cannot read them.</td></tr>
</table></td></tr></table></body></html>`;
}

// ---------- seal credential ----------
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
/** Seal from env vars, else one generated on first use and kept in the store. */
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
      const g = generateSeal();
      await kv.putJSON("config/seal", g, { ifNew: true });
      s = (await kv.getJSON<{ keyPem: string; certPem: string }>("config/seal"))!.value;
    }
    return (cached = credentialFromPem(s.keyPem, s.certPem));
  };
}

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
  const kv = env.kv;
  const maxBlob = env.maxBlobBytes ?? LIMITS.blobBytes;

  try {
    // POST /api/envelopes — create a draft.
    if (parts[0] === "envelopes" && parts.length === 1 && req.method === "POST") {
      const b = (await req.json()) as {
        routing?: string;
        expiresDays?: number;
        ownerTokenHash?: string;
        signerTokenHashes?: string[];
        docHash?: string;
      };
      const hashes = b.signerTokenHashes ?? [];
      if (
        !isHex64(b.ownerTokenHash) ||
        !isHex64(b.docHash) ||
        !hashes.length ||
        hashes.length > LIMITS.signers ||
        !hashes.every(isHex64)
      )
        return fail(400, "Invalid envelope.");
      const day = iso.slice(0, 10);
      const ipKey = `rate/${day}/${await sha256hex(env.ip ?? "unknown")}`;
      const rate = await kv.getJSON<number>(ipKey);
      if ((rate?.value ?? 0) >= LIMITS.envelopesPerIpPerDay)
        return fail(429, "Daily limit reached. Try again tomorrow.");
      await kv.putJSON(ipKey, (rate?.value ?? 0) + 1);
      const days = Math.min(LIMITS.maxDays, Math.max(1, Math.round(b.expiresDays ?? 30)));
      const id = randomId(12);
      const meta: Meta = {
        id,
        status: "draft",
        routing: b.routing === "parallel" ? "parallel" : "sequential",
        createdAt: iso,
        expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString(),
        ownerTokenHash: b.ownerTokenHash,
        docHash: b.docHash,
        signers: hashes.map((tokenHash) => ({ tokenHash, status: "pending" as const })),
        blobs: [],
        events: [{ type: "created", at: iso, ...(env.ip ? { ip: env.ip } : {}) }],
        mailCount: 0,
        sealCount: 0,
      };
      await kv.putJSON(`env/${id}/meta`, meta, { ifNew: true });
      return json({ id }, 201);
    }

    if (parts[0] === "mailkey" && req.method === "GET")
      return json({ spki: (await env.mailKey()).publicSpki });

    if (parts[0] !== "envelopes" || !parts[1]) return fail(404, "Not found.");
    const id = parts[1];
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) return fail(404, "Not found.");
    const metaKey = `env/${id}/meta`;

    // Load + authorize; `mutate` retries on concurrent updates.
    const load = async () => {
      const r = await kv.getJSON<Meta>(metaKey);
      if (!r) return null;
      const m = r.value;
      if (m.status === "sent" && now.toISOString() > m.expiresAt) {
        m.status = "expired";
        m.events.push({ type: "expired", at: iso });
        await kv.putJSON(metaKey, m, { ifMatch: r.etag });
      }
      return r;
    };
    const first = await load();
    if (!first) return fail(404, "This signing request doesn't exist or has been deleted.");
    const role = await roleOf(first.value, token);
    if (!role) return fail(403, "This link isn't valid.");
    const mutate = async (fn: (m: Meta) => Response | null): Promise<Response> => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const r = attempt === 0 ? first : await load();
        if (!r) return fail(404, "Not found.");
        const m = structuredClone(r.value);
        const res = fn(m);
        if (res && res.status >= 400) return res;
        if (await kv.putJSON(metaKey, m, { ifMatch: r.etag })) return res ?? json(view(m, role));
      }
      return fail(409, "Please try again.");
    };
    const action = parts[2];
    const isSigner = role.role === "signer";
    const signerIndex = role.role === "signer" ? role.index : -1;

    // GET /api/envelopes/:id
    if (!action && req.method === "GET") return json(view(first.value, role));

    // Blobs: PUT/GET /api/envelopes/:id/blobs/:name
    if (action === "blobs" && parts[3]) {
      const name = parts[3];
      if (!/^(doc|payload|owner|final|sub-\d{1,2})$/.test(name)) return fail(400, "Invalid name.");
      const key = `env/${id}/${name}`;
      if (req.method === "GET") {
        const m = first.value;
        if (name === "final" && m.status !== "completed") return fail(409, "Not completed yet.");
        if (name === "owner" && role.role !== "owner") return fail(403, "Not allowed.");
        if (["voided", "expired"].includes(m.status) && role.role !== "owner")
          return fail(410, `This signing request was ${m.status}.`);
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
        const m = first.value;
        if (
          (name === "doc" || name === "payload" || name === "owner") &&
          !(role.role === "owner" && m.status === "draft")
        )
          return fail(403, "Not allowed.");
        if (name.startsWith("sub-")) {
          const idx = Number(name.slice(4));
          if (idx !== signerIndex || m.status !== "sent" || m.signers[idx]?.status === "signed")
            return fail(403, "Not allowed.");
        }
        if (
          name === "final" &&
          !(m.status === "sent" && m.signers.every((s) => s.status === "signed"))
        )
          return fail(409, "Not everyone has signed yet.");
        await kv.putBytes(key, data);
        const hash = await sha256hex(data);
        return mutate((mm) => {
          if (!mm.blobs.includes(name)) mm.blobs.push(name);
          if (name === "final") mm.events.push({ type: "sealed", at: iso, hash });
          return json({ ok: true, hash });
        });
      }
    }

    if (req.method !== "POST") return fail(405, "Method not allowed.");

    switch (action) {
      case "send":
        if (role.role !== "owner") return fail(403, "Not allowed.");
        return mutate((m) => {
          if (m.status !== "draft") return fail(409, "Already sent.");
          if (!m.blobs.includes("doc") || !m.blobs.includes("payload"))
            return fail(409, "Upload the document first.");
          m.status = "sent";
          m.events.push({ type: "sent", at: iso, ...(env.ip ? { ip: env.ip } : {}) });
          return null;
        });
      case "viewed":
        if (!isSigner) return json({ ok: true });
        return mutate((m) => {
          const s = m.signers[signerIndex]!;
          if (m.status === "sent" && s.status === "pending") {
            s.status = "viewed";
            s.viewedAt = iso;
            m.events.push({
              type: "viewed",
              at: iso,
              signer: signerIndex,
              ...(env.ip ? { ip: env.ip } : {}),
            });
          }
          return null;
        });
      case "signed": {
        if (!isSigner) return fail(403, "Not allowed.");
        const sub = await kv.getBytes(`env/${id}/sub-${signerIndex}`);
        if (!sub) return fail(409, "Upload your signature first.");
        const hash = await sha256hex(sub);
        return mutate((m) => {
          if (m.status !== "sent") return fail(409, `This signing request is ${m.status}.`);
          const s = m.signers[signerIndex]!;
          if (s.status === "signed") return null;
          if (s.status === "declined") return fail(409, "You declined this request.");
          if (m.routing === "sequential" && turn(m) !== signerIndex)
            return fail(409, "It's not your turn to sign yet.");
          s.status = "signed";
          s.signedAt = iso;
          m.events.push({
            type: "signed",
            at: iso,
            signer: signerIndex,
            hash,
            ...(env.ip ? { ip: env.ip } : {}),
          });
          return null;
        });
      }
      case "decline": {
        if (!isSigner) return fail(403, "Not allowed.");
        const b = (await req.json().catch(() => ({}))) as { reason?: string };
        return mutate((m) => {
          if (m.status !== "sent") return fail(409, `This signing request is ${m.status}.`);
          const s = m.signers[signerIndex]!;
          if (s.status === "signed") return fail(409, "You already signed.");
          s.status = "declined";
          s.declinedAt = iso;
          m.status = "declined";
          // The reason arrives encrypted (base64) from the browser.
          m.events.push({
            type: "declined",
            at: iso,
            signer: signerIndex,
            ...(env.ip ? { ip: env.ip } : {}),
            ...(b.reason ? { detail: String(b.reason).slice(0, 4000) } : {}),
          });
          return null;
        });
      }
      case "void":
        if (role.role !== "owner") return fail(403, "Not allowed.");
        return mutate((m) => {
          if (m.status !== "sent" && m.status !== "draft")
            return fail(409, `This signing request is ${m.status}.`);
          m.status = "voided";
          m.events.push({ type: "voided", at: iso, ...(env.ip ? { ip: env.ip } : {}) });
          return null;
        });
      case "seal": {
        const m = first.value;
        if (m.status !== "sent" || !m.signers.every((s) => s.status === "signed"))
          return fail(409, "Not everyone has signed yet.");
        if (m.sealCount >= LIMITS.seals) return fail(429, "Too many attempts.");
        const b = (await req.json()) as { digest?: string };
        const digest =
          typeof b.digest === "string"
            ? Uint8Array.from(atob(b.digest), (c) => c.charCodeAt(0))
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
      case "complete":
        return mutate((m) => {
          if (m.status === "completed") return null;
          if (m.status !== "sent" || !m.signers.every((s) => s.status === "signed"))
            return fail(409, "Not everyone has signed yet.");
          if (!m.blobs.includes("final")) return fail(409, "Upload the completed document first.");
          m.status = "completed";
          m.completedAt = iso;
          m.events.push({ type: "completed", at: iso });
          return null;
        });
      case "mail": {
        if (!env.sendMail)
          return fail(501, "Email isn't set up on this server. Copy the links instead.");
        const b = (await req.json()) as {
          kind?: string;
          to?: { name?: string; email?: string; link?: string; sealed?: string }[];
          title?: string;
          from?: string;
          message?: string;
        };
        const kinds = ["invite", "reminder", "completed", "declined", "voided"];
        // Sealed recipients ({email, name, link} encrypted to the mail key) are
        // forwarded by signers who must not learn other signers' links.
        const mk = await env.mailKey();
        const raw = await Promise.all(
          (b.to ?? []).slice(0, LIMITS.signers + 1).map(async (t) => {
            if (!t.sealed) return t;
            try {
              return JSON.parse(await mk.unseal(t.sealed)) as {
                name?: string;
                email?: string;
                link?: string;
              };
            } catch {
              return {};
            }
          }),
        );
        const to = raw.filter(
          (t) =>
            typeof t.email === "string" &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.email) &&
            t.email.length < 200,
        );
        const m = first.value;
        if (!kinds.includes(b.kind ?? "") || !to.length || to.length > m.signers.length + 1)
          return fail(400, "Invalid email request.");
        if (m.mailCount + to.length > (m.signers.length + 1) * LIMITS.mailsPerSigner)
          return fail(429, "Email limit for this request reached.");
        if ((b.kind === "invite" || b.kind === "reminder") && m.status !== "sent")
          return fail(409, `This signing request is ${m.status}.`);
        const origin = url.origin;
        const links = to.map((t) => t.link ?? "");
        if (!links.every((l) => !l || l.startsWith(`${origin}/`)))
          return fail(400, "Invalid link.");
        const title = esc(String(b.title ?? "a document").slice(0, 160));
        const from = esc(String(b.from ?? "Someone").slice(0, 80));
        const note = b.message ? `<br><br><i>${esc(String(b.message).slice(0, 1000))}</i>` : "";
        for (const t of to) {
          const nm = esc(String(t.name ?? "").slice(0, 80));
          const mail =
            b.kind === "invite" || b.kind === "reminder"
              ? {
                  subject: `${b.kind === "reminder" ? "Reminder: " : ""}${from} sent you “${title}” to sign`,
                  html: mailHtml(
                    `${nm ? `${nm}, ` : ""}please review and sign`,
                    `${from} has requested your signature on <b>${title}</b>.${note}`,
                    t.link,
                    "Review and sign",
                  ),
                }
              : b.kind === "completed"
                ? {
                    subject: `Completed: “${title}”`,
                    html: mailHtml(
                      "Everyone has signed",
                      `<b>${title}</b> is complete. Download the signed copy with its certificate of completion.`,
                      t.link,
                      "Download signed PDF",
                    ),
                  }
                : b.kind === "declined"
                  ? {
                      subject: `Declined: “${title}”`,
                      html: mailHtml(
                        "A signer declined",
                        `A signer declined to sign <b>${title}</b>. Open the request to see the reason.`,
                        t.link,
                        "View request",
                      ),
                    }
                  : {
                      subject: `Cancelled: “${title}”`,
                      html: mailHtml(
                        "Signing request cancelled",
                        `${from} cancelled the signing request for <b>${title}</b>.`,
                        undefined,
                        "",
                      ),
                    };
          await env.sendMail({ to: t.email!, ...mail });
        }
        return mutate((mm) => {
          mm.mailCount += to.length;
          mm.events.push({ type: "emailed", at: iso, detail: `${b.kind} ×${to.length}` });
          return json({ ok: true, sent: to.length });
        });
      }
    }
    return fail(404, "Not found.");
  } catch (e) {
    return fail(500, `Server error: ${(e as Error).message}`);
  }
}

/** Delete envelopes that are past their retention period. */
export async function cleanup(kv: KV, now = new Date()) {
  let removed = 0;
  for (const key of await kv.keys("env/")) {
    if (!key.endsWith("/meta")) continue;
    const m = (await kv.getJSON<Meta>(key))?.value;
    if (!m) continue;
    const t = now.getTime();
    const days = (iso?: string) => (iso ? (t - Date.parse(iso)) / 86_400_000 : 0);
    const lastEvent = m.events.at(-1)?.at;
    const expired =
      (m.status === "completed" && days(m.completedAt) > 30) ||
      (["declined", "voided", "expired"].includes(m.status) && days(lastEvent) > 7) ||
      (m.status === "draft" && days(m.createdAt) > 2) ||
      (m.status === "sent" && t > Date.parse(m.expiresAt) + 7 * 86_400_000);
    if (!expired) continue;
    for (const k of await kv.keys(`env/${m.id}/`)) await kv.delete(k);
    removed++;
  }
  for (const k of await kv.keys("rate/"))
    if (k.split("/")[1]! < now.toISOString().slice(0, 10)) await kv.delete(k);
  return removed;
}
