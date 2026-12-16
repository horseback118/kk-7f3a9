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
