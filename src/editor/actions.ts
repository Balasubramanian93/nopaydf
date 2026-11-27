import { toast } from "sonner";
import { useEditor } from "@/store/editor";
import { uid, type PageRef } from "@/engine/types";

const st = () => useEditor.getState();
const active = () => st().docs.find((d) => d.id === st().activeId) ?? null;

/** Password prompt hook point (set by UI). */
export let askPassword: (name: string, retry: boolean) => Promise<string | null> = async () => null;
export const setPasswordPrompt = (fn: typeof askPassword) => {
  askPassword = fn;
};

async function loadPages(file: File): Promise<{ srcId: string; pages: PageRef[] } | null> {
  const { loadSource, PasswordRequiredError, getPageExtras } = await import("@/engine/render");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const srcId = uid();
  let password: string | undefined;
  for (;;) {
    try {
      const src = await loadSource(srcId, file.name, bytes, password);
      const pages: PageRef[] = [];
      for (let i = 0; i < src.doc.numPages; i++) {
        const p = await src.doc.getPage(i + 1);
        const vp = p.getViewport({ scale: 1, rotation: 0 });
        pages.push({
          id: uid(),
          srcId,
          srcIndex: i,
          rotation: 0,
          width: vp.width,
          height: vp.height,
          baseRotation: p.rotate,
          annotations: [],
        });
      }
      // Existing form fields and links become fillable / editable.
      for (const pg of pages) {
        const ex = await getPageExtras(srcId, pg.srcIndex).catch(() => ({
          widgets: [],
          links: [],
        }));
        pg.widgets = ex.widgets;
        pg.annotations = ex.links.map((l) => ({
          id: uid(),
          kind: "link" as const,
          color: "#0090ff",
          width: 1,
          rect: l.rect,
          imported: true,
          href: l.url,
          targetPageId: l.destPage !== undefined ? pages[l.destPage]?.id : undefined,
        }));
      }
      return { srcId, pages };
    } catch (e) {
      if (e instanceof PasswordRequiredError) {
        const pw = await askPassword(file.name, e.incorrect);
        if (pw == null) return null;
        password = pw;
        continue;
      }
      toast.error(`Couldn't open ${file.name}`, { description: (e as Error).message });
      return null;
    }
  }
}

export async function openFiles(files: FileList | File[]) {
  for (const f of Array.from(files)) {
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) {
      toast.error(`${f.name} isn't a PDF`);
      continue;
    }
    const r = await loadPages(f);
    if (r) st().addDoc({ id: uid(), name: f.name, primarySrc: r.srcId, pages: r.pages });
  }
}

export async function mergeFiles(files: FileList | File[]) {
  if (!active()) return openFiles(files);
  for (const f of Array.from(files)) {
    const r = await loadPages(f);
    if (r) {
      st().commit((p) => [...p, ...r.pages]);
      toast.success(`Merged ${f.name}`);
    }
  }
}

export function pickFiles(
  cb: (f: FileList) => void,
  multiple = true,
  accept = "application/pdf,.pdf",
) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => input.files && cb(input.files);
  input.click();
}

/** Target pages: selection, else current page. */
export const targets = () => {
  const d = active();
  if (!d) return [];
  return d.selected.length ? d.selected : d.pages[d.current] ? [d.pages[d.current]!.id] : [];
};

export const pageOps = {
  rotate(delta: number) {
    const t = targets();
    st().commit((p) =>
      p.map((x) => (t.includes(x.id) ? { ...x, rotation: (x.rotation + delta + 360) % 360 } : x)),
    );
  },
  remove() {
    const d = active();
    const t = targets();
    if (!d || t.length >= d.pages.length) {
      toast.error("A document needs at least one page");
      return;
    }
    st().commit((p) => p.filter((x) => !t.includes(x.id)));
    useEditor.setState((s) => ({
      docs: s.docs.map((x) => (x.id === d.id ? { ...x, selected: [] } : x)),
    }));
  },
  duplicate() {
    const t = targets();
    st().commit((p) =>
      p.flatMap((x) =>
        t.includes(x.id)
          ? [x, { ...x, id: uid(), annotations: x.annotations.map((a) => ({ ...a, id: uid() })) }]
          : [x],
      ),
    );
  },
  insertBlank() {
    const d = active();
    if (!d) return;
    const ref = d.pages[d.current];
    st().commit((p) => {
      const i = p.findIndex((x) => x.id === ref?.id);
      const blank: PageRef = {
        id: uid(),
        srcId: null,
        srcIndex: 0,
        rotation: 0,
        width: ref?.width ?? 612,
        height: ref?.height ?? 792,
        baseRotation: 0,
        annotations: [],
      };
      return [...p.slice(0, i + 1), blank, ...p.slice(i + 1)];
    });
  },
  move(fromId: string, toIndex: number) {
    st().commit((p) => {
      const i = p.findIndex((x) => x.id === fromId);
      if (i < 0) return p;
      const [m] = p.splice(i, 1);
      p.splice(toIndex > i ? toIndex - 1 : toIndex, 0, m!);
      return p;
    });
  },
};

const baseName = () => (active()?.name ?? "document.pdf").replace(/\.pdf$/i, "");

async function exportGroups(groups: number[][], suffix: (i: number) => string) {
  const d = active();
  if (!d) return;
  const { buildPdf, download } = await import("@/engine/export");
  try {
    for (let i = 0; i < groups.length; i++) {
      download(
        await buildPdf(
          groups[i]!.map((k) => d.pages[k]!),
          { formValues: d.formValues, fileName: d.name },
        ),
        `${baseName()}${suffix(i)}.pdf`,
      );
    }
    toast.success(groups.length > 1 ? `Created ${groups.length} files` : "Download ready");
  } catch (e) {
    toast.error("Export failed", { description: (e as Error).message });
  }
}

export async function save(flatten = false) {
  const d = active();
  if (!d) return;
  const { buildPdf, download } = await import("@/engine/export");
  try {
    download(
      await buildPdf(d.pages, {
        flatten,
        formValues: d.formValues,
        decorations: d.decorations,
        fileName: d.name,
      }),
      `${baseName()}${flatten ? "-flattened" : ""}.pdf`,
    );
    useEditor.setState((s) => ({
      docs: s.docs.map((x) => (x.id === d.id ? { ...x, dirty: false } : x)),
    }));
    toast.success(flatten ? "Saved with annotations flattened" : "Saved");
  } catch (e) {
    toast.error("Couldn't save", { description: (e as Error).message });
  }
}

export function extractSelected() {
  const d = active();
  if (!d) return;
  const t = targets();
  return exportGroups(
    [d.pages.map((p, i) => (t.includes(p.id) ? i : -1)).filter((i) => i >= 0)],
    () => "-extract",
  );
}

export async function splitByRanges(input: string) {
  const d = active();
  if (!d) return;
  const { parseRanges } = await import("@/engine/export");
  const groups = parseRanges(input, d.pages.length);
  if (!groups.length) return toast.error("Enter ranges like 1-3, 5, 8-10");
  return exportGroups(groups, (i) => `-part${i + 1}`);
}

export async function splitByBookmarks() {
  const d = active();
  if (!d) return;
  const { getOutline } = await import("@/engine/render");
  const { splitAtStarts } = await import("@/engine/export");
  const outline = await getOutline(d.primarySrc);
  const starts = outline
    .map((o) => d.pages.findIndex((p) => p.srcId === d.primarySrc && p.srcIndex === o.pageIndex))
    .filter((i) => i >= 0);
  if (!starts.length) return toast.error("This document has no top-level bookmarks");
  return exportGroups(splitAtStarts(starts, d.pages.length), (i) => `-section${i + 1}`);
}

export async function splitBySize(mb: number) {
  const d = active();
  if (!d) return;
  const { splitBySize: s } = await import("@/engine/export");
  toast.info("Calculating split…");
  return exportGroups(await s(d.pages, mb * 1024 * 1024), (i) => `-part${i + 1}`);
}
