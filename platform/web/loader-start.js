// Lesezeichen „Kundenkarte“: läuft in der geöffneten C4C-Seite.
// 1. Menüpunkt + Ansicht (App im Frame)  2. Brücke für C4C-Aufrufe der App
// Sicherheit der Brücke:
//  - antwortet nur der fest eingetragenen App-Adresse (APP_ORIGIN) und nur dem eigenen Frame/Fenster
//  - erlaubt nur: Benutzerdaten, eigene Kunden, deren Adressen und die Besuchsarten lesen; Besuche anlegen. Nichts ändern oder löschen.
//  - ruft nur die eigene C4C-Adresse auf (gleicher Ursprung, deine SSO-Sitzung)
(() => {
  const APP = "__APP_URL__";                     // Adresse der App (mit / am Ende)
  const APP_ORIGIN = new URL(APP).origin;

  if (window.__c4ck) { window.__c4ck.open(); return; }

  const READ_OK = /^\/sap\/c4c\/odata(-sso)?\/v1\/c4codataapi\/(IdentityGetLoggedInUserInfo|CorporateAccountCollection|CorporateAccountAddressCollection)$/;
  const READ_ROOT = /^\/sap\/c4c\/odata(-sso)?\/v1\/c4codataapi\/$/;
  const WRITE_OK = /^\/sap\/c4c\/odata(-sso)?\/v1\/activity\/VisitCollection$/;
  const ACT_READ_OK = /^\/sap\/c4c\/odata(-sso)?\/v1\/activity\/VisitVisitTypeCollection$/;
  const WRITE_ROOT = /^\/sap\/c4c\/odata(-sso)?\/v1\/activity\/$/;

  // Prüft einen Aufruf gegen die Erlaubnisliste. Rückgabe: bereinigter Aufruf oder Fehlertext.
  function check(req) {
    let url, root;
    try { root = new URL(req.root); url = new URL(req.path, root); } catch (_) { return "Ungültige Adresse"; }
    if (root.origin !== location.origin || url.origin !== location.origin) return "Nur die geöffnete C4C-Adresse ist erlaubt";
    const method = String(req.method || "GET").toUpperCase();
    if (method === "GET" && !req.body && ((READ_OK.test(url.pathname) && READ_ROOT.test(root.pathname)) || (ACT_READ_OK.test(url.pathname) && WRITE_ROOT.test(root.pathname)))) {
      return { root: root.href, path: url.href, method: "GET" };
    }
    if (method === "POST" && WRITE_OK.test(url.pathname) && WRITE_ROOT.test(root.pathname) && !url.search
        && req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
      return { root: root.href, path: url.href, method: "POST", body: req.body };
    }
    return `Aufruf nicht erlaubt: ${method} ${url.pathname}`;
  }

  let popup = null;
  const menu = installKundenkarteMenu({
    frameSrc: APP + "index.html?embedded=1",
    altLabel: "In eigenem Fenster öffnen",
    altTitle: "App in einem eigenen Fenster öffnen (C4C-Tab muss offen bleiben)",
    onAlt: () => { popup = window.open(APP + "index.html", "c4c-kundenkarte"); },
  });

  window.addEventListener("message", async (e) => {
    if (e.origin !== APP_ORIGIN) return;
    const src = e.source;
    if (!src || (src !== menu.frame() && src !== popup)) return;
    const m = e.data || {};
    if (m.type === "c4ck-ping") { src.postMessage({ type: "c4ck-hello" }, APP_ORIGIN); return; }
    if (m.type !== "c4ck-req") return;
    const ok = check(m.req || {});
    const r = typeof ok === "string" ? { ok: false, status: 0, error: ok } : await doRequest(ok);
    src.postMessage({ type: "c4ck-res", id: m.id, r }, APP_ORIGIN);
  });

  // Kurzer Hinweis unten rechts
  function toast(text) {
    const t = document.createElement("div");
    t.textContent = text;
    Object.assign(t.style, { position: "fixed", right: "16px", bottom: "16px", zIndex: 2147483647, background: "#1d2d3e", color: "#fff",
      padding: "10px 14px", borderRadius: "8px", font: "13px/1.4 system-ui, sans-serif", boxShadow: "0 4px 16px rgba(0,0,0,.25)", maxWidth: "320px" });
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }

  window.__c4ck = { open: menu.open };
  // Erster Klick: nur den Menüpunkt einfügen – geöffnet wird die Karte über das Menü (wie andere C4C-Fenster)
  toast(menu.ensure()
    ? "Kundenkarte ist bereit – links im Menü unter „Kundenkarte“."
    : "Kundenkarte ist bereit – der Eintrag erscheint im linken Menü, sobald es aufgeklappt ist.");
})();
