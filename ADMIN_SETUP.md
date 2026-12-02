# FF Rastenfeld – Redaktion

Die mobile Redaktion liegt unter `/admin`. Die öffentliche Blazor-Website bleibt bestehen. Netlify Functions übernehmen Anmeldung, Gemini und GitHub; Geheimnisse bleiben auf dem Server.

## Lokal starten

Voraussetzung: Node.js 22 oder neuer und die ignorierte `.env.local` (Vorlage: `.env.example`). Im Projektordner:

```powershell
.\scripts\start-admin.ps1
# alternativ:
npm start
```

Dann http://localhost:5050/admin öffnen. Der Server läuft, solange Prozess und Laptop laufen. Er lauscht nur auf dem Laptop, nicht im WLAN.

Entwürfe, Einstellungen und Test-Veröffentlichungen landen ausschließlich im ignorierten Ordner `.admin-data`. Die echte `wwwroot/data/posts.json` und GitHub bleiben unverändert. Gemini-Aufrufe sind echte API-Aufrufe. Die lokale Vorschau lädt die aktuellen Website-Beiträge und ergänzt die in dieser Redaktion testweise veröffentlichten Änderungen. Für deren Blazor-Dateien einmal ausführen:

```powershell
dotnet publish FFRastenfeld.csproj -c Release -o .publish
```

Der alte C#-Ordner `AdminServer` ist nicht mehr der Startpunkt. Der neue Admin-Start benötigt keinen erneuten .NET-Build und vermeidet die früheren Cache-Dateisperren.

## Infoscreen lokal

Nach Änderungen an Razor-Dateien `dotnet publish FFRastenfeld.csproj -c Release -o .publish` ausführen und `npm start` starten. Den Infoscreen unter http://localhost:5050/infoscreen oder http://localhost:5050/Infoscreen/V2 öffnen.

Auch `dotnet run` bzw. die Rider-Vorschau auf Port 5000 unterstützt beide Infoscreens: Ein Debug-Build startet automatisch die schreibgeschützte lokale Daten-API auf `127.0.0.1:5051` (Node.js erforderlich). Wetter, Kalender, WASTL-Karte und Einsatzrückblick verwenden dieselben Datenquellen wie die vollständige Vorschau. Die lokale API akzeptiert nur Browserzugriffe von lokalen HTTP-Adressen. Bei Bedarf lässt sie sich mit `node scripts/infoscreen-local.mjs --ensure` starten. Im veröffentlichten Betrieb werden weiterhin ausschließlich die normalen `/api/infoscreen`-Endpunkte verwendet.

Termine und Hinweise werden unter `/admin` → **Infoscreen** im privaten Entwürfe-Repository gespeichert. Sie benötigen keinen Website-Commit und keinen Netlify-Build. Beide Ansichten lesen Änderungen spätestens nach zehn Sekunden; eine geöffnete V2 im selben Browser wird zusätzlich direkt nach dem Speichern benachrichtigt. GitHub-Abfragen verwenden ETags; unveränderte Kalender werden nicht wieder vollständig übertragen. Der öffentliche Endpunkt gibt ausschließlich freigegebene, aktuelle Einträge zurück und wird nicht im CDN zwischengespeichert.

Die V2 lädt WASTL-Karte und Einsatzrückblick jede Minute. Die klassische Ansicht lädt den Rückblick alle zwei Minuten. Beide zeigen bis zu zwölf Meldungen der letzten 24 Stunden, Orte im Raum Rastenfeld zuerst, danach weitere NÖ-Meldungen. Übungen sind ausgenommen. Bei Verbindungsproblemen bleiben bereits geladene Meldungen sichtbar und der Abruf wird automatisch wiederholt. Die Karte kennzeichnet einen älteren Stand bzw. zeigt bei nicht erreichbarer Quelle eine Übersichtskarte. WASTL liefert Informationen, keine Alarmierung.

Die klassische Ansicht passt die Bilder des letzten Einsatzes vollständig ein. Bei mehr als drei Bildern rückt das Karussell alle zwölf Sekunden um ein Foto weiter, zirkulär und stets mit drei sichtbaren Bildern. Nicht erreichbare Fotos werden übersprungen. Die Meldungsleiste reserviert für die Alarmierungsstelle eine feste Zeile und ändert beim Meldungswechsel ihre Höhe nicht.

## Online auf Netlify

1. Website-Repository: `LukeX2010/FFRastenfeld2`, Branch `main`.
2. Ein **privates**, mit einem ersten Commit initialisiertes Repository für Entwürfe anlegen: `LukeX2010/ffrastenfeld-drafts`. Es enthält interne Notizen und Informationsbilder und darf nicht öffentlich sein.
3. GitHub Fine-grained Token mit `Contents: Read and write` ausschließlich für diese beiden Repositories erstellen.
4. In Netlify Variablen aus `.env.example` einrichten. Passwort-Hash, Session-Geheimnis, GitHub-Token und Gemini-Key niemals unter `wwwroot` oder in Git speichern. Falls der Tarif keine getrennten Scopes erlaubt, normale Netlify-Umgebungsvariablen verwenden: Der Build darf sie nicht in öffentliche Dateien übernehmen. Keine `PUBLIC_`- oder `VITE_`-Präfixe verwenden. Mit passenden Tarifrechten auf Functions begrenzen. Für Produktion neues starkes Passwort und Session-Geheimnis verwenden. Den im Chat geteilten API-Key vor Produktivbetrieb ersetzen.
5. Geprüften Code pushen. `netlify.toml` konfiguriert Build und Functions; `scripts/netlify-build.sh` installiert bei Bedarf .NET 8. Die bestehende Domain-Verknüpfung bleibt erhalten.
6. Nach Deploy `https://ffrastenfeld.at/admin` prüfen: Login, Entwurf speichern und auf zweitem Gerät laden, KI, anschließend freigegebenen Beitrag veröffentlichen. Dieser produktive End-to-End-Test benötigt die GitHub-Freigabe.

Passwort-Hash lokal erzeugen, nachdem `ADMIN_SETUP_PASSWORD` temporär in der eigenen Umgebung gesetzt wurde:

```powershell
node --input-type=module -e "import {passwordHash} from './server/admin.mjs'; console.log(passwordHash(process.env.ADMIN_SETUP_PASSWORD))"
```

Die temporäre Variable anschließend entfernen. `SESSION_SECRET` benötigt mindestens 32 zufällige Zeichen.

## Arbeitsweise und Grenzen

- Bilder auswählen, Titelbild markieren, Reihenfolge und Beschreibungen bearbeiten. Informationsbilder bleiben privat.
- Notizen und Anweisungen an Gemini geben, Text manuell bearbeiten oder erneut generieren. Vorheriger KI-Text kann zurückgeholt werden.
- Entwürfe und Einstellungen liegen online im privaten Repository und sind geräteübergreifend verfügbar.
- Veröffentlichung schreibt Bilder und `posts.json` gemeinsam in **einem** öffentlichen Git-Commit. Netlify baut danach neu; Änderungen werden zeitversetzt sichtbar.
- Versionskonflikte verhindern das Überschreiben zwischenzeitlicher Änderungen. Wiederholung nach Teilfehler erzeugt keinen doppelten Beitrag.
- Maximal 12 Bilder, nach Browser-Komprimierung zusammen 2,5 MB pro Entwurf, Einzelbilder maximal 900 KB.
- GitHub-, Netlify- und Gemini-Kontingente gelten. Kostenloser Betrieb hängt von Nutzung und Tarifen ab; keine unbegrenzte Gratiszusage.

## Tests

## Benutzer und Aktivitäten

`ADMIN_USERS` ist ein serverseitiges Secret mit einer JSON-Liste aus `username`, `displayName` und `passwordHash` (scrypt, kein Klartext). Der bisherige Zugang aus `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` bleibt erhalten. Alle Konten besitzen dieselben Redaktionsrechte und sehen das gemeinsame Protokoll. Mit `disabled: true` oder einer Passwort-Hash-Änderung wird eine bestehende Sitzung dieses Kontos ungültig. Beim Umstieg müssen bisherige Sitzungen neu angemeldet werden, damit jede Aktion einem Benutzer zugeordnet ist.

Die Seite **Aktivitäten** zeigt die letzten 1.000 Einträge aus `activity.json` im privaten Entwürfe-Repository; ältere Versionen bleiben in dessen Git-Historie. Erfasst werden erfolgreiche An-/Abmeldungen, Entwurf-Speicherungen, KI-Ergebnisse, Einstellungen, Veröffentlichungsversuche und -erfolge sowie Fehler angemeldeter Benutzer. Nicht erfasst: einzelne Tastatureingaben, Seitenaufrufe, Passwörter, interne Notizen und Prompts. Die Zuordnung erfolgt aus der signierten Sitzung, niemals aus einem Benutzerfeld der Anfrage. Vor Einführung des Protokolls gibt es keine verlässliche Benutzerzuordnung. Protokollierung löst keine öffentlichen Website-Deploys aus.

„Auf GitHub veröffentlicht“ bestätigt den Git-Commit; der Netlify-Build folgt separat. Wenn die private Abschlussbuchung einer Veröffentlichung fehlschlägt, zeigt der Editor eine Warnung; ein vorheriger „Veröffentlichung gestartet“-Eintrag bleibt nachvollziehbar. Das Protokoll ist eine Redaktionshilfe, kein manipulationssicheres externes Sicherheitsarchiv.

`npm test` prüft Anmeldung, CSRF-Schutz, Geheimnisschutz, Entwurfsrevisionen, Publikation, Bildfilterung, KI-Anfragen und Git-Transaktionen. Lokale Tests ersetzen nicht den abschließenden Test auf Netlify.
