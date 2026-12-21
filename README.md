# Bahn-Tools

Zwei unabhängige Werkzeuge:

| Ordner | Was | Läuft wo |
|---|---|---|
| `app/` | Android-App mit Tracker und Split-Finder | Android-Handy |
| `tracker/` | Offene Tickets mit aufgehobener Zugbindung speichern, Erinnerung nach 6 Monaten und 14 Tage vor Ablauf | Handy (als installierbare Web-App), Daten nur auf dem Gerät |
| `splitter/` | Prüft, ob Einzeltickets für Teilstrecken (gleiche Züge) günstiger sind | Eigener Rechner (Node.js), Bedienung im Browser |

## Android-App (empfohlen)

Der Ordner `app/` enthält eine Android-App mit **beiden** Werkzeugen. Gegenüber der Web-App:
- Erinnerungen plant die App beim System ein; sie kommen auch bei geschlossener App und nach einem Neustart des Handys.
- Der Split-Finder läuft direkt auf dem Handy, ohne Server. Standard ist „bahn.de im App-Browser“: Die App lädt bahn.de unsichtbar in Androids eingebautem Browser und stellt die Anfragen von dort, wie die Webseite selbst (`app/android/.../BahnWebPlugin.java`, `splitter/web-transport.js`). Hintergrund: Seit 2026 lehnt die DB Anfragen ab, die nicht von einem Browser oder der DB-App kommen (HTTP 452/403). Ob die DB den App-Browser durchlässt, ist nicht garantiert; das widerspricht möglicherweise ihren Nutzungsbedingungen. Nur privat und sparsam nutzen.

**Split-Finder in der App:** Die DB lässt im App-Browser nur etwa 5 Preisabfragen kurz hintereinander zu und sperrt dann für längere Zeit. Die App fragt deshalb die nützlichsten Teilstücke zuerst ab. Für den Rest gibt es „Selbst prüfen“: ein Link zur ausgefüllten bahn.de-Suche, der Preis, unter dem sich das Teilstück lohnen würde, und ein Feld für den Preis. Mit „Ich habe ein Deutschlandticket“ zählen Teilstücke nur mit Nahverkehr als 0 € und werden nicht abgefragt.

**Installieren:** Auf dem Handy https://github.com/Hnsmnn/bahn-tools/releases/latest/download/bahn-tools.apk öffnen, herunterladen und antippen. Android fragt einmal, ob der Browser Apps installieren darf. **Update:** Neue Version genauso installieren; die Daten bleiben erhalten.

**Tickets aus der Web-App übernehmen:** In der Web-App „Sicherung herunterladen“, in der App „Sicherung einspielen“.

**Bauen:** GitHub Actions (`.github/workflows/android.yml`) baut bei jeder Änderung an `app/`, `tracker/` oder `splitter/split.js` eine neue APK und veröffentlicht sie als Release. Lokal: `cd app && npm ci && npm run sync`, dann `android/` in Android Studio öffnen (Node.js 24, JDK 21).

**Signatur:** Die APK wird mit `app/android/app/sideload.keystore` signiert (Passwort im Klartext in `app/android/app/build.gradle`). Das hält Updates installierbar, ist aber öffentlich: Installiere die App nur aus diesem Repository.

## Ticket-Tracker (Web-App)

### Regel
Laut bahn.de (FAQ „Zugbindung aufgehoben“) kann die Fahrt bis zu einem Jahr nach dem ursprünglichen Reisedatum nachgeholt werden. Die App rechnet: Ablauf = Reisedatum + 12 Monate, Erinnerung = Reisedatum + 6 Monate, zweite Erinnerung = 14 Tage vor Ablauf.

### Auf dem Handy nutzen
Die App muss über HTTPS erreichbar sein, damit man sie installieren kann. Einfachste Variante: den Ordner `tracker/` kostenlos über GitHub Pages veröffentlichen. Die Tickets landen trotzdem **nur im Browser des Handys**, nicht auf dem Server; dort liegt nur der Programmcode.

1. Repository unter Settings → Pages veröffentlichen: Source „Deploy from a branch“, Branch `main`, Ordner `/ (root)`.
2. Nach ein bis zwei Minuten `https://hnsmnn.github.io/bahn-tools/` auf dem Handy öffnen (leitet zum Tracker weiter). Android/Chrome: Menü → „Zum Startbildschirm hinzufügen“ bzw. „App installieren“. iPhone/Safari: Teilen → „Zum Home-Bildschirm“.

Zum Ausprobieren am Rechner reicht `python3 -m http.server 8080` im Ordner `tracker/`, dann `http://localhost:8080` öffnen.

### Erinnerungen als Meldung auf dem Handy
- **Kalender-Export (.ics), zuverlässig:** „Alle in Kalender“ oder „Kalender“ beim Ticket. Der Handykalender zeigt am Stichtag um 9:00 Uhr eine normale Systemmeldung, auch wenn die App nie geöffnet wird. Neue Tickets danach jeweils einzeln exportieren.
- **Mitteilungen der App, eingeschränkt:** Nach „Mitteilungen erlauben“ zeigt die App fällige Erinnerungen beim Öffnen als Systemmeldung. Auf Android mit installierter App versucht Chrome zusätzlich, im Hintergrund etwa einmal täglich zu prüfen („Periodic Background Sync“). Wann und ob das passiert, entscheidet der Browser; darauf allein würde ich mich nicht verlassen. Auf dem iPhone gibt es diese Hintergrundprüfung nicht.

### PDF einlesen
Das PDF wird mitgespeichert. Die App versucht, Strecke, Reisedatum, Ticketart, Klasse, Preis und Auftragsnummer zu erkennen, und trägt sie als Vorschlag ins Formular ein. Die Erkennungsmuster sind nur an einem selbst erzeugten Test-PDF geprüft, nicht an echten DB-Tickets. Bitte die Felder kontrollieren. Unter „Erkannter Text aus dem PDF“ steht der ausgelesene Text, mit dem sich die Muster in `pdf-parse.js` anpassen lassen.

### Sicherung
Die Daten liegen im Browserspeicher. Beim Löschen der Browserdaten oder bei einem Handywechsel sind sie weg. Deshalb gelegentlich „Sicherung herunterladen“ (JSON, PDFs enthalten). Mit „Sicherung einspielen“ lässt sie sich wiederherstellen.

## Split-Ticket-Finder

```bash
cd splitter
npm install
npm start
```

Dann `http://localhost:3000` öffnen: Start und Ziel wählen, Verbindung suchen, bei der gewünschten Verbindung „Split prüfen“.

### Funktionsweise
1. Die gewählte Verbindung wird mit allen Zwischenhalten geladen.
2. Bis zu *N* Halte werden Trennpunkte (Start, Ziel und Umstiege immer, dann bevorzugt Fernverkehrshalte).
3. Für jedes Paar von Trennpunkten wird der Preis genau dieser Züge zu genau dieser Abfahrtszeit abgefragt. Teilpreise und abweichende Züge werden verworfen.
4. Die günstigste lückenlose Kombination wird berechnet und mit dem Preis der Gesamtstrecke verglichen.

N Trennpunkte bedeuten N·(N−1)/2 Anfragen. Zwischen zwei Anfragen liegen 1,2 s, weil die Schnittstelle bei mehr als etwa 60 Anfragen pro Minute sperrt. 10 Trennpunkte (45 Anfragen) dauern daher etwa eine Minute.

### Einschränkungen
- Datenquelle ist die inoffizielle DB-Schnittstelle über die Bibliothek [`db-vendo-client`](https://github.com/public-transport/db-vendo-client). Laut deren Doku ist für die Nutzung „strictly speaking“ eine Erlaubnis der DB nötig. Die Schnittstelle wird außerdem immer wieder gesperrt oder geändert. Nur für den privaten Gebrauch.
- Profil wählbar per `DB_PROFILE=dbnav|dbweb|db npm start` (Standard `dbnav`). Funktioniert eines nicht mehr, ein anderes probieren.
- Preise können beim Buchen abweichen (Kontingente ändern sich).
- Gebucht wird von Hand auf bahn.de: jedes Teilstück einzeln, mit exakt dem angezeigten Zug.
- Mehrere Einzeltickets sind keine durchgehende Fahrkarte. Bei Verspätung gelten die Fahrgastrechte je Ticket. Wer durch eine Verspätung den Anschluss auf dem nächsten Teilstück verpasst, ist dort möglicherweise nicht abgesichert.

### Tests
```bash
cd splitter && npm test
```
Die Tests prüfen die Logik mit erfundenen Preisen, nicht die DB-Schnittstelle.
