# Kundenkarte

Kundenkarte für SAP C4C: eigene Kunden auf einer Karte, Kennzahlen aus einer Excel-Datei,
Tourplanung und Besuche anlegen. Alle Kundendaten bleiben im Browser des Nutzers –
diese Seite liefert nur den Programmcode.

## Aufbau
- `src/` – gemeinsame Quelle der App (Karte, Tourplanung, C4C-Aufrufe)
- `platform/ext/` – Teile nur für die Chrome-Erweiterung
- `platform/web/` – Teile nur für die Web-Version (Lesezeichen-Brücke, Browser-Speicher)
- `build.mjs` – baut beide Varianten nach `dist/`
- `docs/` – fertige Web-Version, veröffentlicht über GitHub Pages

## Bauen
```
node build.mjs https://horseback118.github.io/kk-7f3a9/
```
Danach `dist/web` nach `docs/` kopieren. Die Erweiterung liegt in `dist/extension`.

## Sicherheit der Lesezeichen-Brücke
Die Brücke läuft im geöffneten C4C-Tab und
- antwortet nur dieser App-Adresse,
- erlaubt nur: Benutzerdaten, eigene Kunden, deren Adressen und die Besuchsarten lesen; Besuche anlegen,
- ruft nur das gerade geöffnete C4C auf, mit der Sitzung des Nutzers.
