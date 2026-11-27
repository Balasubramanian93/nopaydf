import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Search } from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Input } from "@/components/ui/input";
import { CATEGORIES, TOOLS } from "@/tools/catalog";

export const Route = createFileRoute("/tools/")({
  head: () => ({
    meta: [
      { title: `All PDF tools — ${TOOLS.length} free online tools | NoPayDF` },
      {
        name: "description",
        content:
          "Merge, split, compress, convert, OCR, sign, protect and edit PDFs. Every PDF tool you need, free and mostly running privately in your browser.",
      },
      { property: "og:title", content: "All PDF tools — NoPayDF" },
      {
        property: "og:description",
        content: `${TOOLS.length} free PDF tools: merge, compress, convert, OCR, sign and more.`,
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "/tools" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "/tools" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "ItemList",
          itemListElement: TOOLS.map((t, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: t.name,
            url: `/tools/${t.slug}`,
          })),
        }),
      },
    ],
  }),
  component: ToolsHub,
});

function ToolsHub() {
  const [q, setQ] = useState("");
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  return (
    <SiteLayout>
      <section className="bg-hero">
        <div className="mx-auto max-w-6xl px-6 pb-10 pt-16 text-center">
          <h1 className="font-display text-4xl font-bold tracking-tight md:text-6xl">
            Every PDF tool, in one place
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-lg text-muted-foreground">
            {TOOLS.length} tools. Most run entirely in your browser, so files stay on your device.
          </p>
          <div className="relative mx-auto mt-8 max-w-md">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search tools — e.g. compress, word, sign"
              className="h-12 rounded-full pl-11 shadow-soft"
              aria-label="Search tools"
            />
          </div>
        </div>
      </section>
      <div className="mx-auto max-w-6xl space-y-14 px-6 pb-24">
        {CATEGORIES.map((c) => {
          const list = TOOLS.filter(
            (t) => t.category === c.id && (match(t.name) || match(t.tagline)),
          );
          if (!list.length) return null;
          return (
            <section key={c.id}>
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 className="text-xl font-bold tracking-tight">{c.label}</h2>
                <p className="text-sm text-muted-foreground">{c.blurb}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {list.map((t) => (
                  <Link
                    key={t.slug}
                    to="/tools/$slug"
                    params={{ slug: t.slug }}
                    className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-soft"
                  >
                    <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                      <t.icon className="size-5" />
                    </span>
                    <span className="font-semibold">{t.name}</span>
                    <span className="text-sm text-muted-foreground">{t.tagline}</span>
                  </Link>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </SiteLayout>
  );
}
