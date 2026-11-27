import { createFileRoute } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";

export const Route = createFileRoute("/features")({
  head: () => ({
    meta: [
      { title: "Features — NoPayDF" },
      {
        name: "description",
        content: "Viewing, annotation, page management, merge and split — all in your browser.",
      },
      { property: "og:title", content: "NoPayDF features" },
      { property: "og:description", content: "Everything in NoPayDF's editor, tools hub and SDK." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Features,
});

const groups = [
  {
    title: "Viewing",
    items: [
      "Single, continuous and two-page layouts",
      "Fit to width or page, free zoom",
      "Rotate view, page navigation",
      "Thumbnails, bookmarks and full-text search",
      "Tabs for multiple documents",
    ],
  },
  {
    title: "Annotation",
    items: [
      "Highlight, underline, strikethrough, squiggly",
      "Freehand ink, rectangles, ellipses, lines, arrows",
      "Callouts, sticky notes, free text, stamps",
      "Distance measurement",
      "Saved as standard PDF annotations, or flattened",
    ],
  },
  {
    title: "Pages",
    items: [
      "Drag-and-drop reordering",
      "Rotate, duplicate, delete, insert blank pages",
      "Extract selected pages",
      "Merge multiple PDFs",
      "Split by range, bookmarks or file size",
    ],
  },
  {
    title: "Workflow",
    items: [
      "Unlimited undo and redo",
      "Keyboard shortcuts and ⌘K command palette",
      "Password-protected file support",
      "Clear messages for damaged files",
      "Light and dark themes",
    ],
  },
];

function Features() {
  return (
    <SiteLayout>
      <div className="mx-auto max-w-6xl px-6 py-20">
        <h1 className="font-display text-6xl tracking-tight">Features</h1>
        <p className="mt-4 max-w-xl text-muted-foreground">
          Everything below runs in your browser. Nothing is uploaded, and there is nothing to pay
          for.
        </p>
        <div className="mt-14 grid gap-10 md:grid-cols-2">
          {groups.map((g) => (
            <section key={g.title} className="border-t pt-6">
              <h2 className="font-display text-3xl">{g.title}</h2>
              <ul className="mt-4 space-y-2 text-sm">
                {g.items.map((i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-primary">—</span>
                    {i}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </SiteLayout>
  );
}
