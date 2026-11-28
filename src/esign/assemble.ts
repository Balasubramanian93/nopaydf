// Builds the completed document in the browser: every signer's fields are
// stamped onto the original, a certificate of completion (audit trail) is
// appended, and the file is sealed with a PAdES signature. The seal is
// produced remotely from the digest only — the server never sees the PDF.
import { PDFDocument, PDFPage, StandardFonts, degrees, rgb, type PDFFont } from "pdf-lib";
import { signPdf, type Signer } from "@/engine/sign";
import type { EnvelopeView, Payload, Submission } from "./types";

const WIN_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const safe = (s: string) =>
  Array.from(s, (ch) => {
    const c = ch.codePointAt(0)!;
    return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_EXTRA.includes(ch)
      ? ch
      : "?";
  }).join("");

export const formatTime = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }) +
      ` (${iso.replace("T", " ").replace(/\.\d+Z$/, " UTC")})`
    : "—";

/** Where to draw so content reads upright on a rotated page. */
function upright(page: PDFPage, r: { x0: number; y0: number; x1: number; y1: number }) {
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const W = r.x1 - r.x0,
    H = r.y1 - r.y0;
  if (rot === 90) return { x: r.x1, y: r.y0, w: H, h: W, rotate: degrees(90) };
  if (rot === 180) return { x: r.x1, y: r.y1, w: W, h: H, rotate: degrees(180) };
  if (rot === 270) return { x: r.x0, y: r.y1, w: H, h: W, rotate: degrees(270) };
  return { x: r.x0, y: r.y0, w: W, h: H, rotate: degrees(0) };
}
/** Local (x, y) inside an upright box -> page coordinates. */
function at(box: ReturnType<typeof upright>, lx: number, ly: number) {
  const a = (box.rotate.angle * Math.PI) / 180;
  return {
    x: box.x + lx * Math.cos(a) - ly * Math.sin(a),
    y: box.y + lx * Math.sin(a) + ly * Math.cos(a),
  };
}

function fitText(text: string, font: PDFFont, w: number, h: number) {
  let size = Math.min(11, h * 0.72);
  while (size > 5 && font.widthOfTextAtSize(text, size) > w - 2) size -= 0.5;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > w - 2) t = t.slice(0, -1);
  return { t, size };
}

export async function stampFields(
  doc: PDFDocument,
  payload: Payload,
  subs: (Submission | null)[],
  view: EnvelopeView,
) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const images = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();
  const png = async (dataUrl: string) => {
    let img = images.get(dataUrl);
    if (!img) {
      img = await doc.embedPng(dataUrl);
      images.set(dataUrl, img);
    }
    return img;
  };
  for (const f of payload.fields) {
    const sub = subs[f.signer];
    if (!sub) continue;
    const page = doc.getPage(f.page);
    const box = upright(page, f);
    if (f.type === "signature" || f.type === "initials") {
      const src = f.type === "signature" ? sub.signature : sub.initials;
      if (!src) continue;
      const img = await png(src);
      const s = Math.min(box.w / img.width, box.h / img.height);
      const w = img.width * s,
        h = img.height * s;
      const p = at(box, (box.w - w) / 2, 0);
      page.drawImage(img, { x: p.x, y: p.y, width: w, height: h, rotate: box.rotate });
      continue;
    }
    if (f.type === "checkbox") {
      if (sub.values[f.id] !== "true") continue;
      const a = at(box, box.w * 0.18, box.h * 0.5),
        b = at(box, box.w * 0.42, box.h * 0.2),
        c = at(box, box.w * 0.85, box.h * 0.85);
      page.drawLine({ start: a, end: b, thickness: 1.6, color: rgb(0.1, 0.1, 0.12) });
      page.drawLine({ start: b, end: c, thickness: 1.6, color: rgb(0.1, 0.1, 0.12) });
      continue;
    }
    const value =
      f.type === "name"
        ? sub.name
        : f.type === "email"
          ? (payload.signers[f.signer]?.email ?? "")
          : f.type === "date"
            ? sub.values[f.id] ||
              new Date(view.signers[f.signer]?.signedAt ?? Date.now()).toLocaleDateString()
            : (sub.values[f.id] ?? "");
    if (!value) continue;
    const { t, size } = fitText(safe(value), font, box.w, box.h);
    const p = at(box, 1, (box.h - size) / 2 + size * 0.22);
    page.drawText(t, {
      x: p.x,
      y: p.y,
      size,
      font,
      color: rgb(0.08, 0.08, 0.1),
      rotate: box.rotate,
    });
  }
}

/** Appends the certificate of completion (audit trail). */
export async function appendCertificate(
  doc: PDFDocument,
  payload: Payload,
  subs: (Submission | null)[],
  view: EnvelopeView,
) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 612,
    H = 792,
    M = 48;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.1, 0.1, 0.12),
    muted = rgb(0.42, 0.42, 0.46),
    accent = rgb(0.89, 0.36, 0.24);
  const need = (h: number) => {
    if (y - h < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };
  const line = (
    text: string,
    o: { size?: number; f?: PDFFont; color?: typeof ink; x?: number; gap?: number } = {},
  ) => {
    const size = o.size ?? 9;
    const f = o.f ?? font;
    const maxW = W - M - (o.x ?? M);
    const words = safe(text).split(" ");
    let cur = "";
    const lines: string[] = [];
    for (const w of words) {
      if (f.widthOfTextAtSize(cur ? `${cur} ${w}` : w, size) > maxW && cur) {
        lines.push(cur);
        cur = w;
      } else cur = cur ? `${cur} ${w}` : w;
    }
    lines.push(cur);
    for (const l of lines) {
      need(size * 1.4);
      y -= size * 1.4;
      page.drawText(l, { x: o.x ?? M, y, size, font: f, color: o.color ?? ink });
    }
    y -= o.gap ?? 0;
  };
  const rule = () => {
    need(10);
    y -= 6;
    page.drawLine({
      start: { x: M, y },
      end: { x: W - M, y },
      thickness: 0.5,
      color: rgb(0.85, 0.85, 0.87),
    });
    y -= 6;
  };

  line("NoPayDF Sign", { size: 10, f: bold, color: accent });
  line("Certificate of Completion", { size: 20, f: bold, gap: 6 });
  line(`Document: ${payload.title || payload.docName}`, { size: 10 });
  line(`Envelope ID: ${view.id}`, { size: 9, color: muted });
  line(`Original document SHA-256: ${view.docHash}`, { size: 8, color: muted });
  line(
    `Signing order: ${view.routing === "sequential" ? "one after another" : "any order"}    Created: ${formatTime(view.createdAt)}`,
    { size: 8, color: muted },
  );
  line(`Sender: ${payload.sender.name} <${payload.sender.email}>`, { size: 9, gap: 4 });
  rule();
  line("Signers", { size: 12, f: bold, gap: 2 });
  for (const [i, s] of payload.signers.entries()) {
    const v = view.signers[i];
    const sub = subs[i];
    need(70);
    const top = y;
    line(`${i + 1}. ${sub?.name || s.name}`, { size: 10, f: bold });
    line(`Email: ${s.email}`, { size: 8.5, color: muted });
    line(`Viewed: ${formatTime(v?.viewedAt)}`, { size: 8.5, color: muted });
    line(`Signed: ${formatTime(v?.signedAt)}`, { size: 8.5, color: muted });
    const ev = view.events.find((e) => e.type === "signed" && e.signer === i);
    if (ev?.ip) line(`IP address: ${ev.ip}`, { size: 8.5, color: muted });
    if (sub)
      line(`Consented to electronic signature: ${formatTime(sub.consentAt)}`, {
        size: 8.5,
        color: muted,
      });
    if (sub?.signature) {
      const img = await doc.embedPng(sub.signature);
      const s = Math.min(150 / img.width, 40 / img.height);
      page.drawImage(img, {
        x: W - M - img.width * s,
        y: top - 8 - img.height * s,
        width: img.width * s,
        height: img.height * s,
      });
    }
    y -= 6;
  }
  rule();
  line("Audit trail", { size: 12, f: bold, gap: 2 });
  const who = (i?: number) =>
    i === undefined ? "Sender" : (payload.signers[i]?.name ?? `Signer ${i + 1}`);
  const label: Record<string, string> = {
    created: "Envelope created",
    sent: "Sent for signature",
    viewed: "Viewed",
    signed: "Signed",
    declined: "Declined",
    voided: "Voided",
    sealed: "Completed document uploaded",
    completed: "Completed",
    emailed: "Email sent",
    expired: "Expired",
  };
  for (const e of view.events) {
    if (e.type === "emailed") continue;
    line(
      `${formatTime(e.at)}  —  ${label[e.type] ?? e.type}${e.signer !== undefined || ["created", "sent", "voided"].includes(e.type) ? ` by ${who(e.signer)}` : ""}${e.ip ? `  ·  IP ${e.ip}` : ""}`,
      { size: 8.5 },
    );
    if (e.hash)
      line(`Encrypted submission SHA-256: ${e.hash}`, { size: 7, color: muted, x: M + 12 });
  }
  rule();
  line(
    "Timestamps are recorded by the NoPayDF Sign server. Documents were end-to-end encrypted: the server stored only ciphertext and never had the key. This document is sealed with a digital signature; any change after completion invalidates the seal.",
    { size: 7.5, color: muted },
  );
}

export async function buildFinal(
  original: Uint8Array,
  payload: Payload,
  subs: (Submission | null)[],
  view: EnvelopeView,
  seal: Signer,
) {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  await stampFields(doc, payload, subs, view);
  await appendCertificate(doc, payload, subs, view);
  doc.setTitle(payload.title || payload.docName);
  doc.setProducer("NoPayDF Sign");
  const unsealed = await doc.save({ useObjectStreams: false });
  return signPdf(unsealed, seal, {
    visible: false,
    page: "last",
    position: "bottom-right",
    reason: `All parties signed (envelope ${view.id})`,
    location: "NoPayDF Sign",
  });
}
