// Plattform: Web-Version (geladen über das Lesezeichen „Kundenkarte“)
// Speicher: IndexedDB dieser Seite · C4C-Aufrufe: per postMessage an die Brücke im C4C-Tab
// Power BI: nur Datei-Import

const C4C_ORIGIN = /^https:\/\/[a-z0-9-]+\.crm\.ondemand\.com$/;   // nur C4C-Seiten dürfen als Brücke antworten
let bridge = null;         // Fenster mit der Brücke (C4C-Tab als Eltern- oder Öffner-Fenster)
let bridgeOrigin = "";
let seq = 0;
const pending = new Map();

window.addEventListener("message", (e) => {
  if (!bridge || e.source !== bridge || e.origin !== bridgeOrigin) return;
  const m = e.data;
  if (m?.type === "c4ck-res" && pending.has(m.id)) { pending.get(m.id)(m.r); pending.delete(m.id); }
});

// Brücke suchen: Eltern-Frame (eingebettet in C4C) oder öffnendes Fenster (eigenes Fenster)
function connect(timeoutMs = 3000) {
  const cands = [window.parent !== window ? window.parent : null, window.opener].filter(Boolean);
  if (!cands.length) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onHello = (e) => {
      if (e.data?.type !== "c4ck-hello" || !cands.includes(e.source) || !C4C_ORIGIN.test(e.origin)) return;
      bridge = e.source; bridgeOrigin = e.origin;
      window.removeEventListener("message", onHello);
      clearTimeout(t);
      resolve(true);
    };
    window.addEventListener("message", onHello);
    // Ping enthält keine Daten; die Brücke antwortet nur, wenn diese Seite ihre eingetragene App-Adresse hat.
    cands.forEach((w) => { try { w.postMessage({ type: "c4ck-ping" }, "*"); } catch (_) {} });
    const t = setTimeout(() => { window.removeEventListener("message", onHello); resolve(false); }, timeoutMs);
  });
}

/* ---- Speicher: IndexedDB, bei Sperre (Drittanbieter-Speicher blockiert) nur im Arbeitsspeicher ---- */
let db = null;
const mem = new Map();
function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open("kundenkarte", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}
const tx = (mode, fn) => new Promise((resolve, reject) => {
  const t = db.transaction("kv", mode);
  const out = fn(t.objectStore("kv"));
  t.oncomplete = () => resolve(out?.result);
  t.onerror = () => reject(t.error);
});

let sessionMem = {};
const sess = {
  get(k) { try { const v = sessionStorage.getItem("c4ck:" + k); return v ? JSON.parse(v) : undefined; } catch (_) { return sessionMem[k]; } },
  set(k, v) { try { sessionStorage.setItem("c4ck:" + k, JSON.stringify(v)); } catch (_) { sessionMem[k] = v; } },
  remove(k) { try { sessionStorage.removeItem("c4ck:" + k); } catch (_) { delete sessionMem[k]; } },
};

export const platform = {
  name: "web",
  canReadPbi: false,
  warning: "",

  async ready() {
    db = await openDb();
    if (!db) this.warning = "Dauerhaftes Speichern ist hier blockiert – Daten gehen beim Schließen verloren. Tipp: „In eigenem Fenster öffnen“.";
    const ok = await connect();
    if (!ok) this.warning = (this.warning ? this.warning + " " : "") + "Keine Verbindung zu C4C – bitte C4C öffnen und das Lesezeichen „Kundenkarte“ klicken.";
  },

  storage: {
    async get(keys) {
      const out = {};
      for (const k of keys) {
        const v = db ? await tx("readonly", (s) => s.get(k)) : mem.get(k);
        if (v !== undefined) out[k] = v;
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        if (db) await tx("readwrite", (s) => s.put(structuredClone(v), k)); else mem.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      for (const k of keys) { if (db) await tx("readwrite", (s) => s.delete(k)); else mem.delete(k); }
    },
  },
  session: {
    get: async (k) => sess.get(k),
    set: async (k, v) => sess.set(k, v),
    remove: async (k) => sess.remove(k),
  },

  url: (path) => new URL(path, location.href).href,

  // C4C-Adresse der verbundenen Brücke (für die Voreinstellung)
  tenantHint: () => bridgeOrigin,

  async c4cRequest(req) {
    if (!bridge) {
      if (!(await connect(1500))) {
        return { ok: false, status: 0, error: "Keine Verbindung zu C4C. Bitte C4C öffnen und das Lesezeichen „Kundenkarte“ klicken." };
      }
    }
    if (req.origin !== bridgeOrigin) {
      return { ok: false, status: 0, error: `Die eingestellte C4C-Adresse (${req.origin}) passt nicht zum geöffneten C4C (${bridgeOrigin}).` };
    }
    const id = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, status: 0, error: "Keine Antwort von C4C (Zeitüberschreitung). Ist der C4C-Tab noch offen?" }); }, 120000);
      pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
      bridge.postMessage({ type: "c4ck-req", id, req: { root: req.root, path: req.path, method: req.method, body: req.body } }, bridgeOrigin);
    });
  },

  requestHost: async () => true,
  readPbiTables: async () => { throw new Error("In der Web-Version bitte im Visual „Daten exportieren“ wählen und die Datei importieren."); },
};
