import { C4C, serviceRoot } from "./c4c.js";
import { platform } from "./platform.js";

/* ---------- Einstellungen & lokaler Speicher ---------- */

// Mindestfelder laut C4C-Service activity/VisitCollection
const DEFAULT_TEMPLATE = {
  Subject: "{{subject}}",
  MainAccountPartyID: "{{accountId}}",
  OwnerPartyID: "{{EmployeeId}}",
  StartDateTime: "{{start}}",
  EndDateTime: "{{end}}",
  VisitType: "{{visitType}}",
};
const OLD_TEMPLATE = JSON.stringify({
  Subject: "{{subject}}",
  AccountID: "{{accountId}}",
  StartDateTime: { content: "{{start}}", timeZoneCode: "UTC" },
  EndDateTime: { content: "{{end}}", timeZoneCode: "UTC" },
}, null, 2);

const DEFAULTS = {
  tenant: "",
  accColl: "CorporateAccountCollection",
  accQuery: "$filter=OwnerID eq '{EmployeeId}' and LifeCycleStatusCode eq '2'",
  latField: "Latitude",
  lonField: "Longitude",
  addrColl: "CorporateAccountAddressCollection",
  nameField: "BusinessPartnerFormattedName", // Anzeigename des Kunden (Fallback: Name)
  chainField: "",        // wird nach dem Laden automatisch erkannt
  storeFinderField: "",  // wird nach dem Laden automatisch erkannt
  onlyStoreFinder: false,
  chainColors: {},
  homeAddress: "",
  homeLL: null,
  visitMinutes: 60,
  visitTypeColl: "activity/VisitVisitTypeCollection", // Codeliste der Besuchsarten in C4C
  visitTypes: "",        // optional eigene Liste (eine Zeile je Besuchsart: "Z01 = Text"), ersetzt die C4C-Liste
  visitTypeDefault: "",
  avgSpeed: 50,          // alt, nicht mehr genutzt
  speeds: [30, 50, 70, 105], // km/h je Abschnitt: bis 5 km, 5–20 km, 20–50 km, ab 50 km
  legExtra: 5,           // Minuten Zuschlag je Fahrt (Parken, Losfahren)
  osrmUrl: "",          // eigener OSRM-Server, z. B. https://osrm.example.de/ – leer = Schätzung
  detour: 1.3,
  addrKey: "ParentObjectID",
  accKey: "ObjectID",
  visitColl: "activity/VisitCollection",
  visitTpl: JSON.stringify(DEFAULT_TEMPLATE, null, 2),
  tiles: "https://tiles.openfreemap.org/styles/liberty",
};

const state = {
  settings: { ...DEFAULTS },
  accounts: [],
  geocache: {},
  geofix: {}, // je Kunde: { ll: [lat, lon], src: "manual" | "geo", at }
  pbi: { tables: [], tableIdx: 0, keyCol: 0, matchField: "AccountID", colorCol: "chain" },
};

const store = {
  async load() {
    const s = await platform.storage.get(["settings", "accounts", "geocache", "pbi", "geofix"]);
    state.geofix = s.geofix || {};
    c4cVisitTypes = (await platform.storage.get(["visittypes"])).visittypes || [];
    state.settings = { ...DEFAULTS, ...(s.settings || {}) };
    // Alte Voreinstellung (OSM-Kacheln, blockiert Erweiterungen) automatisch ersetzen
    if (state.settings.tiles.includes("tile.openstreetmap.org")) state.settings.tiles = DEFAULTS.tiles;
    if (!s.settings?.accQuery) state.settings.accQuery = DEFAULTS.accQuery;
    // Alte Besuchs-Voreinstellung (c4codataapi, AccountID) auf den activity-Service umstellen
    if (state.settings.visitColl === "VisitCollection") state.settings.visitColl = DEFAULTS.visitColl;
    if (state.settings.visitTpl.trim() === OLD_TEMPLATE) state.settings.visitTpl = DEFAULTS.visitTpl;
    // Pflichtfeld VisitType in bestehende Vorlagen aufnehmen
    try {
      const tpl = JSON.parse(state.settings.visitTpl);
      if (!("VisitType" in tpl) && !/\{\{visitType\}\}/i.test(state.settings.visitTpl)) {
        tpl.VisitType = "{{visitType}}";
        state.settings.visitTpl = JSON.stringify(tpl, null, 2);
      }
    } catch (_) {}
    state.accounts = s.accounts || [];
    state.geocache = s.geocache || {};
    state.pbi = { ...state.pbi, ...(s.pbi || {}) };
    if (!state.pbi.chainDefault) { state.pbi.colorCol = "chain"; state.pbi.chainDefault = true; } // einmalig auf Kettenfarben umstellen
  },
  save(key) { return platform.storage.set({ [key]: state[key] }); },
};

/* ---------- Hilfsfunktionen ---------- */

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function status(msg, kind = "") {
  const el = $("status");
  el.textContent = msg;
  el.className = kind;
}

async function busy(btn, fn) {
  const b = typeof btn === "string" ? $(btn) : btn;
  if (b) b.disabled = true;
  try { await fn(); }
  catch (e) { console.error(e); status(e.message || String(e), "err"); }
  finally { if (b) b.disabled = false; }
}

// Zahlen wie "1.234,56 €", "1,2 Mio. €", "12,5 %", "1,234.56" auslesen.
function parseNum(raw) {
  if (raw == null) return NaN;
  if (typeof raw === "number") return raw;
  let s = String(raw).trim();
  if (!s) return NaN;
  let mult = 1;
  if (/mrd|bn/i.test(s)) mult = 1e9;
  else if (/mio|\bm\b/i.test(s)) mult = 1e6;
  else if (/tsd|\bk\b|tausend/i.test(s)) mult = 1e3;
  const neg = /^\s*[-−(]/.test(s);
  s = s.replace(/[^0-9.,]/g, "");
  if (!s) return NaN;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) {
    const dec = lc > ld ? "," : ".";
    s = s.split(dec === "," ? "." : ",").join("").replace(dec, ".");
  } else if (lc > -1) {
    s = s.replace(",", "."); // deutsches Format: Komma = Dezimaltrenner
  } else if (ld > -1) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  }
  const n = parseFloat(s) * mult;
  return neg ? -n : n;
}

const fmtN = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const cellTxt = (c) => (typeof c === "number" ? fmtN.format(c) : String(c ?? ""));
const fmtC = new Intl.NumberFormat("de-DE", { notation: "compact", maximumFractionDigits: 1 });
const normKey = (v, field) => {
  let s = String(v ?? "").trim().toLowerCase();
  if (field === "AccountID") s = s.replace(/^0+/, "");
  return s;
};

// Adressdaten: bevorzugt aus CorporateAccountAddressCollection (a._addr), sonst vom Kunden selbst.
const pick = (o, ...keys) => { for (const k of keys) if (o?.[k] != null && o[k] !== "") return o[k]; return ""; };

function addrParts(a) {
  const x = a._addr || a;
  return {
    street: pick(x, "Street", "StreetName"),
    house: pick(x, "HouseNumber", "HouseID"),
    plz: String(pick(x, "PostalCode", "StreetPostalCode") || pick(a, "PostalCode")).trim(),
    city: pick(x, "City", "CityName") || pick(a, "City"),
    country: (pick(x, "CountryCode", "Country") || pick(a, "CountryCode") || "DE").toUpperCase(),
  };
}

function addressOf(a) {
  const p = addrParts(a);
  const parts = [[p.street, p.house].filter(Boolean).join(" "), [p.plz, p.city].filter(Boolean).join(" "), p.country].filter(Boolean);
  return parts.length > 1 ? parts.join(", ") : pick(a, "FormattedPostalAddressDescription");
}

function distKm(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

let PLZ = {};
// Erlaubte Abweichung vom PLZ-Mittelpunkt: Ausdehnung des Gebiets + Puffer, mindestens 15 km.
const plzTolerance = (r) => Math.max(15, r * 1.5 + 8);

function c4cCoords(a) {
  const src = a._addr || a;
  const lat = parseFloat(src[state.settings.latField]);
  const lon = parseFloat(src[state.settings.lonField]);
  return isFinite(lat) && isFinite(lon) && (lat || lon) ? [lat, lon] : null;
}

// Prüft eine Koordinate gegen das PLZ-Gebiet: "ok" | "off" | "unchecked"
function checkPlz(ll, p) {
  const ref = p.country === "DE" ? PLZ[p.plz] : null;
  if (!ref) return { check: "unchecked" };
  const d = distKm(ll, ref);
  return { check: d <= plzTolerance(ref[2]) ? "ok" : "off", dist: d };
}

// Liefert Position + Herkunft für die Karte.
//  status: ok (C4C passt) | geo (nachträglich abgerufen) | approx (PLZ-Mitte) | unchecked (C4C, nicht prüfbar) | none
const accKeyOf = (a) => String(a.ObjectID || a.AccountID || "");

function geoOf(a) {
  const fix = state.geofix[accKeyOf(a)];
  if (fix?.ll) return { ll: fix.ll, status: fix.src === "manual" ? "manual" : "fixed" };
  const p = addrParts(a);
  const ref = p.country === "DE" ? PLZ[p.plz] : null;
  const c = c4cCoords(a);
  let c4cCheck = null;
  if (c) {
    c4cCheck = checkPlz(c, p);
    if (c4cCheck.check === "ok") return { ll: c, status: "ok" };
    if (c4cCheck.check === "unchecked") return { ll: c, status: "unchecked" };
  }
  const g = state.geocache[addressOf(a)];
  if (g && g.length === 2) {
    const chk = checkPlz(g, p);
    if (chk.check !== "off") return { ll: g, status: "geo", c4c: c4cCheck };
  }
  if (ref) return { ll: [ref[0], ref[1]], status: "approx", c4c: c4cCheck };
  return { ll: null, status: "none", c4c: c4cCheck };
}

// Braucht der Kunde einen Abruf? (C4C-Koordinate fehlt oder passt nicht zur PLZ)
function needsGeocode(a) {
  if (state.geofix[accKeyOf(a)]) return false;
  const c = c4cCoords(a);
  if (!c) return true;
  return checkPlz(c, addrParts(a)).check === "off";
}

function coordsOf(a) { return geoOf(a).ll; }

/* ---------- Power-BI-Daten ---------- */

function currentTable() { return state.pbi.tables[state.pbi.tableIdx] || null; }

function pbiIndex() {
  const t = currentTable();
  const map = new Map();
  if (!t) return map;
  for (const r of t.rows) {
    const k = normKey(r[state.pbi.keyCol], state.pbi.matchField);
    if (k) map.set(k, r);
  }
  return map;
}

function pbiRowFor(acc, idx) {
  if (state.pbi.matchField === "Name") return idx.get(normKey(nameOf(acc), "Name")) || idx.get(normKey(acc.Name, "Name")) || null;
  return idx.get(normKey(acc[state.pbi.matchField], state.pbi.matchField)) || null;
}

async function readPbiFromTab() {
  if (!platform.canReadPbi) throw new Error("In der Web-Version bitte im Visual „Daten exportieren“ wählen und die Datei importieren.");
  const tables = await platform.readPbiTables(status);
  if (!tables.length) {
    throw new Error("Keine Tabellen gefunden. Nur Tabellen- und Matrix-Visuals sind lesbar – sonst „Daten exportieren“ und Datei importieren.");
  }
  setPbiTables(tables);
  status(`${tables.length} Tabelle(n) aus Power BI gelesen.`, "ok");
}

async function importFile(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const tables = wb.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: "" })
      .filter((r) => r.some((c) => String(c).trim() !== ""));
    // Power-BI-Exporte haben oft Hinweiszeilen vor der Kopfzeile: breiteste Zeile unter den ersten 10 nehmen.
    let h = 0;
    for (let i = 1; i < Math.min(rows.length, 10); i++) if (rows[i].filter(String).length > rows[h].filter(String).length) h = i;
    return { title: `${file.name} – ${name}`, sheet: name, headers: (rows[h] || []).map(String), rows: rows.slice(h + 1).map((r) => r.map((c) => (typeof c === "number" ? c : String(c)))) };
  }).filter((t) => t.rows.length);
  if (!tables.length) throw new Error("Datei enthält keine Daten.");
  setPbiTables(tables);
  state.pbi.loadedAt = new Date().toISOString();
  state.pbi.fileName = file.name;
  await store.save("pbi");
  renderPbiControls();
  const t = currentTable(), idx = pbiIndex();
  const n = state.accounts.filter((a) => pbiRowFor(a, idx)).length;
  status(`${file.name} geladen: ${t.rows.length} Zeilen, ${n} Kunden verknüpft.`, "ok");
}

/* ---------- Excel-Datei verbinden (Datei merken, mit einem Klick neu laden) ---------- */

const HANDLE_DB = "kundenkarte-dateien";
function handleDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(HANDLE_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("h");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function handleGet() {
  try {
    const db = await handleDb();
    return await new Promise((res) => { const q = db.transaction("h").objectStore("h").get("excel"); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); });
  } catch { return null; }
}
async function handleSet(h) {
  const db = await handleDb();
  await new Promise((res, rej) => { const t = db.transaction("h", "readwrite"); h ? t.objectStore("h").put(h, "excel") : t.objectStore("h").delete("excel"); t.oncomplete = res; t.onerror = () => rej(t.error); });
}

async function connectExcel() {
  if (!window.showOpenFilePicker) throw new Error("Dieser Browser kann sich keine Datei merken – bitte die Datei hineinziehen.");
  let h;
  try {
    [h] = await window.showOpenFilePicker({ types: [{ description: "Excel/CSV", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"], "text/csv": [".csv"] } }] });
  } catch (e) {
    if (e.name === "AbortError") return;
    throw new Error("Datei verbinden ist hier nicht möglich (im eingebetteten Fenster gesperrt). Tipp: „In eigenem Fenster öffnen“ oder die Datei hineinziehen.");
  }
  await handleSet(h);
  await importFile(await h.getFile());
  renderExcelInfo();
}

async function reloadExcel() {
  const h = await handleGet();
  if (!h) throw new Error("Noch keine Excel-Datei verbunden (Daten → Excel-Datei verbinden).");
  if ((await h.queryPermission({ mode: "read" })) !== "granted" && (await h.requestPermission({ mode: "read" })) !== "granted") {
    throw new Error("Kein Zugriff auf die Datei erlaubt.");
  }
  await importFile(await h.getFile());
  renderExcelInfo();
}

async function renderExcelInfo() {
  const h = await handleGet();
  $("btnReloadXlsx").hidden = !h;
  $("btnReloadXlsx2").hidden = !h;
  $("btnUnlinkXlsx").hidden = !h;
  const when = state.pbi.loadedAt ? new Date(state.pbi.loadedAt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "";
  $("xlsxInfo").textContent = h
    ? `Verbunden: ${h.name}${when ? ` · zuletzt geladen ${when}` : ""}`
    : state.pbi.fileName ? `Zuletzt importiert: ${state.pbi.fileName}${when ? ` (${when})` : ""}` : "";
}

function setPbiTables(tables) {
  state.pbi.tables = tables;
  // gemerktes Blatt wiederfinden
  const si = state.pbi.sheet ? tables.findIndex((t) => t.sheet === state.pbi.sheet) : -1;
  state.pbi.tableIdx = si >= 0 ? si : 0;
  guessColumns();
  applyRememberedColumns();
  if (!state.pbi.keyHeader) rememberColumns(); // erste Datei: erkannte Kundenspalte merken
  store.save("pbi");
  renderPbiControls();
  renderMap();
}

// Schlüsselspalte raten: die Spalte mit den meisten Treffern gegen C4C.
function guessColumns() {
  const t = currentTable();
  if (!t) return;
  let best = { col: 0, field: state.pbi.matchField, hits: -1 };
  for (const field of ["AccountID", "Name"]) {
    const keys = new Set(state.accounts.flatMap((a) => field === "Name" ? [normKey(nameOf(a), field), normKey(a.Name, field)] : [normKey(a[field], field)]));
    t.headers.forEach((_, col) => {
      const hits = t.rows.reduce((n, r) => n + (keys.has(normKey(r[col], field)) ? 1 : 0), 0);
      if (hits > best.hits) best = { col, field, hits };
    });
  }
  state.pbi.keyCol = best.col;
  if (best.hits > 0) state.pbi.matchField = best.field;
  const numCol = t.headers.findIndex((h, i) => i !== best.col && t.rows.slice(0, 20).some((r) => isFinite(parseNum(r[i]))));
  if (state.pbi.colorCol !== "chain" && state.pbi.colorCol !== "") state.pbi.colorCol = numCol >= 0 ? String(numCol) : "chain";
}

// Gemerkte Spalten (nach Überschrift) wieder anwenden – so muss nach dem Neuladen nichts gewählt werden.
function applyRememberedColumns() {
  const t = currentTable();
  if (!t) return;
  const find = (h) => (h ? t.headers.findIndex((x) => x.trim().toLowerCase() === h.trim().toLowerCase()) : -1);
  const k = find(state.pbi.keyHeader);
  if (k >= 0) { state.pbi.keyCol = k; if (state.pbi.keyMatch) state.pbi.matchField = state.pbi.keyMatch; }
  const c = find(state.pbi.colorHeader);
  if (c >= 0 && state.pbi.colorCol !== "chain" && state.pbi.colorCol !== "") state.pbi.colorCol = String(c);
}

function rememberColumns() {
  const t = currentTable();
  if (!t) return;
  state.pbi.sheet = t.sheet || state.pbi.sheet;
  state.pbi.keyHeader = t.headers[state.pbi.keyCol] || "";
  state.pbi.keyMatch = state.pbi.matchField;
  if (state.pbi.colorCol !== "chain" && state.pbi.colorCol !== "") state.pbi.colorHeader = t.headers[Number(state.pbi.colorCol)] || "";
}

function renderPbiControls() {
  const t = currentTable();
  $("pbiTable").innerHTML = state.pbi.tables.map((x, i) => `<option value="${i}">${esc(x.title)} (${x.rows.length})</option>`).join("");
  $("pbiTable").value = String(state.pbi.tableIdx);
  const opts = t ? t.headers.map((h, i) => `<option value="${i}">${esc(h || "Spalte " + (i + 1))}</option>`).join("") : "";
  $("pbiKey").innerHTML = opts;
  $("pbiKey").value = String(state.pbi.keyCol);
  $("matchField").value = state.pbi.matchField;
  $("colorBy").innerHTML = `<option value="chain">Farbe: Kette</option><option value="">Farbe: keine</option>` + (t ? t.headers.map((h, i) => i === state.pbi.keyCol ? "" : `<option value="${i}">${esc(h || "Spalte " + (i + 1))}</option>`).join("") : "");
  $("colorBy").value = state.pbi.colorCol;

  if (t) {
    const idx = pbiIndex();
    const matched = state.accounts.filter((a) => pbiRowFor(a, idx)).length;
    $("matchInfo").textContent = state.accounts.length
      ? `${matched} von ${state.accounts.length} C4C-Kunden mit Power-BI-Zeile verknüpft (${t.rows.length} Zeilen in der Tabelle).`
      : "Kunden laden, um den Abgleich zu sehen.";
    $("pbiPreview").innerHTML = `<table><tr>${t.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${t.rows.slice(0, 30).map((r) => `<tr>${r.map((c) => `<td>${esc(cellTxt(c))}</td>`).join("")}</tr>`).join("")}</table>`;
  } else {
    $("matchInfo").textContent = "Noch keine Power-BI-Daten.";
    $("pbiPreview").innerHTML = "";
  }
}

/* ---------- C4C ---------- */

function c4c() { return new C4C(state.settings.tenant); }

// Angemeldeter Benutzer: einmal pro Browsersitzung abrufen, im Sitzungsspeicher halten.
async function currentUser() {
  const user = await platform.session.get("user");
  if (user && user.tenant === state.settings.tenant) return user.info;
  status("Lese angemeldeten Benutzer aus C4C …");
  const data = await c4c().request("IdentityGetLoggedInUserInfo?$format=json");
  let info = data?.d?.results ?? data?.d ?? {};
  if (Array.isArray(info)) info = info[0] || {};
  if (info.IdentityGetLoggedInUserInfo) info = info.IdentityGetLoggedInUserInfo;
  await platform.session.set("user", { tenant: state.settings.tenant, info });
  return info;
}

// Platzhalter wie {EmployeeId} mit Feldern des Benutzers füllen (Groß-/Kleinschreibung egal).
async function buildQuery(query) {
  if (!query) return "";
  let q = query;
  if (/\{\w+\}/.test(q)) {
    const info = await currentUser();
    const lower = Object.fromEntries(Object.entries(info).map(([k, v]) => [k.toLowerCase(), v]));
    q = q.replace(/\{(\w+)\}/g, (m, k) => {
      const v = lower[k.toLowerCase()];
      if (v == null || typeof v === "object") {
        throw new Error(`Platzhalter {${k}} nicht in den Benutzerdaten gefunden. Vorhanden: ${Object.keys(info).filter((x) => x !== "__metadata").join(", ")}`);
      }
      return String(v).replace(/'/g, "''");
    });
  }
  return q.includes("%") ? q : encodeURI(q);
}

// Adressen zu den Kunden laden: in Blöcken per OR-Filter auf die Kunden-IDs.
async function loadAddresses(accounts) {
  const { addrColl, addrKey, accKey } = state.settings;
  if (!addrColl) return;
  const keys = [...new Set(accounts.map((a) => a[accKey]).filter(Boolean))];
  const byKey = new Map();
  const api = c4c();
  for (let i = 0; i < keys.length; i += 30) {
    const chunk = keys.slice(i, i + 30);
    const filter = "$filter=" + encodeURI(chunk.map((k) => `${addrKey} eq '${String(k).replace(/'/g, "''")}'`).join(" or "));
    const rows = await api.readAll(addrColl, filter, 5000);
    for (const r of rows) {
      const k = r[addrKey];
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(r);
    }
    status(`Lade Adressen … ${Math.min(i + 30, keys.length)}/${keys.length}`);
  }
  // Pro Kunde die Hauptadresse wählen: Standard-/Hauptkennzeichen, sonst eine mit Koordinaten.
  const isMain = (r) => Object.entries(r).some(([k, v]) => /default|main/i.test(k) && (v === true || v === "true" || v === "X"));
  for (const a of accounts) {
    const list = byKey.get(a[accKey]) || [];
    const best = list.find(isMain) || list.find((r) => c4cCoords({ _addr: r })) || list[0];
    if (best) a._addr = Object.fromEntries(Object.entries(best).filter(([k, v]) => k !== "__metadata" && (v === null || typeof v !== "object")));
  }
}

async function loadAccounts() {
  const query = await buildQuery(state.settings.accQuery);
  status("Lade Kunden aus C4C …");
  const accounts = await c4c().readAll(state.settings.accColl, query, 5000, (n) => status(`Lade Kunden aus C4C … ${n}`));
  await loadAddresses(accounts);
  state.accounts = accounts;
  await store.save("accounts");
  await detectFields();
  if (visitTypeNeeded()) loadVisitTypes(true).then(renderSettings).catch((e) => console.warn("Besuchsarten:", e));
  if (currentTable()) guessColumns();
  renderPbiControls();
  renderAccInfo();
  renderChainSettings();
  renderMap(true);
  const todo = accounts.filter(needsGeocode).length;
  status(`${accounts.length} Kunden geladen${todo ? `, ${todo} mit fehlenden/abweichenden Koordinaten (siehe Daten)` : ""}.`, "ok");
}

const STATUS_TXT = {
  ok: "C4C, passt zur PLZ",
  unchecked: "C4C, nicht prüfbar (keine dt. PLZ)",
  geo: "nachträglich abgerufen",
  fixed: "einzeln neu abgerufen",
  manual: "manuell gesetzt",
  approx: "PLZ-Mitte (ungefähr)",
  none: "keine Position",
};

function renderAccInfo() {
  const n = state.accounts.length;
  if (!n) { $("accInfo").textContent = "Noch keine Kunden geladen."; $("geoList").innerHTML = ""; return; }
  const counts = {};
  const off = [], missing = [];
  for (const a of state.accounts) {
    const g = geoOf(a);
    counts[g.status] = (counts[g.status] || 0) + 1;
    if (g.c4c?.check === "off") off.push({ a, d: g.c4c.dist, s: g.status });
    else if (!c4cCoords(a)) missing.push({ a, s: g.status });
  }
  const withAddr = state.accounts.filter((a) => a._addr).length;
  $("accInfo").innerHTML = `${n} Kunden, ${withAddr} mit Adresse aus ${esc(state.settings.addrColl)}.<br>` +
    Object.entries(STATUS_TXT).filter(([k]) => counts[k]).map(([k, t]) => `${counts[k]} × ${t}`).join(" · ") +
    `<br>C4C-Koordinate weicht ab: ${off.length} · fehlt: ${missing.length}`;
  const rows = [
    ...off.sort((x, y) => y.d - x.d).map((x) => `<tr><td>${esc(nameOf(x.a))}</td><td>${esc(addrParts(x.a).plz)}</td><td>${fmtC.format(x.d)} km daneben</td><td>${STATUS_TXT[x.s]}</td></tr>`),
    ...missing.map((x) => `<tr><td>${esc(nameOf(x.a))}</td><td>${esc(addrParts(x.a).plz)}</td><td>fehlt</td><td>${STATUS_TXT[x.s]}</td></tr>`),
  ];
  $("geoList").innerHTML = rows.length ? `<table><tr><th>Kunde</th><th>PLZ</th><th>C4C-Koordinate</th><th>verwendet</th></tr>${rows.slice(0, 200).join("")}</table>` : "";
}

async function geocodeMissing() {
  const todo = [...new Set(state.accounts.filter(needsGeocode).map(addressOf).filter(Boolean))]
    .filter((a) => !(a in state.geocache));
  if (!todo.length) { status("Keine offenen Adressen – alles geprüft oder schon abgerufen.", "ok"); return; }
  const ok = confirm(
    `${todo.length} Adressen mit fehlender oder unplausibler Koordinate an OpenStreetMap (Nominatim) senden?\n\n` +
    `Übertragen werden nur Adressen (keine Namen, IDs oder Zahlen). Max. 1 Anfrage pro Sekunde, Dauer ca. ${Math.ceil(todo.length * 1.1 / 60)} Min.\n` +
    `Ohne Abruf zeigt die Karte diese Kunden in der PLZ-Mitte.\n\nNutzungsregeln: https://operations.osmfoundation.org/policies/nominatim/`
  );
  if (!ok) return;
  const granted = await platform.requestHost("https://nominatim.openstreetmap.org/*");
  if (!granted) throw new Error("Zugriff auf Nominatim nicht erlaubt.");
  let done = 0;
  for (const addr of todo) {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=de,at,ch,lu,nl,be,fr,dk,pl,cz&q=${encodeURIComponent(addr)}`, { credentials: "omit" });
    if (r.status === 429 || r.status === 403) throw new Error("Nominatim hat den Abruf gestoppt (Nutzungsgrenze). Bitte später erneut versuchen.");
    const j = r.ok ? await r.json() : [];
    state.geocache[addr] = j[0] ? [parseFloat(j[0].lat), parseFloat(j[0].lon)] : null;
    done++;
    if (done % 10 === 0) { await store.save("geocache"); renderMap(); renderAccInfo(); }
    status(`Rufe Koordinaten ab ${done}/${todo.length} …`);
    await new Promise((res) => setTimeout(res, 1100)); // Nutzungsregel: max. 1 Anfrage/Sekunde
  }
  await store.save("geocache");
  renderAccInfo();
  renderMap(true);
  status("Koordinaten abgerufen und gegen PLZ geprüft.", "ok");
}

/* ---------- Position einzelner Kunden korrigieren ---------- */

async function setFix(a, ll, src) {
  state.geofix[accKeyOf(a)] = { ll, src, at: new Date().toISOString() };
  await store.save("geofix");
  renderAccInfo();
  renderMap();
}

// Nur diese eine Adresse abfragen – mit mehreren Varianten, ohne Zwischenspeicher.
async function regeocodeOne(a) {
  const p = addrParts(a);
  const street = [p.street, p.house].filter(Boolean).join(" ");
  const cc = (p.country || "DE").toLowerCase();
  const tries = [];
  if (street && (p.plz || p.city)) {
    tries.push(new URLSearchParams({ street, postalcode: p.plz, city: p.city, countrycodes: cc }));
  }
  tries.push(new URLSearchParams({ q: addressOf(a), countrycodes: cc }));
  if (p.house && p.street) {
    tries.push(new URLSearchParams({ q: [p.street, [p.plz, p.city].filter(Boolean).join(" "), p.country].filter(Boolean).join(", "), countrycodes: cc }));
  }
  if (!confirm(`Adresse von „${nameOf(a)}“ an OpenStreetMap (Nominatim) senden?\n\n${addressOf(a)}\n\nNur die Adresse wird übertragen, bis zu ${tries.length} Anfragen.`)) return;
  const granted = await platform.requestHost("https://nominatim.openstreetmap.org/*");
  if (!granted) throw new Error("Zugriff auf Nominatim nicht erlaubt.");

  let found = null, firstOff = null;
  for (const [i, params] of tries.entries()) {
    status(`Rufe Position für ${nameOf(a)} ab (Versuch ${i + 1}/${tries.length}) …`);
    params.set("format", "json");
    params.set("limit", "3");
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { credentials: "omit" });
    if (r.status === 429 || r.status === 403) throw new Error("Nominatim hat den Abruf gestoppt (Nutzungsgrenze). Bitte später erneut versuchen.");
    const list = r.ok ? await r.json() : [];
    for (const hit of list) {
      const ll = [parseFloat(hit.lat), parseFloat(hit.lon)];
      const chk = checkPlz(ll, p);
      if (chk.check !== "off") { found = ll; break; }
      if (!firstOff) firstOff = { ll, dist: chk.dist };
    }
    if (found) break;
    await new Promise((res) => setTimeout(res, 1100));
  }

  if (found) {
    await setFix(a, found, "geo");
    status(`Neue Position für ${nameOf(a)} übernommen.`, "ok");
    map.flyTo({ center: [found[1], found[0]], zoom: 14 });
  } else if (firstOff && confirm(`Gefunden, aber ${fmtC.format(firstOff.dist)} km vom PLZ-Gebiet ${p.plz} entfernt.\nTrotzdem übernehmen?`)) {
    await setFix(a, firstOff.ll, "geo");
    status(`Position für ${nameOf(a)} übernommen (weicht von der PLZ ab).`, "ok");
    map.flyTo({ center: [firstOff.ll[1], firstOff.ll[0]], zoom: 14 });
  } else if (!firstOff) {
    status(`Keine Position für „${addressOf(a)}“ gefunden – nutze „Auf Karte setzen“.`, "err");
  }
}

// placing: { label, set(ll) } – nächster Kartenklick setzt die Position
let placing = null;
function startPlacing(target) {
  placing = target.set ? target : { label: nameOf(target), set: (ll) => setFix(target, ll, "manual") };
  switchTab("map");
  map.getCanvas().style.cursor = "crosshair";
  document.body.classList.add("placing");
  status(`Klicke auf die Karte, wo „${placing.label}“ liegt (Esc bricht ab).`);
}
function stopPlacing() {
  placing = null;
  map.getCanvas().style.cursor = "";
  document.body.classList.remove("placing");
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && placing) { stopPlacing(); status("Abgebrochen."); } });

async function showFields() {
  const flat = (o) => Object.entries(o || {}).filter(([k, v]) => k !== "__metadata" && (v === null || typeof v !== "object")).map(([k, v]) => `  ${k}: ${v ?? ""}`).join("\n");
  const query = await buildQuery(state.settings.accQuery);
  const api = c4c();
  const data = await api.request(`${state.settings.accColl}?$format=json&$top=1${query ? "&" + query : ""}`);
  const a = data?.d?.results?.[0];
  if (!a) throw new Error("Kein Kunde gefunden.");
  let out = `${state.settings.accColl}:\n${flat(a)}`;
  if (state.settings.addrColl) {
    const k = a[state.settings.accKey];
    const ad = await api.request(`${state.settings.addrColl}?$format=json&$top=1&$filter=${encodeURI(`${state.settings.addrKey} eq '${k}'`)}`);
    out += `\n\n${state.settings.addrColl} (${state.settings.addrKey} = ${k}):\n${flat(ad?.d?.results?.[0]) || "  (keine Adresse gefunden)"}`;
  }
  $("fieldList").textContent = out;
}

/* ---------- Karte ---------- */

const PALETTE = ["#c6dbef", "#9ecae1", "#6baed6", "#3182bd", "#08519c"];
let map, mapReady = false, mapItems = [], hoverPopup;

// Kartenstil: Stil-URL (MapLibre/OpenFreeMap) oder Raster-Kachel-URL mit {z}/{x}/{y}.
function mapStyle(url) {
  if (url.includes("{z}")) {
    return {
      version: 8,
      sources: { r: { type: "raster", tiles: [url], tileSize: 256, attribution: "© OpenStreetMap-Mitwirkende" } },
      layers: [{ id: "r", type: "raster", source: "r" }],
    };
  }
  return url;
}

function initMap() {
  maplibregl.setWorkerUrl(platform.url("vendor/maplibre-gl-csp-worker.js"));
  map = new maplibregl.Map({
    container: "map",
    style: mapStyle(state.settings.tiles),
    center: [10.4, 51.2],
    zoom: 5,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
  map.on("error", (e) => console.warn("Karte:", e?.error?.message || e));
  map.on("load", () => {
    map.addSource("acc", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "acc", type: "circle", source: "acc",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 5, 12, 9],
        "circle-color": ["get", "color"],
        "circle-stroke-color": ["get", "stroke"],
        "circle-stroke-width": ["case", ["==", ["get", "stroke"], "#ffffff"], 1.5, 2.5],
      },
    });
    map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#0a6ed1", "line-width": 3, "line-dasharray": [2, 1.5], "line-opacity": 0.8 } }, "acc");
    hoverPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "tip" });
    map.on("mouseenter", "acc", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const f = e.features[0];
      hoverPopup.setLngLat(f.geometry.coordinates).setText(f.properties.name).addTo(map);
    });
    map.on("mouseleave", "acc", () => { map.getCanvas().style.cursor = ""; hoverPopup.remove(); });
    map.on("click", "acc", (e) => {
      if (placing) return;
      if (route.selecting) { toggleRouteSel(mapItems[e.features[0].properties.i].a); return; }
      const f = e.features[0];
      const x = mapItems[f.properties.i];
      hoverPopup.remove();
      const p = new maplibregl.Popup({ maxWidth: "300px", offset: 10 })
        .setLngLat(f.geometry.coordinates)
        .setHTML(popupHtml(x.a, x.row, x.geo))
        .addTo(map);
      const el = p.getElement();
      el.querySelector("[data-visit]")?.addEventListener("click", () => openVisit(x.a));
      el.querySelector("[data-regeo]")?.addEventListener("click", (ev) => busy(ev.currentTarget, async () => { p.remove(); await regeocodeOne(x.a); }));
      el.querySelector("[data-place]")?.addEventListener("click", () => { p.remove(); startPlacing(x.a); });
      el.querySelector("[data-unfix]")?.addEventListener("click", async () => {
        p.remove();
        delete state.geofix[accKeyOf(x.a)];
        await store.save("geofix");
        renderAccInfo(); renderMap();
        status(`Eigene Position für ${nameOf(x.a)} verworfen.`, "ok");
      });
    });
    map.on("click", (e) => {
      if (!placing) return;
      const t = placing;
      stopPlacing();
      Promise.resolve(t.set([e.lngLat.lat, e.lngLat.lng])).then(() => status(`Position für ${t.label} gesetzt.`, "ok"));
    });
    mapReady = true;
    renderMap(true);
  });
}

/* ---------- Ketten & Store-Finder ---------- */

const CHAIN_PALETTE = ["#1f77b4", "#d62728", "#2ca02c", "#9467bd", "#ff7f0e", "#17becf", "#8c564b", "#e377c2", "#bcbd22", "#7f7f7f", "#393b79", "#637939"];
const NO_CHAIN = "(ohne Kette)";

// Anzeigename: eingestelltes Feld (Standard BusinessPartnerFormattedName), sonst Name, sonst Kundennummer
const nameOf = (a) => String((state.settings.nameField && a[state.settings.nameField]) || a.Name || a.AccountID || "").trim();

const chainOf = (a) => (state.settings.chainField ? String(a[state.settings.chainField] ?? "").trim() : "") || NO_CHAIN;

// Alle einfachen Felder der geladenen Kunden (für Auswahl und Erkennung)
function accountFieldNames() {
  const set = new Set();
  for (const a of state.accounts.slice(0, 200)) {
    for (const [k, v] of Object.entries(a)) if (!k.startsWith("_") && k !== "__metadata" && (v === null || typeof v !== "object")) set.add(k);
  }
  return [...set].sort((x, y) => x.localeCompare(y));
}

// Feldnamen zur Laufzeit erkennen: Kette = Name enthält Chain/Kette (Textfeld bevorzugt), Store-Finder = Name enthält StoreFinder.
async function detectFields() {
  const keys = accountFieldNames();
  if (!keys.length) return;
  const changed = [];
  const has = (f) => f && keys.includes(f);
  if (!has(state.settings.chainField)) {
    const c = keys.filter((k) => /chain|kette/i.test(k));
    const pick = c.find((k) => /text$/i.test(k)) || c[0] || "";
    if (pick !== state.settings.chainField) { state.settings.chainField = pick; changed.push(`Kette: ${pick || "nicht gefunden"}`); }
  }
  if (!has(state.settings.storeFinderField)) {
    const pick = keys.find((k) => /store.?finder/i.test(k)) || "";
    if (pick !== state.settings.storeFinderField) { state.settings.storeFinderField = pick; changed.push(`Store-Finder: ${pick || "nicht gefunden"}`); }
  }
  if (changed.length) {
    await store.save("settings");
    renderSettings();
    status(`Felder erkannt – ${changed.join(", ")}`, "ok");
  }
}

function isStoreFinder(a) {
  if (!state.settings.storeFinderField) return true; // ohne Feld: nichts herausfiltern
  const v = a[state.settings.storeFinderField];
  return v === true || v === "true" || v === "X" || v === "x" || v === 1 || v === "1";
}

// Feste Farbe aus den Einstellungen, sonst eine stabile Standardfarbe je Kettenname.
function chainColor(name) {
  const c = state.settings.chainColors?.[name];
  if (c) return c;
  if (name === NO_CHAIN) return "#9a9a9f";
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return CHAIN_PALETTE[h % CHAIN_PALETTE.length];
}

function chainCounts() {
  const m = new Map();
  for (const a of state.accounts) m.set(chainOf(a), (m.get(chainOf(a)) || 0) + 1);
  for (const k of Object.keys(state.settings.chainColors || {})) if (!m.has(k)) m.set(k, 0);
  return [...m.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], "de"));
}

function renderChainSettings() {
  const list = chainCounts();
  $("chainColors").innerHTML = list.length
    ? list.map(([name, n]) => `<label class="chainrow"><input type="color" data-chain="${esc(name)}" value="${chainColor(name)}">
        <span>${esc(name)}</span><small>${n} Kunden${state.settings.chainColors?.[name] ? "" : " · Standardfarbe"}</small></label>`).join("")
    : `<p class="hint">Erst Kunden laden – dann erscheinen hier alle Ketten.</p>`;
  $("chainColors").querySelectorAll("input[type=color]").forEach((inp) => {
    inp.addEventListener("change", async () => {
      state.settings.chainColors = { ...(state.settings.chainColors || {}), [inp.dataset.chain]: inp.value };
      await store.save("settings");
      renderChainSettings();
      renderMap();
    });
  });
}

function renderMap(fit = false) {
  const t = currentTable();
  const idx = pbiIndex();
  const byChain = state.pbi.colorCol === "chain";
  const colorCol = state.pbi.colorCol === "" || byChain ? null : Number(state.pbi.colorCol);
  const q = $("search").value.trim().toLowerCase();

  const items = state.accounts
    .filter((a) => !state.settings.onlyStoreFinder || isStoreFinder(a))
    .filter((a) => !q || (nameOf(a) + " " + (a.Name || "")).toLowerCase().includes(q) || String(a.AccountID || "").includes(q) || String(a.City || "").toLowerCase().includes(q))
    .map((a) => {
      const row = t ? pbiRowFor(a, idx) : null;
      const val = row && colorCol != null ? parseNum(row[colorCol]) : NaN;
      const g = geoOf(a);
      return { a, row, val, ll: g.ll, geo: g };
    })
    .filter((x) => x.ll);

  // Quintile für die Einfärbung
  const vals = items.map((x) => x.val).filter(isFinite).sort((x, y) => x - y);
  const breaks = vals.length
    ? [...new Set([0.2, 0.4, 0.6, 0.8].map((p) => vals[Math.floor(p * (vals.length - 1))]))].filter((b) => b < vals[vals.length - 1])
    : [];
  const pal = PALETTE.slice(PALETTE.length - breaks.length - 1);
  const colorFor = (v) => {
    if (!isFinite(v)) return "#9a9a9f";
    let i = 0; while (i < breaks.length && v > breaks[i]) i++;
    return pal[i];
  };

  mapItems = items;
  if (mapReady && routeMarkers.length) renderRouteMarkers();
  if (mapReady) {
    map.getSource("acc").setData({
      type: "FeatureCollection",
      features: items.map((x, i) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [x.ll[1], x.ll[0]] },
        properties: { i, name: String(nameOf(x.a)), color: byChain ? chainColor(chainOf(x.a)) : colorFor(x.val), stroke: x.geo.status === "approx" ? "#e9730c" : "#ffffff" },
      })),
    });
    if ((fit || q) && items.length) {
      const b = new maplibregl.LngLatBounds();
      items.forEach((x) => b.extend([x.ll[1], x.ll[0]]));
      map.fitBounds(b, { padding: 30, maxZoom: 13, duration: 0 });
    }
  }

  // Legende
  const legend = $("legend");
  const nApprox = items.filter((x) => x.geo.status === "approx").length;
  const approxNote = nApprox ? `<span><i style="background:#fff;box-shadow:inset 0 0 0 2px #e9730c"></i>${nApprox} × PLZ-Mitte (ungefähr)</span>` : "";
  if (byChain && items.length) {
    const m = new Map();
    for (const x of items) m.set(chainOf(x.a), (m.get(chainOf(x.a)) || 0) + 1);
    legend.innerHTML = [...m.entries()].sort((a, b) => b[1] - a[1])
      .map(([n, c]) => `<span><i style="background:${chainColor(n)}"></i>${esc(n)} (${c})</span>`).join("") + approxNote;
  } else if (vals.length && t) {
    const lo = [vals[0], ...breaks];
    const hi = [...breaks, vals[vals.length - 1]];
    legend.innerHTML = `<b>${esc(t.headers[colorCol])}:</b> ` + pal.map((c, i) => `<span><i style="background:${c}"></i>${fmtC.format(lo[i])} – ${fmtC.format(hi[i])}</span>`).join("") + `<span><i style="background:#9a9a9f"></i>ohne Wert</span>` + approxNote;
  } else {
    legend.innerHTML = items.length ? `${items.length} Kunden auf der Karte` + approxNote : "";
  }

}

function popupHtml(a, row, geo) {
  const t = currentTable();
  const kpis = row && t
    ? `<table>${t.headers.map((h, i) => i === state.pbi.keyCol || row[i] === "" || row[i] == null ? "" : `<tr><td>${esc(h)}</td><td>${esc(cellTxt(row[i]))}</td></tr>`).join("")}</table>`
    : `<p class="hint">Keine Power-BI-Zahlen verknüpft.</p>`;
  return `<div class="popup">
    <h4>${esc(nameOf(a))}</h4>
    <div class="addr"><i class="dot" style="background:${chainColor(chainOf(a))}"></i>${esc(chainOf(a))}${isStoreFinder(a) ? " · Store-Finder" : ""}</div>
    <div class="addr">${esc(a.AccountID)} · ${esc(addressOf(a))}</div>
    <div class="addr">Position: ${geo ? STATUS_TXT[geo.status] : ""}${geo?.c4c?.check === "off" ? ` (C4C-Koordinate ${fmtC.format(geo.c4c.dist)} km daneben)` : ""}</div>
    ${kpis}
    <div class="btnrow">
      <button class="primary" data-visit>Besuch anlegen</button>
    </div>
    <div class="btnrow small">
      <button data-regeo title="Nur die Adresse dieses Kunden an OpenStreetMap senden">Position neu abrufen</button>
      <button data-place>Auf Karte setzen</button>
      ${state.geofix[accKeyOf(a)] ? `<button data-unfix title="Eigene Position verwerfen">Zurücksetzen</button>` : ""}
    </div>
  </div>`;
}

/* ---------- Besuch anlegen ---------- */

let visitAccount = null;

/* ---------- 30-Minuten-Raster ---------- */

const pad2 = (n) => String(n).padStart(2, "0");
const SLOTS = Array.from({ length: 48 }, (_, i) => `${pad2(Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);
const fmtDur = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + (m % 60) + " min" : ""}` : `${m} min`);
const durOptions = (sel) => Array.from({ length: 16 }, (_, i) => (i + 1) * 30)
  .map((m) => `<option value="${m}"${m === Number(sel) ? " selected" : ""}>${fmtDur(m)}</option>`).join("");
const slotOptions = (sel) => SLOTS.map((t) => `<option${t === sel ? " selected" : ""}>${t}</option>`).join("");
const fmtTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const localDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
// Auf das nächste volle 30-Minuten-Raster aufrunden
const ceil30 = (d) => { const t = new Date(d); const m = t.getMinutes(); t.setSeconds(0, 0); if (m % 30 || d.getSeconds() || d.getMilliseconds()) t.setMinutes(m - (m % 30) + 30); return t; };

/* ---------- Besuchsart (VisitType) ---------- */

let c4cVisitTypes = []; // aus C4C geladen, lokal zwischengespeichert

// Besuchsarten aus C4C laden (Code + Anzeigetext)
async function loadVisitTypes(force = false) {
  if (!force && c4cVisitTypes.length) return c4cVisitTypes;
  const coll = state.settings.visitTypeColl;
  if (!coll) return c4cVisitTypes;
  const data = await c4c().readService(coll, "$format=json");
  const list = (data?.d?.results || []).filter((r) => r.Code).map((r) => ({ code: String(r.Code), text: String(r.Description || r.Code) }));
  if (list.length) {
    c4cVisitTypes = list;
    await platform.storage.set({ visittypes: list });
  }
  return c4cVisitTypes;
}

// Eigene Liste (falls eingetragen) hat Vorrang, sonst die Liste aus C4C.
// Eigene Zeilen wie "Z01 = Perfect Store Visit", "Z01;Text" oder "Z01 Text"
function visitTypes() {
  if (!String(state.settings.visitTypes || "").trim()) return c4cVisitTypes;
  return String(state.settings.visitTypes || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(\S+?)\s*(?:=|;|:|\t|\s)\s*(.*)$/);
    return m ? { code: m[1], text: m[2] || m[1] } : { code: l, text: l };
  });
}
const defaultVisitType = () => {
  const list = visitTypes();
  return list.some((t) => t.code === state.settings.visitTypeDefault) ? state.settings.visitTypeDefault : list[0]?.code || "";
};
const visitTypeOptions = (sel) => {
  const list = visitTypes();
  if (!list.length) return `<option value="">– nicht geladen –</option>`;
  return list.map((t) => `<option value="${esc(t.code)}"${t.code === sel ? " selected" : ""}>${esc(t.text)} (${esc(t.code)})</option>`).join("");
};
const visitTypeNeeded = () => /\{\{visitType\}\}/i.test(state.settings.visitTpl);

async function openVisit(a) {
  if (visitTypeNeeded() && !visitTypes().length) {
    try { await loadVisitTypes(); } catch (e) { status(`Besuchsarten nicht geladen: ${e.message}`, "err"); }
  }
  visitAccount = a;
  $("visitAccount").textContent = `${nameOf(a)} (${a.AccountID})`;
  $("vSubject").value = `Besuch ${nameOf(a)}`;
  const d = new Date(); d.setDate(d.getDate() + 1);
  $("vDate").value = localDate(d);
  $("vTime").innerHTML = slotOptions("09:00");
  $("vDur").innerHTML = durOptions(state.settings.visitMinutes);
  $("vType").innerHTML = visitTypeOptions(defaultVisitType());
  $("vTypeWrap").style.display = visitTypeNeeded() ? "" : "none";
  $("vNote").value = "";
  $("vNoteWrap").style.display = /\{\{note\}\}/i.test(state.settings.visitTpl) ? "" : "none";
  $("visitDlg").showModal();
}

function fillTemplate(node, vars) {
  const get = (k) => {
    const v = vars[k.toLowerCase()];
    if (v == null) throw new Error(`Platzhalter {{${k}}} in der Besuchsvorlage ist unbekannt.`);
    return v;
  };
  if (typeof node === "string") {
    const whole = node.match(/^\{\{(\w+)\}\}$/);
    if (whole) return get(whole[1]);
    return node.replace(/\{\{(\w+)\}\}/g, (_, k) => get(k));
  }
  if (Array.isArray(node)) return node.map((n) => fillTemplate(n, vars));
  if (node && typeof node === "object") {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = fillTemplate(v, vars);
    return out;
  }
  return node;
}

// Legt einen Besuch in C4C an (gemeinsam für Dialog und Tourplanung).
async function createVisitFor(a, start, end, subject, note = "", visitType = "") {
  if (visitTypeNeeded() && !visitType) throw new Error("Bitte eine Besuchsart wählen (Besuchsarten in den Einstellungen anlegen).");
  const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  let tpl;
  try { tpl = JSON.parse(state.settings.visitTpl); }
  catch { throw new Error("Besuchsvorlage in den Einstellungen ist kein gültiges JSON."); }
  // Platzhalter: eigene Werte + alle Felder des angemeldeten Benutzers (z. B. {{EmployeeId}})
  const user = /\{\{(?!(?:subject|accountid|accountobjectid|start|end|note|visittype)\}\})\w+\}\}/i.test(JSON.stringify(tpl)) ? await currentUser() : {};
  const vars = Object.fromEntries(Object.entries(user).filter(([, v]) => v == null || typeof v !== "object").map(([k, v]) => [k.toLowerCase(), v]));
  Object.assign(vars, {
    subject,
    accountid: a.AccountID,
    accountobjectid: a.ObjectID,
    start: iso(start),
    end: iso(end),
    note,
    visittype: visitType,
  });
  const payload = fillTemplate(tpl, vars);
  return c4c().create(state.settings.visitColl, payload);
}

async function createVisit() {
  const a = visitAccount;
  const start = new Date(`${$("vDate").value}T${$("vTime").value}`);
  if (isNaN(start)) throw new Error("Datum/Uhrzeit ungültig.");
  const end = new Date(start.getTime() + Number($("vDur").value) * 60000);
  status("Lege Besuch in C4C an …");
  const res = await createVisitFor(a, start, end, $("vSubject").value, $("vNote").value, $("vType").value);
  status(`Besuch angelegt${res?.ID ? ` (ID ${res.ID})` : ""}: ${$("vSubject").value}`, "ok");
}

/* ---------- Einstellungen ---------- */

function renderSettings() {
  const s = state.settings;
  $("setTenant").value = s.tenant;
  $("setAccQuery").value = s.accQuery;
  $("setAccColl").value = s.accColl;
  $("setAddrColl").value = s.addrColl;
  $("setAddrKey").value = s.addrKey;
  $("setAccKey").value = s.accKey;
  $("setLat").value = s.latField;
  $("setLon").value = s.lonField;
  $("setVisitColl").value = s.visitColl;
  $("setVisitTpl").value = s.visitTpl;
  $("setTiles").value = s.tiles;
  $("setChainField").value = s.chainField;
  $("setNameField").value = s.nameField || "";
  $("fieldKeys").innerHTML = accountFieldNames().map((k) => `<option value="${esc(k)}">`).join("");
  $("fieldHint").textContent = state.accounts.length
    ? "Leer lassen = automatisch erkennen. Vorschläge zeigen alle Felder der geladenen Kunden."
    : "Werden nach dem ersten „Kunden laden“ automatisch erkannt.";
  $("setHome").value = s.homeAddress || "";
  $("setVisitDur").innerHTML = durOptions(s.visitMinutes);
  $("setVisitTypes").value = s.visitTypes || "";
  $("setVisitTypeDefault").innerHTML = visitTypeOptions(defaultVisitType());
  $("setVisitTypeColl").value = s.visitTypeColl || "";
  $("visitTypeInfo").textContent = String(s.visitTypes || "").trim()
    ? "Es gilt deine eigene Liste."
    : c4cVisitTypes.length ? `Aus C4C: ${c4cVisitTypes.map((t) => `${t.code} = ${t.text}`).join(" · ")}` : "Noch nicht aus C4C geladen.";
  ["setSp1", "setSp2", "setSp3", "setSp4"].forEach((id, i) => ($(id).value = (s.speeds || DEFAULTS.speeds)[i]));
  $("setLegExtra").value = s.legExtra ?? DEFAULTS.legExtra;
  renderEstimateExample();
  $("setDetour").value = s.detour;
  $("setOsrm").value = s.osrmUrl || "";
  renderHomeInfo();
  $("setSfField").value = s.storeFinderField;
  renderChainSettings();
}

async function saveSettings() {
  const tpl = $("setVisitTpl").value;
  try { JSON.parse(tpl); } catch { throw new Error("Vorlage ist kein gültiges JSON."); }
  const tenant = $("setTenant").value.trim();
  if (tenant) {
    let root;
    try { root = serviceRoot(tenant); } catch { throw new Error("C4C-Adresse ist keine gültige URL."); }
    if (!/^https:\/\/[^/]+\.crm\.ondemand\.com\//.test(root)) {
      throw new Error("C4C-Adresse muss auf .crm.ondemand.com liegen, z. B. https://myXXXXXX-sso.crm.ondemand.com/sap/c4c/odata-sso/v1");
    }
  }
  const osrm = $("setOsrm").value.trim();
  if (osrm) {
    let u;
    try { u = new URL(osrm); } catch { throw new Error("OSRM-Adresse ist keine gültige URL, z. B. https://osrm.meinserver.de/"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("OSRM-Adresse muss mit http:// oder https:// beginnen.");
    // Erweiterung: Zugriff auf genau diesen Server erlauben lassen (direkt beim Klick, ohne vorheriges await)
    if (!(await platform.requestHost(u.origin + "/*"))) throw new Error("Zugriff auf den OSRM-Server nicht erlaubt.");
  }
  const tilesChanged = $("setTiles").value.trim() !== state.settings.tiles;
  state.settings = {
    ...state.settings,
    nameField: $("setNameField").value.trim(),
    chainField: $("setChainField").value.trim(),
    chainFieldManual: !!$("setChainField").value.trim(),
    homeAddress: $("setHome").value.trim(),
    visitMinutes: Number($("setVisitDur").value) || 60,
    visitTypes: $("setVisitTypes").value.trim(),
    visitTypeColl: $("setVisitTypeColl").value.trim(),
    visitTypeDefault: $("setVisitTypeDefault").value,
    speeds: ["setSp1", "setSp2", "setSp3", "setSp4"].map((id, i) => Math.min(140, Math.max(5, Number($(id).value) || DEFAULTS.speeds[i]))),
    legExtra: Math.min(60, Math.max(0, Number($("setLegExtra").value) || 0)),
    osrmUrl: $("setOsrm").value.trim(),
    detour: Math.min(3, Math.max(1, Number(String($("setDetour").value).replace(",", ".")) || DEFAULTS.detour)),
    storeFinderField: $("setSfField").value.trim(),
    sfFieldManual: !!$("setSfField").value.trim(),
    tenant,
    accQuery: $("setAccQuery").value.trim().replace(/^[?&]/, ""),
    accColl: $("setAccColl").value.trim() || DEFAULTS.accColl,
    addrColl: $("setAddrColl").value.trim(),
    addrKey: $("setAddrKey").value.trim() || DEFAULTS.addrKey,
    accKey: $("setAccKey").value.trim() || DEFAULTS.accKey,
    latField: $("setLat").value.trim(),
    lonField: $("setLon").value.trim(),
    visitColl: $("setVisitColl").value.trim(),
    visitTpl: tpl,
    tiles: $("setTiles").value.trim() || DEFAULTS.tiles,
  };
  await store.save("settings");
  renderHomeInfo();
  await detectFields();
  renderChainSettings();
  await platform.session.remove("user");
  if (tilesChanged) location.reload();
  renderMap();
  status(tenant ? `Gespeichert. C4C-Service: ${serviceRoot(tenant)}` : "Einstellungen gespeichert.", "ok");
}

/* ---------- Heimatadresse ---------- */

// Position der Privatadresse: per Kartenklick gesetzt (genau) oder PLZ-Mitte aus der Adresse (ungefähr).
// Die Privatadresse wird nie an einen Online-Dienst gesendet.
function homePos() {
  if (state.settings.homeLL) return { ll: state.settings.homeLL, exact: true };
  const plz = (state.settings.homeAddress || "").match(/\b(\d{5})\b/)?.[1];
  const ref = plz && PLZ[plz];
  return ref ? { ll: [ref[0], ref[1]], exact: false } : null;
}

function renderHomeInfo() {
  const h = homePos();
  $("homeInfo").textContent = !state.settings.homeAddress && !state.settings.homeLL
    ? "Noch keine Privatadresse."
    : h ? (h.exact ? "Position auf der Karte gesetzt." : "Position: PLZ-Mitte (ungefähr) – für genaue Fahrzeiten auf der Karte setzen.")
        : "Keine Position – bitte auf der Karte setzen.";
}

/* ---------- Tourplanung ---------- */

const route = {
  selecting: false,
  sel: [],            // Kunden-Schlüssel in Auswahl-Reihenfolge
  dur: {},            // Besuchsdauer je Kunde (Minuten)
  vtype: {},          // Besuchsart je Kunde (Code)
  homeStart: false,
  homeEnd: false,
  departDate: "",
  departTime: "08:00",
  plan: null,         // Ergebnis der Berechnung
  created: {},        // Status je Kunde nach „Als Besuche übernehmen“
};
let routeMarkers = [];

const accByKey = (k) => state.accounts.find((a) => accKeyOf(a) === k);

// Fahrzeit-Schätzung offline: Luftlinie × Umwegfaktor bei Ø-Geschwindigkeit
// Fahrzeit zwischen zwei Punkten: aus der OSRM-Matrix der aktuellen Berechnung, sonst Schätzung
let travel = null; // { map: Map("lat,lon|lat,lon" → {km, min}), source }
const llKey = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
function leg(a, b) {
  const m = travel?.map.get(llKey(a) + "|" + llKey(b));
  if (m) return m;
  const km = distKm(a, b) * state.settings.detour;
  return { km, min: estimateMinutes(km) };
}

// Gestaffelte Schätzung: die ersten 5 km langsam (Stadt), dann schneller (Land, Bundesstraße, Autobahn).
// Jeder Abschnitt der Strecke wird mit seiner eigenen Geschwindigkeit gerechnet – ohne Sprünge an den Grenzen.
const SPEED_BANDS = [5, 20, 50, Infinity];
function estimateMinutes(km) {
  if (km <= 0.05) return 0;
  const sp = state.settings.speeds || DEFAULTS.speeds;
  let min = 0, from = 0;
  for (let i = 0; i < SPEED_BANDS.length && from < km; i++) {
    const part = Math.min(km, SPEED_BANDS[i]) - from;
    min += (part / sp[i]) * 60;
    from = SPEED_BANDS[i];
  }
  return min + Number(state.settings.legExtra ?? DEFAULTS.legExtra);
}

// Beispielwerte unter den Einstellungen (Straßen-km nach Umwegfaktor)
function renderEstimateExample() {
  const ex = [3, 15, 40, 120].map((km) => `${km} km ≈ ${Math.round(estimateMinutes(km))} min`).join(" · ");
  $("estimateExample").textContent = `Beispiele: ${ex}`;
}

/* ---------- OSRM (eigener Routing-Server) ---------- */

const osrmBase = () => (state.settings.osrmUrl || "").trim().replace(/\/+$/, "");
const lonlat = (pts) => pts.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join(";");

async function osrmFetch(path) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(osrmBase() + path, { signal: ctrl.signal, credentials: "omit" });
    const j = await r.json();
    if (!r.ok || j.code !== "Ok") throw new Error(j.message || j.code || `HTTP ${r.status}`);
    return j;
  } finally { clearTimeout(timer); }
}

// Fahrzeiten und Strecken zwischen allen Punkten (eine Anfrage), Ergebnis in `travel`
async function loadTravelMatrix(pts) {
  travel = null;
  if (!osrmBase() || pts.length < 2) return "Schätzung";
  try {
    const uniq = [...new Map(pts.map((p) => [llKey(p), p])).values()];
    const j = await osrmFetch(`/table/v1/driving/${lonlat(uniq)}?annotations=duration,distance`);
    const map = new Map();
    uniq.forEach((a, i) => uniq.forEach((b, k) => {
      const sec = j.durations?.[i]?.[k], m = j.distances?.[i]?.[k];
      if (sec != null) map.set(llKey(a) + "|" + llKey(b), { min: sec / 60, km: (m ?? 0) / 1000 });
    }));
    travel = { map, source: "OSRM" };
    return "OSRM";
  } catch (e) {
    status(`OSRM nicht erreichbar (${e.message}) – Fahrzeiten werden geschätzt.`, "err");
    return "Schätzung (OSRM nicht erreichbar)";
  }
}

// Straßenverlauf für die Linie auf der Karte
async function osrmGeometry(pts) {
  if (travel?.source !== "OSRM" || pts.length < 2) return null;
  try {
    const j = await osrmFetch(`/route/v1/driving/${lonlat(pts)}?overview=full&geometries=geojson`);
    return j.routes?.[0]?.geometry?.coordinates || null; // [lon, lat]
  } catch { return null; }
}

async function testOsrm() {
  if (!osrmBase()) throw new Error("Bitte zuerst eine OSRM-Adresse eintragen und speichern.");
  const a = homePos()?.ll || [49.4521, 11.0767], b = [a[0] + 0.1, a[1] + 0.1];
  const t0 = performance.now();
  const j = await osrmFetch(`/route/v1/driving/${lonlat([a, b])}?overview=false`);
  const r = j.routes[0];
  status(`OSRM antwortet (${Math.round(performance.now() - t0)} ms): Teststrecke ${fmtC.format(r.distance / 1000)} km, ${Math.round(r.duration / 60)} min.`, "ok");
}

function startRouteSelect() {
  route.selecting = true;
  route.plan = null;
  route.created = {};
  document.body.classList.add("route-select");
  updateRouteToolbar();
  renderRouteMarkers();
  status("Kunden nacheinander auf der Karte anklicken. Nochmal klicken entfernt sie wieder.");
}

function cancelRoute() {
  route.selecting = false;
  route.sel = [];
  route.plan = null;
  document.body.classList.remove("route-select");
  $("routeOverlay").hidden = true;
  updateRouteToolbar();
  renderRouteMarkers();
  setRouteLine([]);
  status("Tourplanung beendet.");
}

function toggleRouteSel(a) {
  const k = accKeyOf(a);
  const i = route.sel.indexOf(k);
  if (i >= 0) route.sel.splice(i, 1); else route.sel.push(k);
  updateRouteToolbar();
  renderRouteMarkers();
}

function updateRouteToolbar() {
  $("btnRoute").hidden = route.selecting;
  $("btnRouteDone").hidden = !route.selecting;
  $("btnRouteCancel").hidden = !route.selecting;
  $("btnRouteDone").textContent = `Fertig (${route.sel.length})`;
  $("btnRouteDone").disabled = !route.sel.length;
}

// Nummern-Marker für die Auswahl bzw. die berechnete Reihenfolge
function renderRouteMarkers() {
  routeMarkers.forEach((m) => m.remove());
  routeMarkers = [];
  if (!mapReady) return;
  const keys = route.plan ? route.plan.stops.filter((x) => x.type === "acc").map((x) => x.key) : route.sel;
  keys.forEach((k, i) => {
    const a = accByKey(k);
    const ll = a && coordsOf(a);
    if (!ll) return;
    const el = document.createElement("div");
    el.className = "routenum";
    el.textContent = String(i + 1);
    el.style.background = chainColor(chainOf(a));
    el.title = nameOf(a);
    el.addEventListener("click", (e) => { e.stopPropagation(); if (route.selecting) toggleRouteSel(a); });
    routeMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([ll[1], ll[0]]).addTo(map));
  });
  if (route.plan?.home) {
    const ll = route.plan.home;
    const el = document.createElement("div");
    el.className = "routenum home";
    el.textContent = "⌂";
    el.title = "Privatadresse";
    routeMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([ll[1], ll[0]]).addTo(map));
  }
}

function setRouteLine(lls) {
  if (!mapReady) return;
  map.getSource("route").setData({
    type: "FeatureCollection",
    features: lls.length > 1 ? [{ type: "Feature", geometry: { type: "LineString", coordinates: lls.map((ll) => [ll[1], ll[0]]) } }] : [],
  });
}

async function finishRouteSelect() {
  if (visitTypeNeeded() && !visitTypes().length) { try { await loadVisitTypes(); } catch (_) {} }
  route.selecting = false;
  document.body.classList.remove("route-select");
  updateRouteToolbar();
  if (!route.departDate) {
    const d = new Date(); d.setDate(d.getDate() + 1);
    route.departDate = localDate(d);
  }
  $("routeOverlay").hidden = false;
  renderRouteOverlay();
}

function backToSelect() {
  $("routeOverlay").hidden = true;
  route.plan = null;
  setRouteLine([]);
  startRouteSelect();
}

/* Optimale Reihenfolge: exakt (Held-Karp) bis 15 Kunden, sonst Nächster-Nachbar + 2-opt.
   start/end: feste Endpunkte (Privatadresse) oder null = frei. Optimiert wird die Fahrzeit. */
function optimizeOrder(pts, start, end) {
  const n = pts.length;
  const c = (i, j) => leg(pts[i], pts[j]).min;
  const cs = (j) => (start ? leg(start, pts[j]).min : 0);
  const ce = (i) => (end ? leg(pts[i], end).min : 0);
  const total = (ord) => ord.reduce((s, v, i) => s + (i ? c(ord[i - 1], v) : cs(v)), 0) + (n ? ce(ord[n - 1]) : 0);
  if (n <= 1) return [...Array(n).keys()];

  if (n <= 15) {
    const N = 1 << n;
    const dp = new Float64Array(N * n).fill(Infinity);
    const par = new Int8Array(N * n).fill(-1);
    for (let j = 0; j < n; j++) dp[(1 << j) * n + j] = cs(j);
    const C = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => c(i, j)));
    for (let m = 1; m < N; m++) {
      for (let j = 0; j < n; j++) {
        const v = dp[m * n + j];
        if (v === Infinity || !(m & (1 << j))) continue;
        for (let k = 0; k < n; k++) {
          if (m & (1 << k)) continue;
          const m2 = m | (1 << k), nv = v + C[j][k];
          if (nv < dp[m2 * n + k]) { dp[m2 * n + k] = nv; par[m2 * n + k] = j; }
        }
      }
    }
    let best = Infinity, last = 0;
    for (let j = 0; j < n; j++) { const v = dp[(N - 1) * n + j] + ce(j); if (v < best) { best = v; last = j; } }
    const ord = [];
    for (let m = N - 1, j = last; j >= 0;) { ord.push(j); const pj = par[m * n + j]; m &= ~(1 << j); j = pj; }
    return ord.reverse();
  }

  // Heuristik für viele Kunden
  const left = new Set(pts.keys());
  let cur = null;
  const ord = [];
  while (left.size) {
    let bi = -1, bv = Infinity;
    for (const j of left) { const v = cur == null ? cs(j) : c(cur, j); if (v < bv) { bv = v; bi = j; } }
    ord.push(bi); left.delete(bi); cur = bi;
  }
  let improved = true, best = total(ord);
  while (improved) {
    improved = false;
    for (let i = 0; i < n - 1; i++) for (let k = i + 1; k < n; k++) {
      const cand = [...ord.slice(0, i), ...ord.slice(i, k + 1).reverse(), ...ord.slice(k + 1)];
      const v = total(cand);
      if (v < best - 1e-9) { best = v; ord.splice(0, n, ...cand); improved = true; }
    }
  }
  return ord;
}

async function computeRoute() {
  const home = homePos();
  if ((route.homeStart || route.homeEnd) && !home) {
    throw new Error("Für die Privatadresse fehlt eine Position. Bitte in den Einstellungen setzen.");
  }
  const accs = route.sel.map(accByKey).filter(Boolean);
  const missing = accs.filter((a) => !coordsOf(a));
  if (missing.length) throw new Error(`Ohne Position: ${missing.map((a) => nameOf(a)).join(", ")}`);
  const pts = accs.map(coordsOf);
  const start = route.homeStart ? home.ll : null;
  const end = route.homeEnd ? home.ll : null;
  status("Berechne Fahrzeiten …");
  const source = await loadTravelMatrix([...(start ? [start] : []), ...pts, ...(end && end !== start ? [end] : [])]);
  const ord = optimizeOrder(pts, start, end);

  // Zeitplan: Fahrzeit + Besuchsdauer, Besuchsbeginn auf 30-Minuten-Raster aufgerundet
  let t = new Date(`${route.departDate}T${route.departTime}`);
  if (isNaN(t)) throw new Error("Bitte Datum und Uhrzeit für den Start der Tour wählen.");
  const departAt = new Date(t);
  const stops = [];
  let prev = start, km = 0, drive = 0;
  if (start) stops.push({ type: "home", label: "Start: Privatadresse", time: new Date(t) });
  for (const i of ord) {
    const a = accs[i], k = accKeyOf(a);
    let l = { km: 0, min: 0 };
    if (prev) { l = leg(prev, pts[i]); t = new Date(t.getTime() + l.min * 60000); }
    // Tatsächlicher Ablauf: Besuch beginnt bei Ankunft, nächste Fahrt startet nach der Besuchsdauer.
    // Nur der Kalendereintrag wird auf das 30-Minuten-Raster gelegt (Beginn aufgerundet).
    const arrive = new Date(t);
    const dur = Number(route.dur[k] || state.settings.visitMinutes);
    const leave = new Date(arrive.getTime() + dur * 60000);
    const begin = ceil30(arrive);
    const fin = new Date(begin.getTime() + dur * 60000);
    stops.push({ type: "acc", key: k, a, legKm: l.km, legMin: l.min, arrive, leave, begin, end: fin, dur });
    km += l.km; drive += l.min;
    t = leave; prev = pts[i];
  }
  if (end) {
    const l = leg(prev, end);
    t = new Date(t.getTime() + l.min * 60000);
    km += l.km; drive += l.min;
    stops.push({ type: "home", label: "Ziel: Privatadresse", legKm: l.km, legMin: l.min, time: new Date(t) });
  }
  route.plan = { stops, km, drive, departAt, back: t, home: start || end, homeApprox: (start || end) && !home.exact, source };
  route.created = {};
  const seq = [...(start ? [start] : []), ...ord.map((i) => pts[i]), ...(end ? [end] : [])];
  setRouteLine(seq);
  osrmGeometry(seq).then((g) => { if (g && route.plan?.stops === stops) setRouteLine(g.map(([lon, lat]) => [lat, lon])); });
  renderRouteMarkers();
}

function renderRouteOverlay() {
  const p = route.plan;
  const homeOk = !!homePos();
  const homeBtn = (where) => {
    const on = where === "start" ? route.homeStart : route.homeEnd;
    return `<button class="homebtn${on ? " on" : ""}" data-home="${where}" ${homeOk ? "" : "disabled title='Erst in den Einstellungen eine Privatadresse eintragen'"}>
      ${on ? "✓ Privatadresse als " + (where === "start" ? "Start" : "Ziel") + " (entfernen)" : "Privatadresse hinzufügen"}</button>`;
  };
  const row = (x, i) => {
    if (x.type === "home") {
      return `<li class="home"><span class="num">⌂</span><div><b>${x.label}</b>
        <small>${x.time ? fmtTime(x.time) + " Uhr" : ""}${x.legMin ? ` · ${Math.round(x.legMin)} min Fahrt (${fmtC.format(x.legKm)} km)` : ""}</small></div></li>`;
    }
    const a = x.a, k = x.key;
    const st = route.created[k];
    return `<li data-key="${esc(k)}"><span class="num" style="background:${chainColor(chainOf(a))}">${i}</span>
      <div><b>${esc(nameOf(a))}</b><small>${esc(addressOf(a))}</small>
      ${p ? `<small class="time">Kalender ${fmtTime(x.begin)}–${fmtTime(x.end)} Uhr</small>
        <small>vor Ort ca. ${fmtTime(x.arrive)}–${fmtTime(x.leave)}${x.legMin ? ` · ${Math.round(x.legMin)} min Fahrt (${fmtC.format(x.legKm)} km)` : ""}</small>` : ""}
      ${st ? `<small class="${st.ok ? "ok" : "err"}">${esc(st.msg)}</small>` : ""}</div>
      <span class="rsel">
        <select class="dur" data-dur="${esc(k)}" title="Besuchsdauer">${durOptions(route.dur[k] || state.settings.visitMinutes)}</select>
        ${visitTypeNeeded() ? `<select class="vtype" data-vtype="${esc(k)}" title="Besuchsart">${visitTypeOptions(route.vtype[k] || defaultVisitType())}</select>` : ""}
      </span>
      ${p ? "" : `<button class="rm" data-rm="${esc(k)}" title="Aus der Tour entfernen">✕</button>`}</li>`;
  };
  let list;
  if (p) {
    let n = 0;
    list = p.stops.map((x) => row(x, x.type === "acc" ? ++n : 0)).join("");
  } else {
    list = route.sel.map((k, i) => ({ type: "acc", key: k, a: accByKey(k) })).filter((x) => x.a).map((x, i) => row(x, i + 1)).join("");
  }
  $("routeOverlay").innerHTML = `
    <div class="rhead"><b>Tour planen</b><span>
      <button id="rBack" title="Weitere Kunden auf der Karte auswählen">Kunden ändern</button>
      <button id="rClose" title="Tourplanung beenden">✕</button></span></div>
    <div class="rbody">
      <label class="depart">Losfahren am/um:
        <span><input type="date" id="rDate" value="${route.departDate}"><select id="rTime">${slotOptions(route.departTime)}</select></span>
      </label>
      ${homeBtn("start")}
      <ol class="rlist">${list}</ol>
      ${homeBtn("end")}
      ${p ? `<p class="hint">Gesamt: ${fmtC.format(p.km)} km, ca. ${fmtDur(Math.round(p.drive))} Fahrt · zurück/fertig ca. ${fmtTime(p.back)} Uhr.<br>
        „vor Ort“ = tatsächlicher Ablauf; der Kalendereintrag beginnt zur nächsten halben Stunde.
        ${p.source === "OSRM" ? "Fahrzeiten aus dem Straßennetz (OSRM, ohne Verkehrslage)." : `Fahrzeiten geschätzt (Luftlinie × ${String(state.settings.detour).replace(".", ",")}, Tempo nach Streckenlänge, +${state.settings.legExtra ?? DEFAULTS.legExtra} min je Fahrt)${p.source && p.source !== "Schätzung" ? " – OSRM nicht erreichbar" : ""}.`}
        ${p.homeApprox ? "<br>⚠ Privatadresse nur als PLZ-Mitte bekannt." : ""}</p>` : ""}
      <button id="rCalc" class="primary">Route berechnen</button>
      ${p ? `<button id="rCreate" class="primary">Als Besuche übernehmen</button>` : ""}
    </div>`;

  const ov = $("routeOverlay");
  ov.querySelector("#rClose").onclick = cancelRoute;
  ov.querySelector("#rBack").onclick = backToSelect;
  ov.querySelector("#rDate").onchange = (e) => { route.departDate = e.target.value; invalidatePlan(); };
  ov.querySelector("#rTime").onchange = (e) => { route.departTime = e.target.value; invalidatePlan(); };
  ov.querySelectorAll("[data-home]").forEach((b) => b.onclick = () => {
    if (b.dataset.home === "start") route.homeStart = !route.homeStart; else route.homeEnd = !route.homeEnd;
    invalidatePlan();
  });
  ov.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => {
    route.sel = route.sel.filter((k) => k !== b.dataset.rm);
    renderRouteMarkers(); renderRouteOverlay();
  });
  ov.querySelectorAll("[data-vtype]").forEach((s) => s.onchange = () => { route.vtype[s.dataset.vtype] = s.value; });
  ov.querySelectorAll("[data-dur]").forEach((s) => s.onchange = () => {
    route.dur[s.dataset.dur] = Number(s.value);
    if (route.plan) busy(null, async () => { await computeRoute(); renderRouteOverlay(); }); // Zeiten neu rechnen, Reihenfolge bleibt optimal
  });
  ov.querySelector("#rCalc").onclick = (e) => busy(e.currentTarget, async () => {
    await computeRoute();
    renderRouteOverlay();
    status("Route berechnet.", "ok");
  });
  ov.querySelector("#rCreate")?.addEventListener("click", (e) => busy(e.currentTarget, createRouteVisits));
}

function invalidatePlan() {
  if (route.plan) { route.plan = null; setRouteLine([]); renderRouteMarkers(); }
  renderRouteOverlay();
}

async function createRouteVisits() {
  const stops = route.plan.stops.filter((x) => x.type === "acc" && !route.created[x.key]?.ok);
  if (!stops.length) { status("Alle Besuche sind bereits angelegt.", "ok"); return; }
  const d = route.plan.departAt.toLocaleDateString("de-DE");
  if (!confirm(`${stops.length} Besuche am ${d} in C4C anlegen?\n\n` + stops.map((x) => `${fmtTime(x.begin)}–${fmtTime(x.end)}  ${nameOf(x.a)}${visitTypeNeeded() ? `  [${route.vtype[x.key] || defaultVisitType()}]` : ""}`).join("\n"))) return;
  let ok = 0;
  for (const x of stops) {
    status(`Lege Besuch ${ok + 1}/${stops.length} an: ${nameOf(x.a)} …`);
    try {
      const res = await createVisitFor(x.a, x.begin, x.end, `Besuch ${nameOf(x.a)}`, "", route.vtype[x.key] || defaultVisitType());
      route.created[x.key] = { ok: true, msg: `✓ angelegt${res?.ID ? ` (ID ${res.ID})` : ""}` };
      ok++;
    } catch (err) {
      route.created[x.key] = { ok: false, msg: `✗ ${err.message}` };
    }
    renderRouteOverlay();
  }
  status(`${ok} von ${stops.length} Besuchen angelegt.`, ok === stops.length ? "ok" : "err");
}

/* ---------- Verdrahtung ---------- */

function switchTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("active", s.id === "tab-" + name));
  if (name === "map") setTimeout(() => map.resize(), 0);
}

async function main() {
  await platform.ready();
  if (!platform.canReadPbi) document.querySelectorAll("#btnReadPbi, #btnReadPbi2").forEach((b) => (b.hidden = true));
  await store.load();
  // Web-Version: C4C-Adresse kommt automatisch von der Brücke, wenn noch keine eingetragen ist
  if (!state.settings.tenant && platform.tenantHint) { state.settings.tenant = platform.tenantHint(); if (state.settings.tenant) await store.save("settings"); }
  try { PLZ = await (await fetch(platform.url("plz-de.json"))).json(); } catch (e) { console.warn("PLZ-Tabelle fehlt", e); }
  initMap();
  renderSettings();
  renderPbiControls();
  renderAccInfo();
  renderMap(true);
  if (!state.settings.tenant) { switchTab("settings"); status("Bitte C4C-Adresse eintragen und speichern."); }

  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("btnLoadAccounts").onclick = (e) => busy(e.currentTarget, loadAccounts);
  $("btnReadPbi").onclick = (e) => busy(e.currentTarget, readPbiFromTab);
  $("btnReadPbi2").onclick = (e) => busy(e.currentTarget, readPbiFromTab);
  $("fileImport").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) busy(null, () => importFile(f).then(renderExcelInfo)); };
  $("btnConnectXlsx").onclick = (e) => busy(e.currentTarget, connectExcel);
  $("btnReloadXlsx").onclick = (e) => busy(e.currentTarget, reloadExcel);
  $("btnReloadXlsx2").onclick = (e) => busy(e.currentTarget, reloadExcel);
  $("btnUnlinkXlsx").onclick = async () => { await handleSet(null); renderExcelInfo(); status("Excel-Datei getrennt."); };
  renderExcelInfo();
  // Excel/CSV einfach auf die App ziehen
  document.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === "file")) { e.preventDefault(); document.body.classList.add("dropping"); } });
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
  document.addEventListener("drop", (e) => {
    document.body.classList.remove("dropping");
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    if (!/\.(xlsx|xls|csv)$/i.test(f.name)) { status("Bitte eine Excel- oder CSV-Datei hineinziehen.", "err"); return; }
    busy(null, () => importFile(f).then(renderExcelInfo));
  });
  $("btnFields").onclick = (e) => busy(e.currentTarget, showFields);
  $("btnGeocode").onclick = (e) => busy(e.currentTarget, geocodeMissing);
  $("btnSave").onclick = (e) => busy(e.currentTarget, saveSettings);
  $("btnReset").onclick = () => { state.settings = { ...DEFAULTS, tenant: state.settings.tenant, chainColors: state.settings.chainColors }; renderSettings(); status("Standardwerte eingesetzt – zum Übernehmen speichern."); };
  $("btnClear").onclick = async () => {
    if (!confirm("Alle lokal gespeicherten Kunden-, Power-BI- und Koordinatendaten löschen? Einstellungen bleiben erhalten.")) return;
    await platform.storage.remove(["accounts", "geocache", "pbi", "geofix"]);
    location.reload();
  };

  $("pbiTable").onchange = (e) => { state.pbi.tableIdx = Number(e.target.value); guessColumns(); rememberColumns(); store.save("pbi"); renderPbiControls(); renderMap(); };
  $("pbiKey").onchange = (e) => { state.pbi.keyCol = Number(e.target.value); rememberColumns(); store.save("pbi"); renderPbiControls(); renderMap(); };
  $("matchField").onchange = (e) => { state.pbi.matchField = e.target.value; rememberColumns(); store.save("pbi"); renderPbiControls(); renderMap(); };
  $("btnRoute").onclick = () => { if (!state.accounts.length) { status("Bitte zuerst Kunden laden.", "err"); return; } startRouteSelect(); };
  $("btnRouteDone").onclick = finishRouteSelect;
  $("btnRouteCancel").onclick = cancelRoute;
  $("btnHomePlace").onclick = () => startPlacing({
    label: "Privatadresse",
    set: async (ll) => { state.settings.homeLL = ll; await store.save("settings"); renderHomeInfo(); },
  });
  ["setSp1", "setSp2", "setSp3", "setSp4", "setLegExtra"].forEach((id) => $(id).addEventListener("input", () => {
    const keep = { speeds: state.settings.speeds, legExtra: state.settings.legExtra };
    state.settings.speeds = ["setSp1", "setSp2", "setSp3", "setSp4"].map((x, i) => Number($(x).value) || DEFAULTS.speeds[i]);
    state.settings.legExtra = Number($("setLegExtra").value) || 0;
    renderEstimateExample();
    Object.assign(state.settings, keep);
  }));
  $("btnTestOsrm").onclick = (e) => busy(e.currentTarget, testOsrm);
  $("btnHomeClear").onclick = async () => { state.settings.homeLL = null; await store.save("settings"); renderHomeInfo(); status("Position der Privatadresse gelöscht."); };
  $("btnLoadVisitTypes").onclick = (e) => busy(e.currentTarget, async () => {
    const list = await loadVisitTypes(true);
    renderSettings();
    status(list.length ? `${list.length} Besuchsarten aus C4C geladen.` : "C4C hat keine Besuchsarten geliefert.", list.length ? "ok" : "err");
  });
  // Auswahl der Standard-Besuchsart sofort an die eingetippte Liste anpassen
  $("setVisitTypes").oninput = () => {
    const keep = state.settings.visitTypes;
    state.settings.visitTypes = $("setVisitTypes").value;
    $("setVisitTypeDefault").innerHTML = visitTypeOptions(defaultVisitType());
    state.settings.visitTypes = keep;
  };
  $("onlySf").checked = !!state.settings.onlyStoreFinder;
  $("onlySf").onchange = async (e) => {
    state.settings.onlyStoreFinder = e.target.checked;
    await store.save("settings");
    renderMap(true);
  };
  $("colorBy").onchange = (e) => { state.pbi.colorCol = e.target.value; rememberColumns(); store.save("pbi"); renderMap(); };

  let t;
  $("search").oninput = () => { clearTimeout(t); t = setTimeout(() => renderMap(), 250); };

  $("visitForm").addEventListener("submit", (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    busy("vSubmit", async () => { await createVisit(); $("visitDlg").close(); });
  });
}

main().then(() => { if (platform.warning) status(platform.warning, "err"); });
