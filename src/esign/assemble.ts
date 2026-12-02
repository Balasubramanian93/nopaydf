// Builds agreement PDFs in the browser: every recipient's fields stamped onto
// the original, the audit report (interim or final), and — for the final
// agreement — a certification signature (DocMDP) produced remotely from the
// digest only; the server never sees the document.
import {
  PDFDocument,
  PDFName,
  PDFPage,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
} from "pdf-lib";
import { signPdf, type Signer } from "@/engine/sign";
import type { EventNames } from "./flow";
import type { AgreementView, Field, Payload, Submission } from "./types";
import {
  AUTH_LABELS,
  SIGNATURE_FRAME_SIZE,
  formatSignDate,
  isSignatureFieldApplied,
} from "./types";

const WIN_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
export const safe = (s: string) =>
  Array.from(s, (ch) => {
    const c = ch.codePointAt(0)!;
    return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_EXTRA.includes(ch)
      ? ch
      : "?";
  }).join("");

/** "2026-12-01 - 10:12:30 AM UTC" (audit report style). */
export const auditTime = (iso?: string) => {
  if (!iso) return "—";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  const h = d.getUTCHours();
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} - ${((h + 11) % 12) + 1}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${h < 12 ? "AM" : "PM"} UTC`;
};
/** Caption printed under an applied signature: "Name (Dec 1, 2026 10:12 GMT+5:30)". */
export const signatureCaption = (name: string, iso?: string) =>
  `${name} (${new Date(iso ?? Date.now())
    .toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "short",
    })
    .replace(",", "")
    .replace(/, (\d)/, " $1")})`;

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
type Box = ReturnType<typeof upright>;
function at(box: Box, lx: number, ly: number) {
  const a = (box.rotate.angle * Math.PI) / 180;
  return {
    x: box.x + lx * Math.cos(a) - ly * Math.sin(a),
    y: box.y + lx * Math.sin(a) + ly * Math.cos(a),
  };
}
function fit(text: string, font: PDFFont, w: number, max: number) {
  let size = max;
  while (size > 4.5 && font.widthOfTextAtSize(text, size) > w - 2) size -= 0.25;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > w - 2) t = t.slice(0, -1);
  return { t, size };
}
function wrap(text: string, font: PDFFont, size: number, w: number) {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let cur = "";
    for (const word of para.split(" ")) {
      const next = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > w - 2 && cur) {
        lines.push(cur);
        cur = word;
      } else cur = next;
    }
    lines.push(cur);
  }
  return lines;
}

function frameLayout(box: Box, font: PDFFont, sub: Submission, when: string, field: Field) {
  if (!sub.signatureFrame?.email || !sub.signatureFrame.reference || !sub.name.trim() || !when)
    throw new Error(
      `Signature frame for "${field.name}" is missing signer details or completion time.`,
    );
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sub.signatureFrame.email) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      sub.signatureFrame.reference,
    )
  )
    throw new Error(`Signature frame for "${field.name}" has invalid signer details or reference.`);
  const date = new Date(when);
  if (Number.isNaN(date.getTime()))
    throw new Error(`Signature frame for "${field.name}" has an invalid completion time.`);
  if (box.w < SIGNATURE_FRAME_SIZE[0] || box.h < SIGNATURE_FRAME_SIZE[1])
    throw new Error(`Signature frame for "${field.name}" is too small. Contact the sender.`);
  const rows = [
    "NoPayDF Sign",
    `Name: ${sub.name}`,
    `Email (provided by signer): ${sub.signatureFrame.email}`,
    `Signed: ${date.toISOString().replace("T", " ").replace("Z", " UTC")}`,
    `Reference: ${sub.signatureFrame.reference}`,
    ...(field.type === "signature_block" && sub.title ? [`Title: ${sub.title}`] : []),
    ...(field.type === "signature_block" && sub.company ? [`Company: ${sub.company}`] : []),
  ];
  const lines: string[] = [];
  for (const row of rows) {
    if (safe(row) !== row)
      throw new Error(`Signature frame for "${field.name}" contains unsupported characters.`);
    let line = "";
    for (const ch of row) {
      if (font.widthOfTextAtSize(line + ch, 6) > box.w - 8 && line) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
    lines.push(line);
  }
  const height = 5 + lines.length * 7;
  if (height + 24 > box.h)
    throw new Error(
      `The details for signature frame "${field.name}" do not fit. Shorten them or contact the sender to enlarge the field.`,
    );
  return { lines, height };
}

/** Validate before completing a participant so an oversized frame cannot block final filing. */
export async function validateSignatureFrames(
  bytes: Uint8Array,
  payload: Payload,
  sub: Submission,
  recipient: number,
) {
  if (!payload.settings.signatureFrame) return;
  const fields = payload.fields.filter(
    (f) =>
      f.recipient === recipient &&
      (f.type === "signature" || f.type === "signature_block") &&
      isSignatureFieldApplied(f, sub) &&
      sub.signature,
  );
  if (!fields.length) return;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const field of fields)
    frameLayout(upright(doc.getPage(field.page), field), font, sub, sub.at, field);
}

async function embedDataUrl(doc: PDFDocument, cache: Map<string, PDFImage>, url: string) {
  let img = cache.get(url);
  if (!img) {
    img = url.startsWith("data:image/png") ? await doc.embedPng(url) : await doc.embedJpg(url);
    cache.set(url, img);
  }
  return img;
}
const dataUrlBytes = (url: string) =>
  Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));

export async function stampFields(
  doc: PDFDocument,
  payload: Payload,
  subs: (Submission | null)[],
  view: AgreementView,
  opts: { attachFiles?: boolean } = {},
) {
  const attachFiles = opts.attachFiles ?? true;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.08, 0.08, 0.1);
  const cache = new Map<string, PDFImage>();
  let attached = 0;
  const text = (page: PDFPage, box: Box, value: string, f: Field) => {
    const max = f.fontSize ?? Math.min(11, box.h * 0.72);
    if (f.multiline) {
      const lines = wrap(safe(value), font, max, box.w);
      lines.forEach((l, i) => {
        const p = at(box, 1, box.h - (i + 1) * max * 1.2);
        page.drawText(l, { x: p.x, y: p.y, size: max, font, color: ink, rotate: box.rotate });
      });
      return;
    }
    const { t, size } = fit(safe(value), font, box.w, max);
    const p = at(box, 1, (box.h - size) / 2 + size * 0.22);
    page.drawText(t, { x: p.x, y: p.y, size, font, color: ink, rotate: box.rotate });
  };
  const image = async (page: PDFPage, box: Box, url: string, captionH = 0) => {
    const img = await embedDataUrl(doc, cache, url);
    const s = Math.min(box.w / img.width, (box.h - captionH) / img.height);
    const w = img.width * s,
      h = img.height * s;
    const p = at(box, (box.w - w) / 2, captionH);
    page.drawImage(img, { x: p.x, y: p.y, width: w, height: h, rotate: box.rotate });
  };
  const caption = (page: PDFPage, box: Box, value: string, y = 1) => {
    const { t, size } = fit(safe(value), font, box.w, 6.5);
    const p = at(box, 1, y);
    page.drawText(t, {
      x: p.x,
      y: p.y,
      size,
      font,
      color: rgb(0.25, 0.25, 0.3),
      rotate: box.rotate,
    });
  };
  const framedSignature = async (
    page: PDFPage,
    box: Box,
    f: Field,
    sub: Submission,
    when: string,
  ) => {
    const { lines, height } = frameLayout(box, font, sub, when, f);
    const origin = at(box, 0, 0);
    page.drawRectangle({
      ...origin,
      width: box.w,
      height: box.h,
      rotate: box.rotate,
      borderColor: rgb(0.35, 0.35, 0.4),
      borderWidth: 0.5,
    });
    await image(page, box, sub.signature!, height);
    lines.forEach((line, i) => {
      const p = at(box, 4, 3 + (lines.length - 1 - i) * 7);
      page.drawText(line, { ...p, size: 6, font, color: ink, rotate: box.rotate });
    });
  };

  for (const f of payload.fields) {
    const page = doc.getPage(f.page);
    const box = upright(page, f);
    if (f.type === "link") {
      text(page, box, f.displayText || f.url || "", f);
      if (f.url && /^https?:\/\//i.test(f.url)) {
        const annot = doc.context.obj({
          Type: "Annot",
          Subtype: "Link",
          Rect: [f.x0, f.y0, f.x1, f.y1],
          Border: [0, 0, 0],
          A: { S: "URI", URI: PDFString.of(f.url) },
        });
        page.node.addAnnot(doc.context.register(annot));
      }
      continue;
    }
    if (f.type === "transaction_number") {
      text(page, box, `Transaction ID: ${view.id}`, f);
      continue;
    }
    const sub = subs[f.recipient];
    const rec = payload.recipients[f.recipient];
    const vr = view.recipients[f.recipient];
    if (!sub || !rec || !isSignatureFieldApplied(f, sub)) continue;
    if (
      sub.appliedFields?.includes(f.id) &&
      (((f.type === "signature" || f.type === "signature_block") && !sub.signature) ||
        (f.type === "initials" && !sub.initials) ||
        (f.type === "stamp" && !(sub.images[f.id] ?? sub.stamp)))
    )
      throw new Error(`The applied field "${f.name}" has no signature image.`);
    const when = vr?.completedAt;
    switch (f.type) {
      case "signature":
        if (sub.signature) {
          if (payload.settings.signatureFrame) await framedSignature(page, box, f, sub, when ?? "");
          else {
            await image(page, box, sub.signature, 9);
            caption(page, box, signatureCaption(sub.name, when));
          }
        }
        break;
      case "signature_block": {
        if (!sub.signature) break;
        if (payload.settings.signatureFrame) {
          await framedSignature(page, box, f, sub, when ?? "");
          break;
        }
        const extra = [
          `Email: ${rec.email}`,
          ...(sub.title ? [`Title: ${sub.title}`] : []),
          ...(sub.company ? [`Company: ${sub.company}`] : []),
        ];
        const lh = 8;
        await image(page, box, sub.signature, 9 + extra.length * lh);
        caption(page, box, signatureCaption(sub.name, when), extra.length * lh + 1);
        extra.forEach((l, i) => caption(page, box, l, (extra.length - 1 - i) * lh + 1));
        break;
      }
      case "initials":
        if (sub.initials) await image(page, box, sub.initials);
        break;
      case "stamp": {
        const src = sub.images[f.id] ?? sub.stamp;
        if (src) await image(page, box, src);
        break;
      }
      case "image":
        if (sub.images[f.id]) await image(page, box, sub.images[f.id]!);
        break;
      case "attachment": {
        const a = sub.attachments[f.id];
        if (!a) break;
        if (attachFiles) {
          await doc.attach(dataUrlBytes(a.data), a.name, {
            mimeType: a.type || "application/octet-stream",
            description: `Attached by ${sub.name}`,
          });
          attached++;
        }
        text(page, box, `Attachment: ${a.name}`, f);
        break;
      }
      case "checkbox":
        if (sub.values[f.id] === "true") {
          const a1 = at(box, box.w * 0.18, box.h * 0.5),
            b1 = at(box, box.w * 0.42, box.h * 0.2),
            c1 = at(box, box.w * 0.85, box.h * 0.85);
          page.drawLine({ start: a1, end: b1, thickness: 1.5, color: ink });
          page.drawLine({ start: b1, end: c1, thickness: 1.5, color: ink });
        }
        break;
      case "radio":
        if (f.group && sub.values[f.group] === f.value) {
          const c = at(box, box.w / 2, box.h / 2);
          page.drawCircle({ x: c.x, y: c.y, size: Math.min(box.w, box.h) * 0.28, color: ink });
        }
        break;
      case "participation_stamp": {
        page.drawRectangle({
          x: f.x0,
          y: f.y0,
          width: f.x1 - f.x0,
          height: f.y1 - f.y0,
          borderColor: rgb(0.15, 0.35, 0.75),
          borderWidth: 1,
        });
        const lines = [
          [`${sub.name}`, bold],
          [rec.email, font],
          [`${vr?.completedAt ? auditTime(vr.completedAt) : ""}`, font],
          ...(sub.title ? [[sub.title, font]] : []),
          ...(sub.company ? [[sub.company, font]] : []),
        ] as [string, PDFFont][];
        lines.forEach(([l, fnt], i) => {
          const { t, size } = fit(safe(l), fnt, box.w - 6, 8);
          const p = at(box, 4, box.h - 11 - i * 10);
          page.drawText(t, { x: p.x, y: p.y, size, font: fnt, color: ink, rotate: box.rotate });
        });
        break;
      }
      default: {
        const value =
          f.type === "name"
            ? sub.name
            : f.type === "email"
              ? rec.email
              : f.type === "date_signed"
                ? formatSignDate(new Date(when ?? Date.now()), payload.settings.locale)
                : f.type === "company"
                  ? (sub.company ?? sub.values[f.id] ?? "")
                  : f.type === "title"
                    ? (sub.title ?? sub.values[f.id] ?? "")
                    : (sub.values[f.id] ?? f.prefill ?? "");
        if (value) text(page, box, value, f);
      }
    }
  }
  return attached;
}

// ---------- audit report ----------
const ROLE_EVENT: Record<string, string> = {
  signed: "Document e-signed by",
  approved: "Document approved by",
  accepted: "Document accepted by",
  filled: "Form filled by",
  acknowledged: "Document acknowledged by",
};
const STATUS_TEXT: Record<string, string> = {
  draft: "Draft",
  out_for_signature: "Out for signature",
  completed: "Signed",
  canceled: "Canceled",
  expired: "Expired",
};

export function auditLines(
  payload: Payload,
  view: AgreementView,
  names: EventNames,
  subs: (Submission | null)[] = [],
) {
  const who = (i?: number) => {
    const r = i === undefined ? undefined : names.recipients[i];
    return r ? `${r.name} (${r.email})` : "a participant";
  };
  const sender = `${payload.sender.name} (${payload.sender.email})`;
  const verb = (i?: number) => {
    const role = i === undefined ? "signer" : names.recipients[i]?.role;
    return role === "approver"
      ? "approval"
      : role === "acceptor"
        ? "acceptance"
        : role === "form_filler"
          ? "filling"
          : role === "certified_recipient"
            ? "acknowledgement"
            : role === "delegator"
              ? "delegation"
              : "signature";
  };
  const out: { text: string; sub?: string; at: string }[] = [];
  view.events.forEach((e, idx) => {
    const d = names.details[idx]
      ? (JSON.parse(names.details[idx]!) as {
          from?: string;
          to?: string;
          toEmail?: string;
          reason?: string;
        })
      : {};
    const ip = e.ip ? ` - IP address: ${e.ip}` : "";
    switch (e.type) {
      case "created":
        out.push({
          text: `Document created by ${sender}`,
          sub: `Date: ${auditTime(e.at)} - Time Source: server${ip}`,
          at: e.at,
        });
        break;
      case "notified":
        out.push({
          text: `Document emailed to ${who(e.recipient)} for ${verb(e.recipient)}`,
          sub: `Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "viewed":
        out.push({
          text: `Document viewed by ${who(e.recipient)}`,
          sub: `Date: ${auditTime(e.at)} - Time Source: server${ip}`,
          at: e.at,
        });
        break;
      case "auth_verified":
        out.push({
          text: `${who(e.recipient)} verified identity with ${AUTH_LABELS[e.detail as keyof typeof AUTH_LABELS] ?? e.detail} authentication`,
          sub: `Date: ${auditTime(e.at)} - Time Source: server${ip}`,
          at: e.at,
        });
        break;
      case "auth_failed":
        out.push({
          text: `${who(e.recipient)} failed ${AUTH_LABELS[e.detail as keyof typeof AUTH_LABELS] ?? e.detail} authentication`,
          sub: `Date: ${auditTime(e.at)}${ip}`,
          at: e.at,
        });
        break;
      case "delegated":
        out.push({
          text: `${d.from ?? "A participant"} delegated their authority to ${d.to ?? "another person"}${d.toEmail ? ` (${d.toEmail})` : ""}`,
          sub: `Date: ${auditTime(e.at)} - Time Source: server${ip}`,
          at: e.at,
        });
        break;
      case "replaced":
        out.push({
          text: `${d.from ?? "A participant"} replaced by ${d.to ?? "another person"}${d.toEmail ? ` (${d.toEmail})` : ""} by ${payload.sender.name}`,
          sub: `Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "alternate_added":
        out.push({
          text: `${d.to ?? "A person"}${d.toEmail ? ` (${d.toEmail})` : ""} added as an alternate recipient for ${d.from ?? "a participant"}`,
          sub: `Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "declined":
        out.push({
          text: `Document declined by ${who(e.recipient)}`,
          sub: `Decline reason: ${d.reason || "none given"} - Date: ${auditTime(e.at)}${ip}`,
          at: e.at,
        });
        break;
      case "canceled":
        out.push({
          text: `Document canceled by ${sender}`,
          sub: `Cancellation reason: ${d.reason || "none given"} - Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "expired":
        out.push({ text: "Agreement expired.", sub: `Date: ${auditTime(e.at)}`, at: e.at });
        break;
      case "reminder_sent":
        out.push({
          text: `Reminder sent to ${who(e.recipient)}`,
          sub: `Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "expiration_changed":
        out.push({
          text: `Completion deadline changed to ${auditTime(e.detail)}`,
          sub: `Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "auth_reset":
        out.push({
          text: `Password reset for ${who(e.recipient)} by ${payload.sender.name}`,
          sub: `Date: ${auditTime(e.at)}`,
          at: e.at,
        });
        break;
      case "completed":
        out.push({
          text: "Agreement completed.",
          sub: `Date: ${auditTime(e.at)} - Time Source: server`,
          at: e.at,
        });
        break;
      default:
        if (ROLE_EVENT[e.type]) {
          const sig = subs[e.recipient ?? -1]?.signatureMethod;
          out.push({
            text: `${ROLE_EVENT[e.type]} ${who(e.recipient)}`,
            sub: `${e.type === "signed" ? `Signature Date: ${auditTime(e.at)}` : `Date: ${auditTime(e.at)}`} - Time Source: server${ip}${sig ? ` - Signature type: ${sig}` : ""}`,
            at: e.at,
          });
        }
    }
  });
  return out;
}

/** Appends the audit report to `doc` ("Final audit report" when completed). */
export async function appendAuditReport(
  doc: PDFDocument,
  payload: Payload,
  view: AgreementView,
  names: EventNames,
  subs: (Submission | null)[] = [],
) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 612,
    H = 792,
    M = 54;
  const ink = rgb(0.1, 0.1, 0.12),
    muted = rgb(0.4, 0.4, 0.45),
    accent = rgb(0.89, 0.36, 0.24);
  const final = view.status === "completed";
  const titleText = final ? "Final audit report" : "Interim agreement report";
  const stamp = auditTime(view.completedAt ?? new Date().toISOString()).split(" - ")[0]!;
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const newPage = () => {
    page = doc.addPage([W, H]);
    pages.push(page);
    y = H - M;
    page.drawText(safe(payload.agreementName).slice(0, 70), {
      x: M,
      y,
      size: 16,
      font: bold,
      color: ink,
    });
    page.drawText(`${titleText}`, {
      x: W - M - bold.widthOfTextAtSize(titleText, 10),
      y: y + 4,
      size: 10,
      font: bold,
      color: accent,
    });
    page.drawText(stamp, {
      x: W - M - font.widthOfTextAtSize(stamp, 9),
      y: y - 9,
      size: 9,
      font,
      color: muted,
    });
    y -= 28;
  };
  const line = (
    t: string,
    o: { size?: number; f?: PDFFont; color?: typeof ink; x?: number; gap?: number } = {},
  ) => {
    const size = o.size ?? 9;
    const f = o.f ?? font;
    for (const l of wrap(safe(t), f, size, W - M - (o.x ?? M))) {
      if (y - size * 1.4 < M + 20) newPage();
      y -= size * 1.4;
      page.drawText(l, { x: o.x ?? M, y, size, font: f, color: o.color ?? ink });
    }
    y -= o.gap ?? 0;
  };
  newPage();
  // Header table.
  const rows: [string, string][] = [
    ["Created:", auditTime(view.createdAt).split(" - ")[0]!],
    ["By:", `${payload.sender.name} (${payload.sender.email})`],
    ["Status:", STATUS_TEXT[view.status] ?? view.status],
    ["Transaction ID:", view.id],
  ];
  page.drawRectangle({
    x: M,
    y: y - rows.length * 16 - 8,
    width: W - 2 * M,
    height: rows.length * 16 + 10,
    borderColor: rgb(0.85, 0.85, 0.87),
    borderWidth: 0.8,
  });
  y -= 6;
  for (const [k, v] of rows) {
    y -= 16;
    page.drawText(k, { x: M + 10, y, size: 9.5, font: bold, color: ink });
    page.drawText(safe(v), { x: M + 110, y, size: 9.5, font, color: ink });
  }
  y -= 24;
  line(`"${payload.agreementName}" History`, { size: 12, f: bold, gap: 6 });
  for (const ev of auditLines(payload, view, names, subs)) {
    if (y < M + 60) newPage();
    page.drawCircle({ x: M + 4, y: y - 7, size: 2.5, color: accent });
    line(ev.text, { size: 9.5, x: M + 14 });
    if (ev.sub) line(ev.sub, { size: 8, color: muted, x: M + 14 });
    y -= 8;
  }
  if (payload.settings.signatureFrame) {
    for (const sub of subs) {
      if (!sub?.signatureFrame) continue;
      line(`Signature frame reference: ${sub.signatureFrame.reference}`, { size: 8 });
      line(`Signer-provided name and email: ${sub.name} (${sub.signatureFrame.email})`, {
        size: 8,
        color: muted,
        gap: 4,
      });
    }
    line("Signature frame details and reference IDs do not independently verify identity.", {
      size: 8,
      color: muted,
      gap: 4,
    });
  }
  if (view.docHash)
    line(`Original document SHA-256: ${view.docHash}`, { size: 7.5, color: muted, gap: 4 });
  line(
    "Timestamps are recorded by the NoPayDF Sign server. The agreement was end-to-end encrypted in transit and at rest; the server never had the key. The final agreement is certified with a digital signature — any change after completion invalidates the certification.",
    { size: 7.5, color: muted },
  );
  pages.forEach((p, i) => {
    const f = `Powered by NoPayDF Sign  ·  Transaction ID: ${view.id}  ·  Page ${i + 1} of ${pages.length}`;
    p.drawText(f, {
      x: (W - font.widthOfTextAtSize(f, 7.5)) / 2,
      y: 24,
      size: 7.5,
      font,
      color: muted,
    });
  });
}

/** A standalone audit report (Manage page download / "View document history"). */
export async function buildAuditReport(
  payload: Payload,
  view: AgreementView,
  names: EventNames,
  subs: (Submission | null)[] = [],
) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${payload.agreementName} - Audit report`);
  doc.setProducer("NoPayDF Sign");
  await appendAuditReport(doc, payload, view, names, subs);
  return doc.save();
}

/**
 * The document as a later participant sees it: earlier participants'
 * signatures (with caption) and values drawn onto the pages, so they are
 * visible but can't be edited. Fields of anyone without a submission — the
 * viewer's own, their parallel group's, later steps' — and site fields (links,
 * transaction number, which the signing page draws itself) are left alone.
 */
export async function stampEarlier(
  original: Uint8Array,
  payload: Payload,
  subs: (Submission | null)[],
  view: AgreementView,
) {
  const fields = payload.fields.filter(
    (f) => f.recipient >= 0 && subs[f.recipient] && view.recipients[f.recipient]?.completedAt,
  );
  if (!fields.length) return original;
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  await stampFields(doc, { ...payload, fields }, subs, view, { attachFiles: false });
  return doc.save();
}

export async function buildFinal(
  original: Uint8Array,
  payload: Payload,
  subs: (Submission | null)[],
  view: AgreementView,
  names: EventNames,
  seal: Signer,
) {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const attached = await stampFields(doc, payload, subs, view);
  // The final audit report is appended to the agreement, as Acrobat Sign does by default.
  const final: AgreementView = {
    ...view,
    status: "completed",
    completedAt: view.completedAt ?? new Date().toISOString(),
    events: [...view.events, { type: "completed", at: new Date().toISOString() }],
  };
  await appendAuditReport(doc, payload, final, names, subs);
  doc.setTitle(payload.agreementName);
  doc.setProducer("NoPayDF Sign");
  if (attached) doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseAttachments"));
  const unsealed = await doc.save({ useObjectStreams: false });
  return signPdf(unsealed, seal, {
    visible: false,
    page: "last",
    position: "bottom-right",
    reason: `Certified: all parties completed agreement ${view.id}`,
    location: "NoPayDF Sign",
    certify: 2,
  });
}
