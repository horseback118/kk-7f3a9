// C4C-Zugriff über deine bestehende Sitzung (auch SSO). Kein Server, kein Proxy.
// Wie der Aufruf in die C4C-Seite gelangt, regelt platform.js:
//  - Erweiterung: Ausführung im C4C-Tab per chrome.scripting
//  - Web/Lesezeichen: Nachricht an die Brücke im C4C-Tab (postMessage)
import { platform } from "./platform.js";

const DEFAULT_PATH = "/sap/c4c/odata/v1/c4codataapi/";

// Aus der eingetragenen Adresse die Service-URL bilden.
// Akzeptiert z. B.:
//   https://myXXXX.crm.ondemand.com
//   https://myXXXX-sso.crm.ondemand.com/sap/c4c/odata-sso/v1
//   https://myXXXX-sso.crm.ondemand.com/sap/c4c/odata-sso/v1/c4codataapi/
export function serviceRoot(input) {
  const u = new URL(String(input || "").trim());
  let path = u.pathname.replace(/\/+$/, "");
  // SSO-Hosts (…-sso.crm.ondemand.com) nutzen den SSO-Pfad, sonst kommt die Passwortabfrage.
  if (!path) path = /-sso\./.test(u.hostname) ? "/sap/c4c/odata-sso/v1/c4codataapi/" : DEFAULT_PATH;
  else if (/\/v1$/.test(path)) path += "/c4codataapi/";
  if (!path.endsWith("/")) path += "/";
  return u.origin + path;
}

export class C4C {
  constructor(input) {
    if (!input) throw new Error("Bitte zuerst die C4C-Adresse in den Einstellungen eintragen.");
    this.root = serviceRoot(input);
    this.origin = new URL(this.root).origin;
  }

  // Basis …/odata-sso/v1/ (ohne c4codataapi), für andere Services wie activity/
  get base() { return this.root.replace(/c4codataapi\/$/, ""); }

  async request(path, method = "GET", body = null, root = this.root) {
    const r = await platform.c4cRequest({ root, path, method, body, origin: this.origin });
    if (r.ok && !r.data) {
      throw new Error("C4C hat keine Daten, sondern eine Anmeldeseite geliefert. Bitte C4C im Browser öffnen, per SSO anmelden und erneut versuchen.");
    }
    if (!r.ok) {
      const msg =
        r.error ||
        r.data?.error?.message?.value ||
        (r.text ? r.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : "") ||
        "Unbekannter Fehler";
      const hint = r.status === 401 || r.status === 403 ? " (nicht angemeldet oder keine Berechtigung)" : "";
      throw new Error(`C4C ${r.status}${hint}: ${msg} – Adresse: ${root}${path.startsWith("http") ? "" : path.split("?")[0]}`);
    }
    return r.data;
  }

  // Liest alle Seiten einer Collection (folgt __next), max. `limit` Einträge.
  async readAll(collection, query, limit = 5000, onProgress) {
    const q = query ? "&" + query : "";
    let path = `${collection}?$format=json&$top=1000${q}`;
    const out = [];
    while (path && out.length < limit) {
      const data = await this.request(path);
      const rows = data?.d?.results || [];
      out.push(...rows);
      onProgress?.(out.length);
      if (data?.d?.__next) {
        const n = data.d.__next;
        const i = n.indexOf(collection + "?");
        path = i >= 0 ? n.slice(i) : n; // bleibt auf der SSO-Adresse, auch wenn C4C eine andere liefert
      }
      else if (rows.length === 1000) path = `${collection}?$format=json&$top=1000&$skip=${out.length}${q}`;
      else path = null;
    }
    return out.slice(0, limit);
  }

  // Lesen aus einem anderen Service, z. B. "activity/VisitVisitTypeCollection"
  async readService(collection, query = "") {
    let root = this.root, coll = collection;
    const i = collection.lastIndexOf("/");
    if (i > 0) { root = this.base + collection.slice(0, i + 1); coll = collection.slice(i + 1); }
    return this.request(`${coll}${query ? "?" + query : ""}`, "GET", null, root);
  }

  // collection: "VisitCollection" (c4codataapi) oder "activity/VisitCollection" (eigener Service)
  async create(collection, payload) {
    let root = this.root, coll = collection;
    const i = collection.lastIndexOf("/");
    if (i > 0) { root = this.base + collection.slice(0, i + 1); coll = collection.slice(i + 1); }
    const data = await this.request(coll, "POST", payload, root);
    return data?.d?.results || data?.d || data;
  }
}
