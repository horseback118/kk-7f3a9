# C4C Kundenkarte – Chrome-Erweiterung (Prototyp 0.6)

Zeigt deine SAP-C4C-Kunden auf einer Karte, reichert sie mit Zahlen aus Power BI an
und legt Besuche direkt aus der Karte in C4C an.

**Datenschutz:** Es gibt keinen Server. C4C-Anfragen laufen im geöffneten C4C-Tab über
deine bestehende Sitzung. Power-BI-Zahlen werden aus der Anzeige gelesen oder aus einer
Exportdatei importiert. Alles wird nur lokal im Browser gespeichert (`chrome.storage.local`).
Nach außen gehen nur:
- Kartendaten von OpenFreeMap (nur Kartenausschnitt, keine Kundendaten)
- optional und nur auf Klick: Adressen ohne Koordinaten an OpenStreetMap-Nominatim zum Geokodieren

## Installation
1. ZIP entpacken.
2. In Chrome `chrome://extensions` öffnen und oben rechts den **Entwicklermodus** einschalten.
3. **Entpackte Erweiterung laden** wählen und den entpackten Ordner auswählen.
4. Das Symbol anheften. Ein Klick darauf öffnet das Seitenpanel.

## Erste Schritte
1. **Einstellungen:** C4C-Adresse eintragen und speichern. Bei SSO die OData-Adresse,
   z. B. `https://myXXXXXX-sso.crm.ondemand.com/sap/c4c/odata-sso/v1`. Ohne SSO reicht
   `https://myXXXXXX.crm.ondemand.com`. Nach dem Speichern zeigt die Statuszeile die
   verwendete Service-Adresse an.
   Voreingestellt: `CorporateAccountCollection` mit
   `$filter=OwnerID eq '{EmployeeId}' and LifeCycleStatusCode eq '2'`.
   `{EmployeeId}` wird einmal pro Browsersitzung über `IdentityGetLoggedInUserInfo`
   ermittelt (nur im Arbeitsspeicher, weg nach dem Schließen von Chrome).
2. C4C in einem Tab öffnen und anmelden.
3. **Karte → Kunden laden.**
4. **Koordinaten:** Adressen und Koordinaten kommen aus `CorporateAccountAddressCollection`
   (Zuordnung `ParentObjectID` → `ObjectID` des Kunden). Jede Koordinate wird offline gegen
   das PLZ-Gebiet geprüft (mitgelieferte PLZ-Tabelle, GeoNames, CC BY 4.0). Fehlende oder
   unplausible Koordinaten stehen in der PLZ-Mitte (orange umrandet) und lassen sich unter
   **Daten → Fehlende/abweichende Koordinaten abrufen** gezielt über Nominatim nachholen.
   Unter **Daten → Feldliste anzeigen** siehst du die Feldnamen beider Collections.
5. **Power BI:** Das Dashboard im aktiven Tab öffnen (auch eingebettet in C4C) und
   **Power BI lesen** klicken. Gelesen werden Tabellen- und Matrix-Visuals; dabei
   scrollt die Erweiterung automatisch durch die Zeilen.
   Alternativ im Visual „Daten exportieren“ wählen und die Datei unter **Daten**
   importieren.
   Unter **Daten** wählst du dann, welche Spalte den Kunden enthält (Kunden-ID oder
   Name). Die Erweiterung schlägt die passende Spalte selbst vor.
6. Auf der Karte ein Feld unter **Farbe** wählen, z. B. Umsatz. Die Marker werden in
   fünf Stufen eingefärbt.
7. Marker anklicken, dann **Besuch anlegen**.

## Kundenkarte im C4C-Menü
Im linken C4C-Menü steht über „Benutzereinstellungen“ der Eintrag **Kundenkarte**. Ein Klick
darauf zeigt die Karte im Inhaltsbereich an. Klickst du einen anderen Menüpunkt oder ✕,
schließt sie sich wieder. Der Eintrag existiert nur in deinem Browser, an C4C selbst wird
nichts geändert. Bleibt der Bereich leer, nimm „Im Seitenpanel öffnen“.

## Besuche anlegen
Besuche werden über den Service `activity/VisitCollection` angelegt, mit den Mindestfeldern
`Subject`, `MainAccountPartyID` (Kundennummer), `OwnerPartyID` (deine EmployeeID aus der Sitzung),
`StartDateTime` und `EndDateTime` (UTC). Die Vorlage lässt sich in den Einstellungen erweitern.
Platzhalter: `{{subject}}`, `{{accountId}}`, `{{accountObjectId}}`, `{{start}}`, `{{end}}`,
`{{note}}` sowie jedes Feld deiner Benutzerdaten, z. B. `{{EmployeeId}}`.

## Grenzen des Prototyps
- Aus Power BI sind nur Tabellen und Matrizen lesbar, keine Diagramme. Ändert Microsoft
  die Darstellung, kann das Auslesen brechen. Der Datei-Import funktioniert immer.
- Es werden max. 5.000 Kunden geladen.
- Wird die C4C-Sitzung beendet, schlagen Aufrufe fehl. Dann C4C neu laden und anmelden.
