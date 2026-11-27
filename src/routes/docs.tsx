import { createFileRoute } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";

export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "Docs — NoPayDF" },
      { name: "description", content: "Guides and keyboard shortcuts for the NoPayDF editor." },
      { property: "og:title", content: "NoPayDF documentation" },
      { property: "og:description", content: "Editor guides, shortcuts and SDK previews." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Docs,
});

const shortcuts = [
  ["⌘K", "Command palette"],
  ["⌘O", "Open PDF"],
  ["⌘S / ⌘⇧S", "Save / save flattened"],
  ["⌘Z / ⌘⇧Z", "Undo / redo"],
  ["⌘F", "Search"],
  ["⌘= / ⌘-", "Zoom"],
  ["[ / ]", "Rotate page"],
  ["V H U K Q P R O L A M C N T S", "Tools"],
  ["← → / PgUp PgDn", "Previous / next page"],
  ["Delete", "Remove selected annotation"],
];

function Docs() {
  return (
    <SiteLayout>
      <div className="mx-auto max-w-3xl px-6 py-20">
        <h1 className="font-display text-6xl tracking-tight">Docs</h1>
        <p className="mt-4 text-muted-foreground">
          NoPayDF is open source. Guides and the embeddable SDK are developed in the open on GitHub.
        </p>
        <h2 className="mt-12 font-display text-3xl">Keyboard shortcuts</h2>
        <dl className="mt-4 divide-y rounded-xl border bg-card">
          {shortcuts.map(([k, v]) => (
            <div key={k} className="flex justify-between p-3 text-sm">
              <dt>{v}</dt>
              <dd>
                <kbd className="rounded bg-muted px-2 py-0.5 font-mono text-xs">{k}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </SiteLayout>
  );
}
