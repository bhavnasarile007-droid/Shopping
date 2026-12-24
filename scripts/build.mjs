// Builds the static site into dist/ for Netlify / Vercel.
// There is nothing to compile: this checks the scripts' syntax, then copies only the
// files the website needs (so README, supabase/, node_modules etc. are not published).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// `--seo-only` (used by `npm run dev`) writes just robots.txt + sitemap.xml into the
// project folder for the local server, using http://localhost:<PORT> as the address.
const seoOnly = process.argv.includes("--seo-only");
const out = seoOnly ? root : join(root, "dist");
if (seoOnly && !process.env.SITE_URL) process.env.SITE_URL = `http://localhost:${process.env.PORT || 3000}`;

const SITE_FILES = [
  "index.html",
  "admin.html",
  "404.html",
  "privacy.html",
  "terms.html",
  "settings.html",
  "orders.html",
  "google0a513683fdd39370.html",
  "19560da882ae43ef85ea28acd20f1039.txt",
  "styles.css",
  "admin.css",
  "site-chrome.js",
  "app.js",
  "account-pages.js",
  "account-common.js",
  "admin.js",
  "admin-promotions.js",
  "admin-availability.js",
  "availability.html",
  "availability.css",
  "availability.js",
  "availability-render.js",
  "promotions.js",
  "promotion-render.js",
  "promotions.css",
  "supabase-client.js",
  "store-colors.js",
  "admin-store-colors.js",
  "supabase-config.js",
  "hero-particles.js",
  "spiral-loader.js",
  "spiral-loader.css",
  "theme.js",
  "OneSignalSDKWorker.js",
  "upi-qr.jpg",
  "logo.png",
  "favicon-32.png",
  "favicon-192.png",
  "apple-touch-icon.png",
  "icon-512.png",
  "og-image.png"
];

if (!seoOnly) {
  for (const file of SITE_FILES.filter(f => f.endsWith(".js"))) {
    execFileSync(process.execPath, ["--check", join(root, file)], { stdio: "inherit" });
  }

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const file of SITE_FILES) {
    const from = join(root, file);
    if (!existsSync(from)) throw new Error(`Missing site file: ${file}`);
    cpSync(from, join(out, file));
  }
}

// ---- robots.txt + sitemap.xml ----
// The site's public address comes from SITE_URL if set, otherwise from the host:
// Netlify sets URL (the main production URL), Vercel sets VERCEL_PROJECT_PRODUCTION_URL.
const siteUrl = (
  process.env.SITE_URL ||
  process.env.URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "")
).replace(/\/+$/, "");

// Deploy previews and branch deploys must not be indexed (Netlify CONTEXT, Vercel VERCEL_ENV).
const isPreview =
  (process.env.CONTEXT && process.env.CONTEXT !== "production") ||
  (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production");

// Public, indexable pages. The shop itself uses #hash routes, which are all part of "/".
// admin.html, 404.html and availability.html are left out on purpose (they also send noindex).
// While the store is closed, "/" itself serves the availability page (netlify/edge-functions/site-availability.js).
const PAGES = [
  { path: "/", file: "index.html", changefreq: "daily", priority: "1.0" },
  { path: "/privacy", file: "privacy.html", changefreq: "yearly", priority: "0.3" },
  { path: "/terms", file: "terms.html", changefreq: "yearly", priority: "0.3" }
];

function lastModified(file) {
  try {
    const iso = execFileSync("git", ["log", "-1", "--format=%cI", "--", file], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (iso) return iso.slice(0, 10);
  } catch {}
  return statSync(join(root, file)).mtime.toISOString().slice(0, 10);
}

const robots = isPreview
  ? "# Preview deploy: keep it out of search results.\nUser-agent: *\nDisallow: /\n"
  : [
      "User-agent: *",
      "Allow: /",
      "Disallow: /admin.html",
      "Disallow: /admin",
      "Disallow: /availability.html",
      "",
      siteUrl ? `Sitemap: ${siteUrl}/sitemap.xml` : "# Set SITE_URL to add the Sitemap line.",
      ""
    ].join("\n");
writeFileSync(join(out, "robots.txt"), robots);

// Link previews need the full address of the preview image.
if (siteUrl && !seoOnly) {
  const indexOut = join(out, "index.html");
  writeFileSync(indexOut, readFileSync(indexOut, "utf8")
    .replace('content="og-image.png"', `content="${siteUrl}/og-image.png"`)
    // Structured data (JSON-LD) wants full addresses for the store and its logo.
    .replace('"url": "/"', `"url": "${siteUrl}/"`)
    .replace('"logo": "/logo.png"', `"logo": "${siteUrl}/logo.png"`));
}

if (siteUrl) {
  const xmlEscape = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const urls = PAGES.map(p => [
    "  <url>",
    `    <loc>${xmlEscape(siteUrl + p.path)}</loc>`,
    `    <lastmod>${lastModified(p.file)}</lastmod>`,
    `    <changefreq>${p.changefreq}</changefreq>`,
    `    <priority>${p.priority}</priority>`,
    "  </url>"
  ].join("\n")).join("\n");
  writeFileSync(join(out, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  console.log(`Wrote robots.txt and sitemap.xml for ${siteUrl}${isPreview ? " (preview: indexing blocked)" : ""}`);
} else {
  console.warn("No SITE_URL / URL / VERCEL_PROJECT_PRODUCTION_URL set: wrote robots.txt without a sitemap. Set SITE_URL=https://your-domain to generate sitemap.xml.");
}

if (!seoOnly) console.log(`Built ${SITE_FILES.length} files into dist/`);
