import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "node:fs";
import { esignDevApi } from "./netlify/lib/dev-plugin";

// NoPayDF is a static site plus one same-origin relay for end-to-end encrypted
// signing envelopes (/api, netlify/functions). Everything the app needs at
// runtime (pdf.js worker, OCR engine + language data, fonts) is bundled and
// served from the same origin, so the Content-Security-Policy can forbid every
// outbound connection. See public/_headers.

/** The "/*" block of public/_headers, so `vite preview` enforces the same policy as production. */
function siteHeaders(): Record<string, string> {
  const out: Record<string, string> = {};
  let inGlobal = false;
  for (const raw of readFileSync(new URL("./public/_headers", import.meta.url), "utf8").split(
    "\n",
  )) {
    const line = raw.trimEnd();
    if (!line || line.startsWith("#")) continue;
    if (!line.startsWith(" ")) {
      inGlobal = line === "/*";
      continue;
    }
    const i = line.indexOf(":");
    const name = line.slice(0, i).trim();
    if (inGlobal && i > 0 && name !== "Strict-Transport-Security")
      out[name] = line.slice(i + 1).trim();
  }
  return out;
}

const OCR_LANGS = ["eng", "spa", "fra", "deu", "ita", "por", "nld"];
const flat = { stripBase: true } as const;

export default defineConfig({
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    esignDevApi(),
    react(),
    tailwindcss(),
    viteStaticCopy({
      targets: [
        // pdf.js character maps and standard fonts (CJK and non-embedded fonts)
        { src: "node_modules/pdfjs-dist/cmaps/*", dest: "vendor/pdfjs/cmaps", rename: flat },
        {
          src: "node_modules/pdfjs-dist/standard_fonts/*",
          dest: "vendor/pdfjs/standard_fonts",
          rename: flat,
        },
        // Tesseract OCR worker, WebAssembly core (LSTM builds) and language models
        {
          src: "node_modules/tesseract.js/dist/worker.min.js",
          dest: "vendor/tesseract",
          rename: flat,
        },
        {
          src: "node_modules/tesseract.js-core/tesseract-core*lstm*.{js,wasm}",
          dest: "vendor/tesseract/core",
          rename: flat,
        },
        ...OCR_LANGS.map((l) => ({
          src: `node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`,
          dest: "vendor/tesseract/lang",
          rename: flat,
        })),
      ],
    }),
    VitePWA({
      strategies: "generateSW",
      filename: "sw.js",
      registerType: "autoUpdate",
      injectRegister: null,
      devOptions: { enabled: false },
      manifest: {
        name: "NoPayDF",
        short_name: "NoPayDF",
        description: "Free, open-source PDF tools that run in your browser.",
        start_url: "/editor",
        display: "standalone",
        theme_color: "#e45c3c",
        background_color: "#fafbfc",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
      workbox: {
        // App shell only. Documents are never cached: they live in memory.
        globPatterns: ["**/*.{js,css,html,png,ico,woff2,mjs}"],
        globIgnores: ["vendor/**"],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: "/index.html",
        // /api/* is the signing relay, never the app: links that open it
        // directly (e.g. "stop reminders" in emails) must reach the server.
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  resolve: { tsconfigPaths: true },
  preview: { headers: siteHeaders() },
  build: { target: "es2022", sourcemap: true },
  worker: { format: "es" },
});
