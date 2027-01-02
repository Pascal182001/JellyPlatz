using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.JellyPlatz;

/// <summary>Setzt Skript, Aussehen und Einstellungen beim Ausliefern in Jellyfins Startseite ein. Die Datei auf der Platte bleibt unverändert.</summary>
public class IndexFilter(ILogger<IndexFilter> logger) : IStartupFilter
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };   // maskiert < > & von Haus aus

    /// <summary>Kennung des Inhalts: neue Fassung = neue Adresse, sonst bliebe Altes im Zwischenspeicher.</summary>
    public static string Stamp { get; } = Convert.ToHexString(SHA256.HashData([.. Plugin.Resource("jellyplatz.js")!, .. Plugin.Resource("jellyplatz.css")!, .. Plugin.Resource("farben.css")!]))[..12].ToLowerInvariant();

    /// <summary>Hängt im Dashboard-Menü oben links die eigene Version an die von Jellyfin: „12.4 | 0.5“. Nur Aussehen, darum unempfindlich gegen Neuzeichnen.</summary>
    private static string VersionStyle { get; } = MakeVersionStyle(typeof(IndexFilter).Assembly.GetName().Version!);

    private static string MakeVersionStyle(Version v) =>
        $"<style>a[href=\"#/\"] .MuiListItemText-secondary::after{{content:\" | {v.ToString(v.Build > 0 ? 3 : 2)}\"}}</style>";

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(Handle);
        next(app);
    };

    private static bool IsIndex(HttpRequest r) => HttpMethods.IsGet(r.Method) && r.Path.Value is { } p &&
        (p.EndsWith("/web/", StringComparison.OrdinalIgnoreCase) || p.EndsWith("/web/index.html", StringComparison.OrdinalIgnoreCase));

    private async Task Handle(HttpContext ctx, RequestDelegate next)
    {
        var config = Plugin.Instance?.Configuration;
        if (config is not { Enabled: true } || !IsIndex(ctx.Request))
        {
            await next(ctx).ConfigureAwait(false);
            return;
        }

        // unkomprimiert und immer ganz holen: eine 304-Antwort brächte die alte Seite
        foreach (var h in new[] { HeaderNames.AcceptEncoding, HeaderNames.IfNoneMatch, HeaderNames.IfModifiedSince, HeaderNames.Range })
        {
            ctx.Request.Headers.Remove(h);
        }

        var original = ctx.Response.Body;
        using var buffer = new MemoryStream();
        ctx.Response.Body = buffer;
        try
        {
            await next(ctx).ConfigureAwait(false);
        }
        finally
        {
            ctx.Response.Body = original;
        }

        var bytes = buffer.ToArray();
        if (ctx.Response.StatusCode == 200 && (ctx.Response.ContentType ?? string.Empty).StartsWith("text/html", StringComparison.OrdinalIgnoreCase))
        {
            var html = Encoding.UTF8.GetString(bytes);
            var head = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
            var body = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            if (head > 0 && body > head)
            {
                // Farben und Ladelogo in den Kopf (gelten sofort), das Aussehen ans Ende, damit es nach Jellyfins eigenem kommt
                html = html[..head] + $"<link rel=\"stylesheet\" href=\"../JellyPlatz/farben.css?v={Stamp}\">" + VersionStyle + html[head..body]
                    + $"<link rel=\"stylesheet\" href=\"../JellyPlatz/jellyplatz.css?v={Stamp}\">"
                    + $"<script>window.JellyPlatzConfig={JsonSerializer.Serialize(config.Public(), Json)}</script>"
                    + $"<script defer src=\"../JellyPlatz/jellyplatz.js?v={Stamp}\"></script>" + html[body..];
                bytes = Encoding.UTF8.GetBytes(html);
                ctx.Response.Headers.Remove(HeaderNames.ETag);
                ctx.Response.Headers.Remove(HeaderNames.LastModified);
                ctx.Response.Headers.Remove(HeaderNames.AcceptRanges);
                ctx.Response.Headers.CacheControl = "no-cache";
            }
            else
            {
                logger.LogWarning("JellyPlatz: Startseite von Jellyfin sieht anders aus als erwartet, nichts eingesetzt");
            }
        }

        if (bytes.Length > 0)
        {
            ctx.Response.ContentLength = bytes.Length;
            await original.WriteAsync(bytes, ctx.RequestAborted).ConfigureAwait(false);
        }
    }
}
