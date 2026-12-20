using System.IO;
using System.Reflection;
using System.Text.Json;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.ArcGisPro.Models;

namespace SigAric.ArcGisPro.Services;

/// <summary>
/// Charge la configuration locale non secrète et ajoute les couches ArcGIS Enterprise / PostGIS
/// à la carte active dans ArcGIS Pro.
/// </summary>
public sealed class EnterpriseLayerService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public static string UserConfigPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SIG-ARIC",
        "sigaric-addin.json");

    public static AddInConfig LoadConfig()
    {
        if (File.Exists(UserConfigPath))
        {
            return ReadConfigFile(UserConfigPath);
        }

        var assemblyDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location) ?? AppContext.BaseDirectory;
        var examplePath = Path.Combine(assemblyDir, "Config", "sigaric-addin.example.json");
        if (File.Exists(examplePath))
        {
            return ReadConfigFile(examplePath);
        }

        return new AddInConfig();
    }

    public async Task<int> LoadLayersAsync(AddInConfig config)
    {
        ArgumentNullException.ThrowIfNull(config);

        var layerUrls = new List<(string Name, Uri Uri)>();
        if (TryCreateHttpUri(config.EnterpriseInfrastructuresServiceUrl, out var infraUri))
        {
            layerUrls.Add(("SIG-ARIC Infrastructures", infraUri));
        }

        if (TryCreateHttpUri(config.EnterpriseDependenciesServiceUrl, out var depsUri))
        {
            layerUrls.Add(("SIG-ARIC Dépendances", depsUri));
        }

        if (layerUrls.Count == 0)
        {
            throw new InvalidOperationException(
                "Aucune URL de service ArcGIS Enterprise n’est configurée. " +
                $"Copiez le modèle vers {UserConfigPath} et renseignez EnterpriseInfrastructuresServiceUrl / EnterpriseDependenciesServiceUrl " +
                "(ou ajoutez une couche PostGIS directe via un fichier .sde en lecture seule).");
        }

        var activeMap = MapView.Active?.Map
            ?? throw new InvalidOperationException("Ouvrez une carte 2D/3D active dans ArcGIS Pro avant de charger les couches SIG-ARIC.");

        var addedCount = 0;
        await QueuedTask.Run(() =>
        {
            foreach (var (name, uri) in layerUrls)
            {
                var parameters = new LayerCreationParams(uri)
                {
                    Name = name,
                    IsVisible = true
                };

                var layer = LayerFactory.Instance.CreateLayer<FeatureLayer>(parameters, activeMap);
                if (layer is not null)
                {
                    addedCount++;
                }
            }

            // Option directe PostGIS en lecture seule via fichier .sde (sans mot de passe stocké dans l'add-in) :
            // if (!string.IsNullOrWhiteSpace(config.DefaultSdeConnectionFilePath) && File.Exists(config.DefaultSdeConnectionFilePath))
            // {
            //     var sdeUri = new Uri(config.DefaultSdeConnectionFilePath);
            //     using var datastore = new Database(new DatabaseConnectionFile(sdeUri));
            //     var queryDescription = datastore.GetQueryDescription(
            //         "SELECT objectid, id, code, name, sector_code, wilaya_code, geom FROM spatial.vw_arcgis_infrastructures_n0_n1",
            //         "sigaric_infrastructures_n0_n1");
            //     var table = datastore.OpenQueryClass("sigaric_infrastructures_n0_n1", queryDescription);
            //     if (table is FeatureClass featureClass)
            //     {
            //         LayerFactory.Instance.CreateLayer(new FeatureLayerCreationParams(featureClass), activeMap);
            //     }
            // }
        }).ConfigureAwait(false);

        return addedCount;
    }

    public static bool TryCreateHttpUri(string? rawUrl, out Uri uri)
    {
        if (!string.IsNullOrWhiteSpace(rawUrl)
            && Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var parsed)
            && (parsed.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                || parsed.Scheme.Equals(Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)))
        {
            uri = parsed;
            return true;
        }

        uri = null!;
        return false;
    }

    private static AddInConfig ReadConfigFile(string path)
    {
        var content = File.ReadAllText(path);
        return JsonSerializer.Deserialize<AddInConfig>(content, JsonOptions) ?? new AddInConfig();
    }
}
