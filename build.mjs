// Baut aus der gemeinsamen Quelle (src/) beide Varianten:
//   dist/extension  – Chrome-Erweiterung (Ordner in Chrome laden)
//   dist/web        – Web-Version für das Lesezeichen (auf GitHub Pages o. Ä. hochladen)
// Aufruf: node build.mjs <App-Adresse mit / am Ende>
//   z. B.  node build.mjs https://benutzer.github.io/kundenkarte/
import fs from "node:fs";
import path from "node:path";

const APP_URL = process.argv[2] || "https://example.invalid/kundenkarte/";
const C4C_ORIGIN_RE = process.argv[3] || "^https:\\/\\/[a-z0-9-]+\\.crm\\.ondemand\\.com$";
if (!/^https?:\/\/.+\/$/.test(APP_URL)) throw new Error("App-Adresse muss mit / enden");

const root = path.dirname(new URL(import.meta.url).pathname);
const src = (f) => path.join(root, "src", f);
const plat = (p, f) => path.join(root, "platform", p, f);
const read = (f) => fs.readFileSync(f, "utf8");

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    e.isDirectory() ? copyDir(a, b) : fs.copyFileSync(a, b);
  }
}

// Gemeinsame App-Dateien
const COMMON = ["sidepanel.html", "sidepanel.css", "sidepanel.js", "c4c.js", "c4c-request.js", "plz-de.json", "README.md"];
function common(out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of COMMON) fs.copyFileSync(src(f), path.join(out, f));
  copyDir(src("vendor"), path.join(out, "vendor"));
}

// doRequest als klassisches Skript (ohne export) für Erweiterung-Menü/Brücke
const doRequestClassic = read(src("c4c-request.js")).replace("export async function doRequest", "async function doRequest");

/* ---- Erweiterung ---- */
const ext = path.join(root, "dist", "extension");
common(ext);
for (const f of ["manifest.json", "background.js", "pbi-content.js", "platform.js"]) fs.copyFileSync(plat("ext", f), path.join(ext, f));
fs.writeFileSync(path.join(ext, "c4c-menu.js"), read(src("menu-core.js")) + "\n" + read(plat("ext", "c4c-menu-start.js")));

/* ---- Web ---- */
const web = path.join(root, "dist", "web");
common(web);
fs.renameSync(path.join(web, "sidepanel.html"), path.join(web, "index.html"));
fs.writeFileSync(path.join(web, "platform.js"), read(plat("web", "platform.js")).replace("/__C4C_ORIGIN_RE__/", "/" + C4C_ORIGIN_RE + "/"));
fs.writeFileSync(path.join(web, "loader.js"),
  "/* Kundenkarte – Lesezeichen-Brücke für C4C */\n" + doRequestClassic + "\n" + read(src("menu-core.js")) + "\n" +
  read(plat("web", "loader-start.js")).replace("__APP_URL__", APP_URL));
fs.writeFileSync(path.join(web, ".nojekyll"), "");

const bookmarklet = `javascript:(()=>{if(window.__c4ck){window.__c4ck.open();return}const s=document.createElement('script');s.src='${APP_URL}loader.js?'+Date.now();document.head.appendChild(s)})();void 0;`;
fs.writeFileSync(path.join(web, "LESEZEICHEN.txt"),
  "Neues Lesezeichen anlegen, Name „Kundenkarte“, als Adresse diese Zeile eintragen:\n\n" + bookmarklet + "\n");
console.log("Erweiterung:", ext, "\nWeb:", web, "\nLesezeichen:\n" + bookmarklet);
