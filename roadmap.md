# Roadmap

Goal: match what Adobe Acrobat, Foxit, Syncfusion and Telerik offer, as free
MIT-licensed software where every byte of every document is processed in the
browser. Phases are ordered so each one ships something usable.

## Phase 0 — Browser-only foundation ✅

- [x] Remove all server features (accounts, cloud library, share links, e-sign
      backend, AI gateway, CloudConvert, Stripe)
- [x] Static Vite build; Netlify config; pre-rendered tool pages + sitemap
- [x] Strict Content-Security-Policy; self-hosted fonts, pdf.js assets, OCR engine
      and language data; no persistence of user content
- [x] MIT license, privacy page, contributor rules

## Phase 1 — New engine (PDFium compiled to WebAssembly)

- [ ] Integrate PDFium WASM (BSD/Apache) behind `src/engine/` as the rendering
      and editing core; keep pdf.js as a fallback during migration
- [ ] qpdf WASM (Apache-2.0): AES-256 encryption, linearization, object
      streams, structural repair
- [x] **True redaction**: glyph-level removal in content streams and form
      XObjects, image pixel scrubbing, annotation/string/metadata scrubbing,
      independent pdf.js verification with per-page raster fallback
- [ ] Redaction report (what was removed, per page)
- [x] **Real compression**: image resampling/re-encoding, stream
      recompression, duplicate removal, unused-object removal, object streams
- [ ] Font subsetting (HarfBuzz WASM), better JPEG encoder (mozjpeg WASM)
- [ ] Large-file handling: streaming page loads, memory limits on iOS Safari

## Phase 2 — Editing and signatures

- [ ] Edit existing text in content streams: glyph coverage checks, font
      fallback, paragraph reflow
- [ ] Replace / move existing images and vector objects
- [x] Certificate-based digital signatures (PAdES B-B) with a user-supplied
      .p12/.pfx; signature validation report
- [ ] ECDSA certificates; LTV (embedded revocation data)
- [ ] Optional RFC 3161 timestamps (sends only a hash — needs a documented CSP
      exception per TSA, user opt-in)
- [ ] XFDF/FDF comment import/export, measurement tools, comment summary

## Phase 3 — OCR and scans

- [ ] Deskew, despeckle, threshold for scans
- [ ] Better searchable-PDF text layer (Unicode font, accurate glyph widths)
- [ ] More OCR languages as on-demand self-hosted downloads

## Phase 4 — Compliance and conversion

- [ ] PDF/A-1b/2b/3b conversion (ICC profiles, font embedding, transparency
      flattening) and a built-in validator
- [ ] PDF/UA checker, manual tagging UI, accessibility report
- [ ] Office → PDF via LibreOffice WASM (MPL-2.0), loaded on demand
- [ ] PDF → Word / Excel / PowerPoint (layout analysis; quality target "usable")
- [ ] Visual + text compare with exportable report

## Phase 5 — On-device AI (optional, opt-in)

- [ ] Translation with Bergamot (Firefox's on-device engine, MPL-2.0)
- [ ] Summaries and Q&A with a small WebGPU model (WebLLM / transformers.js),
      downloaded only when the user asks for it

## Phase 6 — SDK

- [ ] npm package: viewer/editor as React component and web component
- [ ] Toolbar configuration, themes, RTL, i18n, events and programmatic API
- [ ] Documentation site and playground

## E-signatures (Adobe Acrobat Sign parity)

- [x] Roles: Signer, Approver, Acceptor, Form Filler, Certified Recipient,
      Delegator; order numbers with parallel groups (hybrid routing)
- [x] 20 field types incl. stamp, radio, dropdown, image, attachment, link,
      participation stamp, transaction number; validation; prefill / lock
- [x] Authentication: email, password, one-time password via email (opt-in)
- [x] Typed / drawn / uploaded signatures; Next Required navigation; Options
      menu (decline, delegate, clear data, download, history)
- [x] Email invites, CC, automatic reminders (opt-in) and Manage-page
      reminders with stop links; completion emails with optional PDF
- [x] Manage page: status, participants, replace recipient / add alternate,
      reset password, edit expiration, cancel, notes, downloads
- [x] Final audit report; certified (DocMDP) PAdES-sealed final PDF
- [x] End-to-end encryption by default; opt-ins disclosed; auto-deletion
- [ ] Password-protect the final PDF
- [ ] Languages other than English
- [ ] Save as draft / resume authoring
- [ ] "Email viewed" audit events
- [ ] Branding (logo, colours) on emails and signing pages
- [ ] AATL-trusted seal certificate option (green check in Acrobat)
- Needs a paid provider: SMS / phone authentication, KBA, government ID,
  digital-identity (cloud) signatures, SMS delivery
- Needs accounts (conflicts with "no accounts"): templates, bulk send, web forms

## Not planned (by design)

- Server-side processing of document content, accounts, cloud storage, telemetry.
- Anything that would let the e-sign relay read documents, names or emails by
  default (the only exceptions are the opt-ins listed above).
