// Ein einzelner C4C-Aufruf, ausgeführt INNERHALB der C4C-Seite (gleicher Ursprung, SSO-Sitzung).
// Wird von der Erweiterung in den C4C-Tab injiziert und von der Lesezeichen-Brücke genutzt.
// Muss in sich geschlossen sein (keine Importe, keine äußeren Variablen).
export async function doRequest(req) {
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

