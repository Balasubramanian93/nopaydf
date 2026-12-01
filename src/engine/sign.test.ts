// @vitest-environment node
import { describe, expect, it, beforeAll } from "vitest";
import forge from "node-forge";
import { PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readP12, signPdf, verifyPdfSignatures, type Credential } from "./sign";

function makeP12(cn: string, password: string) {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "0a1b2c3d";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const attrs = [
    { name: "commonName", value: cn },
    { name: "organizationName", value: "NoPayDF Test" },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: "3des" });
  return Uint8Array.from(forge.asn1.toDer(p12).getBytes(), (c) => c.charCodeAt(0));
}

async function samplePdf(objectStreams: boolean) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([612, 792]).drawText("Contract to be signed", { x: 50, y: 700, size: 18, font: f });
  d.addPage([612, 792]).drawText("Page two", { x: 50, y: 700, size: 18, font: f });
  return d.save({ useObjectStreams: objectStreams });
}

const out = process.env["SIGN_OUT"];
let cred: Credential;

describe("PAdES signing", () => {
  beforeAll(() => {
    cred = readP12(makeP12("Alice Example", "secret"), "secret");
  }, 60_000);

  it("rejects a wrong password", () => {
    const p12 = makeP12("Bob", "right");
    expect(() => readP12(p12, "wrong")).toThrow(/password/i);
  }, 60_000);

  for (const objectStreams of [false, true]) {
    it(`signs and verifies (${objectStreams ? "xref stream" : "xref table"})`, async () => {
      const input = await samplePdf(objectStreams);
      const signed = await signPdf(input, cred, {
        visible: true,
        page: "last",
        position: "bottom-right",
        reason: "Approval",
        location: "Chennai",
      });
      // Original bytes are untouched (incremental update).
      expect(Buffer.from(signed.subarray(0, input.length)).equals(Buffer.from(input))).toBe(true);
      const [check] = await verifyPdfSignatures(signed);
      expect(check).toMatchObject({
        signer: "Alice Example",
        intact: true,
        signatureValid: true,
        coversWholeFile: true,
        subFilter: "ETSI.CAdES.detached",
        reason: "Approval",
      });
      // pdf.js (strict about the xref chain) must open it too.
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const js = await pdfjs.getDocument({ data: signed.slice(), verbosity: 0 }).promise;
      expect(js.numPages).toBe(2);
      const fields = await js.getFieldObjects();
      expect(Object.keys(fields ?? {})).toContain("Signature1");
      // Still a loadable PDF with the signature field.
      const back = await PDFDocument.load(signed);
      expect(back.getPageCount()).toBe(2);
      expect(
        back
          .getForm()
          .getFields()
          .map((x) => x.getName()),
      ).toContain("Signature1");
      if (out)
        writeFileSync(join(out, `signed-${objectStreams ? "xrefstream" : "table"}.pdf`), signed);
    }, 60_000);
  }

  it("keeps the first signature valid when signing again", async () => {
    const once = await signPdf(await samplePdf(false), cred, {
      visible: true,
      page: "first",
      position: "top-left",
    });
    const twice = await signPdf(once, cred, {
      visible: false,
      page: "first",
      position: "top-left",
    });
    const checks = await verifyPdfSignatures(twice);
    expect(checks).toHaveLength(2);
    expect(checks.every((c) => c.intact && c.signatureValid)).toBe(true);
    expect(checks[0]!.coversWholeFile).toBe(false);
    expect(checks[1]!.coversWholeFile).toBe(true);
    const back = await PDFDocument.load(twice);
    expect(
      back
        .getForm()
        .getFields()
        .map((x) => x.getName()),
    ).toEqual(["Signature1", "Signature2"]);
    if (out) writeFileSync(join(out, "signed-twice.pdf"), twice);
  }, 60_000);

  it("creates certification (DocMDP) signatures", async () => {
    const signed = await signPdf(await samplePdf(true), cred, {
      visible: false,
      page: "first",
      position: "top-left",
      certify: 2,
    });
    const [check] = await verifyPdfSignatures(signed);
    expect(check).toMatchObject({ intact: true, signatureValid: true, coversWholeFile: true });
    const back = await PDFDocument.load(signed);
    const perms = back.catalog.lookup(PDFName.of("Perms"), PDFDict);
    const sig = back.context.lookup(perms.get(PDFName.of("DocMDP")), PDFDict);
    const ref = sig.lookup(PDFName.of("Reference"), PDFArray).lookup(0, PDFDict);
    expect(ref.get(PDFName.of("TransformMethod"))?.toString()).toBe("/DocMDP");
    expect(
      ref.lookup(PDFName.of("TransformParams"), PDFDict).get(PDFName.of("P"))?.toString(),
    ).toBe("2");
    // Certification must come first.
    await expect(
      signPdf(signed, cred, { visible: false, page: "first", position: "top-left", certify: 2 }),
    ).rejects.toThrow(/first signature/);
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    expect((await pdfjs.getDocument({ data: signed.slice(), verbosity: 0 }).promise).numPages).toBe(
      2,
    );
    if (out) writeFileSync(join(out, "certified.pdf"), signed);
  }, 60_000);

  it("detects tampering", async () => {
    const signed = await signPdf(await samplePdf(false), cred, {
      visible: false,
      page: "first",
      position: "top-left",
    });
    const text = new TextDecoder("latin1").decode(signed);
    const i = text.indexOf("Contract to be signed");
    const bad = signed.slice();
    if (i > 0) bad[i] = "X".charCodeAt(0);
    else bad[200] = bad[200]! ^ 1; // content stream is compressed: flip a byte inside it
    const [check] = await verifyPdfSignatures(bad);
    expect(check!.intact).toBe(false);
  }, 60_000);
});
