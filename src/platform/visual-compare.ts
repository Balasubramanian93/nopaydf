import { getPdfjs, PDFJS_ASSETS } from "@/engine/render";
export async function visualCompare(files: File[], onProgress: (p: number) => void) {
  const a = files[0],
    b = files[1];
  if (!a || !b) throw new Error("Choose two PDFs");
  const js = await getPdfjs();
  const docs = await Promise.all(
    [a, b].map(
      async (f) =>
        js.getDocument({ data: new Uint8Array(await f.arrayBuffer()), ...PDFJS_ASSETS }).promise,
    ),
  );
  const images: { left: string; right: string; page: number; changed: number }[] = [];
  try {
    for (let i = 0; i < Math.max(...docs.map((d) => d.numPages)); i++) {
      const pages = await Promise.all(docs.map((d) => (i < d.numPages ? d.getPage(i + 1) : null)));
      const dimensions = pages.map((p) => p?.getViewport({ scale: 1 }));
      const width = Math.ceil(Math.max(...dimensions.map((v) => v?.width ?? 0))),
        height = Math.ceil(Math.max(...dimensions.map((v) => v?.height ?? 0)));
      const canvases = await Promise.all(
        pages.map(async (p) => {
          const c = document.createElement("canvas");
          c.width = width;
          c.height = height;
          const ctx = c.getContext("2d");
          if (!ctx) throw new Error("Canvas unavailable");
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, width, height);
          if (p)
            await p.render({ canvasContext: ctx, viewport: p.getViewport({ scale: 1 }) }).promise;
          return c;
        }),
      );
      const left = canvases[0],
        right = canvases[1];
      if (!left || !right) continue;
      const lc = left.getContext("2d"),
        rc = right.getContext("2d");
      if (!lc || !rc) continue;
      const li = lc.getImageData(0, 0, width, height),
        ri = rc.getImageData(0, 0, width, height);
      let count = 0;
      for (let k = 0; k < li.data.length; k += 4) {
        if (
          Math.max(
            Math.abs((li.data[k] ?? 0) - (ri.data[k] ?? 0)),
            Math.abs((li.data[k + 1] ?? 0) - (ri.data[k + 1] ?? 0)),
            Math.abs((li.data[k + 2] ?? 0) - (ri.data[k + 2] ?? 0)),
          ) > 40
        ) {
          count++;
          li.data[k] = 255;
          li.data[k + 1] = 80;
          li.data[k + 2] = 70;
          ri.data[k] = 45;
          ri.data[k + 1] = 180;
          ri.data[k + 2] = 125;
        }
      }
      lc.putImageData(li, 0, 0);
      rc.putImageData(ri, 0, 0);
      images.push({
        left: left.toDataURL("image/png"),
        right: right.toDataURL("image/png"),
        page: i + 1,
        changed: count,
      });
      onProgress(((i + 1) / Math.max(...docs.map((d) => d.numPages))) * 100);
    }
  } finally {
    await Promise.all(docs.map((d) => d.destroy()));
  }
  return images;
}
