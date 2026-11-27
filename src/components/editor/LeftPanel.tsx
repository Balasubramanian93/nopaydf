import { useEffect, useState } from "react";
import { useActiveDoc, useEditor, type SearchHit } from "@/store/editor";
import { PageView } from "./PageView";
import { pageOps } from "@/editor/actions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  FilePlus2,
  LayoutGrid,
  ListTree,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  RotateCw,
  Search,
  Trash2,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { OutlineNode } from "@/engine/render";

export function LeftPanel() {
  const panel = useEditor((s) => s.leftPanel);
  const set = useEditor((s) => s.set);
  const [collapsed, setCollapsed] = useState(false);
  const tabs = [
    { id: "pages", icon: LayoutGrid, label: "Pages" },
    { id: "outline", icon: ListTree, label: "Outline" },
    { id: "search", icon: Search, label: "Search" },
  ] as const;
  if (collapsed)
    return (
      <aside
        className="flex w-11 shrink-0 flex-col items-center gap-1 border-r bg-panel py-3"
        aria-label="Navigation panel"
      >
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={() => setCollapsed(false)}
          aria-label="Show panel"
        >
          <PanelLeftOpen className="size-4" />
        </Button>
        {tabs.map((t) => (
          <Button
            key={t.id}
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t.label}
            onClick={() => {
              set("leftPanel", t.id);
              setCollapsed(false);
            }}
          >
            <t.icon className="size-4" />
          </Button>
        ))}
      </aside>
    );
  return (
    <aside
      className="flex h-full w-64 shrink-0 flex-col border-r bg-panel"
      aria-label="Navigation panel"
    >
      <div className="flex items-center gap-1 p-2">
        <div className="flex flex-1 rounded-lg bg-muted p-0.5" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={panel === t.id}
              onClick={() => set("leftPanel", t.id)}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium text-muted-foreground transition-all hover:text-foreground",
                panel === t.id && "bg-card text-foreground shadow-sm",
              )}
            >
              <t.icon className="size-3.5" />
              {t.label}
            </button>
          ))}
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          onClick={() => setCollapsed(true)}
          aria-label="Hide panel"
        >
          <PanelLeftClose className="size-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {panel === "pages" && <Thumbnails />}
        {panel === "outline" && <Outline />}
        {panel === "search" && <SearchPanel />}
      </div>
    </aside>
  );
}

function PageActions() {
  const doc = useActiveDoc();
  if (!doc) return null;
  const n = doc.selected.length;
  const acts = [
    { label: "Rotate left", icon: RotateCcw, run: () => pageOps.rotate(-90) },
    { label: "Rotate right", icon: RotateCw, run: () => pageOps.rotate(90) },
    { label: "Duplicate", icon: Copy, run: () => pageOps.duplicate() },
    { label: "Insert blank page", icon: FilePlus2, run: () => pageOps.insertBlank() },
    { label: "Delete", icon: Trash2, run: () => pageOps.remove() },
  ];
  return (
    <div className="sticky top-0 z-10 border-b bg-panel/95 px-3 py-2 backdrop-blur">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {n > 1 ? `${n} selected` : `${doc.pages.length} pages`}
        </span>
        <div className="flex">
          {acts.map((a) => (
            <Tooltip key={a.label}>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  onClick={a.run}
                  aria-label={a.label}
                >
                  <a.icon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{a.label}</TooltipContent>
            </Tooltip>
          ))}
        </div>
      </div>
    </div>
  );
}

function Thumbnails() {
  const doc = useActiveDoc();
  const viewRotation = useEditor((s) => s.viewRotation);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  if (!doc) return <p className="p-4 text-xs text-muted-foreground">No document open</p>;
  return (
    <>
      <PageActions />
      <div className="flex flex-col items-center gap-1 p-3">
        {doc.pages.map((p, i) => {
          const s = 150 / Math.max(p.width, p.height);
          return (
            <div key={p.id} className="w-full">
              <div
                className={cn(
                  "mx-auto h-0.5 w-3/4 rounded",
                  overIdx === i && dragId ? "bg-primary" : "bg-transparent",
                )}
              />
              <button
                draggable
                onDragStart={() => setDragId(p.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverIdx(i);
                }}
                onDrop={() => {
                  if (dragId) pageOps.move(dragId, i);
                  setDragId(null);
                  setOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOverIdx(null);
                }}
                onClick={(e) => {
                  const st = useEditor.getState();
                  st.toggleSelect(p.id, e.shiftKey || e.metaKey || e.ctrlKey);
                  st.goTo(i);
                }}
                aria-label={`Page ${i + 1}`}
                className={cn(
                  "relative flex w-full flex-col items-center gap-1.5 rounded-xl p-2.5 transition-colors hover:bg-muted",
                  doc.current === i && "bg-muted",
                  doc.selected.includes(p.id) && "bg-primary/10 ring-2 ring-primary",
                )}
              >
                <PageView
                  page={p}
                  scale={s}
                  rotation={p.baseRotation + p.rotation + viewRotation}
                  interactive={false}
                  className="pointer-events-none"
                />
                <span
                  className={cn(
                    "rounded-full px-2 text-[11px] font-medium tabular-nums text-muted-foreground",
                    doc.current === i && "bg-primary text-primary-foreground",
                  )}
                >
                  {i + 1}
                </span>
              </button>
            </div>
          );
        })}
        <p className="mt-2 px-2 text-center text-[11px] text-muted-foreground">
          Drag to reorder · Shift/Ctrl-click to select several
        </p>
      </div>
    </>
  );
}

function Outline() {
  const doc = useActiveDoc();
  const [nodes, setNodes] = useState<OutlineNode[] | null>(null);
  useEffect(() => {
    if (!doc) return;
    let live = true;
    import("@/engine/render")
      .then((m) => m.getOutline(doc.primarySrc))
      .then((n) => live && setNodes(n));
    return () => {
      live = false;
    };
  }, [doc?.primarySrc]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!doc) return null;
  if (!nodes) return <p className="p-4 text-xs text-muted-foreground">Loading…</p>;
  if (!nodes.length)
    return <p className="p-4 text-xs text-muted-foreground">This document has no bookmarks.</p>;
  const jump = (n: OutlineNode) => {
    const i = doc.pages.findIndex((p) => p.srcId === doc.primarySrc && p.srcIndex === n.pageIndex);
    if (i >= 0) useEditor.getState().goTo(i);
  };
  const render = (list: OutlineNode[], depth = 0) =>
    list.map((n, k) => (
      <div key={k}>
        <button
          onClick={() => jump(n)}
          className="w-full truncate rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
          style={{ paddingLeft: 8 + depth * 12 }}
        >
          {n.title}
        </button>
        {render(n.children, depth + 1)}
      </div>
    ));
  return <div className="p-2">{render(nodes)}</div>;
}

function SearchPanel() {
  const doc = useActiveDoc();
  const { query, hits, hitIndex, set } = useEditor();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!doc) return;
    const q = query.trim().toLowerCase();
    if (q.length < 2) {
      set("hits", []);
      return;
    }
    let live = true;
    setBusy(true);
    const t = setTimeout(async () => {
      const { getPageText } = await import("@/engine/render");
      const out: SearchHit[] = [];
      for (const p of doc.pages) {
        if (!p.srcId) continue;
        for (const it of await getPageText(p.srcId, p.srcIndex)) {
          const s = it.str.toLowerCase();
          let i = s.indexOf(q);
          while (i >= 0) {
            const cw = it.w / Math.max(1, it.str.length);
            out.push({ pageId: p.id, x: it.x + i * cw, y: it.y, w: q.length * cw, h: it.h });
            i = s.indexOf(q, i + q.length);
          }
        }
        if (!live) return;
      }
      if (live) {
        set("hits", out);
        set("hitIndex", 0);
        setBusy(false);
        if (out[0]) jumpTo(out[0]);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, doc?.pages]); // eslint-disable-line react-hooks/exhaustive-deps

  const jumpTo = (h: SearchHit) => {
    const d = useEditor.getState().docs.find((x) => x.id === useEditor.getState().activeId);
    const i = d?.pages.findIndex((p) => p.id === h.pageId) ?? -1;
    if (i >= 0) useEditor.getState().goTo(i);
  };
  const step = (d: number) => {
    if (!hits.length) return;
    const n = (hitIndex + d + hits.length) % hits.length;
    set("hitIndex", n);
    jumpTo(hits[n]!);
  };

  return (
    <div className="space-y-3 p-3">
      <Input
        autoFocus
        placeholder="Search text…"
        value={query}
        onChange={(e) => set("query", e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && step(e.shiftKey ? -1 : 1)}
        aria-label="Search document"
      />
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span aria-live="polite">
          {busy
            ? "Searching…"
            : query.length >= 2
              ? `${hits.length ? hitIndex + 1 : 0} of ${hits.length}`
              : "Type at least 2 characters"}
        </span>
        <div className="flex gap-1">
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => step(-1)}
            aria-label="Previous match"
          >
            <ChevronUp className="size-4" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => step(1)}
            aria-label="Next match"
          >
            <ChevronDown className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
