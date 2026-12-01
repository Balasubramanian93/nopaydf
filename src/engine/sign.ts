// Certificate-based PDF signatures (PAdES baseline B-B), entirely in the browser.
//
//  - The signer's key and certificate come from a PKCS#12 (.p12/.pfx) file that
//    is parsed in memory and never leaves the tab.
//  - The signature is written as an *incremental update*, so the original bytes
//    (and any earlier signatures) are preserved exactly.
//  - The CMS is CAdES-detached: contentType, messageDigest and
//    signing-certificate-v2 signed attributes; the signing time is the /M entry.
//
// Validation helpers at the bottom check integrity and the cryptographic
// signature. Trust (chain to a root CA, revocation) needs network access to
// CRL/OCSP services, which NoPayDF deliberately does not have, so it is reported
// as "not checked".
import forge from "node-forge";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRef,
  PDFString,
  StandardFonts,
  beginText,
  endText,
  moveText,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingRgbColor,
  setFontAndSize,
  setLineWidth,
  setStrokingRgbColor,
  showText,
  stroke,
} from "pdf-lib";

const asn1 = forge.asn1;
const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsaEncryption: "1.2.840.113549.1.1.1",
};
const SIG_BYTES = 16384; // room for the CMS (certificate chain included)
const BR_PLACEHOLDER = 9_999_999_999;

export interface Credential {
  key: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
  chain: forge.pki.Certificate[];
  name: string;
  validFrom: Date;
  validTo: Date;
}

export const bytesToBinary = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const binaryToBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function commonName(c: forge.pki.Certificate) {
  const f = (k: string) => c.subject.getField(k)?.value as string | undefined;
  return f("CN") ?? f("O") ?? f("E") ?? "Unknown signer";
}

/** Read the private key and certificate chain from a .p12/.pfx file. */
export function readP12(bytes: Uint8Array, password: string): Credential {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(bytesToBinary(bytes)), false, password);
  } catch (e) {
    const m = String((e as Error).message);
    if (/mac|password|decrypt/i.test(m)) throw new Error("Wrong certificate password.");
    if (/OID|unsupported|algorithm/i.test(m))
      throw new Error(
        "This certificate uses a key type NoPayDF can't read yet (only RSA keys are supported).",
      );
    throw new Error("That doesn't look like a valid .p12 / .pfx certificate file.");
  }
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids["pkcs8ShroudedKeyBag"]! })[
      forge.pki.oids["pkcs8ShroudedKeyBag"]!
    ] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids["keyBag"]! })[forge.pki.oids["keyBag"]!] ?? []),
  ];
  const key = keyBags.find((b) => b.key)?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!key)
    throw new Error("No private key found in the certificate file (only RSA keys are supported).");
  const certs = (
    p12.getBags({ bagType: forge.pki.oids["certBag"]! })[forge.pki.oids["certBag"]!] ?? []
  )
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => !!c);
  // The signing certificate is the one whose public key matches the private key.
  const cert = certs.find((c) => {
    const pub = c.publicKey as forge.pki.rsa.PublicKey;
    return pub.n && pub.n.equals(key.n);
  });
  if (!cert) throw new Error("The certificate file has no certificate matching its private key.");
  const now = new Date();
  if (now < cert.validity.notBefore || now > cert.validity.notAfter)
    throw new Error(
      `This certificate is not valid today (valid ${cert.validity.notBefore.toDateString()} – ${cert.validity.notAfter.toDateString()}).`,
    );
  return {
    key,
    cert,
    chain: certs.filter((c) => c !== cert),
    name: commonName(cert),
    validFrom: cert.validity.notBefore,
    validTo: cert.validity.notAfter,
  };
}

function pdfDate(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${sign}${p(Math.floor(Math.abs(off) / 60))}'${p(Math.abs(off) % 60)}'`;
}

// ---------- CMS (CAdES-detached) ----------

const algId = (oid: string) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(oid).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, ""),
  ]);
const oidObj = (oid: string) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(oid).getBytes());
const attribute = (oid: string, value: forge.asn1.Asn1) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    oidObj(oid),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [value]),
  ]);

export function buildCms(digest: string /* binary */, cred: Credential) {
  const certDer = asn1.toDer(forge.pki.certificateToAsn1(cred.cert)).getBytes();
  const certHash = forge.md.sha256.create().update(certDer).digest().getBytes();
  const attrs = [
    attribute(OID.contentType, oidObj(OID.data)),
    attribute(
      OID.messageDigest,
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, digest),
    ),
    // SigningCertificateV2 { certs SEQUENCE OF ESSCertIDv2 { certHash } } (hashAlgorithm defaults to SHA-256)
    attribute(
      OID.signingCertificateV2,
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
        asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
          asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
            asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, certHash),
          ]),
        ]),
      ]),
    ),
  ];
  // DER SET OF: elements sorted by their encodings.
  const encoded = attrs.map((a) => asn1.toDer(a).getBytes()).sort();
  const setDer = asn1
    .toDer(
      asn1.create(
        asn1.Class.UNIVERSAL,
        asn1.Type.SET,
        true,
        encoded.map((e) => asn1.fromDer(e)),
      ),
    )
    .getBytes();
  const md = forge.md.sha256.create();
  md.update(setDer);
  const signature = cred.key.sign(md);

  const tbs = (cred.cert as unknown as { tbsCertificate: forge.asn1.Asn1 }).tbsCertificate;
  const tbsFields = tbs.value as forge.asn1.Asn1[];
  const hasVersion = tbsFields[0]!.tagClass === asn1.Class.CONTEXT_SPECIFIC;
  const serial = tbsFields[hasVersion ? 1 : 0]!;
  const issuer = tbsFields[hasVersion ? 3 : 2]!;

  const signerInfo = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(1).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [issuer, serial]),
    algId(OID.sha256),
    // [0] IMPLICIT SET OF Attribute: same content, context tag.
    asn1.create(
      asn1.Class.CONTEXT_SPECIFIC,
      0,
      true,
      encoded.map((e) => asn1.fromDer(e)),
    ),
    algId(OID.rsaEncryption),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, signature),
  ]);
  const signedData = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(1).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [algId(OID.sha256)]),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [oidObj(OID.data)]),
    asn1.create(
      asn1.Class.CONTEXT_SPECIFIC,
      0,
      true,
      [cred.cert, ...cred.chain].map((c) => forge.pki.certificateToAsn1(c)),
    ),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [signerInfo]),
  ]);
  const contentInfo = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    oidObj(OID.signedData),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [signedData]),
  ]);
  return asn1.toDer(contentInfo).getBytes();
}

// ---------- incremental update writer ----------

const latin1 = new TextDecoder("latin1");
const enc = new TextEncoder();

function lastStartXref(bytes: Uint8Array) {
  const tail = latin1.decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
  const m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail) ?? /startxref\s+(\d+)/.exec(tail);
  if (!m) throw new Error("This PDF's structure is damaged; repair it first, then sign.");
  return Number(m[1]);
}

function serialize(o: PDFObject) {
  const buf = new Uint8Array(o.sizeInBytes());
  o.copyBytesInto(buf, 0);
  return buf;
}

/** Append `refs` (new or changed objects) to the original file as an incremental update. */
function appendUpdate(original: Uint8Array, doc: PDFDocument, refs: PDFRef[]) {
  const prev = lastStartXref(original);
  const usesXrefStream = !/^\s*xref/.test(latin1.decode(original.subarray(prev, prev + 16)));
  const parts: Uint8Array[] = [original, enc.encode("\n")];
  let offset = original.length + 1;
  const offsets = new Map<number, number>();
  const sorted = [...refs].sort((a, b) => a.objectNumber - b.objectNumber);
  for (const ref of sorted) {
    const obj = doc.context.lookup(ref)!;
    const head = enc.encode(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
    const body = serialize(obj);
    const tail = enc.encode("\nendobj\n");
    offsets.set(ref.objectNumber, offset);
    parts.push(head, body, tail);
    offset += head.length + body.length + tail.length;
  }
  const size = doc.context.largestObjectNumber + 1;
  const t = doc.context.trailerInfo;
  const trailerEntries = [
    `/Size ${usesXrefStream ? size + 1 : size}`,
    `/Root ${t.Root!.toString()}`,
    t.Info ? `/Info ${t.Info.toString()}` : "",
    t.ID ? `/ID ${t.ID.toString()}` : "",
    `/Prev ${prev}`,
  ].filter(Boolean);

  // Group object numbers into contiguous subsections.
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const n of nums) {
    const g = groups.at(-1);
    if (g && n === g.at(-1)! + 1) g.push(n);
    else groups.push([n]);
  }

  if (!usesXrefStream) {
    let x = "xref\n";
    for (const g of groups) {
      x += `${g[0]} ${g.length}\n`;
      for (const n of g) x += `${String(offsets.get(n)).padStart(10, "0")} 00000 n\r\n`;
    }
    x += `trailer\n<< ${trailerEntries.join(" ")} >>\nstartxref\n${offset}\n%%EOF\n`;
    parts.push(enc.encode(x));
  } else {
    // Cross-reference stream (uncompressed), W [1 4 2].
    const xrefNum = size;
    offsets.set(xrefNum, offset);
    const all = [...nums, xrefNum];
    const idx: number[][] = [];
    for (const n of all) {
      const g = idx.at(-1);
      if (g && n === g.at(-1)! + 1) g.push(n);
      else idx.push([n]);
    }
    const rows = new Uint8Array(all.length * 7);
    all.forEach((n, i) => {
      const off = offsets.get(n)!;
      rows.set(
        [1, (off >>> 24) & 255, (off >>> 16) & 255, (off >>> 8) & 255, off & 255, 0, 0],
        i * 7,
      );
    });
    const dict = `<< /Type /XRef ${trailerEntries.join(" ")} /W [1 4 2] /Index [${idx.map((g) => `${g[0]} ${g.length}`).join(" ")}] /Length ${rows.length} >>`;
    parts.push(
      enc.encode(`${xrefNum} 0 obj\n${dict}\nstream\n`),
      rows,
      enc.encode(`\nendstream\nendobj\nstartxref\n${offset}\n%%EOF\n`),
    );
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

// ---------- signing ----------

export interface SignOptions {
  visible: boolean;
  page: "first" | "last";
  position: "bottom-right" | "bottom-left" | "top-right" | "top-left";
  reason?: string | undefined;
  location?: string;
  contact?: string;
  /** First line of the visible box (default: "Digitally signed by <name>"). */
  label?: string;
  /**
   * Make this a certification (author) signature with DocMDP permissions:
   * 1 = no changes allowed, 2 = form filling and signing, 3 = also annotations.
   * Only valid for the first signature in a document.
   */
  certify?: 1 | 2 | 3;
}

/**
 * Produces the CMS for a SHA-256 digest of the signed byte ranges. A local
 * credential signs in the browser; a remote signer (e.g. the e-sign seal)
 * only ever receives the digest, never the document.
 */
export interface Signer {
  name: string;
  sign(digest: Uint8Array): Promise<string /* DER, binary string */>;
}
export const localSigner = (cred: Credential): Signer => ({
  name: cred.name,
  sign: async (digest) => buildCms(bytesToBinary(digest), cred),
});

/** Credential from PEM strings (server-side seal). */
export function credentialFromPem(
  keyPem: string,
  certPem: string,
  chainPem: string[] = [],
): Credential {
  const key = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.certificateFromPem(certPem);
  return {
    key,
    cert,
    chain: chainPem.map((p) => forge.pki.certificateFromPem(p)),
    name: commonName(cert),
    validFrom: cert.validity.notBefore,
    validTo: cert.validity.notAfter,
  };
}

export async function signPdf(
  input: Uint8Array,
  credOrSigner: Credential | Signer,
  o: SignOptions,
) {
  const signer: Signer = "sign" in credOrSigner ? credOrSigner : localSigner(credOrSigner);
  const cred = { name: signer.name };
  const doc = await PDFDocument.load(input, { updateMetadata: false });
  if (doc.isEncrypted) throw new Error("Unlock this PDF before signing it.");
  const ctx = doc.context;
  // pdf-lib doesn't count object numbers used by the original file's xref and
  // object streams; new objects must not reuse them, or they'd shadow those
  // streams for readers that follow the /Prev chain. Every trailer's /Size bounds them.
  for (const m of latin1.decode(input).matchAll(/\/Size\s+(\d+)/g))
    ctx.largestObjectNumber = Math.max(ctx.largestObjectNumber, Number(m[1]) - 1);
  const firstNewObject = ctx.largestObjectNumber + 1;
  const changed = new Set<PDFRef>();
  const now = new Date();

  // Signature dictionary with placeholders patched after the file is written.
  const sig = ctx.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: [0, BR_PLACEHOLDER, BR_PLACEHOLDER, BR_PLACEHOLDER],
    Contents: PDFHexString.of("0".repeat(SIG_BYTES * 2)),
    M: PDFString.of(pdfDate(now)),
    Name: PDFHexString.fromText(cred.name),
    ...(o.reason ? { Reason: PDFHexString.fromText(o.reason) } : {}),
    ...(o.location ? { Location: PDFHexString.fromText(o.location) } : {}),
    ...(o.contact ? { ContactInfo: PDFHexString.fromText(o.contact) } : {}),
    ...(o.certify
      ? {
          Reference: [
            {
              Type: "SigRef",
              TransformMethod: "DocMDP",
              TransformParams: { Type: "TransformParams", P: o.certify, V: "1.2" },
              DigestMethod: "SHA256",
            },
          ],
        }
      : {}),
  });
  const sigRef = ctx.register(sig);
  if (o.certify) {
    if (latin1.decode(input).includes("/ByteRange"))
      throw new Error("A certification signature must be the first signature in the document.");
    doc.catalog.set(PDFName.of("Perms"), ctx.obj({ DocMDP: sigRef }));
    changed.add(ctx.trailerInfo.Root as PDFRef);
  }

  const pages = doc.getPages();
  const page = o.page === "last" ? pages.at(-1)! : pages[0]!;
  const pageRef = page.ref;

  // Visible appearance: a bordered box with the signer, date and reason.
  let rect = [0, 0, 0, 0];
  let apRef: PDFRef | undefined;
  let fontRef: PDFRef | undefined;
  if (o.visible) {
    const W = 220,
      H = 64,
      M = 28;
    const { width, height } = page.getSize();
    const crop = page.getCropBox();
    const x = o.position.endsWith("left")
      ? crop.x + M
      : crop.x + Math.min(width, crop.width) - W - M;
    const y = o.position.startsWith("top")
      ? crop.y + Math.min(height, crop.height) - H - M
      : crop.y + M;
    rect = [x, y, x + W, y + H];
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    // pdf-lib normally writes font dictionaries during save(); we write the file ourselves.
    await font.embed();
    await bold.embed();
    fontRef = font.ref;
    const fit = (s: string, f: typeof font, size: number) => {
      let t = s.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");
      if (f.widthOfTextAtSize(t, size) <= W - 12) return t;
      while (t.length > 4 && f.widthOfTextAtSize(t + "...", size) > W - 12) t = t.slice(0, -1);
      return t + "...";
    };
    const lines: { text: string; bold: boolean; size: number }[] = [
      { text: o.label ?? `Digitally signed by ${cred.name}`, bold: true, size: 9 },
      { text: `Date: ${now.toLocaleString()}`, bold: false, size: 8 },
      ...(o.reason ? [{ text: `Reason: ${o.reason}`, bold: false, size: 8 }] : []),
      ...(o.location ? [{ text: `Location: ${o.location}`, bold: false, size: 8 }] : []),
    ];
    const ops = [
      pushGraphicsState(),
      setStrokingRgbColor(0.15, 0.35, 0.75),
      setLineWidth(1),
      rectangle(0.5, 0.5, W - 1, H - 1),
      stroke(),
      setFillingRgbColor(0.1, 0.1, 0.12),
    ];
    let ty = H - 15;
    for (const l of lines) {
      const f = l.bold ? bold : font;
      ops.push(
        beginText(),
        setFontAndSize(l.bold ? "F2" : "F1", l.size),
        moveText(6, ty),
        showText(f.encodeText(fit(l.text, f, l.size))),
        endText(),
      );
      ty -= l.size + 4;
    }
    ops.push(popGraphicsState());
    const ap = ctx.formXObject(ops, {
      BBox: [0, 0, W, H],
      Resources: { Font: { F1: font.ref, F2: bold.ref } },
    });
    apRef = ctx.register(ap);
  }

  // Count existing signature fields for a unique name.
  const catalog = doc.catalog;
  let acro = catalog.lookup(PDFName.of("AcroForm"));
  const acroRaw = catalog.get(PDFName.of("AcroForm"));
  let fields = acro instanceof PDFDict ? acro.lookup(PDFName.of("Fields")) : undefined;
  const existing = fields instanceof PDFArray ? fields.size() : 0;
  const widget = ctx.obj({
    Type: "Annot",
    Subtype: "Widget",
    FT: "Sig",
    T: PDFString.of(`Signature${existing + 1}`),
    V: sigRef,
    Rect: rect,
    F: 132, // Print + Locked
    P: pageRef,
    ...(apRef ? { AP: { N: apRef } } : {}),
  });
  const widgetRef = ctx.register(widget);

  // Page /Annots.
  const annotsRaw = page.node.get(PDFName.of("Annots"));
  if (annotsRaw instanceof PDFRef) {
    (ctx.lookup(annotsRaw) as PDFArray).push(widgetRef);
    changed.add(annotsRaw);
  } else {
    const arr = annotsRaw instanceof PDFArray ? annotsRaw : ctx.obj([]);
    arr.push(widgetRef);
    page.node.set(PDFName.of("Annots"), arr);
    changed.add(pageRef);
  }

  // AcroForm /Fields and /SigFlags.
  if (!(acro instanceof PDFDict)) {
    acro = ctx.obj({ Fields: [] });
    catalog.set(PDFName.of("AcroForm"), acro);
    changed.add(ctx.trailerInfo.Root as PDFRef);
  } else if (acroRaw instanceof PDFRef) changed.add(acroRaw);
  else changed.add(ctx.trailerInfo.Root as PDFRef);
  const acroDict = acro as PDFDict;
  const fieldsRaw = acroDict.get(PDFName.of("Fields"));
  fields = acroDict.lookup(PDFName.of("Fields"));
  if (fields instanceof PDFArray) {
    fields.push(widgetRef);
    if (fieldsRaw instanceof PDFRef) changed.add(fieldsRaw);
  } else acroDict.set(PDFName.of("Fields"), ctx.obj([widgetRef]));
  acroDict.set(PDFName.of("SigFlags"), PDFNumber.of(3));
  if (fontRef) {
    // Not required for /Sig fields, but keeps viewers that regenerate appearances happy.
    if (!acroDict.has(PDFName.of("DA")))
      acroDict.set(PDFName.of("DA"), PDFString.of("/Helv 0 Tf 0 g"));
  }

  // Everything new since loading, plus the objects we modified.
  const newRefs = ctx
    .enumerateIndirectObjects()
    .map(([r]) => r)
    .filter((r) => r.objectNumber >= firstNewObject);
  const refs = [...new Set([...changed, ...newRefs])];
  const bytes = appendUpdate(input, doc, refs);

  // Patch /ByteRange and /Contents.
  const text = latin1.decode(bytes);
  const placeholder = "<" + "0".repeat(SIG_BYTES * 2) + ">";
  const start = text.lastIndexOf(placeholder);
  if (start < input.length) throw new Error("Internal error: signature placeholder not found.");
  const end = start + placeholder.length;
  const br = [0, start, end, bytes.length - end];
  const brOld = `/ByteRange [ 0 ${BR_PLACEHOLDER} ${BR_PLACEHOLDER} ${BR_PLACEHOLDER} ]`;
  const brPos = text.lastIndexOf(brOld);
  if (brPos < input.length) throw new Error("Internal error: byte range placeholder not found.");
  const brNew = `/ByteRange [ ${br.join(" ")} ]`.padEnd(brOld.length, " ");
  bytes.set(enc.encode(brNew), brPos);

  const signed = new Uint8Array(br[1]! + br[3]!);
  signed.set(bytes.subarray(0, br[1]), 0);
  signed.set(bytes.subarray(br[2]!), br[1]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", signed as BufferSource));
  const cms = await signer.sign(digest);
  if (cms.length > SIG_BYTES) throw new Error("The certificate chain is too large to embed.");
  const hex = forge.util.bytesToHex(cms).padEnd(SIG_BYTES * 2, "0");
  bytes.set(enc.encode(hex), start + 1);
  return bytes;
}

// ---------- validation ----------

export interface SignatureCheck {
  field: number;
  signer: string;
  signedAt?: string | undefined;
  reason?: string | undefined;
  subFilter: string;
  intact: boolean;
  signatureValid: boolean;
  coversWholeFile: boolean;
  certificate: {
    subject: string;
    issuer: string;
    validFrom: string;
    validTo: string;
    selfSigned: boolean;
  };
  problem?: string;
}

const pdfText = (s?: string) => {
  if (!s) return undefined;
  if (s.startsWith("<")) {
    const hex = s.slice(1, -1).replace(/\s/g, "");
    const b = Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
    return latin1.decode(b);
  }
  return s.slice(1, -1).replace(/\\([()\\])/g, "$1");
};

/** Find signature dictionaries by their /ByteRange and check each one. */
export async function verifyPdfSignatures(bytes: Uint8Array): Promise<SignatureCheck[]> {
  const text = latin1.decode(bytes);
  const out: SignatureCheck[] = [];
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let i = 0;
  for (const m of text.matchAll(re)) {
    i++;
    const [a, b, c, d] = m.slice(1, 5).map(Number) as [number, number, number, number];
    // Keys of the signature dictionary sit just before /ByteRange or just after
    // /Contents (which ends at offset c); search those windows, nearest first.
    const before = text.slice(Math.max(0, m.index! - 1500), m.index!);
    const after = text.slice(c, Math.min(text.length, c + 1500)).split(/endobj/)[0]!;
    const get = (k: string) => {
      const re = new RegExp(
        `/${k}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>|/[^\\s/>\\]]+)`,
        "g",
      );
      const hitAfter = re.exec(after)?.[1];
      if (hitAfter) return hitAfter;
      return [
        ...before
          .split(/endobj/)
          .at(-1)!
          .matchAll(re),
      ].at(-1)?.[1];
    };
    const subFilter = (get("SubFilter") ?? "").replace("/", "");
    const contentsHex = text.slice(b + 1, c - 1).replace(/0+$/, "");
    const check: SignatureCheck = {
      field: i,
      signer: pdfText(get("Name")) ?? "Unknown",
      signedAt: get("M")
        ? pdfText(get("M"))!.replace(/^D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d).*/, "$1-$2-$3 $4:$5")
        : undefined,
      reason: pdfText(get("Reason")),
      subFilter,
      intact: false,
      signatureValid: false,
      coversWholeFile: c + d === bytes.length && a === 0,
      certificate: { subject: "", issuer: "", validFrom: "", validTo: "", selfSigned: false },
    };
    try {
      if (a !== 0 || c + d > bytes.length) throw new Error("Byte range is outside the file.");
      const signed = new Uint8Array(b + d);
      signed.set(bytes.subarray(0, b), 0);
      signed.set(bytes.subarray(c, c + d), b);
      const digest = bytesToBinary(
        new Uint8Array(await crypto.subtle.digest("SHA-256", signed as BufferSource)),
      );
      const cms = asn1.fromDer(
        forge.util.hexToBytes(contentsHex.length % 2 ? contentsHex + "0" : contentsHex),
        false,
      );
      const sd = ((cms.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!
        .value as forge.asn1.Asn1[];
      let k = 3;
      const certs: forge.pki.Certificate[] = [];
      if (sd[k]!.tagClass === asn1.Class.CONTEXT_SPECIFIC && sd[k]!.type === 0) {
        for (const ca of sd[k]!.value as forge.asn1.Asn1[])
          certs.push(forge.pki.certificateFromAsn1(ca));
        k++;
      }
      while (sd[k]!.tagClass === asn1.Class.CONTEXT_SPECIFIC) k++;
      const si = (sd[k]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[];
      const digestOid = asn1.derToOid((si[2]!.value as forge.asn1.Asn1[])[0]!.value as string);
      if (digestOid !== OID.sha256) throw new Error("Only SHA-256 signatures can be checked.");
      const attrs = si[3]!;
      if (attrs.tagClass !== asn1.Class.CONTEXT_SPECIFIC)
        throw new Error("Signature has no signed attributes.");
      let md: string | undefined;
      for (const at of attrs.value as forge.asn1.Asn1[]) {
        const [o, set] = at.value as forge.asn1.Asn1[];
        if (asn1.derToOid(o!.value as string) === OID.messageDigest)
          md = (set!.value as forge.asn1.Asn1[])[0]!.value as string;
      }
      check.intact = md === digest;
      const setDer = asn1
        .toDer(
          asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, attrs.value as forge.asn1.Asn1[]),
        )
        .getBytes();
      const sigValue = si[5]!.value as string;
      const signer = certs.find((cert) => {
        try {
          return (cert.publicKey as forge.pki.rsa.PublicKey).verify(
            forge.md.sha256.create().update(setDer).digest().getBytes(),
            sigValue,
          );
        } catch {
          return false;
        }
      });
      check.signatureValid = !!signer;
      const cert = signer ?? certs[0];
      if (cert) {
        check.signer = commonName(cert);
        check.certificate = {
          subject: commonName(cert),
          issuer:
            (cert.issuer.getField("CN")?.value as string) ??
            (cert.issuer.getField("O")?.value as string) ??
            "",
          validFrom: cert.validity.notBefore.toISOString().slice(0, 10),
          validTo: cert.validity.notAfter.toISOString().slice(0, 10),
          selfSigned: cert.isIssuer(cert),
        };
      }
      if (!check.intact)
        check.problem = "The document was changed after this signature was applied.";
      else if (!check.signatureValid)
        check.problem = "The signature value doesn't match the certificate.";
    } catch (e) {
      check.problem = `Couldn't check this signature: ${(e as Error).message}`;
    }
    out.push(check);
  }
  return out;
}
