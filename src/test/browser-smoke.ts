// Browser smoke test for every hub tool. Dev-only: nothing in the app imports it.
// Run in the dev server's page console:
//   const m = await import("/src/test/browser-smoke.ts"); console.table((await m.runAll()).map(m.row));
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { TOOLS, defaultOptions } from "@/tools/catalog";
import type { OutFile, Opts } from "@/tools/runners";
import { getPdfjs, PDFJS_ASSETS } from "@/engine/render";

const pdfFile = (b: Uint8Array, name: string) =>
  new File([b as BlobPart], name, { type: "application/pdf" });

function canvasWithText(w: number, h: number, lines: string[], noise = false) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const x = c.getContext("2d")!;
  if (noise) {
    // Photo-like content: gradients + noise compress poorly at high JPEG quality.
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#3a6ea5");
    g.addColorStop(1, "#f2c14e");
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    const id = x.getImageData(0, 0, w, h);
    for (let i = 0; i < id.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 60;
      id.data[i]! += n;
      id.data[i + 1]! += n;
      id.data[i + 2]! += n;
    }
    x.putImageData(id, 0, 0);
  } else {
    x.fillStyle = "#fff";
    x.fillRect(0, 0, w, h);
  }
  x.fillStyle = "#111";
  x.font = `${Math.round(h / 22)}px Arial`;
  lines.forEach((l, i) => x.fillText(l, w * 0.06, (h / 12) * (i + 1.5)));
  return c;
}
const canvasBytes = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Uint8Array>((r) =>
    c.toBlob(async (b) => r(new Uint8Array(await b!.arrayBuffer())), type, q),
  );

export async function fixtures() {
  // 1. Text document: 3 pages, sensitive data, a simple table.
  const t = await PDFDocument.create();
  const f = await t.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) {
    const p = t.addPage([612, 792]);
    p.drawText(`Heading on page ${i}`, { x: 50, y: 730, size: 24, font: f });
    p.drawText("Agreement between John Smith and ACME Corp.", { x: 50, y: 690, size: 12, font: f });
    p.drawText("Contact john.smith@example.com or call 555 123 4567.", {
      x: 50,
      y: 672,
      size: 12,
      font: f,
    });
    [
      ["Item", "Qty", "Price"],
      ["Widget", "4", "10.00"],
      ["Gadget", "2", "25.50"],
    ].forEach((row, r) =>
      row.forEach((cell, c) =>
        p.drawText(cell, { x: 50 + c * 150, y: 620 - r * 18, size: 11, font: f }),
      ),
    );
  }
  t.setTitle("Smoke test document");
  const text = pdfFile(await t.save(), "text.pdf");

  // 2. Form document.
  const fm = await PDFDocument.create();
  const fp = fm.addPage([612, 792]);
  const form = fm.getForm();
  const tf = form.createTextField("name");
  tf.setText("Jane Doe");
  tf.addToPage(fp, { x: 50, y: 700, width: 200, height: 24 });
  const cb = form.createCheckBox("agree");
  cb.check();
  cb.addToPage(fp, { x: 50, y: 660, width: 16, height: 16 });
  const formPdf = pdfFile(await fm.save(), "form.pdf");

  // 3. Image-heavy document (for compression): a large high-quality photo + real text.
  const im = await PDFDocument.create();
  const imf = await im.embedFont(StandardFonts.Helvetica);
  const photo = await im.embedJpg(
    await canvasBytes(canvasWithText(2400, 1800, [], true), "image/jpeg", 0.97),
  );
  for (let i = 0; i < 2; i++) {
    const p = im.addPage([612, 792]);
    p.drawImage(photo, { x: 50, y: 300, width: 512, height: 384 });
    p.drawText(`Selectable caption ${i + 1}`, {
      x: 50,
      y: 260,
      size: 14,
      font: imf,
      color: rgb(0, 0, 0),
    });
    p.drawText("https://example.com", { x: 50, y: 240, size: 10, font: imf });
  }
  const imagePdf = pdfFile(await im.save(), "photos.pdf");

  // 4. Scanned page (image only) for OCR.
  const sc = await PDFDocument.create();
  const scanImg = await sc.embedJpg(
    await canvasBytes(
      canvasWithText(1700, 2200, [
        "Invoice number 48213",
        "Total due 129.40 EUR",
        "Thank you for your business",
      ]),
      "image/jpeg",
      0.9,
    ),
  );
  sc.addPage([612, 792]).drawImage(scanImg, { x: 0, y: 0, width: 612, height: 792 });
  const scanPdf = pdfFile(await sc.save(), "scan.pdf");

  const photoC = canvasWithText(1200, 900, ["Photo"], true);
  const jpg = new File([(await canvasBytes(photoC, "image/jpeg", 0.9)) as BlobPart], "photo.jpg", {
    type: "image/jpeg",
  });
  const png = new File(
    [(await canvasBytes(canvasWithText(800, 600, ["Screenshot"]), "image/png")) as BlobPart],
    "shot.png",
    { type: "image/png" },
  );
  const md = new File(
    ["# Title\n\nSome **bold** text.\n\n- one\n- two\n\n```\ncode()\n```\n"],
    "notes.md",
    { type: "text/markdown" },
  );
  const txt = new File(["Line one\nLine two\n\nLine four"], "plain.txt", { type: "text/plain" });
  const csv = new File(['Name,Qty,Note\nWidget,4,"has, comma"\nGadget,2,ok\n'], "data.csv", {
    type: "text/csv",
  });
  return { text, formPdf, imagePdf, scanPdf, jpg, png, md, txt, csv };
}

type Fx = Awaited<ReturnType<typeof fixtures>>;

/** Inputs and option overrides per tool. */
function plan(fx: Fx, slug: string): { files: File[]; opts?: Opts } {
  switch (slug) {
    case "merge-pdf":
      return { files: [fx.text, fx.formPdf] };
    case "compare-pdf":
      return { files: [fx.text, fx.imagePdf] };
    case "split-pdf":
      return { files: [fx.text], opts: { mode: "ranges", ranges: "1, 2-3" } };
    case "redact-pdf":
      return { files: [fx.text], opts: { terms: "John Smith", emails: true } };
    case "protect-pdf":
      return { files: [fx.text], opts: { password: "pw-123" } };
    case "ocr-pdf":
      return { files: [fx.scanPdf] };
    case "flatten-pdf":
      return { files: [fx.formPdf] };
    case "compress-pdf":
      return { files: [fx.imagePdf] };
    case "scan-to-pdf":
    case "jpg-to-pdf":
      return { files: [fx.jpg] };
    case "png-to-pdf":
      return { files: [fx.png] };
    case "images-to-pdf":
      return { files: [fx.jpg, fx.png] };
    case "markdown-to-pdf":
      return { files: [fx.md] };
    case "txt-to-pdf":
      return { files: [fx.txt] };
    case "csv-to-pdf":
      return { files: [fx.csv] };
    case "edit-metadata":
      return { files: [fx.text], opts: { title: "New title", author: "Tester" } };
    default:
      return { files: [fx.text] };
  }
}

export interface Report {
  slug: string;
  ok: boolean;
  ms: number;
  error?: string;
  outputs: { name: string; size: number; pages?: number; text?: string }[];
  inputSize: number;
}

async function inspect(o: OutFile) {
  const info: Report["outputs"][number] = { name: o.name, size: o.blob.size };
  if (o.name.endsWith(".pdf")) {
    const js = await getPdfjs();
    const bytes = new Uint8Array(await o.blob.arrayBuffer());
    try {
      const d = await js.getDocument({ data: bytes, ...PDFJS_ASSETS }).promise;
      info.pages = d.numPages;
      const tc = await (await d.getPage(1)).getTextContent();
      info.text = (tc.items as { str?: string }[])
        .map((i) => i.str ?? "")
        .join(" ")
        .slice(0, 120);
      await d.destroy();
    } catch (e) {
      info.text = `<<${(e as Error).name}: ${(e as Error).message}>>`;
    }
  } else if (/\.(txt|md|csv|html)$/.test(o.name)) {
    info.text = (await o.blob.text()).slice(0, 120);
  }
  return info;
}

export async function runOne(slug: string, fx?: Fx, extra?: Opts): Promise<Report> {
  const { runTool } = await import("@/tools/runners");
  const tool = TOOLS.find((t) => t.slug === slug)!;
  const f = fx ?? (await fixtures());
  const p = plan(f, slug);
  const opts = { ...defaultOptions(tool), ...p.opts, ...extra };
  const t0 = performance.now();
  try {
    const out = await runTool(slug, p.files, opts);
    return {
      slug,
      ok: true,
      ms: Math.round(performance.now() - t0),
      inputSize: p.files[0]!.size,
      outputs: await Promise.all(out.map(inspect)),
    };
  } catch (e) {
    return {
      slug,
      ok: false,
      ms: Math.round(performance.now() - t0),
      inputSize: p.files[0]!.size,
      error: (e as Error).message,
      outputs: [],
    };
  }
}

export async function runAll(skip: string[] = []) {
  const fx = await fixtures();
  const reports: Report[] = [];
  for (const t of TOOLS) {
    if (t.runtime !== "browser" || skip.includes(t.slug)) continue;
    reports.push(await runOne(t.slug, fx));
  }
  // Unlock needs a protected input.
  const { runTool } = await import("@/tools/runners");
  const [prot] = await runTool("protect-pdf", [fx.text], {
    ...defaultOptions(TOOLS.find((t) => t.slug === "protect-pdf")!),
    password: "pw-123",
  });
  const locked = new File([prot!.blob], "locked.pdf", { type: "application/pdf" });
  const t0 = performance.now();
  try {
    const out = await runTool("unlock-pdf", [locked], { password: "pw-123" });
    reports.push({
      slug: "unlock-pdf",
      ok: true,
      ms: Math.round(performance.now() - t0),
      inputSize: locked.size,
      outputs: await Promise.all(out.map(inspect)),
    });
  } catch (e) {
    reports.push({
      slug: "unlock-pdf",
      ok: false,
      ms: 0,
      inputSize: locked.size,
      error: (e as Error).message,
      outputs: [],
    });
  }
  return reports;
}

export const row = (r: Report) => ({
  tool: r.slug,
  ok: r.ok ? "✓" : "✗",
  ms: r.ms,
  in: r.inputSize,
  out: r.outputs
    .map((o) => `${o.name} ${o.size}B${o.pages != null ? ` ${o.pages}p` : ""}`)
    .join(" | ")
    .slice(0, 90),
  text: r.error ?? r.outputs[0]?.text?.slice(0, 70) ?? "",
});
