# Contributor and agent rules

NoPayDF's core promise: **documents are processed only in the browser's memory,
never uploaded, never stored.** Every change must keep that literally true.

The single exception is **Request signatures** (`/send`, `/sign/$id`,
`/envelope/$id`), which must move a document between people. It uses the
`/api` relay in `netlify/`, and only ever sends ciphertext: documents,
payloads and submissions are encrypted in the browser (`src/esign/crypto.ts`)
with keys that live in link fragments. Links that a signer forwards are sealed to
the server mail key. The relay may store hashes, timestamps and IPs for the audit
trail — never plaintext content, names or emails.

Three sender opt-ins (Acrobat Sign parity) are the only exceptions, and each is
off by default and disclosed in the UI and on `/privacy`: automatic / scheduled
reminders keep recipients' sealed links, email OTP keeps the recipient's sealed
address, and "attach the signed PDF" passes the final PDF through the relay in
transit. `scrub()` in `netlify/lib/esign.ts` deletes sealed data as soon as it is
no longer needed; keep it that way and don't add new exceptions without the same
treatment.

## Non-negotiable rules

- **No server code** beyond the e-sign relay. No other API routes, functions,
  databases, accounts, form handlers or webhooks; tools must never call `/api`.
  Relay changes need tests in `netlify/lib/esign.test.ts` and must keep it
  zero-knowledge by default (no keys, no plaintext at rest outside the opt-ins
  above).
- **No third-party requests.** Do not load scripts, fonts, styles, images, WASM
  or data from a CDN or any other origin. Bundle it, or copy it into
  `dist/vendor/` via `viteStaticCopy` in `vite.config.ts`.
- **Keep the CSP strict.** `public/_headers` must keep `connect-src`,
  `img-src`, `font-src` limited to `'self'` (plus `data:`/`blob:`) and
  `form-action 'none'`. If a feature "needs" another origin, the feature is
  wrong, not the policy.
- **No persistence of user content.** No `localStorage`, `sessionStorage`,
  IndexedDB, cookies or Cache Storage for documents, signatures, form data,
  search/redaction terms or settings derived from documents. Keep state in
  memory (zustand / module variables). Libraries that cache by default must be
  configured not to (e.g. Tesseract `cacheMethod: "none"`).
- **No telemetry.** No analytics, error-reporting services or beacons.
- **Permissive licenses only (MIT, BSD, Apache-2.0, MPL-2.0, OFL).** No GPL/AGPL
  dependencies (that rules out MuPDF and Ghostscript).
- Verify with `npm run build && npm run preview`: the preview server applies the
  production headers, so CSP violations show up in the console.

## Architecture

- `src/engine/` is the framework-agnostic PDF core (pdf.js render, pdf-lib
  export); no React imports, so it can later move into a shared package for the
  SDK. pdf.js is browser-only: import `@/engine/render` dynamically, never at
  module scope of a route. Pass `PDFJS_ASSETS` to every `getDocument` call.
- `src/editor/registry.ts` is the single registry of tools/commands; tool rail,
  shortcuts and command palette read from it — register new features there.
- Editor state lives in `src/store/editor.ts` (zustand); page/annotation edits
  go through `commit()` so undo/redo stays complete.
- Existing PDF content is not rewritten in place yet: edited text and replaced
  images are new content drawn over a white `cover` rect. (Roadmap: real
  content-stream editing with the PDFium engine.)
- Existing AcroForm fields are filled through `OpenDoc.formValues` (keyed by
  `formKey(srcId, name)`) and written via pdf-lib on save; `buildPdf` copies
  each source's pages in one pass and rebuilds the AcroForm so multi-page fields
  survive.
- Headers/footers, page numbers, Bates and watermarks are doc-level
  `decorations`, resolved per page by pure helpers in
  `src/engine/decorations.ts` (tested) and used by both preview and export.
- `src/tools/catalog.ts` is the single source for hub tools; `/tools`,
  `/tools/$slug` pages, FAQ, `scripts/postbuild.mjs` (pre-rendered metadata +
  sitemap) and "Continue with…" chaining are all generated from it — add tools
  there, not as new route files.
- Hub tool logic lives in `src/tools/runners.ts` (browser-only, dynamically
  imported).
- Files move between tools and into the editor via the in-memory `useHandoff`
  store (`src/tools/handoff.ts`), never via URLs or storage.
