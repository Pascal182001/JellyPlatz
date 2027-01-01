# JellyPlatz

**Eine Netflix-artige Oberfläche für Jellyfin, für LG-Fernseher und Browser, als Add-on mit eigener Einstellseite.**

JellyPlatz ersetzt Startseite, Favoriten, Bibliotheken und Detailansicht von Jellyfin durch eine schnelle, aufgeräumte Ansicht mit Trailern, Bewertungen und voller Bedienung per Fernbedienung. Suche, Player, Musik und Dashboard bleiben, wie man sie kennt.

> Stand: V 0.5, in Entwicklung. Für **Jellyfin 12.4**.

## Was es kann
*Die Bilder zeigen erfundene Filme mit gezeichneten, leicht unscharfen Covern.*

### Startseite
Reihen für kürzlich Hinzugefügtes, Vorschläge, Genres und „Weiterschauen“. Oben stehen Infos, Bewertungen und der Trailer zum ausgewählten Titel. Drückt niemand etwas, geht es von selbst zum nächsten Film.

![Startseite](docs/startseite.jpg)

Weiter unten folgen die Genres, bis zu 7 in eigener Reihenfolge:

![Genre-Reihen](docs/startseite-genres.jpg)

### Favoriten
Lieblingsfilme, Lieblingsserien und Lieblingsfolgen in derselben Ansicht.

![Favoriten](docs/favoriten.jpg)

### Bibliotheken
Alle Titel als Raster mit Sortierung, Genre-Filter, „Nur Ungesehene“ und Buchstaben-Sprung bei A–Z. Häkchen zeigen Gesehenes, Balken den Fortschritt. Die nächsten Cover werden vorgeladen, damit das Scrollen sanft bleibt.

![Bibliothek](docs/bibliothek.jpg)

### Detailansicht
Der Trailer läuft oben weiter, ohne neu zu starten. Dazu alle Bewertungen auf einen Blick: IMDb, Rotten Tomatoes, Metacritic, Trakt, TMDb, Letterboxd und mehr (über einen eigenen, kostenlosen MDBList-Schlüssel).

![Detailansicht](docs/detailansicht.jpg)

### Filmstart am Fernseher
Nach dem Trailer startet der Film klein in der Detailansicht und geht nach einer einstellbaren Zeit ohne Unterbrechung in Vollbild über. „Zurück“ beendet ihn, „Abspielen“ geht sofort ins Vollbild.

![Filmstart](docs/filmstart.jpg)

Bei Serien läuft die angefangene oder die nächste ungesehene Folge:

![Serie](docs/serie.jpg)

### Im Browser
Dieselbe Oberfläche am Computer, mit Maus und Tastatur. Auf Handy und Tablet bleibt die normale Ansicht von Jellyfin.

![Browser](docs/browser.jpg)

### Logo und Farben
JellyPlatz bringt Logo und Farben für ganz Jellyfin mit, auch für das Dashboard.

## Einstellungen
Im Dashboard links unter **JellyPlatz**. Sie gelten für alle Benutzer: Reihen und Reihenfolge, bis zu 7 Genres, obere Leiste, Cover je Zeile, Trailer je Bereich, Lautstärke, Zeiten, Filmstart, Bewertungsportale und mehr.

<details><summary>Bild der Einstellseite</summary>

![Einstellseite](docs/einstellungen.png)

</details>

## Installieren
Voraussetzung: Jellyfin 12.4.
1. Dashboard → **Plugins** → **Repositories** (Katalog-Quellen) öffnen und eine neue Quelle anlegen:
   - Name: `JellyPlatz`
   - Adresse:
     ```
     https://raw.githubusercontent.com/Pascal182001/JellyPlatz/main/manifest.json
     ```
2. Im Plugin-Katalog **JellyPlatz** auswählen und installieren.
3. Jellyfin neu starten, dann Dashboard → **JellyPlatz** öffnen und einstellen.
4. Browser neu laden, am Fernseher die App ganz schließen und neu öffnen.

**Updates** findet Jellyfin danach über dieselbe Adresse. Sie werden mit dem nächsten Neustart aktiv.

**Von Hand:** ZIP unter [Releases](https://github.com/Pascal182001/JellyPlatz/releases) laden, in den Ordner `JellyPlatz_<Version>` im Plugin-Ordner von Jellyfin entpacken und Jellyfin neu starten.

Wer JellyPlatz vorher als Skript über den JavaScript Injector genutzt hat, schaltet das alte Skript und das alte eigene CSS aus.

**Trailer:** JellyPlatz spielt Trailer, die als Datei beim Film liegen, zum Beispiel `Filmordner/trailers/trailer.mp4`.

**Ausschalten:** Haken bei „JellyPlatz einschalten“ entfernen. Dateien von Jellyfin werden nie verändert.

## Gut zu wissen
- Startet ein Film von selbst, zählt Jellyfin das als angesehen begonnen. Der Filmstart lässt sich abschalten.
- Der MDBList-Schlüssel bleibt auf dem Server und ist nur für Admins sichtbar. Werte werden höchstens 7 Tage gespeichert. Jeder nutzt seinen eigenen Schlüssel.
- Der Filmstart nutzt Jellyfins eingebauten Player von innen. Nach einem Jellyfin-Update kann er ausfallen, dann startet einfach kein Film.
- Die Oberfläche ist auf Deutsch.

## Bauen
Braucht das .NET SDK 10 und macOS oder Linux:

```bash
./bauen.sh /tmp/jellyplatz
```

Die DLL liegt danach in `/tmp/jellyplatz/fertig`, ZIP und `manifest.json` für einen Plugin-Katalog in `/tmp/jellyplatz/paket`.

## Aufbau
| Datei | Aufgabe |
|---|---|
| `Web/jellyplatz.js`, `Web/jellyplatz.css` | die Oberfläche (ES5-nah, weil LG webOS 5 auf Chromium 68 läuft) |
| `Web/config.html` | Einstellseite |
| `Web/farben.css`, Logos | Farben und Logo für ganz Jellyfin |
| `PluginConfiguration.cs` | Vorgaben, erlaubte Grenzen und was die Oberfläche erfahren darf |
| `IndexFilter.cs` | setzt alles beim Ausliefern in die Startseite ein |
| `Ratings.cs` | Bewertungen holen, speichern und auffrischen |
| `JellyPlatzController.cs` | Adressen des Add-ons |

## Geplant
- Trailer aus dem Internet in der Detailansicht anstatt lokal 
- Sparmodus für ältere Fernseher
- Versionierung soll so aussehen: 12.4 | 0.5
- Browser Hovern deaktivieren, man muss einmal anklicken. falls bei LG möglich, auch machen. 
- Bearbeiten -> 3 Pünktchen über alle Cover setzen. 
- Reihenfolge der Bibliotheken am oberen Rand einstellen. 
- beim TV kann man auch auf Das Icon oben links drücken um auf Hauptansicht zu kommen. falls nicht möglich, dann ein kleines haus beheben der ersten Bibliothek 
- im Browser sollen auch alle Filme gezeigt werden ohne blättern. 
- neben der Suche soll ein Symbol sein für Aktualisieren, mit dem werden alle Bibliotheken auf Neuigkeiten aktualisiert. 
- Filme laufen zwar random aber das kann man auch deaktivieren und festlegen welche Reihe liniar durchlaufen soll. 
- plug-in logo soll den Namen beinhalten. 

## Lizenz und Hinweise
GPL-3.0, siehe [LICENSE](LICENSE). Data via [MDBList](https://mdblist.com).
JellyPlatz gehört nicht zum Jellyfin-Projekt. Namen und Logos der Bewertungsportale gehören ihren jeweiligen Inhabern.
