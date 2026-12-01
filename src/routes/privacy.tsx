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
    "Every tool and the editor run as code inside your browser tab. PDFs are read into memory, processed there, and handed back to you as a download. The only feature that sends anything to our server is Request signatures — see below.",
  ],
  [
    "Nothing is stored",
    "Documents, signatures you draw, redaction terms and workflow templates are kept only in the tab's memory. Close or reload the tab and they are gone. We don't use cookies, localStorage, IndexedDB or any other storage for your content.",
  ],
  [
    "The browser enforces it",
    "Every page is served with a Content-Security-Policy whose connect-src is limited to this site, so your browser refuses to send data to any other server, even if code tried to. The tools never call our server at all; you can check this in your browser's developer tools (Network tab) while you work.",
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
            <h2 className="font-display text-2xl">Requesting signatures</h2>
            <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted-foreground">
              <p>
                Getting a document signed by other people means it has to reach them, so this one
                feature uses our server — but only as a relay for encrypted data:
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  Before anything is uploaded, your browser encrypts the PDF, the agreement details,
                  the participants' names and emails, the fields and every signature (AES-256-GCM).
                  The key exists only in the signing links, after the <code>#</code>, which browsers
                  never send to servers. Our server stores ciphertext it cannot read.
                </li>
                <li>
                  The server keeps an audit trail for the final audit report: timestamps, IP
                  addresses of participants, which authentication method was used and fingerprints
                  (hashes) of the encrypted files. Passwords set by the sender are stored only as a
                  one-way hash.
                </li>
                <li>
                  To email a link for you, the browser seals it to our server's mail key. The link,
                  the recipient's address, the agreement name and the sender's name are decrypted
                  only while the email is sent, and pass through our email provider (Resend); we
                  don't store them. If you'd rather they didn't, copy the links and send them
                  yourself.
                </li>
                <li>
                  The completed document is sealed with a digital signature. The seal is created
                  from a fingerprint (hash) of the file — the server never sees the document.
                </li>
                <li>
                  Everything is deleted automatically: 30 days after completion, 7 days after a
                  request is declined, cancelled or expires, and 2 days after an unsent draft.
                </li>
              </ul>
              <p className="pt-2 font-medium text-foreground">
                Optional features (off unless the sender turns them on)
              </p>
              <p>
                These work the way they do in other e-signature services, but each one means our
                server handles something it otherwise never would. The sender sees this before
                turning them on.
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>Automatic reminders</strong> (and reminders scheduled from the Manage
                  page). To email reminders while nobody has a browser open, the server keeps each
                  waiting recipient's name, email and signing link sealed to its mail key. A signing
                  link contains the document key, so while a reminder is pending the server could in
                  principle decrypt that agreement. This data is deleted as soon as the recipient
                  finishes, the reminder is stopped or the agreement ends.
                </li>
                <li>
                  <strong>One-time password via email.</strong> To send a code at the moment the
                  recipient opens the agreement, the server keeps that recipient's email address
                  sealed to its mail key until they finish. The code itself is stored only as a hash
                  and expires after 10 minutes.
                </li>
                <li>
                  <strong>Attach the signed PDF to the completion email.</strong> The completed
                  document (with its audit report) passes through our server and Resend unencrypted
                  while the emails are sent, and ends up in every participant's mailbox. We don't
                  store it. Without this option the email contains only a link.
                </li>
              </ul>
            </div>
          </section>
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
