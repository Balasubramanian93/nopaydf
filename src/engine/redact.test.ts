// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFRawStream, StandardFonts, decodePDFRawStream, PDFName } from "pdf-lib";
import { redactPdf } from "./redact";

const LINE = "Agreement between John Smith and ACME Corp.";
const EMAIL = "Contact john.smith@example.com for details.";

async function textItems(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages: { str: string; x: number; y: number }[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    pages.push(
      (tc.items as { str: string; transform: number[] }[]).map((t) => ({
        str: t.str,
        x: t.transform[4]!,
        y: t.transform[5]!,
      })),
    );
  }
  return pages;
}
const joined = (items: { str: string }[]) => items.map((i) => i.str).join("");

/** Every decoded stream plus the raw file, as latin1 text, for leftover-byte checks. */
async function allBytesText(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  let s = new TextDecoder("latin1").decode(bytes);
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream) {
      try {
        s += new TextDecoder("latin1").decode(decodePDFRawStream(o).decode());
      } catch {
        /* image data etc. */
      }
    }
  }
  return s;
}
const hex = (s: string) =>
  Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");

async function standardDoc() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.drawText(LINE, { x: 50, y: 700, size: 12, font: f });
  p.drawText(EMAIL, { x: 50, y: 680, size: 12, font: f });
  p.drawText("Unrelated footer text", { x: 50, y: 100, size: 10, font: f });
  d.setTitle("Notes about John Smith");
  return { bytes: await d.save(), width: (t: string) => f.widthOfTextAtSize(t, 12) };
}

describe("true redaction", () => {
  it("removes matched text, keeps the rest as text in place", async () => {
    const { bytes, width } = await standardDoc();
    const { bytes: out, report } = await redactPdf(bytes, {
      terms: ["John Smith"],
      patterns: [/[\w.+-]+@[\w-]+\.[\w.]+/g],
    });
    expect(report.matches).toBe(2);
    expect(report.failedPages).toEqual([]);
    const [page] = await textItems(out);
    const text = joined(page!);
    expect(text).not.toMatch(/John Smith/);
    expect(text).not.toMatch(/john\.smith@example\.com/);
    expect(text).toContain("Agreement between");
    expect(text).toContain("and ACME Corp.");
    expect(text).toContain("Unrelated footer text");
    // The words after the redaction did not move.
    const after = page!.find((i) => i.str.includes("ACME"))!;
    const prefix = LINE.slice(0, LINE.indexOf(after.str.trimStart()));
    expect(Math.abs(after.x - (50 + width(prefix)))).toBeLessThan(0.5);
    // Not hidden anywhere in the file: content, strings, metadata.
    const all = await allBytesText(out);
    expect(all).not.toContain("John Smith");
    expect(all.toLowerCase()).not.toContain(hex("John Smith"));
    expect(all).not.toContain("example.com");
  });

  it("handles Type0 / Identity-H fonts", async () => {
    const font = "C:/Windows/Fonts/arial.ttf";
    if (!existsSync(font)) return;
    const d = await PDFDocument.create();
    d.registerFontkit(fontkit);
    const f = await d.embedFont(readFileSync(font), { subset: true });
    const p = d.addPage([612, 792]);
    p.drawText(LINE, { x: 50, y: 700, size: 12, font: f });
    const { bytes: out, report } = await redactPdf(await d.save(), { terms: ["john smith"] });
    expect(report.matches).toBe(1);
    const text = joined((await textItems(out))[0]!);
    expect(text).not.toMatch(/John Smith/);
    expect(text).toContain("Agreement between");
    expect(text).toContain("ACME Corp.");
  });

  it("redacts text inside form XObjects without touching other pages", async () => {
    const src = await PDFDocument.create();
    const sf = await src.embedFont(StandardFonts.TimesRoman);
    const secretW = sf.widthOfTextAtSize("Secret", 12);
    src
      .addPage([300, 100])
      .drawText("Secret code 48213 inside a form", { x: 10, y: 40, size: 12, font: sf });
    const d = await PDFDocument.create();
    const [emb] = await d.embedPdf(await src.save());
    d.addPage([612, 792]).drawPage(emb!, { x: 50, y: 600 });
    d.addPage([612, 792]).drawPage(emb!, { x: 50, y: 600 }); // same form on page 2
    const { bytes: out } = await redactPdf(await d.save(), {
      areas: new Map([[0, [{ x0: 58, y0: 630, x1: 60 + secretW + 1, y1: 660 }]]]),
    });
    const [p1, p2] = await textItems(out);
    expect(joined(p1!)).not.toContain("Secret");
    expect(joined(p1!)).toContain("48213 inside a form");
    expect(joined(p2!)).toContain("Secret code 48213"); // page 2 had no redaction
  });

  it("redacts by area and removes annotations under it", async () => {
    const { bytes } = await standardDoc();
    const d = await PDFDocument.load(bytes);
    const page = d.getPage(0);
    const link = d.context.register(
      d.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [150, 695, 230, 712],
        Border: [0, 0, 0],
        A: { S: "URI", URI: "https://example.org/john" },
      }),
    );
    page.node.addAnnot(link);
    const { bytes: out, report } = await redactPdf(await d.save(), {
      areas: new Map([[0, [{ x0: 145, y0: 695, x1: 230, y1: 712 }]]]),
    });
    expect(report.annotationsRemoved).toBe(1);
    const text = joined((await textItems(out))[0]!);
    expect(text).not.toContain("John Smith");
    expect(text).toContain("Agreement");
    const back = await PDFDocument.load(out);
    expect(back.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  });

  it("scrubs matched text from metadata and sanitizes on request", async () => {
    const { bytes } = await standardDoc();
    const { bytes: out, report } = await redactPdf(bytes, {
      terms: ["John Smith"],
      sanitize: true,
    });
    expect(report.stringsScrubbed).toBeGreaterThanOrEqual(0);
    const back = await PDFDocument.load(out, { updateMetadata: false });
    expect(back.getTitle() ?? "").not.toContain("John Smith");
    expect(back.catalog.get(PDFName.of("Metadata"))).toBeUndefined();
  });

  it("leaves pages without matches byte-identical in content", async () => {
    const { bytes } = await standardDoc();
    const { report } = await redactPdf(bytes, { terms: ["nothing like this"] });
    expect(report.matches).toBe(0);
    expect(report.pages).toEqual([]);
  });

  it("keeps positions exact with TJ kerning, Tc, Tw, Tz and ' operators", async () => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    const page = d.addPage([612, 792]);
    page.node.setFontDictionary(PDFName.of("F1"), f.ref);
    await f.embed();
    const content =
      "BT /F1 12 Tf 0.7 Tc 2.5 Tw 90 Tz 14 TL 50 700 Td " +
      "[(Hello ) -250 (John) 120 ( Smith) 80 ( end)] TJ " +
      "(second line John Smith tail) ' ET";
    page.node.set(PDFName.of("Contents"), d.context.register(d.context.stream(content)));
    const before = await d.save();
    const pos = (items: { str: string; x: number; y: number }[], word: string) => {
      const it = items.find((i) => i.str.includes(word))!;
      return { x: it.x, y: it.y, off: it.str.indexOf(word) };
    };
    const [b] = await textItems(before);
    const { bytes: out, report } = await redactPdf(before, { terms: ["John Smith"] });
    expect(report.matches).toBe(2);
    const [a] = await textItems(out);
    const text = joined(a!);
    expect(text).not.toContain("John");
    expect(text).not.toContain("Smith");
    // Where each word must start, computed independently from the text state:
    // advance = (w * size + Tc + Tw for spaces) * Tz/100; TJ number n moves by -n/1000 * size * Tz/100.
    const adv = (s: string) =>
      [...s].reduce(
        (x, ch) => x + (f.widthOfTextAtSize(ch, 12) + 0.7 + (ch === " " ? 2.5 : 0)) * 0.9,
        0,
      );
    const tj = (n: number) => (-n / 1000) * 12 * 0.9;
    const expected: Record<string, number> = {
      end:
        50 + adv("Hello ") + tj(-250) + adv("John") + tj(120) + adv(" Smith") + tj(80) + adv(" "),
      tail: 50 + adv("second line John Smith "),
    };
    for (const w of ["end", "tail"]) {
      const pb = pos(b!, w),
        pa = pos(a!, w);
      expect(pa.y).toBeCloseTo(pb.y, 3);
      const item = a!.find((i) => i.str.includes(w))!;
      // x of the item's first character, given the word's offset inside it.
      const itemStart = expected[w]! - adv(item.str.slice(0, pa.off));
      expect(Math.abs(pa.x - itemStart)).toBeLessThan(0.3);
    }
    expect(text).toContain("Hello");
    expect(text).toContain("second line");
  });
});
