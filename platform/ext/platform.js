// Plattform: Chrome-Erweiterung
// Speicher: chrome.storage · C4C-Aufrufe: im C4C-Tab per chrome.scripting · Power BI: aus geöffneten Berichten lesbar
import { doRequest } from "./c4c-request.js";

// Tab auf der API-Adresse finden oder im Hintergrund öffnen (löst die SSO-Anmeldung aus).
async function apiTab(origin, root) {
  const tabs = await chrome.tabs.query({ url: origin + "/*" });
  const ready = tabs.find((t) => t.status === "complete") || tabs[0];
  if (ready) return ready.id;
  const tab = await chrome.tabs.create({ url: root, active: false });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("SSO-Anmeldung dauert zu lange. Bitte den Hintergrund-Tab „c4codataapi“ prüfen und dort anmelden.")); }, 45000);
    const listener = (id, info, t) => {
      if (id === tab.id && info.status === "complete" && t.url?.startsWith(origin)) { cleanup(); resolve(); }
    };
    const cleanup = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); };
    chrome.tabs.onUpdated.addListener(listener);
  });
  return tab.id;
}

export const platform = {
  name: "ext",
  canReadPbi: true,
  ready: () => Promise.resolve(),

  storage: {
    get: (keys) => chrome.storage.local.get(keys),
    set: (obj) => chrome.storage.local.set(obj),
    remove: (keys) => chrome.storage.local.remove(keys),
  },
  session: {
    get: (key) => chrome.storage.session.get(key).then((o) => o[key]),
    set: (key, value) => chrome.storage.session.set({ [key]: value }),
    remove: (key) => chrome.storage.session.remove(key),
  },

  url: (path) => chrome.runtime.getURL(path),

  async c4cRequest(req) {
    const tabId = await apiTab(req.origin, req.root);
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: doRequest, args: [req] });
    return res.result;
  },

  // Erlaubnis für einen externen Dienst (z. B. Nominatim) – optionale Host-Berechtigung
  requestHost: (pattern) => chrome.permissions.request({ origins: [pattern] }),

  // Tabellen/Matrizen aus einem geöffneten Power-BI-Bericht im aktiven Tab lesen
  async readPbiTables(status) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("Kein aktiver Tab.");
    const frames = (await chrome.webNavigation.getAllFrames({ tabId: tab.id })) || [];
    const pbiFrames = frames.filter((f) => /^https:\/\/app\.powerbi\.com\//.test(f.url)).map((f) => f.frameId);
    if (!pbiFrames.length) throw new Error("Im aktiven Tab ist kein Power-BI-Bericht geöffnet.");
    status?.("Lese Power-BI-Tabellen (scrollt automatisch) …");
    await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: pbiFrames }, files: ["pbi-content.js"] });
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: pbiFrames },
      func: () => (window.__c4cReadTables ? window.__c4cReadTables() : []),
    });
    return results.flatMap((r) => r.result || []);
  },
};
