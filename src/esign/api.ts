// Client for the /api e-sign relay. Everything sent is already encrypted,
// except the explicit email requests (see sendMail).
import type { EnvelopeView } from "./types";

async function check(r: Response) {
  if (r.ok) return r;
  let msg = `Request failed (${r.status})`;
  try {
    msg = ((await r.json()) as { error?: string }).error ?? msg;
  } catch {
    /* not JSON */
  }
  const e = new Error(msg) as Error & { status?: number };
  e.status = r.status;
  throw e;
}

export async function createEnvelope(body: {
  routing: "sequential" | "parallel";
  expiresDays: number;
  ownerTokenHash: string;
  signerTokenHashes: string[];
  docHash: string;
}) {
  const r = await check(
    await fetch("/api/envelopes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return ((await r.json()) as { id: string }).id;
}

export async function mailKey() {
  const r = await check(await fetch("/api/mailkey"));
  return ((await r.json()) as { spki: string }).spki;
}

export class EnvelopeApi {
  constructor(
    readonly id: string,
    private token: string,
  ) {}
  private h(extra: Record<string, string> = {}) {
    return { "x-token": this.token, ...extra };
  }
  async view() {
    return (await (
      await check(
        await fetch(`/api/envelopes/${this.id}`, { headers: this.h(), cache: "no-store" }),
      )
    ).json()) as EnvelopeView;
  }
  async getBlob(name: string) {
    const r = await check(
      await fetch(`/api/envelopes/${this.id}/blobs/${name}`, {
        headers: this.h(),
        cache: "no-store",
      }),
    );
    return new Uint8Array(await r.arrayBuffer());
  }
  async putBlob(name: string, data: Uint8Array) {
    await check(
      await fetch(`/api/envelopes/${this.id}/blobs/${name}`, {
        method: "PUT",
        headers: this.h({ "content-type": "application/octet-stream" }),
        body: data as BodyInit,
      }),
    );
  }
  async post<T = EnvelopeView>(action: string, body?: unknown) {
    const r = await check(
      await fetch(`/api/envelopes/${this.id}/${action}`, {
        method: "POST",
        headers: this.h(body ? { "content-type": "application/json" } : {}),
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    return (await r.json()) as T;
  }
  /**
   * Ask the server to email links. Plain recipients ({email, name, link}) pass
   * through the server in transit; sealed ones are only readable by it.
   * Returns false when email isn't configured (links must be shared by hand).
   */
  async sendMail(body: {
    kind: "invite" | "reminder" | "completed" | "declined" | "voided";
    title: string;
    from: string;
    message?: string;
    to: ({ name: string; email: string; link?: string } | { sealed: string })[];
  }) {
    try {
      await this.post("mail", body);
      return true;
    } catch (e) {
      if ((e as { status?: number }).status === 501) return false;
      throw e;
    }
  }
}
