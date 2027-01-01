using System.Reflection;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyPlatz;

public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    public Plugin(IApplicationPaths paths, IXmlSerializer xml) : base(paths, xml) => Instance = this;

    public static Plugin? Instance { get; private set; }

    public override string Name => "JellyPlatz";

    public override string Description => "Netflix-artige Oberfläche für Fernseher und Browser.";

    public override Guid Id => Guid.Parse("5b0f1a86-9d0c-4b1e-8a63-7d1f3c2e9a54");

    public override void UpdateConfiguration(BasePluginConfiguration configuration)
    {
        (configuration as PluginConfiguration)?.Clean();
        base.UpdateConfiguration(configuration);
    }

    public IEnumerable<PluginPageInfo> GetPages() =>
    [
        new PluginPageInfo { Name = "JellyPlatz", DisplayName = "JellyPlatz", EnableInMainMenu = true, MenuIcon = "tv", EmbeddedResourcePath = "JellyPlatz.config.html" }
    ];

    /// <summary>Eingebettete Datei aus Web/ lesen.</summary>
    public static byte[]? Resource(string name)
    {
        using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("JellyPlatz." + name);
        if (s is null)
        {
            return null;
        }

        using var m = new MemoryStream();
        s.CopyTo(m);
        return m.ToArray();
    }
}

public class ServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost applicationHost)
    {
        services.AddSingleton<RatingsStore>();
        services.AddTransient<IStartupFilter, IndexFilter>();
    }
}
