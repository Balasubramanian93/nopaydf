import type { ReactNode } from "react";
import { SiteLayout } from "@/components/site/SiteLayout";

export const REPO = "https://github.com/Balasubramanian93/nopaydf";

/** Plain long-form page used by Terms of Use and the Consumer Disclosure. */
export function LegalPage({
  title,
  updated,
  intro,
  sections,
}: {
  title: string;
  updated: string;
  intro: ReactNode;
  sections: [string, ReactNode][];
}) {
  return (
    <SiteLayout>
      <article className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-5xl tracking-tight">{title}</h1>
        <p className="mt-3 text-xs text-muted-foreground">Last updated {updated}</p>
        <div className="mt-6 text-base leading-relaxed text-muted-foreground">{intro}</div>
        <div className="mt-10 space-y-8">
          {sections.map(([heading, body], i) => (
            <section key={heading} className="border-t pt-6">
              <h2 className="font-display text-2xl">
                {i + 1}. {heading}
              </h2>
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted-foreground [&_a]:underline [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
                {body}
              </div>
            </section>
          ))}
        </div>
      </article>
    </SiteLayout>
  );
}
