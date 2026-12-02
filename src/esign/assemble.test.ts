// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { credentialFromPem, localSigner, verifyPdfSignatures } from "@/engine/sign";
import { generateSeal } from "../../netlify/lib/esign";
import { buildFinal, stampEarlier, validateSignatureFrames } from "./assemble";
import type { AgreementView, Field, Payload, Submission } from "./types";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=";
const types = [
  "signature",
  "signature",
  "signature_block",
  "signature_block",
  "initials",
  "initials",
  "stamp",
  "stamp",
] as const;
const fields: Field[] = types.map((type, page) => ({
  id: `field-${page}`,
  name: `Field ${page}`,
  type,
  page,
  recipient: 0,
  x0: 20,
  y0: 100,
  x1: 180,
  y1: 180,
  required: page % 2 === 0,
}));
const payload: Payload = {
  version: 2,
  agreementName: "Test",
  message: "",
  files: [],
  sender: { name: "Sender", email: "sender@example.test" },
  recipients: [
    {
      name: "Signer",
      email: "signer@example.test",
      order: 1,
      role: "signer",
      color: "#000",
      auth: "email",
      cc: [],
    },
  ],
  cc: [],
  fields,
  settings: { deadline: "", reminder: "none", attachPdf: false },
};
const view: AgreementView = {
  id: "test",
  status: "out_for_signature",
  createdAt: "2026-12-01T10:00:00Z",
  expiresAt: "2026-12-31T10:00:00Z",
  docHash: "",
  blobs: [],
  you: { role: "owner" },
  authRequired: null,
  settings: { attachPdf: false },
  recipients: [
    {
      index: 0,
      order: 1,
      role: "signer",
      status: "completed",
      completedAt: "2026-12-01T10:00:00Z",
      delegations: 0,
      alternates: 0,
      auth: "email",
      autoReminders: false,
    },
  ],
  reminders: [],
  events: [],
};
const submission: Submission = {
  version: 2,
  name: "Signer",
  signature: png,
  initials: png,
  stamp: png,
  appliedFields: ["field-0", "field-2", "field-4", "field-6"],
  values: {},
  images: {},
  attachments: {},
  at: "2026-12-01T10:00:00Z",
  userAgent: "test",
};

async function blankPdf() {
  const doc = await PDFDocument.create();
  for (const _ of fields) doc.addPage([200, 200]);
  return doc.save();
}

async function imageCounts(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const counts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const ops = await (await doc.getPage(i)).getOperatorList();
    counts.push(ops.fnArray.filter((op) => op === OPS.paintImageXObject).length);
  }
  await doc.destroy();
  return counts;
}

async function pageText(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const lines: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const text = await (await doc.getPage(i)).getTextContent();
    lines.push(text.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  await doc.destroy();
  return lines;
}

describe("signature field stamping", () => {
  it("draws only explicitly applied fields in both earlier views and final assembly", async () => {
    const original = await blankPdf();
    const earlier = await stampEarlier(original, payload, [submission], view);
    const seal = generateSeal();
    const final = await buildFinal(
      original,
      payload,
      [submission],
      view,
      { details: {}, recipients: payload.recipients },
      localSigner(credentialFromPem(seal.keyPem, seal.certPem)),
    );
    const expected = [1, 0, 1, 0, 1, 0, 1, 0];
    expect(await imageCounts(earlier)).toEqual(expected);
    expect((await imageCounts(final)).slice(0, fields.length)).toEqual(expected);
    expect((await verifyPdfSignatures(final))[0]).toMatchObject({
      intact: true,
      signatureValid: true,
      coversWholeFile: true,
    });
  }, 30_000);

  it("preserves the original behavior for submissions created before field tracking", async () => {
    const { appliedFields: _appliedFields, ...legacy } = submission;
    const earlier = await stampEarlier(await blankPdf(), payload, [legacy], view);
    expect(await imageCounts(earlier)).toEqual(Array(8).fill(1));
  });

  it("does not stamp any signatures when all applications were cleared", async () => {
    const earlier = await stampEarlier(
      await blankPdf(),
      payload,
      [{ ...submission, appliedFields: [] }],
      view,
    );
    expect(await imageCounts(earlier)).toEqual(Array(8).fill(0));
  });

  it("reports an explicitly applied field without its signature image", async () => {
    const { signature: _signature, ...withoutSignature } = submission;
    await expect(stampEarlier(await blankPdf(), payload, [withoutSignature], view)).rejects.toThrow(
      'The applied field "Field 0" has no signature image.',
    );
  });
});

describe("optional signature frames", () => {
  const framedField: Field = {
    ...fields[0]!,
    x0: 20,
    y0: 30,
    x1: 260,
    y1: 130,
  };
  const framedPayload: Payload = {
    ...payload,
    fields: [framedField],
    settings: { ...payload.settings, signatureFrame: true },
  };
  const framedSubmission: Submission = {
    ...submission,
    appliedFields: [framedField.id],
    signatureFrame: {
      email: "provided@example.test",
      reference: "52f28b03-8589-4bf1-a7a8-19b37cd52100",
    },
  };
  async function framePdf(rotation = 0) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([320, 320]);
    if (rotation) {
      const { degrees } = await import("pdf-lib");
      page.setRotation(degrees(rotation));
    }
    return doc.save();
  }

  it("shows identical signer details in earlier and final PDFs, and records the reference in the audit", async () => {
    const original = await framePdf();
    await validateSignatureFrames(original, framedPayload, framedSubmission, 0);
    const earlier = await stampEarlier(original, framedPayload, [framedSubmission], view);
    const seal = generateSeal();
    const final = await buildFinal(
      original,
      framedPayload,
      [framedSubmission],
      view,
      { details: {}, recipients: payload.recipients },
      localSigner(credentialFromPem(seal.keyPem, seal.certPem)),
    );
    const earlierText = (await pageText(earlier))[0]!;
    const finalText = await pageText(final);
    for (const value of [
      "Name: Signer",
      "Email (provided by signer): provided@example.test",
      "Signed: 2026-12-01 10:00:00.000 UTC",
      "Reference: 52f28b03-8589-4bf1-a7a8-19b37cd52100",
    ]) {
      expect(earlierText).toContain(value);
      expect(finalText[0]).toContain(value);
    }
    expect(finalText.slice(1).join(" ")).toContain("do not independently verify identity");
    expect(finalText.slice(1).join(" ")).toContain(framedSubmission.signatureFrame!.reference);
    expect((await verifyPdfSignatures(final))[0]).toMatchObject({
      intact: true,
      signatureValid: true,
      coversWholeFile: true,
    });
  }, 30_000);

  it("rejects missing metadata and details that cannot fit before submission", async () => {
    const original = await framePdf();
    const { signatureFrame: _frame, ...withoutFrame } = framedSubmission;
    await expect(validateSignatureFrames(original, framedPayload, withoutFrame, 0)).rejects.toThrow(
      "missing signer details",
    );
    await expect(
      validateSignatureFrames(
        original,
        framedPayload,
        { ...framedSubmission, name: "W".repeat(1000) },
        0,
      ),
    ).rejects.toThrow("do not fit");
    await expect(
      validateSignatureFrames(original, framedPayload, { ...framedSubmission, name: "中文" }, 0),
    ).rejects.toThrow("unsupported characters");
    await expect(
      validateSignatureFrames(
        original,
        { ...framedPayload, fields: [{ ...framedField, x1: 100 }] },
        framedSubmission,
        0,
      ),
    ).rejects.toThrow("too small");
  });

  it("supports rotated pages and keeps the frame inside the field", async () => {
    const original = await framePdf(90);
    const rotatedPayload = {
      ...framedPayload,
      fields: [{ ...framedField, x1: 120, y1: 270 }],
    };
    await validateSignatureFrames(original, rotatedPayload, framedSubmission, 0);
    const earlier = await stampEarlier(original, rotatedPayload, [framedSubmission], view);
    expect((await pageText(earlier))[0]).toContain("Name: Signer");
  });
});
