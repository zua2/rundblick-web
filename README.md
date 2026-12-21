# Rundblick – Web-Version

Testversion von **Rundblick** für den Browser (z. B. Safari auf dem iPhone).
Richte die Kamera auf die Landschaft und sieh, welche Gipfel, Orte, Burgen, Seen und
Sehenswürdigkeiten du vor dir hast – für die Schweiz und ihre Grenzregionen.

**Öffnen:** https://zua2.github.io/rundblick-web/

Beim ersten Start fragt der Browser nach Zugriff auf Kamera, Standort und
Bewegungssensoren (Kompass). Am besten im Freien mit freier Sicht verwenden.

Zum Ausprobieren am PC ohne Kamera und Kompass: `?demo` an die Adresse anhängen
(Richtung mit Maus ziehen oder Pfeiltasten ändern).

## Daten und Lizenzen

- **Ortsdaten (`pois.tsv`):** © OpenStreetMap-Mitwirkende, lizenziert unter der
  [Open Database License (ODbL 1.0)](https://opendatacommons.org/licenses/odbl/1-0/).
  Die Datei ist ein Auszug aus OpenStreetMap (benannte Gipfel, Orte, Burgen, Seen,
  Aussichtspunkte und Sehenswürdigkeiten mit Wikidata-Eintrag; Name inkl. Übersetzungen,
  Koordinaten, Höhe, Wikipedia-/Wikidata-Verweis) und steht ebenfalls unter der ODbL.
- **Höhenmodell (`dem.bin.gz`):** swissALTIregio © swisstopo (Open Government Data), auf ein 200-m-Raster verkleinert. Damit werden Orte hinter Hügeln ausgeblendet.
- **Beschreibungen** werden zur Laufzeit von Wikipedia (CC BY-SA 4.0) und Wikidata (CC0) geladen.

Angaben ohne Gewähr. Der Kompass kann abweichen, und angezeigte Orte können hinter Hügeln
verdeckt sein. Achte beim Gehen und im Verkehr auf deine Umgebung.
