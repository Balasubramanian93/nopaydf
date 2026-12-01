import { createFileRoute, Link } from "@tanstack/react-router";
import { LegalPage, REPO } from "@/components/site/LegalPage";
import { pageMeta } from "@/platform/meta";

export const Route = createFileRoute("/terms")({
  head: () =>
    pageMeta(
      "Terms of Use",
      "The terms for using NoPayDF and NoPayDF Sign: free, open source, provided as is.",
    ),
  component: Terms,
});

function Terms() {
  return (
    <LegalPage
      title="Terms of Use"
      updated="December 1, 2026"
      intro={
        <p>
          NoPayDF is a free, open-source project. These terms cover the website and its PDF tools,
          and NoPayDF Sign (requesting and giving electronic signatures). By using the site you
          agree to them. If you don't agree, don't use the site — you can always run your own copy
          of the code instead.
        </p>
      }
      sections={[
        [
          "The service",
          <>
            <p>
              The PDF tools and editor run entirely in your browser; your files are not sent to us.
              NoPayDF Sign uses our server as an encrypted relay so a document can travel between
              the people who sign it. How that works, and exactly what the server can and cannot
              see, is described in the <Link to="/privacy">Privacy</Link> page, which is part of
              these terms.
            </p>
            <p>
              The service is free, has no accounts and comes with no service-level commitment. We
              may change, limit or stop any part of it at any time.
            </p>
          </>,
        ],
        [
          "Open-source license",
          <p>
            The code is published under the MIT License at <a href={REPO}>{REPO}</a>. These terms
            cover your use of this hosted website; the MIT License covers your use of the code.
          </p>,
        ],
        [
          "Your documents and your responsibilities",
          <>
            <p>
              You keep all rights to your documents. You are responsible for what you send, for
              having the right to send it, and for choosing the right people to sign it. You must
              not use the service:
            </p>
            <ul>
              <li>
                for anything unlawful, fraudulent or deceptive, including forging a signature or
                signing in someone else's name;
              </li>
              <li>to send spam, phishing or unsolicited messages, or to harass anyone;</li>
              <li>to send malware, or to attack, overload or probe the service.</li>
            </ul>
            <p>
              To keep the free service available there are limits — for example up to 25 recipients
              per agreement, about 5 MB of encrypted data per file, a limited number of agreements
              per day and emails per recipient, and a completion deadline of at most 365 days. We
              may block traffic that looks abusive.
            </p>
          </>,
        ],
        [
          "Electronic signatures",
          <>
            <p>
              NoPayDF Sign records each participant's intent to sign with an explicit action (for
              example “Click to Sign”), stores an audit trail (times, IP addresses, the
              authentication method used and fingerprints of the encrypted files) and seals the
              completed PDF with a digital signature so later changes can be detected. Each signer
              agrees to do business electronically under the{" "}
              <Link to="/consumer-disclosure">Consumer Disclosure</Link>.
            </p>
            <p>
              Whether an electronic signature is valid and enforceable for a particular document
              depends on the law that applies to it. Some documents (for example wills, some
              notarised or real-estate documents, or court orders) may require a handwritten
              signature or a qualified signature in some countries. The seal on completed documents
              uses NoPayDF's own certificate, not one issued by a certificate authority, so PDF
              readers may show it as “validity unknown”; it is not a qualified electronic signature
              under eIDAS. Deciding whether the service is suitable for your document is your
              responsibility. Nothing on this site is legal advice.
            </p>
          </>,
        ],
        [
          "Keeping a copy",
          <p>
            Agreements are deleted from the relay automatically — 30 days after completion, and 7
            days after one is declined, cancelled or expires. Because everything is end-to-end
            encrypted, we cannot recover a document, a link or a password for you. Download the
            completed PDF (it includes the audit report) and keep it.
          </p>,
        ],
        [
          "Optional features",
          <p>
            Automatic reminders, one-time passcodes by email and attaching the signed PDF to the
            completion email are off unless the sender turns them on. Turning them on lets our
            server and our email provider handle the recipients' links, addresses or the signed PDF
            as described on the <Link to="/privacy">Privacy</Link> page.
          </p>,
        ],
        [
          "No warranty",
          <p>
            The service is provided “as is” and “as available”, without warranties of any kind,
            express or implied, including merchantability, fitness for a particular purpose,
            non-infringement, availability or that results (such as compression, redaction, OCR or
            conversion) will be accurate or complete. Check the output before you rely on it —
            especially redactions.
          </p>,
        ],
        [
          "Limitation of liability",
          <p>
            To the fullest extent permitted by law, the NoPayDF contributors are not liable for any
            indirect, incidental, special, consequential or punitive damages, or for any loss of
            data, documents, profits or business, arising from your use of the service. Where
            liability cannot be excluded, it is limited to the amount you paid to use the service,
            which is zero. Some jurisdictions don't allow these limits, so they may not apply to you
            in full.
          </p>,
        ],
        [
          "Changes and contact",
          <p>
            We may update these terms; the date at the top shows the latest version, and the full
            history is in the public repository. Questions or reports of abuse:{" "}
            <a href={`${REPO}/issues`}>open an issue on GitHub</a>.
          </p>,
        ],
      ]}
    />
  );
}
