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
  "manifest.json",
  "offline.html",
  "pwa-install.js",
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
  "checkout-wave.js",
  "account-pages.js",
  "account-common.js",
  "admin.js",
  "razorpay.js",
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
  "icon-maskable-512.png",
  "og-image.png",
  "sitemap.xml",
  "robots.txt"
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

function configuredValue(name, source) {
  const match = source.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*("(?:\\\\.|[^"\\\\])*")`));
  return match ? JSON.parse(match[1]) : "";
}

async function fetchPublicProducts() {
  const config = readFileSync(join(root, "supabase-config.js"), "utf8");
  const supabaseUrl = (process.env.SUPABASE_URL || configuredValue("SUPABASE_URL", config)).replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || configuredValue("SUPABASE_ANON_KEY", config);
  if (!supabaseUrl || !anonKey) throw new Error("Supabase public URL or anon key is missing");

  const endpoint = new URL("/rest/v1/products", supabaseUrl);
  endpoint.searchParams.set("select", "*");
  endpoint.searchParams.set("active", "eq.true");
  endpoint.searchParams.set("order", "name.asc,id.asc");

  const products = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const response = await fetch(endpoint, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Range: `${offset}-${offset + pageSize - 1}`
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status}`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error("Supabase returned an invalid product list");
    products.push(...page);
    if (page.length < pageSize) break;
  }
  return products;
}

function productUrl(product, baseUrl) {
  if (product?.id === null || product?.id === undefined || String(product.id) === "") return "";
  const url = new URL("/", baseUrl);
  url.searchParams.set("product", String(product.id));
  return url.href;
}

function productImageUrl(product, baseUrl) {
  const raw = typeof product?.image === "string" ? product.image.trim() : "";
  if (!raw) return "";
  if (/^photo-[a-zA-Z0-9-]+$/.test(raw)) {
    return `https://images.unsplash.com/${raw}?auto=format&fit=crop&w=700&q=80`;
  }
  try {
    const url = new URL(raw, baseUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function productPrice(product) {
  if (product?.price === null || product?.price === undefined || String(product.price).trim() === "") return null;
  const price = typeof product.price === "number"
    ? product.price
    : Number(String(product.price).replace(/[₹,\s]/g, ""));
  return Number.isFinite(price) ? price : null;
}

function productLastModified(product, buildDate) {
  const value = product?.updated_at || product?.updatedAt;
  if (!value) return buildDate;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? buildDate : date.toISOString().slice(0, 10);
}

function jsonForHtml(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function lastModified(file) {
  try {
    const iso = execFileSync("git", ["log", "-1", "--format=%cI", "--", file], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (iso) return iso.slice(0, 10);
  } catch {}
  return statSync(join(root, file)).mtime.toISOString().slice(0, 10);
}

let products = null;
try {
  products = await fetchPublicProducts();
  console.log(`Fetched ${products.length} active products from Supabase for SEO.`);
} catch (error) {
  console.warn(`Could not fetch Supabase products for SEO; keeping the page-only sitemap and omitting the static ItemList. ${error.message}`);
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
if (!seoOnly) {
  const indexOut = join(out, "index.html");
  let indexHtml = readFileSync(indexOut, "utf8");
  if (siteUrl) {
    indexHtml = indexHtml
      .replace('content="og-image.png"', `content="${siteUrl}/og-image.png"`)
      // Structured data (JSON-LD) wants full addresses for the store and its logo.
      .replace('"url": "/"', `"url": "${siteUrl}/"`)
      .replace('"logo": "/logo.png"', `"logo": "${siteUrl}/logo.png"`);
  }
  if (products) {
    const canonical = indexHtml.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1];
    const seoBase = new URL("/", siteUrl || canonical).href;
    const itemList = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: products.slice(0, 50).map((product, index) => {
        const item = { "@type": "Product" };
        if (typeof product.name === "string" && product.name.trim()) item.name = product.name.trim();
        const image = productImageUrl(product, seoBase);
        if (image) item.image = image;
        const price = productPrice(product);
        const url = productUrl(product, seoBase);
        if (price !== null && url) {
          item.offers = {
            "@type": "Offer",
            url,
            priceCurrency: "INR",
            price
          };
          if (product.stock !== null && product.stock !== undefined && String(product.stock).trim() !== "") {
            const stock = Number(product.stock);
            if (Number.isFinite(stock)) {
              item.offers.availability = stock > 0
                ? "https://schema.org/InStock"
                : "https://schema.org/OutOfStock";
            }
          }
        }
        return { "@type": "ListItem", position: index + 1, item };
      })
    };
    const script = `  <script type="application/ld+json">${jsonForHtml(itemList)}</script>\n`;
    indexHtml = indexHtml.replace("</head>", `${script}</head>`);
  }
  writeFileSync(indexOut, indexHtml);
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
  ].join("\n"));
  if (products) {
    const imageBase = new URL("/", siteUrl).href;
    const buildDate = new Date().toISOString().slice(0, 10);
    for (const product of products) {
      const loc = productUrl(product, imageBase);
      if (!loc) continue;
      const image = productImageUrl(product, imageBase);
      urls.push([
        "  <url>",
        `    <loc>${xmlEscape(loc)}</loc>`,
        `    <lastmod>${productLastModified(product, buildDate)}</lastmod>`,
        ...(image ? ["    <image:image>", `      <image:loc>${xmlEscape(image)}</image:loc>`, "    </image:image>"] : []),
        "  </url>"
      ].join("\n"));
    }
  }
  writeFileSync(join(out, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join("\n")}\n</urlset>\n`);
  console.log(`Wrote robots.txt and sitemap.xml for ${siteUrl}${isPreview ? " (preview: indexing blocked)" : ""}${products ? ` with ${products.length} active products` : ""}`);
} else {
  console.warn("No SITE_URL / URL / VERCEL_PROJECT_PRODUCTION_URL set: wrote robots.txt without a sitemap. Set SITE_URL=https://your-domain to generate sitemap.xml.");
}

if (!seoOnly) console.log(`Built ${SITE_FILES.length} files into dist/`);
