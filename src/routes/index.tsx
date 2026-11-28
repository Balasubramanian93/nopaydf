import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Button } from "@/components/ui/button";
import { Highlighter, Layers, Lock, Scissors, Search, Zap } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "NoPayDF — The private PDF editor that runs in your browser" },
      {
        name: "description",
        content:
          "Annotate, reorganize, merge and split PDFs instantly. Everything is processed on your device.",
      },
      { property: "og:title", content: "NoPayDF — Private PDF editing in your browser" },
      {
        property: "og:description",
        content: "Annotate, reorganize, merge and split PDFs. Nothing uploaded.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Home,
});

const highlights = [
  {
    icon: Lock,
    title: "Nothing leaves your device",
    body: "Every tool runs in your browser — no uploads, accounts, cookies or analytics. Signing requests, which must reach other people, are end-to-end encrypted.",
  },
  {
    icon: Highlighter,
    title: "Real annotations",
    body: "Highlights, shapes, notes, stamps and measurements saved as standard PDF annotations.",
  },
  {
    icon: Layers,
    title: "Page control",
    body: "Reorder, rotate, duplicate, insert, extract and delete pages by drag and drop.",
  },
  {
    icon: Scissors,
    title: "Merge & split",
    body: "Combine files, or split by ranges, bookmarks or target file size.",
  },
  {
    icon: Search,
    title: "Find anything",
    body: "Full-text search with highlighted results across every page.",
  },
  {
    icon: Zap,
    title: "Keyboard first",
    body: "Shortcuts for every tool and a command palette on ⌘K.",
  },
];

function Home() {
  return (
    <SiteLayout>
      <section className="bg-hero">
        <div className="mx-auto max-w-6xl px-6 pb-20 pt-24">
          <p className="mb-6 text-sm font-medium text-primary">
            Free · Open source · Nothing uploaded
          </p>
          <h1 className="max-w-4xl font-display text-6xl leading-[0.95] tracking-tight md:text-8xl">
            Serious PDF work. <em className="text-primary">Nothing</em> leaves your desk.
          </h1>
          <p className="mt-8 max-w-xl text-lg text-muted-foreground">
            NoPayDF is a free, open-source workspace for reading, marking up and reshaping PDFs. It
            runs entirely in your browser's memory: your files are never uploaded, never stored, and
            gone when you close the tab. Need others to sign? Send it like DocuSign — free and
            end-to-end encrypted.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Button size="lg" asChild>
              <Link to="/editor">Open the editor</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link to="/tools">Browse all PDF tools</Link>
            </Button>
          </div>
          <EditorMock />
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-6 py-24">
        <h2 className="max-w-2xl font-display text-5xl tracking-tight">
          Everything you reach for, none of the bloat.
        </h2>
        <div className="mt-12 grid gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-3">
          {highlights.map((h) => (
            <div key={h.title} className="bg-card p-8">
              <h.icon className="size-5 text-primary" />
              <h3 className="mt-4 font-semibold">{h.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{h.body}</p>
            </div>
          ))}
        </div>
      </section>
    </SiteLayout>
  );
}

function EditorMock() {
  return (
    <div className="mt-16 overflow-hidden rounded-xl border bg-card shadow-page" aria-hidden>
      <div className="flex h-9 items-center gap-2 border-b px-4">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-2.5 rounded-full bg-border" />
        ))}
        <span className="ml-4 rounded bg-accent px-2 py-0.5 text-xs">contract-final.pdf</span>
      </div>
      <div className="flex h-80 bg-canvas">
        <div className="w-10 space-y-2 border-r bg-panel p-2">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className={`h-6 rounded ${i === 1 ? "bg-primary" : "bg-muted"}`} />
          ))}
        </div>
        <div className="w-32 space-y-3 border-r bg-panel p-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`h-20 rounded bg-paper shadow-page ${i === 0 ? "ring-2 ring-primary" : ""}`}
            />
          ))}
        </div>
        <div className="flex flex-1 justify-center p-6">
          <div className="w-80 space-y-2.5 bg-paper p-8 shadow-page">
            <div className="h-3 w-2/3 rounded bg-ink/80" />
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className={`h-2 rounded ${i === 3 ? "bg-mark" : "bg-ink/15"}`}
                style={{ width: `${70 + ((i * 13) % 30)}%` }}
              />
            ))}
            <div className="mt-4 inline-block -rotate-6 rounded border-2 border-primary px-3 py-1 text-xs font-extrabold tracking-widest text-primary">
              APPROVED
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
