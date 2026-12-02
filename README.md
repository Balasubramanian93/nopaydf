# NoPayDF

**Free, open-source PDF editor and tools that run entirely in your browser.**
Your files are never uploaded and never stored: they are read into the tab's
memory, processed there, and handed back to you as a download.

**Plus free e-signatures that work like Adobe Acrobat Sign** — send a PDF to
several people, they sign from private links, and everyone gets the sealed PDF
with its final audit report. End-to-end encrypted by default: the server relays
ciphertext it can't read.

- Editor: annotate, highlight, draw, stamps, notes, fill and create forms, sign,
  add text and images, reorder / rotate / insert / delete pages, headers and
  footers, page numbers, Bates numbering, watermarks, merge and split.
- 40 single-purpose tools: merge, split, compress, OCR (7 languages), redact,
  protect / unlock (AES), digital signatures (PAdES) and signature validation,
  compare, crop, flatten, repair, metadata, scan to PDF,
  and conversions between PDF and JPG / PNG / TIFF / HTML / Markdown / TXT /
  EPUB / CSV.
- **Request signatures** (modelled on Adobe Acrobat Sign): roles Signer,
  Approver, Acceptor, Form Filler, Certified Recipient and Delegator; order
  numbers with parallel groups; 20 field types (signature, initials, stamp,
  name, email, company, title, dates, text / number with validation, checkbox,
  radio, dropdown, image, attachment, link, participation stamp, transaction
  number); email, password or email one-time-password authentication; decline,
  delegate, replace recipient, cancel, expiry; automatic and manual reminders;
  CC; final audit report and a certified (DocMDP) PAdES-sealed PDF. No
  accounts.
- Batch mode and reusable multi-step workflows.
- Works offline after the first visit (installable PWA).
- No accounts, no cookies, no analytics, no third-party requests.

## How the privacy promise is enforced

"We don't upload your files" is only worth something if it can be checked, so:

1. **No backend for the tools.** The tools and editor never call a server.
   The only server code is the e-sign relay (`netlify/`), which receives only
   end-to-end encrypted data — see "E-signatures" below.
2. **The browser blocks outbound traffic.** Every page is served with a
   Content-Security-Policy (see [`public/_headers`](public/_headers)) whose
   `connect-src`, `img-src`, `font-src` and `form-action` only allow the site
   itself. Even buggy or malicious code could not send data to another server.
3. **Everything is self-hosted.** Fonts, the pdf.js worker and character maps,
   and the Tesseract OCR engine with its language models are bundled into the
   build. Nothing is fetched from a CDN.
4. **Nothing is persisted.** No `localStorage`, `sessionStorage`, IndexedDB or
   cookies are used for content. OCR language data is loaded with
   `cacheMethod: "none"`. The service worker caches application code only.
5. **Anyone can verify it.** Open DevTools → Network while using any tool: every
   request goes to the site's own origin and none carries your document.

See the in-app [Privacy page](src/routes/privacy.tsx) for the user-facing
version, including what a web host can see (standard access logs, never files).

## Run it locally

```sh
npm install
npm run dev        # development server
npm run build      # type-check, production build, tool pages + sitemap
npm run preview    # serve dist/ with the same security headers as production
npm test
```

Requires Node.js 22+.

## E-signatures: how they work

- The sender's browser encrypts the PDF and the envelope (signers, fields) with
  AES-256-GCM. Signer links look like `/sign/<id>#k=<key>&t=<token>`; the part
  after `#` is never sent to the server.
- The relay (`netlify/lib/esign.ts`, Netlify Functions + Netlify Blobs) stores
  ciphertext, hashed access tokens and the audit trail (server timestamps, IPs,
  authentication method, hashes). It enforces routing order, roles,
  authentication, expiry and rate limits, and deletes agreements 30 days after
  completion (7 days after decline / cancel / expiry).
- Routing: when a participant finishes, their browser asks the relay to email
  the next step using links that were sealed to the server's mail key
  (RSA-OAEP + AES-GCM), so participants can't read each other's links. The
  relay unseals them only while sending.
- Signature, initials and stamp fields are applied individually. New submissions
  include only the selected fields on later signers' copies and in the final
  PDF; older submissions retain their original rendering behavior.
- Senders may opt in to a signature frame (off by default). It includes the
  signer's supplied name and email, the server-recorded completion time, and
  a random reference ID also printed in the audit report. The frame and ID do
  not verify the signer's identity. Signature fields must be at least
  220 × 90 PDF points; frame text currently supports Western European
  characters and must fit inside the field. The signer is warned before
  submitting if the details cannot be rendered.
- The last participant's browser stamps all fields, appends the final audit
  report and certifies the PDF (PAdES, ETSI.CAdES.detached, DocMDP P=2). The
  relay signs only the SHA-256 digest; it never sees the document. If an earlier
  submission cannot be loaded or decrypted, signing or final filing stops with
  an error rather than silently omitting it. Once the problem is resolved, a
  participant can use "Finish filing" or the sender can retry from Manage.
- **Opt-in features that relax end-to-end encryption** (off by default,
  disclosed to the sender and on the Privacy page), because Acrobat Sign has
  them and they can't work otherwise:
  - _Automatic reminders_ (and reminders scheduled from the Manage page): the
    relay keeps pending recipients' sealed links — which contain the document
    key — so it can email them on a schedule.
  - _One-time password via email_: the relay keeps the recipient's sealed
    address to send a code when they open the agreement.
  - _Attach the signed PDF to the completion email_: the final PDF passes
    through the relay and Resend in transit.

  Sealed data is deleted as soon as it's no longer needed (the recipient
  finishes, the reminder stops or the agreement ends).

- Not matched (yet): SMS / phone, knowledge-based and government-ID
  authentication and digital-identity signing (need paid providers);
  templates, bulk send and web forms (need accounts); password-protecting the
  final PDF, languages other than English, saving drafts. The default seal is
  self-signed, so Acrobat shows it as "validity unknown" until you configure an
  AATL certificate.

## Deploy (free)

NoPayDF is configured for **Netlify** ([`netlify.toml`](netlify.toml)):

1. Push this repository to GitHub.
2. In Netlify: _Add new site → Import an existing project →_ pick the repo.
   Build command `npm run build`, publish directory `dist` (both read from
   `netlify.toml`).
3. Set the environment variable `SITE_URL` to your final address (used for the
   sitemap and canonical links). Netlify's own `URL` variable is used if unset.

### E-signature setup (optional, recommended)

Signing works without any configuration: senders copy the links and share them.
To send emails automatically, and to use your own seal certificate, set these in
Netlify → Site configuration → Environment variables:

| Variable                        | Value                                                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RESEND_API_KEY`                | API key from [resend.com](https://resend.com) (free tier: 3,000 emails/month)                                                                                                                                                  |
| `MAIL_FROM`                     | Sender address on a domain you verified in Resend, e.g. `NoPayDF Sign <sign@yourdomain.com>`                                                                                                                                   |
| `SEAL_KEY_PEM`, `SEAL_CERT_PEM` | Optional. RSA key + certificate (PEM) for the completion seal. Without them a self-signed "NoPayDF Sign Seal" is generated on first use; use a certificate from an Adobe-trusted (AATL) provider for a green check in Acrobat. |

Netlify Blobs needs no setup. Envelope storage counts toward Netlify's free
tier limits.

Do **not** enable Netlify Forms, Identity or Analytics scripts. The same build
also works on Cloudflare Pages, which reads the same `_headers` file.

## Architecture

| Path                    | What lives there                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `src/engine/`           | Framework-agnostic PDF core (pdf.js rendering, pdf-lib export). No React imports.         |
| `src/editor/`           | Tool and command registry, editor actions.                                                |
| `src/store/editor.ts`   | Editor state (zustand). Edits go through `commit()` for complete undo/redo.               |
| `src/tools/catalog.ts`  | Single source for every hub tool: pages, FAQ, sitemap and chaining are generated from it. |
| `src/tools/runners.ts`  | Tool implementations (browser-only, dynamically imported).                                |
| `src/routes/`           | Pages (TanStack Router, file-based).                                                      |
| `scripts/postbuild.mjs` | Pre-renders per-tool HTML metadata and the sitemap.                                       |
| `public/_headers`       | Security headers, including the Content-Security-Policy.                                  |

Rules for contributors are in [AGENTS.md](AGENTS.md) and the plan is in
[roadmap.md](roadmap.md).

## Known limitations (being worked on)

Honest list — see the roadmap for how each one gets fixed:

- **Redaction** removes text from fonts it can map to Unicode. For the rare
  font it can't read, the independent check catches any match left behind and
  converts just that page to an image.
- **Compression** doesn't subset fonts yet, so text-heavy files shrink less
  than with Acrobat.
- **Editing existing text** draws new text over a white box; the original text
  remains in the file underneath.
- **Office formats** (Word / Excel / PowerPoint) and **PDF/A** are not supported
  yet: they previously relied on a server and were removed.
- **Digital signatures** support RSA certificates (.p12 / .pfx); signature
  validation checks integrity, not trust chains or revocation (that needs
  network access).

## License

[MIT](LICENSE). Third-party components keep their own licenses: pdf.js and
Tesseract (Apache-2.0), pdf-lib (MIT), fonts (SIL Open Font License, and
Apache-2.0 for Homemade Apple).
