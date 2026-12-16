// Klick auf das Erweiterungssymbol öffnet das Seitenpanel.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((e) => console.error(e));

// Aus dem C4C-Menü: Seitenpanel für diesen Tab öffnen.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "open-side-panel" && sender.tab) {
    chrome.sidePanel.open({ tabId: sender.tab.id }).catch((e) => console.error(e));
  }
});
