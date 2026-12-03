// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  cleanup,
  handle,
  mailKeyFrom,
  memoryKV,
  runReminders,
  sealFrom,
  sha256hex,
  type Env,
  type KV,
  type Mail,
  type Meta,
} from "./esign";
import { sealForMail } from "../../src/esign/crypto";

type RecipientSpec = {
  order: number;
  role?: string;
  auth?: "email" | "password" | "otp_email";
  password?: string;
  email?: string;
};

function setup(over: Partial<Env> = {}) {
  const kv: KV = memoryKV();
  const mails: Mail[] = [];
  let clock = new Date("2026-12-01T10:00:00Z");
  const env: Env = {
    kv,
    ip: "203.0.113.7",
    now: () => clock,
    origin: "https://nopaydf.test",
    seal: sealFrom(kv, {}),
    mailKey: mailKeyFrom(kv),
    sendMail: async (m) => void mails.push(m),
    ...over,
  };
  const call = (
    method: string,
    path: string,
    opts: { token?: string; session?: string; body?: unknown; bytes?: Uint8Array } = {},
  ) =>
    handle(
      new Request(`https://nopaydf.test/api/${path}`, {
        method,
        headers: {
          ...(opts.token ? { "x-token": opts.token } : {}),
          ...(opts.session ? { "x-session": opts.session } : {}),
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
  const spki = async () => ((await (await call("GET", "mailkey")).json()) as { spki: string }).spki;
  return {
    kv,
    env,
    mails,
    call,
    spki,
    tick: (days: number) => (clock = new Date(clock.getTime() + days * 86_400_000)),
    now: () => clock,
  };
}
type T = ReturnType<typeof setup>;

async function agreement(
  t: T,
  specs: RecipientSpec[],
  opts: { reminder?: string; attachPdf?: boolean; viewers?: number } = {},
) {
  const owner = "owner-token-0123456789";
  const tokens = specs.map(
    (_, i) => `recipient-token-${i}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const viewers = Array.from({ length: opts.viewers ?? 0 }, (_, i) => `viewer-token-${i}-abcdefgh`);
  const spki = await t.spki();
  const recipients = await Promise.all(
    specs.map(async (s, i) => ({
      order: s.order,
      role: s.role ?? "signer",
      tokenHash: await sha256hex(tokens[i]!),
      auth: {
        method: s.auth ?? "email",
        ...(s.auth === "password" ? { secretHash: await sha256hex(`pw:${s.password}`) } : {}),
        ...(s.auth === "otp_email"
          ? { sealedEmail: await sealForMail(spki, { email: s.email }) }
          : {}),
      },
    })),
  );
  const r = await t.call("POST", "envelopes", {
    body: {
      ownerTokenHash: await sha256hex(owner),
      viewerTokenHashes: await Promise.all(viewers.map(sha256hex)),
      docHash: await sha256hex("pdf"),
      attachPdf: !!opts.attachPdf,
      recipients,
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
  const sealedLinks = await Promise.all(
    specs.map((s, i) =>
      sealForMail(spki, {
        name: `R${i}`,
        email: s.email ?? `r${i}@example.com`,
        link: `https://nopaydf.test/sign/${id}#t=${tokens[i]}`,
        title: "NDA",
        from: "Bala",
      }),
    ),
  );
  const sent = await t.call("POST", `envelopes/${id}/send`, {
    token: owner,
    body: { ...(opts.reminder ? { reminder: opts.reminder, sealedLinks } : {}) },
  });
  expect(sent.status).toBe(200);
  return {
    id,
    owner,
    tokens,
    viewers,
    sealedLinks,
    sent: (await sent.json()) as { active: number[] },
  };
}

const complete = async (t: T, id: string, token: string, i: number, session?: string) => {
  const up = await t.call("PUT", `envelopes/${id}/blobs/sub-${i}`, {
    token,
    ...(session ? { session } : {}),
    bytes: new Uint8Array([9, i]),
  });
  if (up.status !== 200) return up;
  return t.call("POST", `envelopes/${id}/complete`, { token, ...(session ? { session } : {}) });
};
const viewOf = async (t: T, id: string, token: string) =>
  (await (await t.call("GET", `envelopes/${id}`, { token })).json()) as {
    status: string;
    recipients: { status: string; role: string; autoReminders: boolean }[];
    events: { type: string; recipient?: number; ip?: string; hash?: string; enc?: string }[];
    reminders: { id: string; status: string; kind: string }[];
  };

describe("agreement relay (Acrobat Sign model)", () => {
  it("runs a hybrid flow: signer, then two approvers in parallel, then a signer", async () => {
    const t = setup();
    const a = await agreement(t, [
      { order: 1 },
      { order: 2, role: "approver" },
      { order: 2, role: "approver" },
      { order: 3 },
    ]);
    expect(a.sent.active).toEqual([0]);
    expect((await complete(t, a.id, a.tokens[1]!, 1)).status).toBe(403); // not their turn
    expect((await complete(t, a.id, a.tokens[0]!, 0)).status).toBe(200);
    let v = await viewOf(t, a.id, a.owner);
    expect(v.recipients.map((r) => r.status)).toEqual(["completed", "active", "active", "waiting"]);
    expect((await complete(t, a.id, a.tokens[2]!, 2)).status).toBe(200);
    expect((await complete(t, a.id, a.tokens[3]!, 3)).status).toBe(403);
    expect((await complete(t, a.id, a.tokens[1]!, 1)).status).toBe(200);
    expect((await complete(t, a.id, a.tokens[3]!, 3)).status).toBe(200);
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/seal`, {
          token: a.tokens[3]!,
          body: { digest: btoa("x".repeat(32)) },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.call("PUT", `envelopes/${a.id}/blobs/final`, {
          token: a.tokens[3]!,
          bytes: new Uint8Array([7]),
        })
      ).status,
    ).toBe(200);
    expect((await t.call("POST", `envelopes/${a.id}/finish`, { token: a.tokens[3]! })).status).toBe(
      200,
    );
    v = await viewOf(t, a.id, a.owner);
    expect(v.status).toBe("completed");
    expect(v.events.map((e) => e.type)).toEqual([
      "created",
      "sent",
      "notified",
      "signed",
      "notified",
      "notified",
      "approved",
      "approved",
      "notified",
      "signed",
      "final_uploaded",
      "completed",
    ]);
    expect(v.events.find((e) => e.type === "signed")!.ip).toBe("203.0.113.7");
    const meta = JSON.stringify((await t.kv.getJSON(`env/${a.id}/meta`))!.value);
    expect(meta).not.toMatch(/owner-token|recipient-token/);
  }, 30_000);

  it("gates password and one-time-password recipients until verified", async () => {
    const t = setup();
    const a = await agreement(t, [
      { order: 1, auth: "password", password: "s3cret" },
      { order: 1, auth: "otp_email", email: "otp@example.com" },
    ]);
    let r = await t.call("GET", `envelopes/${a.id}/blobs/doc`, { token: a.tokens[0]! });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { authRequired: string }).authRequired).toBe("password");
    r = await t.call("POST", `envelopes/${a.id}/auth`, {
      token: a.tokens[0]!,
      body: { step: "verify", secret: await sha256hex("pw:wrong") },
    });
    expect(((await r.json()) as { ok: boolean }).ok).toBe(false);
    r = await t.call("POST", `envelopes/${a.id}/auth`, {
      token: a.tokens[0]!,
      body: { step: "verify", secret: await sha256hex("pw:s3cret") },
    });
    const { session } = (await r.json()) as { session: string };
    expect(session).toBeTruthy();
    expect(
      (await t.call("GET", `envelopes/${a.id}/blobs/doc`, { token: a.tokens[0]!, session })).status,
    ).toBe(200);
    expect((await complete(t, a.id, a.tokens[0]!, 0, session)).status).toBe(200);
    r = await t.call("POST", `envelopes/${a.id}/auth`, {
      token: a.tokens[1]!,
      body: { step: "start", title: "NDA" },
    });
    expect(r.status).toBe(200);
    const mail = t.mails.at(-1)!;
    expect(mail.to).toBe("otp@example.com");
    const code = /letter-spacing:4px">(\d{6})</.exec(mail.html)![1]!;
    r = await t.call("POST", `envelopes/${a.id}/auth`, {
      token: a.tokens[1]!,
      body: { step: "verify", code },
    });
    const s2 = ((await r.json()) as { session: string }).session;
    expect((await complete(t, a.id, a.tokens[1]!, 1, s2)).status).toBe(200);
    const v = await viewOf(t, a.id, a.owner);
    expect(v.events.filter((e) => e.type === "auth_verified")).toHaveLength(2);
    expect(v.events.some((e) => e.type === "auth_failed")).toBe(true);
  }, 30_000);

  it("locks out after repeated failures and lets the sender reset the password", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1, auth: "password", password: "x" }]);
    for (let i = 0; i < 5; i++)
      await t.call("POST", `envelopes/${a.id}/auth`, {
        token: a.tokens[0]!,
        body: { step: "verify", secret: await sha256hex("pw:no") },
      });
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/auth`, {
          token: a.tokens[0]!,
          body: { step: "verify", secret: await sha256hex("pw:x") },
        })
      ).status,
    ).toBe(423);
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/reset-auth`, {
          token: a.owner,
          body: { index: 0, secretHash: await sha256hex("pw:new") },
        })
      ).status,
    ).toBe(200);
    const r = await t.call("POST", `envelopes/${a.id}/auth`, {
      token: a.tokens[0]!,
      body: { step: "verify", secret: await sha256hex("pw:new") },
    });
    expect(((await r.json()) as { ok: boolean }).ok).toBe(true);
  });

  it("supports delegation (including the Delegator role) and replacing recipients", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1, role: "delegator" }, { order: 2 }, { order: 3 }]);
    expect((await complete(t, a.id, a.tokens[0]!, 0)).status).toBe(409); // delegators only delegate
    const newTok = "delegate-token-0123456789";
    const sealedLink = await sealForMail(await t.spki(), {
      name: "Erin",
      email: "erin@example.com",
      link: `https://nopaydf.test/sign/${a.id}#t=${newTok}`,
      title: "NDA",
      from: "Bala",
      role: "signer",
      note: "Over to you",
    });
    const del = await t.call("POST", `envelopes/${a.id}/delegate`, {
      token: a.tokens[0]!,
      body: { tokenHash: await sha256hex(newTok), record: btoa("enc"), role: "signer", sealedLink },
    });
    expect(del.status).toBe(200);
    // The server emails the delegatee (the delegator's link is already revoked).
    expect(((await del.json()) as { emailed: boolean }).emailed).toBe(true);
    expect(t.mails.at(-1)!.to).toBe("erin@example.com");
    expect(t.mails.at(-1)!.html).toContain("Over to you");
    expect((await t.call("GET", `envelopes/${a.id}`, { token: a.tokens[0]! })).status).toBe(403); // old link revoked
    expect((await complete(t, a.id, newTok, 0)).status).toBe(200);
    const rep = "replacement-token-0123456789";
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/replace`, {
          token: a.owner,
          body: { index: 1, tokenHash: await sha256hex(rep) },
        })
      ).status,
    ).toBe(200);
    expect((await complete(t, a.id, a.tokens[1]!, 1)).status).toBe(403);
    expect((await complete(t, a.id, rep, 1)).status).toBe(200);
    const alt = "alternate-token-0123456789";
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/replace`, {
          token: a.owner,
          body: { index: 2, tokenHash: await sha256hex(alt), alternate: true },
        })
      ).status,
    ).toBe(200);
    expect((await complete(t, a.id, alt, 2)).status).toBe(200);
    const v = await viewOf(t, a.id, a.owner);
    expect(v.recipients[0]!.role).toBe("signer");
    expect(v.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(["delegated", "replaced", "alternate_added"]),
    );
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/replace`, {
          token: a.owner,
          body: { index: 1, tokenHash: await sha256hex("zzzzzzzzzzzzzzzzzz") },
        })
      ).status,
    ).toBe(409);
  });

  it("handles decline, cancel with reason, certified recipients and expiration edits", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1 }, { order: 1 }]);
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/decline`, {
          token: a.tokens[0]!,
          body: { reason: "ZW5j" },
        })
      ).status,
    ).toBe(200);
    expect((await viewOf(t, a.id, a.owner)).status).toBe("canceled");
    const b = await agreement(t, [{ order: 1, role: "certified_recipient" }]);
    expect(
      (await t.call("POST", `envelopes/${b.id}/decline`, { token: b.tokens[0]! })).status,
    ).toBe(409);
    expect(
      (
        await t.call("POST", `envelopes/${b.id}/cancel`, {
          token: b.owner,
          body: { reason: "ZW5j" },
        })
      ).status,
    ).toBe(200);
    const bv = await viewOf(t, b.id, b.owner);
    expect(bv.status).toBe("canceled");
    expect(bv.events.find((e) => e.type === "canceled")!.enc).toBe("ZW5j");
    const c = await agreement(t, [{ order: 1 }]);
    const later = new Date(t.now().getTime() + 5 * 86_400_000).toISOString();
    expect(
      (
        await t.call("POST", `envelopes/${c.id}/expiration`, {
          token: c.owner,
          body: { expiresAt: later },
        })
      ).status,
    ).toBe(200);
    t.tick(6);
    expect((await viewOf(t, c.id, c.owner)).status).toBe("expired");
  });

  it("sends automatic reminders on schedule, with a working stop link, and stops when the recipient acts", async () => {
    const t = setup();
    const a = await agreement(
      t,
      [
        { order: 1, email: "alice@example.com" },
        { order: 2, email: "bob@example.com" },
      ],
      { reminder: "every_2_days" },
    );
    t.mails.length = 0;
    const at = (days: number, ms = 0) => new Date(t.now().getTime() + days * 86_400_000 + ms);
    expect(await runReminders(t.kv, t.env, at(1))).toBe(0);
    expect(await runReminders(t.kv, t.env, at(2, 1000))).toBe(1);
    expect(t.mails[0]!.to).toBe("alice@example.com");
    expect(t.mails[0]!.subject).toMatch(/^Reminder: Please sign /);
    expect(await runReminders(t.kv, t.env, at(2, 2000))).toBe(0); // not twice
    const raw = async () => (await t.kv.getJSON<Meta>(`env/${a.id}/meta`))!.value;
    expect((await raw()).recipients.every((r) => r.sealedLink)).toBe(true);
    await complete(t, a.id, a.tokens[0]!, 0);
    // Alice is done: her sealed link is deleted, Bob's is kept for his turn.
    expect((await raw()).recipients.map((r) => !!r.sealedLink)).toEqual([false, true]);
    t.mails.length = 0;
    await runReminders(t.kv, t.env, at(4, 5000));
    expect(t.mails.every((m) => m.to !== "alice@example.com")).toBe(true);
    // Bob's stop link (from a reminder email) cancels his reminders.
    t.tick(2);
    await runReminders(t.kv, t.env, at(2, 1000));
    const stop = /href="([^"]*reminders\/stop[^"]*)"/
      .exec(t.mails.at(-1)!.html)![1]!
      .replace(/&amp;/g, "&");
    const res = await t.call("GET", stop.replace("https://nopaydf.test/api/", ""));
    expect(res.status).toBe(200);
    expect((await viewOf(t, a.id, a.owner)).recipients[1]!.autoReminders).toBe(false);
  }, 30_000);

  it("creates one-time and recurring reminders from the Manage page and can cancel them", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1, email: "alice@example.com" }]);
    const spki = await t.spki();
    const sealed = {
      "0": await sealForMail(spki, {
        name: "Alice",
        email: "alice@example.com",
        link: `https://nopaydf.test/sign/${a.id}#x`,
        title: "NDA",
        from: "Bala",
      }),
    };
    t.mails.length = 0;
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/reminders`, {
          token: a.owner,
          body: {
            kind: "once",
            sealed,
            sealedNote: await sealForMail(spki, { note: "Please sign today" }),
          },
        })
      ).status,
    ).toBe(200);
    expect(t.mails).toHaveLength(1);
    expect(t.mails[0]!.html).toContain("Please sign today");
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/reminders`, {
          token: a.owner,
          body: {
            kind: "recurring",
            frequency: "weekly",
            sealed,
            at: new Date(t.now().getTime() + 86_400_000).toISOString(),
          },
        })
      ).status,
    ).toBe(200);
    let v = await viewOf(t, a.id, a.owner);
    const rec = v.reminders.find((r) => r.kind === "recurring")!;
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/reminders`, {
          token: a.owner,
          body: { cancel: rec.id },
        })
      ).status,
    ).toBe(200);
    v = await viewOf(t, a.id, a.owner);
    expect(v.reminders.map((r) => r.status).sort()).toEqual(["canceled", "ended"]);
    // Stopped reminders no longer keep sealed addresses or notes.
    const raw = (await t.kv.getJSON<Meta>(`env/${a.id}/meta`))!.value;
    expect(raw.reminders.every((r) => !Object.keys(r.sealed).length && !r.sealedNote)).toBe(true);
  });

  it("only accepts emails with links to this site and attaches the PDF only when opted in", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1 }]);
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/mail`, {
          token: a.owner,
          body: { kind: "invite", to: [{ email: "x@example.com", link: "https://evil.test/p" }] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await t.call("POST", `envelopes/${a.id}/mail`, {
          token: a.owner,
          body: {
            kind: "invite",
            title: "NDA <b>",
            from: "Bala",
            to: [{ sealed: a.sealedLinks[0] }],
          },
        })
      ).status,
    ).toBe(200);
    expect(t.mails.at(-1)!.subject).toBe("Please sign NDA");
    await complete(t, a.id, a.tokens[0]!, 0);
    await t.call("PUT", `envelopes/${a.id}/blobs/final`, {
      token: a.owner,
      bytes: new Uint8Array([1]),
    });
    await t.call("POST", `envelopes/${a.id}/finish`, { token: a.owner });
    await t.call("POST", `envelopes/${a.id}/mail`, {
      token: a.owner,
      body: { kind: "completed", pdf: btoa("PDF"), to: [{ sealed: a.sealedLinks[0] }] },
    });
    expect(t.mails.at(-1)!.attachments).toBeUndefined();
    const b = await agreement(t, [{ order: 1 }], { attachPdf: true });
    await complete(t, b.id, b.tokens[0]!, 0);
    await t.call("PUT", `envelopes/${b.id}/blobs/final`, {
      token: b.owner,
      bytes: new Uint8Array([1]),
    });
    await t.call("POST", `envelopes/${b.id}/finish`, { token: b.owner });
    await t.call("POST", `envelopes/${b.id}/mail`, {
      token: b.owner,
      body: {
        kind: "completed",
        pdf: btoa("PDF"),
        filename: "NDA.pdf",
        to: [{ sealed: b.sealedLinks[0] }],
      },
    });
    expect(t.mails.at(-1)!.attachments?.[0]?.filename).toBe("NDA.pdf");
  }, 30_000);

  it("shows earlier steps' submissions to the active step only", async () => {
    const t = setup();
    const a = await agreement(
      t,
      [{ order: 1 }, { order: 2, role: "approver" }, { order: 2 }, { order: 3 }],
      { viewers: 1 },
    );
    const read = async (token: string, i: number) => {
      const r = await t.call("GET", `envelopes/${a.id}/blobs/sub-${i}`, { token });
      return r.status === 200 ? [...new Uint8Array(await r.arrayBuffer())] : r.status;
    };
    expect(await read(a.tokens[1]!, 0)).toBe(403); // still waiting
    expect((await complete(t, a.id, a.tokens[0]!, 0)).status).toBe(200);
    // Step 2 is active: both may read step 1's (still encrypted) entries.
    expect(await read(a.tokens[1]!, 0)).toEqual([9, 0]);
    expect(await read(a.tokens[2]!, 0)).toEqual([9, 0]);
    expect(await read(a.tokens[0]!, 0)).toEqual([9, 0]); // their own
    expect(await read(a.tokens[3]!, 0)).toBe(403); // step 3 is still waiting
    expect(await read(a.viewers[0]!, 0)).toBe(403); // CC viewers never
    expect(await read(a.owner, 0)).toEqual([9, 0]);

    expect((await complete(t, a.id, a.tokens[2]!, 2)).status).toBe(200);
    expect(await read(a.tokens[1]!, 2)).toBe(403); // same parallel group
    expect(await read(a.tokens[0]!, 2)).toBe(403); // later step
    expect(await read(a.tokens[3]!, 2)).toBe(403);

    expect((await complete(t, a.id, a.tokens[1]!, 1)).status).toBe(200);
    // Step 3 is active now.
    for (const i of [0, 1, 2]) expect(await read(a.tokens[3]!, i)).toEqual([9, i]);
    expect(await read(a.tokens[1]!, 0)).toBe(403); // done, no longer active
    expect(await read(a.tokens[2]!, 1)).toBe(403);

    // Everyone finished: whoever files the final PDF needs all of them.
    expect((await complete(t, a.id, a.tokens[3]!, 3)).status).toBe(200);
    for (const i of [0, 1, 2, 3]) expect(await read(a.tokens[0]!, i)).toEqual([9, i]);
    expect(await read(a.viewers[0]!, 3)).toBe(403);
    expect(await read(a.tokens[0]!, 9)).toBe(403); // no such recipient
  });

  it("asks password-protected later signers to verify before showing earlier entries", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1 }, { order: 2, auth: "password", password: "pw1" }]);
    expect((await complete(t, a.id, a.tokens[0]!, 0)).status).toBe(200);
    expect(
      (await t.call("GET", `envelopes/${a.id}/blobs/sub-0`, { token: a.tokens[1]! })).status,
    ).toBe(401);
  });

  it("gives CC viewers read access only", async () => {
    const t = setup();
    const a = await agreement(t, [{ order: 1 }], { viewers: 1 });
    expect(
      (await t.call("GET", `envelopes/${a.id}/blobs/doc`, { token: a.viewers[0]! })).status,
    ).toBe(200);
    expect(
      (await t.call("POST", `envelopes/${a.id}/cancel`, { token: a.viewers[0]! })).status,
    ).toBe(403);
    expect(
      (await t.call("POST", `envelopes/${a.id}/complete`, { token: a.viewers[0]! })).status,
    ).toBe(403);
  });

  it("rate-limits creation and cleans up old agreements", async () => {
    const t = setup();
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await agreement(t, [{ order: 1 }])).id);
    const h = await sha256hex("o-0123456789abcdef");
    const r = await t.call("POST", "envelopes", {
      body: {
        ownerTokenHash: h,
        docHash: h,
        recipients: [{ order: 1, role: "signer", tokenHash: h, auth: { method: "email" } }],
      },
    });
    expect(r.status).toBe(429);
    t.tick(400);
    expect(await cleanup(t.kv, t.now())).toBe(30);
    expect(await t.kv.keys(`env/${ids[0]}/`)).toEqual([]);
  }, 60_000);

  it("rejects malformed JSON with a clean 400 and no internal error text", async () => {
    const t = setup();
    const r = await handle(
      new Request("https://nopaydf.test/api/envelopes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad json",
      }),
      t.env,
    );
    expect(r.status).toBe(400);
    const msg = ((await r.json()) as { error?: string }).error ?? "";
    expect(msg).toBe("Invalid agreement.");
    expect(msg).not.toMatch(/JSON|position|Server error/i);
  });
});
