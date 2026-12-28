# Kalorien

Private Web-App zum Eintragen von Kalorien per Barcode-Scan. Reine statische Dateien, kein Build-Schritt, kein Server-Code.

- `index.html`, `style.css`, `app.js`: Oberfläche und Speicher (IndexedDB, nur auf dem Gerät)
- `extras.js`: Verlauf, Gewicht, Gerichte, Schnelleintrag, Wiederholen
- `logic.js`: Berechnung, Suche, Umwandlung der Open-Food-Facts-Daten
- `sw.js`: Offline-Betrieb. Bei jeder Änderung `VERSION` erhöhen.
- `foods.json`: Lebensmittel ohne Barcode, pro 100 g: Code, Name, kcal, Eiweiß, Kohlenhydrate, Fett
- `zbar.js`: Barcode-Erkennung

Lokal starten: `python3 -m http.server`. Die Kamera braucht HTTPS oder localhost.

## Quellen

- Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe. DOI 10.25826/Data20251217-134202-0. CC BY 4.0, Auszug mit gerundeten Werten.
- Produktdaten: Open Food Facts, ODbL
- Barcode-Erkennung: @undecaf/zbar-wasm 0.11.0, LGPL-2.1+
