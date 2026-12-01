// Client for the /api agreement relay. Everything sent is already encrypted,
// except the explicit email requests and the sender's opt-ins (see esign.ts).
import type { AgreementView, AuthMethod, Role } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function check(r: Response) {
  if (r.ok) return r;
  let data: Record<string, unknown> = {};
  try {
    data = (await r.json()) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  throw new ApiError(String(data["error"] ?? `Request failed (${r.status})`), r.status, data);
}

export async function createAgreement(body: {
  deadline: string;
  ownerTokenHash: string;
  viewerTokenHashes: string[];
  docHash: string;
  attachPdf: boolean;
  recipients: {
    order: number;
    role: Role;
    tokenHash: string;
    auth: { method: AuthMethod; secretHash?: string; sealedEmail?: string };
  }[];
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

export class AgreementApi {
  session = "";
  constructor(
    readonly id: string,
    private token: string,
  ) {}
  private h(extra: Record<string, string> = {}) {
    return {
      "x-token": this.token,
      ...(this.session ? { "x-session": this.session } : {}),
      ...extra,
    };
  }
  async view() {
    return (await (
      await check(
        await fetch(`/api/envelopes/${this.id}`, { headers: this.h(), cache: "no-store" }),
      )
    ).json()) as AgreementView;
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
  async post<T = AgreementView>(action: string, body?: unknown) {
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
    kind:
      | "invite"
      | "reminder"
      | "completed"
      | "declined"
      | "canceled"
      | "cc_sent"
      | "cc_completed"
      | "delegated";
    title: string;
    from: string;
    /** Completion subject: "<title> between A and B is Signed and Filed!" */
    between?: string;
    message?: string;
    role?: Role;
    recipient?: number;
    pdf?: string;
    filename?: string;
    to: (
      | { name?: string; email: string; link?: string; role?: Role; note?: string }
      | { sealed: string }
    )[];
  }) {
    try {
      await this.post("mail", body);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 501) return false;
      throw e;
    }
  }
}
