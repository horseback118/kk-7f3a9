/* Kundenkarte – Lesezeichen-Brücke für C4C */
// Ein einzelner C4C-Aufruf, ausgeführt INNERHALB der C4C-Seite (gleicher Ursprung, SSO-Sitzung).
// Wird von der Erweiterung in den C4C-Tab injiziert und von der Lesezeichen-Brücke genutzt.
// Muss in sich geschlossen sein (keine Importe, keine äußeren Variablen).
async function doRequest(req) {
  const { root, path, method, body } = req;
  const url = path.startsWith("http") ? path : root + path;
  // X-Requested-With verhindert bei SAP das Browser-Anmeldefenster (Basic-Auth-Abfrage).
  const headers = { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" };
  try {
    if (method && method !== "GET") {
      // SAP verlangt für schreibende Aufrufe ein CSRF-Token.
      const t = await fetch(root, {
        method: "GET",
        credentials: "include",
        headers: { "x-csrf-token": "Fetch", Accept: "application/json", "X-Requested-With": "XMLHttpRequest" },
      });
      const token = t.headers.get("x-csrf-token");
      if (!token || token === "Required") {
        return { ok: false, status: t.status, error: "Kein CSRF-Token erhalten – Sitzung abgelaufen? C4C neu laden und anmelden." };
      }
      headers["x-csrf-token"] = token;
      headers["Content-Type"] = "application/json";
    }
    const r = await fetch(url, {
      method: method || "GET",
      credentials: "include",
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}
    return { ok: r.ok, status: r.status, data, text: data ? null : text.slice(0, 2000), finalUrl: r.url };
  } catch (e) {
    return { ok: false, status: 0, error: String(e) };
  }
}


// Menüpunkt „Kundenkarte“ im linken C4C-Menü + Ansicht im Inhaltsbereich (gemeinsam für Erweiterung und Lesezeichen).
// Ändert nur die Anzeige in diesem Browser – an C4C selbst wird nichts verändert.
// opts: { frameSrc, altLabel, altTitle, onAlt } · Rückgabe: { open, frame }
function installKundenkarteMenu(opts) {
  const LABEL = "Kundenkarte";
  const ICON = ""; // SAP-Icon „map“
  const ITEM_ID = "c4c-karte-menu";
  const VIEW_ID = "c4c-karte-view";
  let open = false;

  const leftPane = () => document.querySelector(".sapClientMShellLeftPaneWocLayout");

  // Ein vorhandenes Hauptmenü-Element (z. B. „Kalender“) als Vorlage klonen,
  // damit Optik und Einklappmodus passen. IDs werden entfernt, damit UI5 den Klon ignoriert.
  function buildItem(pane) {
    const tpl = [...pane.querySelectorAll(":scope > .sapClientMShellLeftPaneFirstLevelWrap")]
      .find((el) => !el.querySelector(".sapClientMShellLeftPaneSingleSelectedItem")) ||
      pane.querySelector(".sapClientMShellLeftPaneFirstLevelWrap");
    if (!tpl) return null;
    const item = tpl.cloneNode(true);
    item.querySelectorAll("*").forEach((el) => {
      el.removeAttribute("id");
      el.removeAttribute("data-sap-ui");
      el.removeAttribute("aria-describedby");
      el.removeAttribute("aria-labelledby");
    });
    item.removeAttribute("data-sap-ui");
    item.id = ITEM_ID;
    item.classList.remove("sapClientMHideInSemiCollapsedMode");
    item.querySelectorAll(".sapClientMShellLeftPaneSingleSelectedWrap").forEach((el) => el.classList.remove("sapClientMShellLeftPaneSingleSelectedWrap"));
    item.querySelectorAll(".sapClientMShellLeftPaneSingleSelectedItem").forEach((el) => el.classList.remove("sapClientMShellLeftPaneSingleSelectedItem"));

    const btn = item.querySelector("button");
    const icon = item.querySelector(".sapUiIcon");
    const link = item.querySelector("a");
    const invis = item.querySelector(".sapUiInvisibleText");
    if (btn) btn.title = LABEL;
    if (icon) { icon.setAttribute("data-sap-ui-icon-content", ICON); icon.style.fontFamily = "'SAP-icons'"; }
    if (invis) invis.textContent = LABEL;
    if (link) { link.title = LABEL; link.textContent = LABEL; link.removeAttribute("href"); link.style.cursor = "pointer"; }

    // Klicks abfangen, bevor UI5 sie sieht.
    const onClick = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); toggle(true); };
    item.addEventListener("click", onClick, true);
    item.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") onClick(e); }, true);
    return item;
  }

  function insertItem() {
    const pane = leftPane();
    if (!pane || document.getElementById(ITEM_ID)) return;
    const item = buildItem(pane);
    if (!item) return;
    // Vor „Benutzereinstellungen“ (letzter Eintrag) einfügen, sonst ans Ende.
    const last = pane.lastElementChild;
    const isSettings = last && /Benutzereinstellungen|User Settings/i.test(last.textContent || "");
    pane.insertBefore(item, isSettings ? last : null);
    setSelected(open);
  }

  function setSelected(on) {
    const item = document.getElementById(ITEM_ID);
    if (!item) return;
    item.firstElementChild?.classList.toggle("sapClientMShellLeftPaneSingleSelectedWrap", on);
    item.querySelector("a")?.classList.toggle("sapClientMShellLeftPaneSingleSelectedItem", on);
    // Markierung des bisher gewählten C4C-Eintrags optisch zurücknehmen, solange die Karte offen ist.
    document.documentElement.classList.toggle("c4c-karte-open", on);
  }

  // Die Ansicht liegt über dem Inhaltsbereich rechts neben dem Menü.
  // Unterkante der C4C-Kopfzeile (oberste Leiste), damit die Ansicht sie nicht verdeckt
  function headerBottom() {
    let el = document.elementFromPoint(Math.round(window.innerWidth / 2), 4);
    let best = 0;
    while (el && el !== document.body && el !== document.documentElement) {
      const r = el.getBoundingClientRect();
      if (r.top <= 0 && r.height > 20 && r.height < 160 && r.width > window.innerWidth * 0.5) best = Math.max(best, r.bottom);
      el = el.parentElement;
    }
    return Math.round(best || 48);
  }

  function placeView() {
    const view = document.getElementById(VIEW_ID);
    if (!view) return;
    const pane = leftPane();
    const r = pane ? pane.getBoundingClientRect() : null;
    const visible = r && r.width > 40 && r.height > 40;
    // Menü sichtbar: rechts daneben. Menü eingeklappt/ausgeblendet: unter der Kopfzeile, volle Breite.
    const left = visible ? Math.max(0, Math.round(r.right)) : 0;
    const top = visible ? Math.max(0, Math.round(r.top)) : headerBottom();
    Object.assign(view.style, { left: left + "px", top: top + "px", width: `calc(100vw - ${left}px)`, height: `calc(100vh - ${top}px)` });
  }

  function ensureView() {
    let view = document.getElementById(VIEW_ID);
    if (view) return view;
    view = document.createElement("div");
    view.id = VIEW_ID;
    view.innerHTML = `
      <div class="c4ck-bar">
        <span class="c4ck-title">${LABEL}</span>
        <span>
          <button class="c4ck-btn c4ck-alt" title="${opts.altTitle}">${opts.altLabel}</button>
          <button class="c4ck-btn c4ck-close" title="Schließen">✕</button>
        </span>
      </div>
      <iframe class="c4ck-frame" src="${opts.frameSrc}" allow="clipboard-write"></iframe>`;
    view.querySelector(".c4ck-close").addEventListener("click", () => toggle(false));
    view.querySelector(".c4ck-alt").addEventListener("click", () => { opts.onAlt(); toggle(false); });
    document.body.appendChild(view);
    return view;
  }

  function toggle(on) {
    open = on;
    const view = ensureView();
    view.style.display = on ? "flex" : "none";
    if (on) placeView();
    setSelected(on);
  }

  // Klick auf einen anderen C4C-Menüpunkt schließt die Karte.
  document.addEventListener("click", (e) => {
    if (!open) return;
    const link = e.target.closest?.(".sapClientMShellLeftPaneLinkItem, .sapClientMShellLeftPaneFirstLevelWrap, .sapClientMShellLeftPaneSecondLevelWrap");
    if (link && !link.closest("#" + ITEM_ID)) toggle(false);
  }, true);

  const style = document.createElement("style");
  style.textContent = `
    #${VIEW_ID} { position: fixed; z-index: 2147483000; display: none; flex-direction: column;
      background: #fff; box-shadow: -1px 0 0 rgba(0,0,0,.08); }
    #${VIEW_ID} .c4ck-bar { display: flex; align-items: center; justify-content: space-between;
      padding: 8px 14px; border-bottom: 1px solid #e5e5e5; font: 600 15px/1.2 "72", system-ui, sans-serif; color: #1d2d3e; }
    #${VIEW_ID} .c4ck-btn { border: 0; background: none; font: 400 13px system-ui, sans-serif; cursor: pointer; color: #556b82; padding: 4px 8px; border-radius: 6px; }
    #${VIEW_ID} .c4ck-btn:hover { background: #eef1f4; }
    #${VIEW_ID} .c4ck-frame { flex: 1; border: 0; width: 100%; }
    html.c4c-karte-open .sapClientMShellLeftPaneWocLayout > :not(#${ITEM_ID}) .sapClientMShellLeftPaneSingleSelectedWrap { background: transparent !important; }
  `;
  document.documentElement.appendChild(style);

  // C4C baut das Menü dynamisch auf und neu – deshalb beobachten und bei Bedarf wieder einfügen.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; insertItem(); if (open) placeView(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("resize", placeView);
  insertItem();
  return {
    open: () => { insertItem(); toggle(true); },
    // nur den Menüpunkt einfügen (Ansicht bleibt zu); true = Eintrag ist im Menü
    ensure: () => { insertItem(); return !!document.getElementById(ITEM_ID); },
    frame: () => document.querySelector("#" + VIEW_ID + " iframe")?.contentWindow || null,
  };
}

// Lesezeichen „Kundenkarte“: läuft in der geöffneten C4C-Seite.
// 1. Menüpunkt + Ansicht (App im Frame)  2. Brücke für C4C-Aufrufe der App
// Sicherheit der Brücke:
//  - antwortet nur der fest eingetragenen App-Adresse (APP_ORIGIN) und nur dem eigenen Frame/Fenster
//  - erlaubt nur: Benutzerdaten, eigene Kunden, deren Adressen und die Besuchsarten lesen; Besuche anlegen. Nichts ändern oder löschen.
//  - ruft nur die eigene C4C-Adresse auf (gleicher Ursprung, deine SSO-Sitzung)
(() => {
  const APP = "https://horseback118.github.io/kk-7f3a9/";                     // Adresse der App (mit / am Ende)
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
