// Stamps ?v=<hash> onto the local .js/.css files that index.html loads, so browsers fetch the
// new files after every deploy instead of mixing a fresh index.html with cached scripts.
// The hash covers every local asset, so any change anywhere gives a new version.
// app.js / monthly.js read their own ?v= and pass it on to config.js, monthly.css, the JSON and GIFs.
// Run before committing:  npm run version-assets   (or: node scripts/version-assets.mjs)
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const skip = /^(package(-lock)?|nodemon)\.json$/;
const files = readdirSync(root).filter((f) => /\.(js|css|json)$/.test(f) && !skip.test(f)).sort();
const assets = readdirSync(join(root, "assets")).sort().map((f) => join("assets", f));
const hash = createHash("sha1");
for (const f of [...files, ...assets]) hash.update(f).update(readFileSync(join(root, f)));
const v = hash.digest("hex").slice(0, 8);

const indexPath = join(root, "index.html");
const html = readFileSync(indexPath, "utf8");
const out = html.replace(/(src|href)="(?!https?:|\/\/)([^"?#]+\.(?:js|css))(?:\?v=[^"]*)?"/g, `$1="$2?v=${v}"`);
if (out !== html) { writeFileSync(indexPath, out); console.log(`index.html assets -> ?v=${v}`); }
else console.log(`assets already at ?v=${v}`);
