// Runs after `vite build`. Writes, from the tool catalog:
//  - dist/tools/<slug>/index.html — the app shell with that tool's title and
//    description, so search engines and link previews see real metadata;
//  - dist/sitemap.xml and the Sitemap line in robots.txt.
// Set SITE_URL to your public address, e.g. SITE_URL=https://nopaydf.org
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const site = (process.env.SITE_URL || process.env.URL || "https://nopaydf.netlify.app").replace(
  /\/$/,
  "",
);

// The catalog is TypeScript; read the plain fields we need without executing it.
const catalog = await readFile(join(root, "src/tools/catalog.ts"), "utf8");
const tools = [
  ...catalog.matchAll(
    /slug: "([^"]+)",\s*name: "([^"]+)",\s*headline:\s*"([^"]+)",\s*tagline:\s*"[^"]*",\s*description:\s*"([^"]+)"/g,
  ),
].map(([, slug, name, headline, description]) => ({ slug, name, headline, description }));
if (tools.length < 10)
  throw new Error(`postbuild: only found ${tools.length} tools in the catalog`);

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const shell = await readFile(join(dist, "index.html"), "utf8");
const withMeta = (title, description, path) =>
  shell
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(
      /<meta name="description" content="[^"]*" \/>/,
      `<meta name="description" content="${esc(description)}" />`,
    )
    .replace(
      "</head>",
      `  <link rel="canonical" href="${site}${path}" />\n    <meta property="og:title" content="${esc(title)}" />\n    <meta property="og:description" content="${esc(description)}" />\n  </head>`,
    );

for (const t of tools) {
  const dir = join(dist, "tools", t.slug);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "index.html"),
    withMeta(`${t.headline} — free, no upload | NoPayDF`, t.description, `/tools/${t.slug}`),
  );
}

const pages = [
  "/",
  "/editor",
  "/tools",
  "/workflows",
  "/features",
  "/compare",
  "/privacy",
  "/docs",
  ...tools.map((t) => `/tools/${t.slug}`),
];
const today = new Date().toISOString().slice(0, 10);
await writeFile(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `  <url><loc>${site}${p}</loc><lastmod>${today}</lastmod></url>`).join("\n")}\n</urlset>\n`,
);
const robots = await readFile(join(dist, "robots.txt"), "utf8");
await writeFile(join(dist, "robots.txt"), `${robots.trimEnd()}\n\nSitemap: ${site}/sitemap.xml\n`);

console.log(`postbuild: ${tools.length} tool pages + sitemap for ${site}`);
