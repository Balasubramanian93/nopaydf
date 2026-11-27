import { createFileRoute } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";
import { pageMeta } from "@/platform/meta";

export const Route = createFileRoute("/privacy")({
  head: () =>
    pageMeta(
      "Privacy",
      "NoPayDF processes every file in your browser's memory. Nothing is uploaded, nothing is stored, and the browser is told to block any attempt.",
    ),
  component: Privacy,
});

const facts: [string, string][] = [
  [
    "Your files are never uploaded",
    "Every tool and the editor run as code inside your browser tab. PDFs are read into memory, processed there, and handed back to you as a download. NoPayDF has no server that receives files — the site is a set of static files.",
  ],
  [
    "Nothing is stored",
    "Documents, signatures you draw, redaction terms and workflow templates are kept only in the tab's memory. Close or reload the tab and they are gone. We don't use cookies, localStorage, IndexedDB or any other storage for your content.",
  ],
  [
    "The browser enforces it",
    "Every page is served with a Content-Security-Policy whose connect-src is limited to this site, and this site accepts no uploads. Your browser therefore refuses to send data to any other server, even if code tried to. You can check this yourself in your browser's developer tools (Network tab) while you work.",
  ],
  [
    "No accounts, analytics or trackers",
    "There is no sign-in, no analytics script, no advertising, no third-party fonts or CDNs. Fonts, the PDF engine and the OCR engine with its language data are all served from this site.",
  ],
  [
    "Offline after the first visit",
    "The app installs a service worker that caches the application code (never your documents), so it keeps working without an internet connection.",
  ],
  [
    "Open source",
    "All of the code is published under the MIT license, so anyone can audit exactly what it does — or run their own copy.",
  ],
];

function Privacy() {
  return (
    <SiteLayout>
      <div className="mx-auto max-w-3xl px-6 py-20">
        <h1 className="font-display text-6xl tracking-tight">Privacy</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          Short version: your documents never leave your device, and we keep nothing.
        </p>
        <div className="mt-12 space-y-10">
          {facts.map(([title, body]) => (
            <section key={title} className="border-t pt-6">
              <h2 className="font-display text-2xl">{title}</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </section>
          ))}
          <section className="border-t pt-6">
            <h2 className="font-display text-2xl">What the web host can see</h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Like any website, the company that serves NoPayDF's files (our hosting provider)
              receives the standard information your browser sends when it downloads a page — your
              IP address, browser type and which page was requested — and may keep it in short-lived
              access logs. That never includes your files, their names or their contents, because
              those are never sent.
            </p>
          </section>
        </div>
      </div>
    </SiteLayout>
  );
}
