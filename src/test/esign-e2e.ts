// End-to-end e-sign scenario against the dev API. Dev-only (nothing imports it).
// In the dev server's page console:
//   const m = await import("/src/test/esign-e2e.ts"); await m.run()
import { fixtures } from "./browser-smoke";
import type { Field, Submission } from "@/esign/types";

type Mail = { to: string; subject: string; html: string; attachments?: { filename: string }[] };
const mails = async () => (await (await fetch("/api/__dev/mails")).json()) as Mail[];
const hrefs = (m: Mail) =>
  [...m.html.matchAll(/href="([^"]+)"/g)].map((x) => x[1]!.replace(/&amp;/g, "&"));
const tokenOf = (link: string) => new URLSearchParams(link.split("#")[1]).get("t")!;
const keyOf = (link: string) => new URLSearchParams(link.split("#")[1]).get("k")!;

const PNG = (() => {
  const c = document.createElement("canvas");
  c.width = 240;
  c.height = 80;
  const x = c.getContext("2d")!;
  x.font = "48px serif";
  x.fillStyle = "#1d3b8f";
  x.fillText("Signed", 10, 58);
  return c.toDataURL("image/png");
})();

function sub(name: string, extra: Partial<Submission> = {}): Submission {
  return {
    version: 2,
    name,
    values: {},
    images: {},
    attachments: {},
    at: new Date().toISOString(),
    userAgent: "e2e",
    ...extra,
  };
}

export async function run() {
  const log: string[] = [];
  try {
    const result = await scenario(log);
    await frameScenario(log);
    return result;
  } catch (e) {
    throw new Error(`${(e as Error).message}\n--- progress ---\n${log.join("\n")}`);
  }
}

async function frameScenario(log: string[]) {
  const check = (ok: unknown, what: string) => {
    log.push(`${ok ? "✓" : "✗"} ${what}`);
    if (!ok) throw new Error(what);
  };
  const flow = await import("@/esign/flow");
  const { validateSignatureFrames } = await import("@/esign/assemble");
  const pdf = new Uint8Array(await (await fixtures()).text.arrayBuffer());
  const fields: Field[] = [0, 1].map((recipient) => ({
    id: `framed-${recipient}`,
    name: `Signature ${recipient + 1}`,
    recipient,
    page: recipient,
    type: "signature",
    x0: 50,
    y0: 500,
    x1: 290,
    y1: 600,
    required: true,
  }));
  const sent = await flow.sendAgreement({
    pdf,
    files: [{ name: "test.pdf", pages: 3 }],
    agreementName: "Frame test",
    message: "",
    sender: { name: "Sender", email: "sender@example.test" },
    recipients: ["Alice", "Bob"].map((name, i) => ({
      name,
      email: `${name.toLowerCase()}@example.test`,
      role: "signer",
      order: i + 1,
      auth: "email",
      cc: [],
    })),
    cc: [],
    fields,
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
    reminder: "none",
    attachPdf: false,
    signatureFrame: true,
  });
  const k = keyOf(sent.links[0]!);
  const alice = await flow.openAgreement(sent.id, k, tokenOf(sent.links[0]!));
  check(alice.payload?.settings.signatureFrame, "frame setting is encrypted with the agreement");
  const aliceSub = sub("Alice", {
    signature: PNG,
    appliedFields: [fields[0]!.id],
    signatureFrame: { email: "alice@example.test", reference: crypto.randomUUID() },
  });
  await validateSignatureFrames(pdf, alice.payload!, aliceSub, 0);
  await flow.advance(alice.api, k, alice.payload!, await flow.submit(alice.api, k, 0, aliceSub));
  const bob = await flow.openAgreement(sent.id, k, tokenOf(sent.links[1]!));
  const earlier = await flow.documentForSigner(
    await flow.loadDocument(bob.api, k),
    bob.api,
    k,
    bob.payload!,
    bob.view,
  );
  const { getPdfjs, PDFJS_ASSETS } = await import("@/engine/render");
  const js = await getPdfjs();
  const text = async (bytes: Uint8Array) => {
    const doc = await js.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    }
    await doc.destroy();
    return pages;
  };
  const earlierText = (await text(earlier.bytes))[0]!;
  for (const value of ["Name: Alice", "alice@example.test", aliceSub.signatureFrame!.reference])
    check(earlierText.includes(value), `later signer sees frame ${value}`);
  const bobSub = sub("Bob", {
    signature: PNG,
    appliedFields: [fields[1]!.id],
    signatureFrame: { email: "bob@example.test", reference: crypto.randomUUID() },
  });
  await validateSignatureFrames(earlier.bytes, bob.payload!, bobSub, 1);
  await flow.advance(bob.api, k, bob.payload!, await flow.submit(bob.api, k, 1, bobSub));
  const final = await flow.loadFinal(bob.api, k);
  const pages = await text(final);
  check(pages[0]!.includes(aliceSub.signatureFrame!.reference), "final retains Alice's frame");
  check(pages[1]!.includes(bobSub.signatureFrame!.reference), "final contains Bob's frame");
  check(
    pages.slice(3).join(" ").includes("do not independently verify identity"),
    "audit explains frame references do not verify identity",
  );
  const { verifyPdfSignatures } = await import("@/engine/sign");
  const [seal] = await verifyPdfSignatures(final);
  check(seal?.intact && seal.signatureValid && seal.coversWholeFile, "framed PDF seal is intact");
}

async function scenario(log: string[]) {
  const check = (ok: unknown, what: string) => {
    log.push(`${ok ? "✓" : "✗"} ${what}`);
    if (!ok) throw new Error(what);
  };
  const flow = await import("@/esign/flow");
  const before = (await mails()).length;
  const fx = await fixtures();
  const pdf = new Uint8Array(await fx.text.arrayBuffer());
  const box = (page: number, x: number, y: number, w = 150, h = 20) => ({
    page,
    x0: x,
    y0: y,
    x1: x + w,
    y1: y + h,
  });
  let n = 0;
  const f = (
    recipient: number,
    type: Field["type"],
    at: ReturnType<typeof box>,
    more: Partial<Field> = {},
  ): Field => ({
    id: `f${++n}`,
    name: `${type} ${n}`,
    recipient,
    type,
    required: true,
    ...at,
    ...more,
  });
  const fields: Field[] = [
    f(0, "signature", box(0, 50, 500, 170, 42)),
    f(0, "date_signed", box(0, 240, 500, 110)),
    f(0, "text", box(0, 50, 470, 200), { validation: "email" }),
    f(0, "checkbox", box(0, 50, 440, 14, 14), { required: false }),
    f(0, "radio", box(0, 80, 440, 14, 14), { group: "plan", value: "Basic" }),
    f(0, "radio", box(0, 100, 440, 14, 14), { group: "plan", value: "Pro" }),
    f(0, "dropdown", box(0, 130, 440, 120), { options: ["Monthly", "Yearly"] }),
    f(0, "company", box(0, 270, 440, 140)),
    f(0, "title", box(0, 420, 440, 140)),
    f(0, "participation_stamp", box(0, 360, 360, 200, 70), { required: false }),
    f(2, "number", box(1, 50, 600, 100)),
    f(2, "date", box(1, 170, 600, 110), { validation: "date" }),
    f(2, "image", box(1, 50, 450, 140, 100), { required: false }),
    f(2, "attachment", box(1, 220, 450, 160, 24)),
    f(2, "stamp", box(1, 400, 450, 100, 100)),
    f(3, "signature_block", box(2, 50, 500, 200, 64)),
    f(-1, "link", box(2, 50, 400, 200), {
      url: "https://example.org/terms",
      displayText: "Read the terms",
      required: false,
    }),
    f(-1, "transaction_number", box(2, 50, 370, 260, 16), { required: false }),
  ];
  fields.push(f(0, "signature", box(0, 50, 400, 170, 42), { required: false }));
  const sent = await flow.sendAgreement({
    pdf,
    files: [{ name: "contract.pdf", pages: 3 }],
    agreementName: "Master Services Agreement",
    message: "Please review and complete.",
    sender: { name: "Bala Sender", email: "bala@example.com" },
    recipients: [
      {
        name: "Alice Client",
        email: "alice@example.com",
        role: "signer",
        order: 1,
        auth: "password",
        password: "abcd1234",
        privateMessage: "Alice, see clause 4.",
        cc: ["alice.boss@example.com"],
      },
      {
        name: "Bob Approver",
        email: "bob@example.com",
        role: "approver",
        order: 2,
        auth: "email",
        cc: [],
      },
      {
        name: "Carol Filler",
        email: "carol@example.com",
        role: "form_filler",
        order: 2,
        auth: "email",
        cc: [],
      },
      {
        name: "Dan Delegator",
        email: "dan@example.com",
        role: "delegator",
        order: 3,
        auth: "email",
        cc: [],
        delegateRole: "signer",
      },
      {
        name: "Frank Certified",
        email: "frank@example.com",
        role: "certified_recipient",
        order: 4,
        auth: "email",
        cc: [],
      },
    ],
    cc: ["legal@example.com"],
    fields,
    deadline: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    reminder: "every_2_days",
    attachPdf: true,
  });
  const k = keyOf(sent.links[0]!);
  let m = (await mails()).slice(before);
  check(
    m.length === 3 &&
      m[0]!.to === "alice@example.com" &&
      m[0]!.subject === "Please sign Master Services Agreement",
    "invite to Alice only (step 1) + CC notices",
  );
  check(
    m.some((x) => x.to === "legal@example.com") && m.some((x) => x.to === "alice.boss@example.com"),
    "global and per-recipient CCs notified on send",
  );
  check(m[0]!.html.includes("Alice, see clause 4."), "private message in Alice's invitation");

  // Automatic reminder after two days.
  await fetch(
    `/api/__dev/run-reminders?at=${new Date(Date.now() + 2 * 86_400_000 + 60_000).toISOString()}`,
  );
  m = (await mails()).slice(before);
  const mine = m.filter(
    (x) => x.subject.startsWith("Reminder:") && x.html.includes(`/sign/${sent.id}`),
  );
  check(
    mine.length === 1 && mine[0]!.to === "alice@example.com",
    "automatic reminder to the active recipient only",
  );
  check(mine[0]!.html.includes("/reminders/stop?"), "reminder email has a stop link");

  // Alice: password gate.
  let o = await flow.openAgreement(sent.id, k, tokenOf(sent.links[0]!));
  check(o.view.authRequired === "password" && !o.payload, "Alice must authenticate first");
  check(!(await flow.verify(o.api, "password", "wrong")).ok, "wrong password rejected");
  const v = await flow.verify(o.api, "password", "abcd1234");
  check(v.ok, "correct password accepted");
  o = await flow.openAgreement(sent.id, k, tokenOf(sent.links[0]!), o.api.session);
  check(
    o.payload?.recipients[0]?.privateMessage === "Alice, see clause 4.",
    "Alice can read the agreement after verifying",
  );
  let next = await flow.submit(
    o.api,
    k,
    0,
    sub("Alice Client", {
      signature: PNG,
      signatureMethod: "drawn",
      appliedFields: [fields[0]!.id],
      company: "Acme Ltd",
      title: "CEO",
      values: { f3: "alice@acme.test", f4: "true", plan: "Pro", f7: "Yearly" },
    }),
  );
  await flow.advance(o.api, k, o.payload!, next);
  m = (await mails()).slice(before);
  check(
    m.filter((x) => x.to === "bob@example.com" || x.to === "carol@example.com").length === 2,
    "Bob and Carol (parallel group) invited together",
  );

  // Later participants see earlier steps' fields (read-only, drawn onto the page).
  const { getPdfjs } = await import("@/engine/render");
  const js = await getPdfjs();
  const pdfText = async (bytes: Uint8Array) => {
    const d = await js.getDocument({ data: bytes.slice() }).promise;
    const out: string[] = [];
    for (let i = 1; i <= d.numPages; i++)
      out.push(
        ((await (await d.getPage(i)).getTextContent()).items as { str: string }[])
          .map((t) => t.str)
          .join(" "),
      );
    const att = await d.getAttachments();
    await d.destroy();
    return { text: out.join(" | "), attachments: Object.keys(att ?? {}).length };
  };
  const firstPageImages = async (bytes: Uint8Array) => {
    const d = await js.getDocument({ data: bytes.slice() }).promise;
    const ops = await (await d.getPage(1)).getOperatorList();
    const count = ops.fnArray.filter(
      (op) => op === js.OPS.paintImageXObject || op === js.OPS.paintInlineImageXObject,
    ).length;
    await d.destroy();
    return count;
  };
  const originalImages = await firstPageImages(pdf);
  const subStatus = async (link: string, i: number) =>
    (
      await fetch(`/api/envelopes/${sent.id}/blobs/sub-${i}`, {
        headers: { "x-token": tokenOf(link) },
      })
    ).status;
  check(
    (await subStatus(sent.links[3]!, 0)) === 403,
    "a waiting step can't read earlier submissions",
  );
  const later = async (i: number) => {
    const op = await flow.openAgreement(sent.id, k, tokenOf(sent.links[i]!));
    const original = await flow.loadDocument(op.api, k);
    const seen = await flow.documentForSigner(original, op.api, k, op.payload!, op.view);
    return { op, seen, ...(await pdfText(seen.bytes)) };
  };
  const bob = await later(1);
  check(
    bob.seen.subs[0]?.values["f3"] === "alice@acme.test" && !bob.seen.subs.slice(1).some(Boolean),
    "Bob (step 2) gets Alice's entries only",
  );
  for (const s of ["alice@acme.test", "Yearly", "Acme Ltd", "CEO", "Alice Client ("])
    check(bob.text.includes(s), `Bob sees Alice's ${s}`);
  check(
    (await firstPageImages(bob.seen.bytes)) === originalImages + 1,
    "Bob sees Alice's applied signature but not her unselected optional signature",
  );
  check(
    !bob.text.includes("Transaction ID") && !bob.text.includes("Read the terms"),
    "site fields are not drawn twice for Bob",
  );

  // Bob approves, Carol fills.
  for (const [i, s] of [
    [1, sub("Bob Approver")],
    [
      2,
      sub("Carol Filler", {
        values: { f11: "42", f12: "12/31/2026" },
        images: { f13: PNG },
        stamp: PNG,
        attachments: {
          f14: {
            name: "id-proof.txt",
            type: "text/plain",
            data: `data:text/plain;base64,${btoa("proof")}`,
          },
        },
      }),
    ],
  ] as const) {
    const op = i === 1 ? bob.op : await flow.openAgreement(sent.id, k, tokenOf(sent.links[i]!));
    if (i === 2) {
      // Bob (same parallel group) has finished, but Carol only sees step 1.
      check(
        (await subStatus(sent.links[2]!, 1)) === 403,
        "Carol can't read Bob's entries (same step)",
      );
      const carol = await flow.loadEarlierSubmissions(op.api, k, op.payload!, op.view);
      check(!!carol[0] && !carol[1], "Carol gets Alice's entries, not Bob's");
    }
    next = await flow.submit(op.api, k, i, s);
    await flow.advance(op.api, k, op.payload!, next);
  }
  m = (await mails()).slice(before);
  check(
    m.some((x) => x.to === "dan@example.com"),
    "Dan (step 3) invited after the group finished",
  );

  // Dan delegates to Erin, who signs.
  const od = await flow.openAgreement(sent.id, k, tokenOf(sent.links[3]!));
  await flow.delegate(od.api, k, od.payload!, 3, {
    name: "Erin Delegate",
    email: "erin@example.com",
    message: "Over to you",
  });
  m = (await mails()).slice(before);
  const erinMail = m.find((x) => x.to === "erin@example.com");
  check(erinMail, "Erin emailed after delegation");
  const erinLink = hrefs(erinMail!).find((h) => h.includes("/sign/"))!;
  const oe = await flow.openAgreement(sent.id, k, tokenOf(erinLink));
  check(
    oe.payload?.recipients[3]?.name === "Erin Delegate" &&
      oe.payload.recipients[3].role === "signer",
    "Erin takes Dan's place as Signer",
  );
  const erin = await flow.documentForSigner(
    await flow.loadDocument(oe.api, k),
    oe.api,
    k,
    oe.payload!,
    oe.view,
  );
  const erinSees = await pdfText(erin.bytes);
  check(
    !!erin.subs[0] && !!erin.subs[1] && !!erin.subs[2] && !erin.subs[3] && !erin.subs[4],
    "Erin (step 3) gets steps 1 and 2",
  );
  for (const s of ["alice@acme.test", "42", "12/31/2026", "Attachment: id-proof.txt"])
    check(erinSees.text.includes(s), `Erin sees ${s}`);
  check(erinSees.attachments === 0, "earlier attachments are not re-embedded in the view");
  check(
    (await fetch(`/api/envelopes/${sent.id}`, { headers: { "x-token": tokenOf(sent.links[3]!) } }))
      .status === 403,
    "Dan's old link no longer works",
  );
  next = await flow.submit(
    oe.api,
    k,
    3,
    sub("Erin Delegate", { signature: PNG, signatureMethod: "typed" }),
  );
  await flow.advance(oe.api, k, oe.payload!, next);

  // Frank acknowledges -> agreement completes.
  const ofr = await flow.openAgreement(sent.id, k, tokenOf(sent.links[4]!));
  next = await flow.submit(ofr.api, k, 4, sub("Frank Certified"));
  const done = await flow.advance(ofr.api, k, ofr.payload!, next);
  check(done.status === "completed", "agreement completed");
  m = (await mails()).slice(before);
  const completedMails = m.filter((x) => /Signed and Filed/.test(x.subject));
  check(
    completedMails.length === 8,
    `completion emails to 5 participants + sender + 2 CCs (got ${completedMails.length})`,
  );
  check(
    completedMails.every((x) => x.attachments?.[0]?.filename?.endsWith("signed.pdf")),
    "signed PDF attached (opt-in)",
  );
  check(
    completedMails.some(
      (x) =>
        x.subject.startsWith("Master Services Agreement between Bala Sender, Alice Client,") &&
        x.subject.endsWith(" and Frank Certified is Signed and Filed!"),
    ),
    "completion subject names the parties",
  );

  // The final document.
  const final = await flow.loadFinal(ofr.api, k);
  check(
    (await firstPageImages(final)) === originalImages + 1,
    "final PDF includes only Alice's applied signature",
  );
  const { verifyPdfSignatures } = await import("@/engine/sign");
  const [seal] = await verifyPdfSignatures(final);
  check(
    seal?.intact && seal.signatureValid && seal.coversWholeFile,
    "final PDF certified and intact",
  );
  const { PDFDocument, PDFName, PDFDict } = await import("pdf-lib");
  const back = await PDFDocument.load(final);
  check(
    back.catalog.lookup(PDFName.of("Perms"), PDFDict).has(PDFName.of("DocMDP")),
    "DocMDP certification present",
  );
  const d = await js.getDocument({ data: final.slice() }).promise;
  const texts: string[] = [];
  for (let i = 1; i <= d.numPages; i++)
    texts.push(
      ((await (await d.getPage(i)).getTextContent()).items as { str: string }[])
        .map((t) => t.str)
        .join(" "),
    );
  const all = texts.join(" | ");
  for (const s of [
    "alice@acme.test",
    "Yearly",
    "Acme Ltd",
    "CEO",
    "42",
    "12/31/2026",
    "Attachment: id-proof.txt",
    "Read the terms",
    `Transaction ID: ${sent.id}`,
    "Alice Client (",
    "Email: erin@example.com",
  ])
    check(all.includes(s), `stamped: ${s}`);
  const audit = texts.slice(-2).join(" ");
  for (const s of [
    "Final audit report",
    `Transaction ID: ${sent.id}`,
    "Document created by Bala Sender",
    "verified identity with Password authentication",
    "Document e-signed by Alice Client",
    "Document approved by Bob Approver",
    "Form filled by Carol Filler",
    "Dan Delegator delegated their authority to Erin Delegate",
    "Document e-signed by Erin Delegate",
    "Document acknowledged by Frank Certified",
    "Reminder sent to Alice Client",
    "Agreement completed.",
    "Signature type: drawn",
  ])
    check(audit.includes(s), `audit: ${s}`);
  const att = await d.getAttachments();
  check(
    att && Object.values(att).some((a) => (a as { filename: string }).filename === "id-proof.txt"),
    "attachment embedded in the PDF",
  );
  const annots = await (await d.getPage(3)).getAnnotations();
  check(
    annots.some((a) => (a as { url?: string }).url === "https://example.org/terms"),
    "link field is a real link",
  );
  await d.destroy();
  return { ok: true, log, id: sent.id, manageLink: sent.manageLink, final };
}
