// Erweiterung: Menü beim Laden von C4C automatisch einfügen
(() => {
  if (window.__c4cKarteMenu) return;
  window.__c4cKarteMenu = installKundenkarteMenu({
    frameSrc: chrome.runtime.getURL("sidepanel.html?embedded=1"),
    altLabel: "Im Seitenpanel öffnen",
    altTitle: "Falls die Karte hier nicht erscheint",
    onAlt: () => chrome.runtime.sendMessage({ type: "open-side-panel" }),
  });
})();
