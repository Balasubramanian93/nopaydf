import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { ToolRunner } from "@/components/tools/ToolRunner";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { CATEGORIES, getTool, relatedTools } from "@/tools/catalog";

export const Route = createFileRoute("/tools/$slug")({
  loader: ({ params }) => {
    const t = getTool(params.slug);
    if (!t) throw notFound();
    return { slug: t.slug };
  },
  head: ({ params }) => {
    const t = getTool(params.slug);
    if (!t)
      return {
        meta: [{ title: "Tool not found — NoPayDF" }, { name: "robots", content: "noindex" }],
      };
    const title = `${t.headline} — Free & Online | NoPayDF`;
    return {
      meta: [
        { title },
        { name: "description", content: t.description },
        { property: "og:title", content: title },
        { property: "og:description", content: t.description },
        { property: "og:type", content: "website" },
        { property: "og:url", content: `/tools/${t.slug}` },
        { name: "twitter:card", content: "summary" },
      ],
      links: [{ rel: "canonical", href: `/tools/${t.slug}` }],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: t.faqs.map((f) => ({
              "@type": "Question",
              name: f.q,
              acceptedAnswer: { "@type": "Answer", text: f.a },
            })),
          }),
        },
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: t.name,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            description: t.description,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          }),
        },
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Tools", item: "/tools" },
              { "@type": "ListItem", position: 2, name: t.name, item: `/tools/${t.slug}` },
            ],
          }),
        },
      ],
    };
  },
  component: ToolPage,
  notFoundComponent: () => (
    <SiteLayout>
      <div className="mx-auto max-w-xl px-6 py-24 text-center">
        <h1 className="text-2xl font-bold">Tool not found</h1>
        <Link to="/tools" className="mt-4 inline-block text-primary">
          Browse all tools
        </Link>
      </div>
    </SiteLayout>
  ),
});

function ToolPage() {
  const { slug } = Route.useLoaderData();
  const t = getTool(slug)!;
  const cat = CATEGORIES.find((c) => c.id === t.category)!;
  return (
    <SiteLayout>
      <section className="bg-hero">
        <div className="mx-auto max-w-4xl px-6 pb-12 pt-10">
          <nav
            aria-label="Breadcrumb"
            className="mb-8 flex items-center gap-1 text-sm text-muted-foreground"
          >
            <Link to="/tools" className="hover:text-foreground">
              Tools
            </Link>
            <ChevronRight className="size-3.5" />
            <span>{cat.label}</span>
            <ChevronRight className="size-3.5" />
            <span className="text-foreground">{t.name}</span>
          </nav>
          <div className="mb-8 text-center">
            <span className="mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <t.icon className="size-7" />
            </span>
            <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl">
              {t.headline}
            </h1>
            <p className="mx-auto mt-3 max-w-xl text-lg text-muted-foreground">{t.tagline}</p>
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 text-success" />
              {t.runtime === "page"
                ? "End-to-end encrypted · we can't read your document"
                : "Runs in your browser · files never uploaded"}
            </p>
          </div>
          <ToolRunner tool={t} />
        </div>
      </section>

      <div className="mx-auto grid max-w-4xl gap-16 px-6 py-16">
        <section>
          <h2 className="text-2xl font-bold tracking-tight">How to use {t.name}</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {t.steps.map((s, i) => (
              <li key={i} className="rounded-2xl border bg-card p-5">
                <span className="flex size-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                  {i + 1}
                </span>
                <p className="mt-3 text-sm text-muted-foreground">{s}</p>
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h2 className="text-2xl font-bold tracking-tight">Frequently asked questions</h2>
          <Accordion type="single" collapsible className="mt-4">
            {t.faqs.map((f, i) => (
              <AccordionItem key={i} value={`f${i}`}>
                <AccordionTrigger className="text-left">{f.q}</AccordionTrigger>
                <AccordionContent className="text-muted-foreground">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
        <section>
          <h2 className="text-2xl font-bold tracking-tight">Related tools</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {relatedTools(t).map((r) => (
              <Link
                key={r.slug}
                to="/tools/$slug"
                params={{ slug: r.slug }}
                className="flex items-center gap-3 rounded-2xl border bg-card p-4 hover:border-primary/40 hover:shadow-soft"
              >
                <r.icon className="size-5 text-primary" />
                <span className="font-medium">{r.name}</span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </SiteLayout>
  );
}
