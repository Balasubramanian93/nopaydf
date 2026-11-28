// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cleanup, handle, mailKeyFrom, memoryKV, sealFrom, type Env, type KV } from "./esign";
import { sealForMail } from "../../src/esign/crypto";

async function sha(s: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("");
}

function setup(over: Partial<Env> = {}) {
  const kv: KV = memoryKV();
  const mails: { to: string; subject: string; html: string }[] = [];
  let clock = new Date("2026-11-28T10:00:00Z");
  const env: Env = {
    kv,
    ip: "203.0.113.7",
    now: () => clock,
    seal: sealFrom(kv, {}),
    mailKey: mailKeyFrom(kv),
    sendMail: async (m) => {
      mails.push(m);
    },
    ...over,
  };
  const call = (
    method: string,
    path: string,
    opts: { token?: string; body?: unknown; bytes?: Uint8Array } = {},
  ) =>
    handle(
      new Request(`https://nopaydf.test/api/${path}`, {
        method,
        headers: {
          ...(opts.token ? { "x-token": opts.token } : {}),
          ...(opts.body ? { "content-type": "application/json" } : {}),
        },
        ...(opts.body
          ? { body: JSON.stringify(opts.body) }
          : opts.bytes
            ? { body: opts.bytes as BodyInit }
            : {}),
      }),
      env,
    );
  return {
    kv,
    env,
    mails,
    call,
    tick: (days: number) => (clock = new Date(clock.getTime() + days * 86_400_000)),
  };
}

async function envelope(t: ReturnType<typeof setup>, routing: "sequential" | "parallel", n = 2) {
  const owner = "owner-token-0123456789";
  const signers = Array.from({ length: n }, (_, i) => `signer-token-${i}-abcdefgh`);
  const r = await t.call("POST", "envelopes", {
    body: {
      routing,
      expiresDays: 14,
      ownerTokenHash: await sha(owner),
      signerTokenHashes: await Promise.all(signers.map(sha)),
      docHash: await sha("pdf"),
    },
  });
  expect(r.status).toBe(201);
  const { id } = (await r.json()) as { id: string };
  for (const name of ["doc", "payload"])
    expect(
      (
        await t.call("PUT", `envelopes/${id}/blobs/${name}`, {
          token: owner,
          bytes: new Uint8Array([1, 2, 3]),
        })
      ).status,
    ).toBe(200);
  expect((await t.call("POST", `envelopes/${id}/send`, { token: owner })).status).toBe(200);
  return { id, owner, signers };
}

const sign = async (t: ReturnType<typeof setup>, id: string, token: string, i: number) => {
  const up = await t.call("PUT", `envelopes/${id}/blobs/sub-${i}`, {
    token,
    bytes: new Uint8Array([9, i]),
  });
  if (up.status !== 200) return up;
  return t.call("POST", `envelopes/${id}/signed`, { token });
};

describe("e-sign relay", () => {
  it("runs a sequential envelope to completion with a full audit trail", async () => {
    const t = setup();
    const { id, owner, signers } = await envelope(t, "sequential");
    // Signer 2 can't sign before signer 1.
    await t.call("PUT", `envelopes/${id}/blobs/sub-1`, {
      token: signers[1]!,
      bytes: new Uint8Array([1]),
    });
    expect((await t.call("POST", `envelopes/${id}/signed`, { token: signers[1]! })).status).toBe(
      409,
    );
    expect((await t.call("POST", `envelopes/${id}/viewed`, { token: signers[0]! })).status).toBe(
      200,
    );
    expect((await sign(t, id, signers[0]!, 0)).status).toBe(200);
    // Seal not available until everyone signed.
    expect(
      (
        await t.call("POST", `envelopes/${id}/seal`, {
          token: signers[0]!,
          body: { digest: btoa("x".repeat(32)) },
        })
      ).status,
    ).toBe(409);
    expect((await sign(t, id, signers[1]!, 1)).status).toBe(200);
    const seal = await t.call("POST", `envelopes/${id}/seal`, {
      token: signers[1]!,
      body: { digest: btoa("x".repeat(32)) },
    });
    expect(seal.status).toBe(200);
    expect(((await seal.json()) as { name: string }).name).toBe("NoPayDF Sign Seal");
    expect(
      (
        await t.call("PUT", `envelopes/${id}/blobs/final`, {
          token: signers[1]!,
          bytes: new Uint8Array([7]),
        })
      ).status,
    ).toBe(200);
    expect((await t.call("POST", `envelopes/${id}/complete`, { token: signers[1]! })).status).toBe(
      200,
    );
    const v = (await (await t.call("GET", `envelopes/${id}`, { token: owner })).json()) as {
      status: string;
      events: { type: string; ip?: string; hash?: string }[];
      you: { role: string };
    };
    expect(v.status).toBe("completed");
    expect(v.you.role).toBe("owner");
    expect(v.events.map((e) => e.type)).toEqual([
      "created",
      "sent",
      "viewed",
      "signed",
      "signed",
      "sealed",
      "completed",
    ]);
    expect(v.events.find((e) => e.type === "signed")!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(v.events.find((e) => e.type === "signed")!.ip).toBe("203.0.113.7");
    // Nothing on the server is readable text: only meta, ciphertext and config.
    const meta = JSON.stringify((await t.kv.getJSON(`env/${id}/meta`))!.value);
    expect(meta).not.toMatch(/owner-token|signer-token/);
    expect(
      (await t.call("GET", `envelopes/${id}/blobs/final`, { token: signers[0]! })).status,
    ).toBe(200);
  });

  it("lets parallel signers sign in any order", async () => {
    const t = setup();
    const { id, signers } = await envelope(t, "parallel", 3);
    for (const i of [2, 0, 1]) expect((await sign(t, id, signers[i]!, i)).status).toBe(200);
  });

  it("enforces tokens, roles and per-signer blobs", async () => {
    const t = setup();
    const { id, owner, signers } = await envelope(t, "parallel");
    expect(
      (await t.call("GET", `envelopes/${id}`, { token: "wrong-token-1234567890" })).status,
    ).toBe(403);
    expect((await t.call("GET", `envelopes/${id}`)).status).toBe(403);
    // A signer can't overwrite another signer's submission or the document.
    expect(
      (
        await t.call("PUT", `envelopes/${id}/blobs/sub-1`, {
          token: signers[0]!,
          bytes: new Uint8Array([1]),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.call("PUT", `envelopes/${id}/blobs/doc`, {
          token: signers[0]!,
          bytes: new Uint8Array([1]),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.call("PUT", `envelopes/${id}/blobs/doc`, {
          token: owner,
          bytes: new Uint8Array([1]),
        })
      ).status,
    ).toBe(403); // already sent
    expect((await t.call("POST", `envelopes/${id}/void`, { token: signers[0]! })).status).toBe(403);
  });

  it("handles decline, void and expiry", async () => {
    const t = setup();
    const a = await envelope(t, "parallel");
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/decline`, {
          token: a.signers[0]!,
          body: { reason: "ZW5jcnlwdGVk" },
        })
      ).status,
    ).toBe(200);
    expect((await sign(t, a.id, a.signers[1]!, 1)).status).toBe(403); // envelope no longer "sent"
    const b = await envelope(t, "parallel");
    expect((await t.call("POST", `envelopes/${b.id}/void`, { token: b.owner })).status).toBe(200);
    expect(
      (await t.call("GET", `envelopes/${b.id}/blobs/doc`, { token: b.signers[0]! })).status,
    ).toBe(410);
    const c = await envelope(t, "parallel");
    t.tick(15);
    const v = (await (await t.call("GET", `envelopes/${c.id}`, { token: c.owner })).json()) as {
      status: string;
    };
    expect(v.status).toBe("expired");
  });

  it("sends emails only with valid links and within limits", async () => {
    const t = setup();
    const { id, owner } = await envelope(t, "parallel");
    const ok = await t.call("POST", `envelopes/${id}/mail`, {
      token: owner,
      body: {
        kind: "invite",
        title: "NDA <b>",
        from: "Bala",
        to: [{ name: "Ann", email: "ann@example.com", link: "https://nopaydf.test/sign/x#k=1" }],
      },
    });
    expect(ok.status).toBe(200);
    expect(t.mails[0]!.subject).toContain("NDA &lt;b&gt;");
    const evil = await t.call("POST", `envelopes/${id}/mail`, {
      token: owner,
      body: { kind: "invite", to: [{ email: "x@example.com", link: "https://evil.test/phish" }] },
    });
    expect(evil.status).toBe(400);
    let last = 200;
    for (let i = 0; i < 40 && last === 200; i++)
      last = (
        await t.call("POST", `envelopes/${id}/mail`, {
          token: owner,
          body: {
            kind: "reminder",
            to: [{ email: "ann@example.com", link: "https://nopaydf.test/sign/x" }],
          },
        })
      ).status;
    expect(last).toBe(429);
    // Sealed recipient: the forwarding signer can't read it, the server can.
    const t2 = setup();
    const e3 = await envelope(t2, "sequential");
    const { spki } = (await (await t2.call("GET", "mailkey")).json()) as { spki: string };
    const longLink = `https://nopaydf.test/sign/${"x".repeat(16)}#k=${"k".repeat(43)}&t=${"t".repeat(32)}`;
    const sealed2 = await sealForMail(spki, {
      name: "Bartholomew Example-Longname",
      email: "bartholomew.example@some-long-domain.example.com",
      link: longLink,
    });
    expect(
      (
        await t2.call("POST", `envelopes/${e3.id}/mail`, {
          token: e3.signers[0]!,
          body: { kind: "invite", title: "T", to: [{ sealed: sealed2 }] },
        })
      ).status,
    ).toBe(200);
    expect(t2.mails[0]!.to).toBe("bartholomew.example@some-long-domain.example.com");
    expect(t2.mails[0]!.html).toContain(longLink.replace(/&/g, "&amp;"));
    const none = setup({ sendMail: undefined });
    const e2 = await envelope(none, "parallel");
    expect(
      (
        await none.call("POST", `envelopes/${e2.id}/mail`, {
          token: e2.owner,
          body: { kind: "invite", to: [{ email: "a@b.co" }] },
        })
      ).status,
    ).toBe(501);
  });

  it("limits envelopes per IP per day and cleans up old envelopes", async () => {
    const t = setup();
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await envelope(t, "parallel", 1)).id);
    const owner = await sha("o-0123456789abcdef");
    const r = await t.call("POST", "envelopes", {
      body: { ownerTokenHash: owner, signerTokenHashes: [owner], docHash: owner },
    });
    expect(r.status).toBe(429);
    t.tick(30);
    expect(await cleanup(t.kv, t.env.now!())).toBe(30);
    expect(await t.kv.keys(`env/${ids[0]}/`)).toEqual([]);
  }, 30_000);
});
