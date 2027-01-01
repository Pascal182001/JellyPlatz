using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.JellyPlatz;

/// <summary>Einstellungen. Die Vorgaben hier sind der Stand "Standard". Listen sind Arrays: XmlSerializer würde bei List die Vorgaben anhängen.</summary>
public class PluginConfiguration : BasePluginConfiguration
{
    public bool Enabled { get; set; } = true;
    public string Target { get; set; } = "both";                 // both, tv, browser

    // Startseite. Rows: new:<Bibliothek>, suggest, genres, resume in Reihenfolge; leer = automatisch
    public string[] Rows { get; set; } = [];
    public string[] SourceLibraries { get; set; } = [];          // leer = alle Filmbibliotheken
    public string[] Genres { get; set; } = ["Familie", "Animation", "Action", "Komödie", "Thriller", "Science Fiction", "Horror"];
    public string SuggestMode { get; set; } = "rating";          // rating, random
    public double SuggestMin { get; set; } = 6.5;
    public int PerRow { get; set; } = 50;
    public int ReloadMinutes { get; set; } = 60;
    public string[] BarHidden { get; set; } = [];

    // Bibliotheken
    public string Sort { get; set; } = "neu";                    // neu, az, jahr, wert
    public bool SortFixed { get; set; } = true;
    public bool UnseenOnly { get; set; }
    public bool PlayedCheck { get; set; } = true;
    public int ColumnsTv { get; set; } = 9;
    public int ColumnsBrowser { get; set; } = 14;

    // Trailer und Film
    public bool TrailerHome { get; set; } = true;
    public bool TrailerLibrary { get; set; } = true;
    public bool TrailerDetail { get; set; } = true;
    public bool TrailerSound { get; set; } = true;
    public int TrailerVolume { get; set; } = 80;
    public double TrailerDelay { get; set; } = 0.25;
    public double NextAfterTrailer { get; set; } = 10;
    public double NextWithoutTrailer { get; set; } = 30;
    public int IdleMinutes { get; set; } = 30;
    public bool Film { get; set; } = true;
    public double FilmDelay { get; set; } = 1;
    public double FilmFullscreen { get; set; } = 60;

    // Bewertungen. Nummern der Portale: 0 IMDb, 1/2 Rotten Tomatoes, 3/4 Metacritic, 5 Trakt, 6 TMDb, 7 Letterboxd, 8 Roger Ebert, 9 MyAnimeList
    public bool Ratings { get; set; } = true;
    public bool RatingsHome { get; set; } = true;
    public bool RatingsLibrary { get; set; } = true;
    public int[] PortalsCover { get; set; } = [0, 1, 2];
    public int[] PortalsHero { get; set; } = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    public int[] PortalsDetail { get; set; } = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    public int RefreshDays { get; set; } = 7;
    public string MdbListKey { get; set; } = string.Empty;       // geheim: steht nie in der Oberfläche, im Protokoll oder in Public()

    /// <summary>Werte in erlaubte Grenzen bringen, egal was die Seite geschickt hat.</summary>
    public void Clean()
    {
        static double Num(double v, double min, double max, double def) => double.IsFinite(v) ? Math.Clamp(v, min, max) : def;
        static string Pick(string? v, string def, params string[] ok) => ok.Contains(v) ? v! : def;
        static string[] List(string[]? v, int max) => (v ?? []).Where(x => !string.IsNullOrWhiteSpace(x) && x.Length <= 200).Select(x => x.Trim()).Distinct().Take(max).ToArray();
        static int[] Ports(int[]? v, int max) => (v ?? []).Where(x => x is >= 0 and <= 9).Distinct().Order().Take(max).ToArray();
        Target = Pick(Target, "both", "both", "tv", "browser");
        SuggestMode = Pick(SuggestMode, "rating", "rating", "random");
        Sort = Pick(Sort, "neu", "neu", "az", "jahr", "wert");
        Rows = List(Rows, 100);
        SourceLibraries = List(SourceLibraries, 100);
        Genres = List(Genres, 7);
        BarHidden = List(BarHidden, 100);
        SuggestMin = Num(SuggestMin, 0, 10, 6.5);
        PerRow = Math.Clamp(PerRow, 10, 100);
        ReloadMinutes = Math.Clamp(ReloadMinutes, 1, 1440);
        ColumnsTv = Math.Clamp(ColumnsTv, 8, 12);
        ColumnsBrowser = Math.Clamp(ColumnsBrowser, 10, 18);
        TrailerVolume = Math.Clamp(TrailerVolume, 0, 100);
        TrailerDelay = Num(TrailerDelay, 0.25, 60, 0.25);
        NextAfterTrailer = Num(NextAfterTrailer, 1, 3600, 10);
        NextWithoutTrailer = Num(NextWithoutTrailer, 1, 3600, 30);
        IdleMinutes = Math.Clamp(IdleMinutes, 1, 1440);
        FilmDelay = Num(FilmDelay, 0, 600, 1);
        FilmFullscreen = Num(FilmFullscreen, 1, 3600, 60);
        PortalsCover = Ports(PortalsCover, 3);
        PortalsHero = Ports(PortalsHero, 10);
        PortalsDetail = Ports(PortalsDetail, 10);
        RefreshDays = Math.Clamp(RefreshDays, 1, 7);             // MDBList erlaubt höchstens 7 Tage Speichern
        MdbListKey = (MdbListKey ?? string.Empty).Trim();
    }

    /// <summary>Was die Oberfläche wissen darf. Feste Liste, damit nie versehentlich der Schlüssel mitgeht.</summary>
    public object Public() => new
    {
        Target, Rows, SourceLibraries, Genres, SuggestMode, SuggestMin, PerRow, ReloadMinutes, BarHidden,
        Sort, SortFixed, UnseenOnly, PlayedCheck, ColumnsTv, ColumnsBrowser,
        TrailerHome, TrailerLibrary, TrailerDetail, TrailerSound, TrailerVolume, TrailerDelay, NextAfterTrailer, NextWithoutTrailer, IdleMinutes,
        Film, FilmDelay, FilmFullscreen,
        Ratings, RatingsHome, RatingsLibrary, PortalsCover, PortalsHero, PortalsDetail,
        HasRatings = MdbListKey.Length > 0
    };
}
