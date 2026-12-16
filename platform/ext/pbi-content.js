// Wird bei Bedarf in Power-BI-Frames geladen (auch wenn Power BI in C4C eingebettet ist).
// Liest Tabellen- und Matrix-Visuals so aus, wie sie angezeigt werden.
// Es werden keine Tokens gelesen und keine Power-BI-APIs aufgerufen.

(() => {
  if (location.hostname !== "app.powerbi.com") return;
  if (window.__c4cReadTables) return;

  const cellText = (el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();

  function gridTitle(grid) {
    const container = grid.closest("visual-container, .visualContainer, [class*='visual-container']");
    const t =
      container?.querySelector("[class*='visualTitle'], .visualTitle, [data-testid='visual-title']") ||
      container?.querySelector("h3, h2");
    return (t && cellText(t)) || grid.getAttribute("aria-label") || "Tabelle";
  }

  function readVisibleRows(grid) {
    return [...grid.querySelectorAll("[role='row']")].map((r) => {
      const cells = [...r.querySelectorAll("[role='columnheader'], [role='rowheader'], [role='gridcell']")];
      return {
        idx: r.getAttribute("aria-rowindex") || null,
        header: cells.length > 0 && cells.every((c) => c.getAttribute("role") === "columnheader"),
        cells: cells.map(cellText),
      };
    });
  }

  function scrollerOf(grid) {
    const cands = [grid, ...grid.querySelectorAll("*")];
    return cands.find(
      (el) => el.scrollHeight > el.clientHeight + 5 && getComputedStyle(el).overflowY !== "visible"
    );
  }

  // Power BI rendert nur sichtbare Zeilen, deshalb wird schrittweise gescrollt.
  async function readGrid(grid) {
    const seen = new Map();
    let headers = null;
    const collect = () => {
      for (const r of readVisibleRows(grid)) {
        if (r.header) {
          if (!headers || r.cells.length > headers.length) headers = r.cells;
          continue;
        }
        if (!r.cells.length) continue;
        const key = r.idx || r.cells.join("\u0001");
        if (!seen.has(key)) seen.set(key, r.cells);
      }
    };
    collect();
    const sc = scrollerOf(grid);
    if (sc) {
      const start = sc.scrollTop;
      let last = -1, stable = 0;
      for (let i = 0; i < 400 && stable < 3; i++) {
        sc.scrollTop += Math.max(40, sc.clientHeight * 0.8);
        await new Promise((r) => setTimeout(r, 180));
        collect();
        stable = seen.size === last ? stable + 1 : 0;
        last = seen.size;
      }
      sc.scrollTop = start;
    }
    const rows = [...seen.values()];
    const width = Math.max(headers?.length || 0, ...rows.map((r) => r.length));
    if (!headers) headers = Array.from({ length: width }, (_, i) => `Spalte ${i + 1}`);
    return { title: gridTitle(grid), headers, rows };
  }

  window.__c4cReadTables = async () => {
    const tables = [];
    for (const g of document.querySelectorAll("[role='grid']")) {
      try {
        const t = await readGrid(g);
        if (t.rows.length) tables.push(t);
      } catch (_) {}
    }
    return tables;
  };
})();
