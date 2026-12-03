// KV adapter over Netlify Blobs (strong consistency, conditional writes).
import { getStore } from "@netlify/blobs";
import type { KV, Mail } from "./esign";

/**
 * EU data residency: envelopes are held in Frankfurt. Site-wide stores don't
 * follow the Functions region and default to us-east-2, so the region is set
 * here, on the one store every read, write, list and delete goes through.
 * Changing it does not move existing data.
 */
const REGION = "eu-central-1";

export function netlifyKV(): KV {
  const store = getStore({ name: "esign", consistency: "strong", region: REGION });
  return {
    async getBytes(key) {
      const b = await store.get(key, { type: "arrayBuffer" });
      return b ? new Uint8Array(b) : null;
    },
    async putBytes(key, data) {
      await store.set(
        key,
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      );
    },
    async getJSON<T>(key: string) {
      const r = await store.getWithMetadata(key, { type: "json" });
      return r ? { value: r.data as T, etag: r.etag ?? "" } : null;
    },
    async putJSON(key, value, cond) {
      const opts = cond?.ifNew
        ? { onlyIfNew: true as const }
        : cond?.ifMatch
          ? { onlyIfMatch: cond.ifMatch }
          : {};
      const r = await store.setJSON(key, value, opts);
      return r.modified;
    },
    async delete(key) {
      await store.delete(key);
    },
    async keys(prefix) {
      const out: string[] = [];
      for await (const page of store.list({ prefix, paginate: true }))
        out.push(...page.blobs.map((b) => b.key));
      return out;
    },
  };
}

/** Resend (https://resend.com) when RESEND_API_KEY and MAIL_FROM are set. */
export function resendMailer() {
  const key = process.env["RESEND_API_KEY"];
  const from = process.env["MAIL_FROM"];
  if (!key || !from) return undefined;
  return async (m: Mail) => {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        from,
        to: [m.to],
        subject: m.subject,
        html: m.html,
        ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      }),
    });
    if (!r.ok) throw new Error(`Email failed (${r.status})`);
  };
}
