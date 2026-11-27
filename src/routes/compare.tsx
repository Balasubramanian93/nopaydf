import { createFileRoute } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Check, Minus } from "lucide-react";

export const Route = createFileRoute("/compare")({
  head: () => ({
    meta: [
      { title: "NoPayDF vs Acrobat, Foxit & Smallpdf" },
      {
        name: "description",
        content:
          "How NoPayDF compares with desktop and online PDF tools on privacy, speed and price.",
      },
      { property: "og:title", content: "NoPayDF vs Acrobat, Foxit & Smallpdf" },
      {
        property: "og:description",
        content: "A side-by-side look at privacy, features and pricing.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Compare,
});

const cols = ["NoPayDF", "Acrobat", "Foxit", "Smallpdf"];
const rows: [string, (boolean | string)[]][] = [
  ["Works in the browser, no install", [true, "Partial", "Partial", true]],
  ["Files processed on your device", [true, false, false, false]],
  ["Standard PDF annotations", [true, true, true, "Limited"]],
  ["Merge, split, reorder pages", [true, true, true, true]],
  ["Split by bookmarks or file size", [true, true, true, false]],
  ["Command palette & shortcuts", [true, "Partial", "Partial", false]],
  ["Free, no account, no watermark", [true, false, false, "Limited"]],
  ["Open source (MIT)", [true, false, false, false]],
];

function Cell({ v }: { v: boolean | string }) {
  if (v === true) return <Check className="mx-auto size-4 text-primary" aria-label="Yes" />;
  if (v === false)
    return <Minus className="mx-auto size-4 text-muted-foreground" aria-label="No" />;
  return <span className="text-xs text-muted-foreground">{v}</span>;
}

function Compare() {
  return (
    <SiteLayout>
      <div className="mx-auto max-w-5xl px-6 py-20">
        <h1 className="font-display text-6xl tracking-tight">How we compare</h1>
        <p className="mt-4 max-w-xl text-muted-foreground">
          A general summary based on publicly described capabilities; details vary by plan and
          version.
        </p>
        <div className="mt-12 overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="p-4 text-left font-medium text-muted-foreground">Capability</th>
                {cols.map((c, i) => (
                  <th
                    key={c}
                    className={`p-4 text-center font-semibold ${i === 0 ? "text-primary" : ""}`}
                  >
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, vals]) => (
                <tr key={label} className="border-b last:border-0">
                  <td className="p-4">{label}</td>
                  {vals.map((v, i) => (
                    <td key={i} className={`p-4 text-center ${i === 0 ? "bg-primary/5" : ""}`}>
                      <Cell v={v} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </SiteLayout>
  );
}
