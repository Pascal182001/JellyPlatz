using MediaBrowser.Common.Api;
using MediaBrowser.Model.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyPlatz;

[ApiController]
[Route("JellyPlatz")]
public class JellyPlatzController(RatingsStore store, ITaskManager tasks) : ControllerBase
{
    private static readonly Dictionary<string, string> Files = new(StringComparer.Ordinal)
    {
        ["jellyplatz.js"] = "text/javascript; charset=utf-8",
        ["jellyplatz.css"] = "text/css; charset=utf-8",
        ["farben.css"] = "text/css; charset=utf-8",
        ["logo-klein.png"] = "image/png",
        ["stern-klein.png"] = "image/png"
    };

    /// <summary>Feste Dateien der Oberfläche, ohne Anmeldung (wie Jellyfins eigene Weboberfläche).</summary>
    [HttpGet("{name}")]
    [AllowAnonymous]
    public ActionResult Get(string name)
    {
        if (!Files.TryGetValue(name, out var type) || Plugin.Resource(name) is not { } data)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        return File(data, type);
    }

    [HttpGet("Ratings")]
    [Authorize]
    public ActionResult Ratings()
    {
        Response.Headers.CacheControl = "private, no-cache";
        return new JsonResult(store.ByItem(), new System.Text.Json.JsonSerializerOptions());
    }

    [HttpPost("Ratings/Refresh")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult Refresh()
    {
        if (!store.RequestAll())
        {
            return Conflict();
        }

        tasks.QueueScheduledTask<RatingsTask>();
        return NoContent();
    }

    [HttpGet("Ratings/Status")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult Status() => new JsonResult(store.Status());

    [HttpGet("Defaults")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult Defaults() => new JsonResult(new PluginConfiguration(), new System.Text.Json.JsonSerializerOptions());
}
