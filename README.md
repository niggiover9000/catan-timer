# Catan-Konklave-Timer

Ein Zug-Timer für den Catan-Abend, ähnlich wie eine Schachuhr. Das Handy oder Tablet liegt auf dem Tisch, die Uhr läuft, und wer „Weiter“ sagt, gibt den Zug an den nächsten Kardinal ab.

![Spiel vorbereiten](docs/setup.png)
![Laufendes Spiel](docs/spiel.png)

## Funktionen

- **Zug-Timer:** 3 bis 6 Spieler, freie Zeit pro Zug, Rundenzähler, Pause und Rückgängig. Übrige Zeit lässt sich in die nächste Runde mitnehmen. Nach Ablauf wechselt der Timer von selbst oder zählt die Überzeit.
- **Sprachsteuerung:** „Weiter“, „Zurück“, „Pause“, „Mehr Zeit“, „Würfeln“ und viele weitere Befehle. Ein eigenes Wort für „Weiter“ ist möglich.
- **Würfel:** in der App würfeln oder echte Würfe eintragen, mit Statistik und Räuber-Alarm bei einer 7.
- **Siegpunkte:** Siedlungen, Städte, Ritter und Karten zählen, auch per Zuruf.
- **Spielhilfen:** Baukosten und ein Generator für neue Spielpläne.
- **Ton:** Gong, Countdown und gesprochene Ansagen.
- **Auswertung:** Diagramme zu Zugzeiten, Würfen und Punkten am Ende des Spiels.
- **App-Gefühl:** Der Timer lässt sich installieren und läuft danach auch offline. Der Bildschirm bleibt während des Spiels an. Ein unterbrochenes Spiel ist nach dem Neuladen noch da.

Alle Tastenkürzel zeigt die Taste `?`. Die Leertaste beendet den Zug.

## Installation

Du brauchst [Docker](https://docs.docker.com/get-docker/) mit Docker Compose.

1. Lade das Projekt herunter:

   ```bash
   git clone https://github.com/niggiover9000/catan-timer.git
   cd catan-timer
   ```

2. Trage die Adresse deines Servers im Heimnetz ein. Sie kommt in das Zertifikat für HTTPS. Ersetze `192.168.1.20` durch deine eigene Adresse. Mehrere Adressen trennst du mit einem Komma.

   ```bash
   echo "CATAN_HOSTS=192.168.1.20" > .env
   ```

3. Baue und starte den Timer:

   ```bash
   docker compose up -d --build
   ```

   Wenn du das fertige Image von Docker Hub nutzen möchtest, nimm stattdessen `docker compose pull && docker compose up -d`.

4. Öffne den Timer im Browser:

   | Gerät | Adresse |
   | --- | --- |
   | Derselbe Rechner | <http://localhost:8000> |
   | Handy oder Tablet im WLAN | `https://192.168.1.20:8443` mit deiner eigenen Adresse |

Am Handy ist die Adresse mit `https://` wichtig. Browser geben das Mikrofon nur über eine sichere Verbindung frei. Unter `http://192.168.1.20:8000` läuft der Timer auch, aber ohne Sprachsteuerung. Namen und Einstellungen speichert der Browser für jede Adresse getrennt.

### Ohne Docker

Python ab Version 3.10 und `openssl` reichen aus:

```bash
CATAN_HOSTS=192.168.1.20 python3 server/server.py
```

## Zertifikat am Handy

Beim ersten Start stellt der Server selbst ein Zertifikat aus. Dein Handy kennt es noch nicht und zeigt deshalb eine Warnung. Es gibt zwei Wege.

### Schneller Weg: Warnung bestätigen

- **Android mit Chrome:** Tippe auf „Erweitert“ und dann auf „Weiter zu … (unsicher)“.
- **iPhone und iPad:** Tippe auf „Details einblenden“ und dann auf „öffne diese Website“.

Mache das nur in deinem eigenen WLAN und nur bei der Adresse deines Servers. Das Mikrofon funktioniert danach. Der Offline-Betrieb funktioniert auf diesem Weg in der Regel nicht, weil Browser dafür ein vertrautes Zertifikat verlangen.

### Gründlicher Weg: Zertifikat installieren

Danach gibt es keine Warnung mehr und der Timer läuft auch offline. Die Adresse muss dafür in `CATAN_HOSTS` stehen.

1. Öffne am Handy `http://192.168.1.20:8000/catan-ca.crt` und lade die Datei herunter. Nimm auf dem iPhone Safari.
2. Installiere die Datei:
   - **iPhone und iPad:** Öffne „Einstellungen“ und tippe auf „Profil geladen“. Installiere das Profil. Schalte danach unter „Allgemein“, „Info“, „Zertifikatsvertrauenseinstellungen“ das volle Vertrauen für „Catan-Konklave-Timer“ ein.
   - **Android:** Suche in den Einstellungen nach „CA-Zertifikat“ und wähle dort die geladene Datei aus. Der genaue Ort hängt vom Hersteller ab.
3. Vergleiche den Fingerabdruck. Das Handy zeigt ihn in den Details des Zertifikats, der Server zeigt ihn mit `docker compose logs`.

Der Server löscht den Schlüssel der Zertifizierungsstelle direkt nach dem Ausstellen. Mit dem installierten Zertifikat kann deshalb niemand weitere Zertifikate für andere Seiten erzeugen. Es gilt gut zwei Jahre. Wenn du neue Adressen in `CATAN_HOSTS` einträgst oder die Laufzeit fast vorbei ist, entsteht beim Start ein neues Zertifikat. Dann musst du es auf den Geräten noch einmal installieren.

### Eigenes Zertifikat

Wenn du schon ein Zertifikat hast, zum Beispiel von Let's Encrypt, schalte in der `docker-compose.yaml` die Zeilen `CATAN_CERT`, `CATAN_KEY` und den Eintrag unter `volumes` ein. Der Server läuft mit der Benutzer-ID 1000 und muss den Schlüssel lesen dürfen. Starte den Container nach jeder Erneuerung des Zertifikats neu.

### Einstellungen des Servers

| Variable | Bedeutung | Standard |
| --- | --- | --- |
| `CATAN_HOSTS` | Adressen für das Zertifikat, mit Komma getrennt | nur `localhost` |
| `CATAN_CERT`, `CATAN_KEY` | Pfade zum eigenen Zertifikat und Schlüssel | leer |
| `CATAN_CERT_DIR` | Ablage für das selbst ausgestellte Zertifikat | `/certs` im Container |
| `CATAN_HTTP_PORT` | Port für HTTP | `8000` |
| `CATAN_HTTPS_PORT` | Port für HTTPS, `0` schaltet HTTPS aus | `8443` |
| `CATAN_PUBLIC_HTTPS_PORT` | HTTPS-Port aus Sicht der Handys, falls Docker ihn umleitet | wie `CATAN_HTTPS_PORT` |
| `CATAN_ACCESS_LOG` | `1` schreibt jeden Abruf ins Log | aus |

## Sprachsteuerung: Welcher Browser kann das?

Tippe auf das Mikrofon, erlaube den Zugriff und sage „Weiter“.

| Browser | Sprachsteuerung |
| --- | --- |
| Chrome auf Android | Ja, beste Wahl |
| Chrome und Edge am Computer | Ja |
| Safari auf iPhone, iPad und Mac | Ja, Siri oder die Diktierfunktion muss eingeschaltet sein. Aussetzer kommen vor. |
| Installierte App auf dem iPhone | Oft gesperrt. Öffne den Timer dann direkt in Safari. |
| Andere Browser auf dem iPhone | Unzuverlässig, nimm Safari |
| Brave und andere Chrome-Varianten | Oft gesperrt |
| Firefox | Nein |

Die Spracherkennung kommt vom Browser und braucht meist Internet. Alles andere läuft auch ohne Verbindung. Laute Musik und viele Stimmen machen die Erkennung schlechter. In den Einstellungen kannst du deshalb wählen, wie streng der Timer zuhört.

## Datenschutz

Der Timer selbst sendet keine Daten an fremde Server. Namen, Spielstände und Einstellungen bleiben im Browser auf deinem Gerät.

Die Sprachsteuerung ist die Ausnahme. Solange das Mikrofon an ist, kann der Browser die Tonaufnahme zur Erkennung an seinen Anbieter schicken. Bei Chrome ist das Google, bei Edge Microsoft und bei Safari je nach Gerät Apple. Das betrifft alles, was am Tisch gesprochen wird. Sage deinen Mitspielern Bescheid, bevor du das Mikrofon einschaltest.

## Alternative: GitHub Pages

Der Ordner `app` ist eine fertige Webseite ohne Build-Schritt. Du kannst ihn überall ablegen, wo es HTTPS gibt. GitHub Pages bringt ein gültiges Zertifikat mit, damit entfällt der ganze Abschnitt oben.

1. Schiebe den Inhalt von `app` in einen eigenen Branch:

   ```bash
   git subtree push --prefix app origin gh-pages
   ```

2. Wähle auf GitHub unter „Settings“, „Pages“ den Branch `gh-pages` und den Ordner `/ (root)`.

Die Seite ist danach öffentlich erreichbar. Spielstände bleiben trotzdem auf dem jeweiligen Gerät.

## Updates

Ein Gerät mit gespeicherter App prüft im Hintergrund, ob sich auf dem Server etwas geändert hat. Dann erscheint „Neue Version verfügbar“. Während eines Spiels wartet der Hinweis bis zum Ende. Spätestens beim nächsten Öffnen läuft die neue Version.

## Entwicklung

Es gibt keine Abhängigkeiten und keinen Build-Schritt. Ein einfacher Webserver genügt:

```bash
python3 -m http.server 8000 -d app
```

Auf `localhost` ist der Offline-Speicher ausgeschaltet, damit du immer die neuesten Dateien siehst. Mit <http://localhost:8000/?sw> schaltest du ihn zum Testen ein.

Die Tests laufen mit Node.js ab Version 22:

```bash
node --test 'tests/*.test.mjs'
```

### Aufbau

```
app/
  index.html              Grundgerüst der Seite
  sw.js                   Offline-Betrieb und Updates
  manifest.webmanifest    Angaben für die Installation
  assets/                 Symbole, Schriften und Töne
  css/                    Eine Datei pro Funktion, Farben und Abstände in base.css
  js/main.js              Startet alles und meldet die Grundbefehle an
  js/core/                Spiel-Logik, Speicher, Einstellungen, Befehle, Oberfläche
  js/features/            Eine Datei pro Funktion, zum Beispiel voice.js oder dice.js
server/server.py          Webserver für HTTP und HTTPS
tests/                    Tests für Spiel-Logik und Spracherkennung
```

Ein neuer Befehl braucht nur einen Aufruf von `commands.register`. Er funktioniert dann sofort per Knopf, Taste und Sprache. Neue Dateien trägst du oben in `app/sw.js` ein, damit sie auch offline da sind.

## Lizenz

Siehe [LICENSE](LICENSE). Der Timer ist ein privates Fanprojekt und steht in keiner Verbindung zum Hersteller von Catan.
