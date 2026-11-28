# NoPayDF

**Free, open-source PDF editor and tools that run entirely in your browser.**
Your files are never uploaded and never stored: they are read into the tab's
memory, processed there, and handed back to you as a download.

**Plus free DocuSign-style e-signatures** — send a PDF to several people, they
sign from private links, and everyone gets the sealed PDF with a certificate of
completion. End-to-end encrypted: the server relays ciphertext it can't read.

- Editor: annotate, highlight, draw, stamps, notes, fill and create forms, sign,
  add text and images, reorder / rotate / insert / delete pages, headers and
  footers, page numbers, Bates numbering, watermarks, merge and split.
- 40 single-purpose tools: merge, split, compress, OCR (7 languages), redact,
  protect / unlock (AES), digital signatures (PAdES) and signature validation,
  compare, crop, flatten, repair, metadata, scan to PDF,
  and conversions between PDF and JPG / PNG / TIFF / HTML / Markdown / TXT /
  EPUB / CSV.
- **Request signatures** (like DocuSign / BoldSign / Adobe Sign): signers in
  order or in parallel; signature, initials, date, name, email, text and
  checkbox fields; typed / drawn / uploaded signatures; email invites,
  reminders, decline, cancel, expiry; certificate of completion with audit trail;
  PAdES-sealed final PDF. No accounts.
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
  hashes). It enforces routing order, roles, expiry and rate limits, and deletes
  envelopes 30 days after completion.
- Sequential routing: when a signer finishes, their browser asks the relay to
  email the next signer using a link that was sealed to the server's mail key
  (RSA-OAEP + AES-GCM), so signers can't read each other's links.
- The last signer's browser stamps all fields, appends the certificate of
  completion and seals the PDF (PAdES, ETSI.CAdES.detached). The relay signs
  only the SHA-256 digest; it never sees the document.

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

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | API key from [resend.com](https://resend.com) (free tier: 3,000 emails/month) |
| `MAIL_FROM` | Sender address on a domain you verified in Resend, e.g. `NoPayDF Sign <sign@yourdomain.com>` |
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
