using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.JellyPlatz;

public sealed record RatingEntry(DateTime At, double?[] Values);

/// <summary>Bewertungen von MDBList, gespeichert je IMDb-Nummer im Datenordner des Add-ons. Nach 7 Tagen gilt ein Wert nicht mehr.</summary>
public sealed class RatingsStore(ILibraryManager library, ILogger<RatingsStore> logger)
{
    // Reihenfolge = Nummern der Portale in der Oberfläche
    private static readonly string[] Sources = ["imdb", "tomatoes", "popcorn", "metacritic", "metacriticuser", "trakt", "tmdb", "letterboxd", "rogerebert", "myanimelist"];
    private static readonly TimeSpan MaxAge = TimeSpan.FromDays(7);

    // eigener HttpClient: der von Jellyfin könnte Adressen (mit Schlüssel) ins Protokoll schreiben
    private static readonly HttpClient Http = new(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(10) }) { Timeout = TimeSpan.FromSeconds(90) };

    private readonly Lock _gate = new();
    private Dictionary<string, RatingEntry>? _data;
    private bool _all;
    private bool _running;
    private string _error = string.Empty;
    private DateTime? _last;

    private static string FilePath => Path.Combine(Plugin.Instance!.DataFolderPath, "bewertungen.json");

    private Dictionary<string, RatingEntry> Data()
    {
        lock (_gate)
        {
            if (_data is null)
            {
                try
                {
                    _data = File.Exists(FilePath) ? JsonSerializer.Deserialize<Dictionary<string, RatingEntry>>(File.ReadAllText(FilePath)) : null;
                }
                catch (Exception ex) when (ex is JsonException or IOException)
                {
                    logger.LogWarning("JellyPlatz: gespeicherte Bewertungen nicht lesbar, sie werden neu geholt");
                }

                _data ??= [];
            }

            return new Dictionary<string, RatingEntry>(_data);
        }
    }

    private List<(Guid Id, string Imdb, bool Show)> Items() => library.GetItemList(new InternalItemsQuery { IncludeItemTypes = [BaseItemKind.Movie, BaseItemKind.Series], Recursive = true })
        .Select(i => (i.Id, Imdb: i.GetProviderId(MetadataProvider.Imdb) ?? string.Empty, Show: i.GetBaseItemKind() == BaseItemKind.Series))
        .Where(i => i.Imdb.StartsWith("tt", StringComparison.Ordinal)).ToList();

    /// <summary>{ Titel-Id: [Werte] } für die Oberfläche.</summary>
    public Dictionary<string, double?[]> ByItem()
    {
        var o = new Dictionary<string, double?[]>();
        if (Plugin.Instance?.Configuration is not { Ratings: true, MdbListKey.Length: > 0 })
        {
            return o;
        }

        var d = Data();
        var min = DateTime.UtcNow - MaxAge;
        foreach (var i in Items())
        {
            if (d.TryGetValue(i.Imdb, out var e) && e.At > min && e.Values.Length > 0)
            {
                o[i.Id.ToString("N")] = e.Values;
            }
        }

        return o;
    }

    public object Status()
    {
        var d = Data();
        lock (_gate)
        {
            return new { Running = _running, Error = _error, Last = _last ?? (d.Count > 0 ? d.Values.Max(e => e.At) : null), Count = d.Values.Count(e => e.Values.Length > 0 && e.At > DateTime.UtcNow - MaxAge) };
        }
    }

    /// <summary>Knopf "Jetzt auffrischen": beim nächsten Lauf alles holen. Falsch, wenn gerade einer läuft oder eben erst war.</summary>
    public bool RequestAll()
    {
        lock (_gate)
        {
            if (_running || _all || (_last > DateTime.UtcNow.AddMinutes(-1) && _error.Length == 0))
            {
                return false;
            }

            return _all = true;
        }
    }

    public async Task Refresh(IProgress<double> progress, CancellationToken token)
    {
        var config = Plugin.Instance!.Configuration;
        bool all;
        lock (_gate)
        {
            all = _all;
            _all = false;
            if (_running)
            {
                return;
            }

            _running = true;
        }

        var error = string.Empty;
        var asked = false;                  // wirklich bei MDBList gewesen?
        try
        {
            if (!config.Ratings || config.MdbListKey.Length == 0)
            {
                error = all ? "Kein MDBList-Schlüssel gespeichert oder Bewertungen ausgeschaltet." : string.Empty;
                return;
            }

            var data = Data();
            var items = Items();
            var due = DateTime.UtcNow.AddDays(-(config.RefreshDays - 0.6));     // läuft alle 12 Stunden, so wird kein Wert älter als eingestellt
            var jobs = new List<(string Kind, string[] Ids)>();
            foreach (var g in items.GroupBy(i => i.Show))
            {
                var ids = g.Select(i => i.Imdb).Distinct().Where(i => all || !data.TryGetValue(i, out var e) || e.At < due);
                jobs.AddRange(ids.Chunk(200).Select(c => (g.Key ? "show" : "movie", c)));
            }

            for (var n = 0; n < jobs.Count; n++)
            {
                var (kind, ids) = jobs[n];
                var got = await Fetch(kind, ids, config.MdbListKey, token).ConfigureAwait(false);
                foreach (var id in ids)
                {
                    data[id] = new RatingEntry(DateTime.UtcNow, got.GetValueOrDefault(id, []));      // leer merken, damit nicht ständig nachgefragt wird
                }

                asked = true;
                progress.Report(100.0 * (n + 1) / jobs.Count);
                Save(data, items);
                await Task.Delay(300, token).ConfigureAwait(false);
            }

            Save(data, items);
            logger.LogInformation("JellyPlatz: Bewertungen aktuell, {Count} Abfragen", jobs.Count);
        }
        catch (RatingsException ex)
        {
            error = ex.Message;
            logger.LogWarning("JellyPlatz: Bewertungen nicht geholt: {Error}", error);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException && !token.IsCancellationRequested)
        {
            error = "MDBList ist nicht erreichbar.";
            logger.LogWarning("JellyPlatz: MDBList nicht erreichbar ({Type})", ex.GetType().Name);
        }
        finally
        {
            lock (_gate)
            {
                _running = false;
                _error = error;
                if (asked && error.Length == 0)
                {
                    _last = DateTime.UtcNow;
                }
            }
        }
    }

    // nur Titel behalten, die es noch gibt und die nicht abgelaufen sind
    private void Save(Dictionary<string, RatingEntry> data, List<(Guid Id, string Imdb, bool Show)> items)
    {
        var known = items.Select(i => i.Imdb).ToHashSet();
        var min = DateTime.UtcNow - MaxAge;
        var keep = data.Where(e => known.Contains(e.Key) && e.Value.At > min).ToDictionary();
        lock (_gate)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
            File.WriteAllText(FilePath + ".neu", JsonSerializer.Serialize(keep));
            File.Move(FilePath + ".neu", FilePath, true);
            _data = keep;
        }
    }

    private static async Task<Dictionary<string, double?[]>> Fetch(string kind, string[] ids, string key, CancellationToken token)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{Environment.GetEnvironmentVariable("JELLYPLATZ_MDBLIST") ?? "https://api.mdblist.com"}/imdb/{kind}?apikey={Uri.EscapeDataString(key)}") { Content = JsonContent.Create(new { ids }) };
        req.Headers.UserAgent.Add(new ProductInfoHeaderValue("JellyPlatz", "0.5"));
        using var res = await Http.SendAsync(req, token).ConfigureAwait(false);
        switch ((int)res.StatusCode)
        {
            case 401 or 403: throw new RatingsException("MDBList lehnt den Schlüssel ab.");
            case 429: throw new RatingsException("Das Tageslimit bei MDBList ist erreicht, morgen geht es weiter.");
            case >= 400: throw new RatingsException($"MDBList meldet Fehler {(int)res.StatusCode}.");
        }

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(token).ConfigureAwait(false));
        if (doc.RootElement.ValueKind != JsonValueKind.Array)
        {
            throw new RatingsException("MDBList hat unerwartet geantwortet.");
        }

        var o = new Dictionary<string, double?[]>();
        foreach (var x in doc.RootElement.EnumerateArray())
        {
            if (x.TryGetProperty("ids", out var i) && i.TryGetProperty("imdb", out var id) && id.GetString() is { } imdb)
            {
                o[imdb] = Row(x);
            }
        }

        return o;
    }

    private static double?[] Row(JsonElement x)
    {
        var o = new double?[Sources.Length];
        if (!x.TryGetProperty("ratings", out var list) || list.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        foreach (var r in list.EnumerateArray())
        {
            var n = Array.IndexOf(Sources, r.TryGetProperty("source", out var s) ? s.GetString() : null);
            if (n < 0)
            {
                continue;
            }

            double? Num(string name) => r.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
            double? value = Num("value"), score = Num("score");
            o[n] = Sources[n] switch
            {
                "letterboxd" => score > 0 ? Math.Round(score.Value / 20, 1) : null,     // Einzel- und Sammelabfrage haben verschiedene Skalen, score ist immer 0-100
                "tmdb" => score > 0 ? Math.Round(score.Value / 10, 1) : null,
                "tomatoes" or "popcorn" => value,                                       // 0 % ist ein echter Wert
                _ => value > 0 ? value : null
            };
        }

        var len = Array.FindLastIndex(o, v => v is not null) + 1;
        return o[..len];
    }
}

public sealed class RatingsException(string message) : Exception(message);

public sealed class RatingsTask(RatingsStore store) : IScheduledTask
{
    public string Name => "JellyPlatz: Bewertungen auffrischen";

    public string Key => "JellyPlatzRatings";

    public string Description => "Holt fehlende und abgelaufene Bewertungen von MDBList. Wie oft, steht in den JellyPlatz-Einstellungen.";

    public string Category => "JellyPlatz";

    public Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken) => store.Refresh(progress, cancellationToken);

    public IEnumerable<TaskTriggerInfo> GetDefaultTriggers() =>
    [
        new TaskTriggerInfo { Type = TaskTriggerInfoType.IntervalTrigger, IntervalTicks = TimeSpan.FromHours(12).Ticks },
        new TaskTriggerInfo { Type = TaskTriggerInfoType.StartupTrigger }
    ];
}
