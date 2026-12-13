// Builds the static site into dist/ for Netlify / Vercel.
// There is nothing to compile: this checks the scripts' syntax, then copies only the
// files the website needs (so README, supabase/, node_modules etc. are not published).
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");

const SITE_FILES = [
  "index.html",
  "admin.html",
  "404.html",
  "styles.css",
  "admin.css",
  "app.js",
  "admin.js",
  "supabase-client.js",
  "supabase-config.js",
  "hero-particles.js"
];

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
console.log(`Built ${SITE_FILES.length} files into dist/`);
