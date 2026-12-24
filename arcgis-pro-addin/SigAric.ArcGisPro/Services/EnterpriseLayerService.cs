using System.IO;
using System.Reflection;
using System.Text.Json;
using ArcGIS.Core.Data;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.ArcGisPro.Models;

namespace SigAric.ArcGisPro.Services;

/// <summary>
/// Charge la configuration locale non secrète et ajoute les couches réelles
/// ArcGIS Enterprise (FeatureServer) et/ou PostgreSQL/PostGIS (.sde en lecture seule)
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
        var loc = SigAricLocalization.Instance;

        var layerUrls = new List<(string Name, Uri Uri, string[] Aliases)>();
        if (TryCreateHttpUri(config.EnterpriseInfrastructuresServiceUrl, out var infraUri))
        {
            layerUrls.Add((
                loc.T("SIG-ARIC Infrastructures", "SIG-ARIC البنيات التحتية"),
                infraUri,
                ["SIG-ARIC Infrastructures", "SIG-ARIC البنيات التحتية"]));
        }

        if (TryCreateHttpUri(config.EnterpriseDependenciesServiceUrl, out var depsUri))
        {
            layerUrls.Add((
                loc.T("SIG-ARIC Dépendances", "SIG-ARIC الترابطات"),
                depsUri,
                ["SIG-ARIC Dépendances", "SIG-ARIC الترابطات"]));
        }

        var hasSdeFile = !string.IsNullOrWhiteSpace(config.DefaultSdeConnectionFilePath)
                         && File.Exists(config.DefaultSdeConnectionFilePath.Trim());

        if (layerUrls.Count == 0 && !hasSdeFile)
        {
            throw new InvalidOperationException(loc.T(
                $"Aucune source réelle n’est configurée. Copiez le modèle vers {UserConfigPath} et renseignez soit DefaultSdeConnectionFilePath (fichier .sde PostgreSQL/PostGIS lecture seule), soit EnterpriseInfrastructuresServiceUrl / EnterpriseDependenciesServiceUrl.",
                $"لم يتم ضبط أي مصدر بيانات فعلي. انسخ ملف الإعداد إلى {UserConfigPath} وأدخل DefaultSdeConnectionFilePath (ملف .sde لقاعدة PostgreSQL/PostGIS للقراءة فقط) أو روابط خدمات ArcGIS Enterprise."));
        }

        var activeMap = MapView.Active?.Map
            ?? throw new InvalidOperationException(loc.T(
                "Ouvrez une carte 2D/3D active dans ArcGIS Pro avant de charger les couches SIG-ARIC.",
                "يرجى فتح خريطة نشطة ثنائية أو ثلاثية الأبعاد في ArcGIS Pro قبل تحميل الطبقات."));

        var addedCount = 0;
        var skippedCount = 0;
        var errors = new List<string>();

        await QueuedTask.Run(() =>
        {
            var existingLayers = activeMap.GetLayersAsFlattenedList()
                .OfType<FeatureLayer>()
                .ToList();

            FeatureLayer? FindExistingLayer(params string[] candidateNames) =>
                existingLayers.FirstOrDefault(l =>
                    candidateNames.Any(n => string.Equals(l.Name, n, StringComparison.OrdinalIgnoreCase)));

            // 1. Services ArcGIS Enterprise (FeatureServer / MapServer)
            foreach (var (name, uri, aliases) in layerUrls)
            {
                try
                {
                    var existing = FindExistingLayer(aliases);
                    if (existing is not null)
                    {
                        existing.SetVisibility(true);
                        skippedCount++;
                        continue;
                    }

                    var parameters = new LayerCreationParams(uri)
                    {
                        Name = name,
                        IsVisible = true
                    };

                    var layer = LayerFactory.Instance.CreateLayer<FeatureLayer>(parameters, activeMap);
                    if (layer is not null)
                    {
                        existingLayers.Add(layer);
                        addedCount++;
                    }
                }
                catch (Exception ex)
                {
                    errors.Add($"{name}: {ex.Message}");
                }
            }

            // 2. Couches réelles PostgreSQL / PostGIS via fichier de connexion .sde (aucun mot de passe dans l'add-in)
            if (hasSdeFile)
            {
                var sdePath = config.DefaultSdeConnectionFilePath.Trim();
                using var datastore = new Database(new DatabaseConnectionFile(new Uri(sdePath)));

                var useAllView = config.UseAllInfrastructuresView;
                var infraQueryName = useAllView
                    ? "sigaric_infrastructures_all"
                    : "sigaric_infrastructures_n0_n1";
                var infraViewName = useAllView
                    ? "spatial.vw_arcgis_infrastructures_all"
                    : "spatial.vw_arcgis_infrastructures_n0_n1";
                var infraLayerName = useAllView
                    ? loc.T("SIG-ARIC Infrastructures N0-N3 (PostGIS)", "SIG-ARIC البنيات التحتية N0-N3 (PostGIS)")
                    : loc.T("SIG-ARIC Infrastructures (PostGIS)", "SIG-ARIC البنيات التحتية (PostGIS)");
                string[] infraAliases = useAllView
                    ? ["SIG-ARIC Infrastructures N0-N3 (PostGIS)", "SIG-ARIC البنيات التحتية N0-N3 (PostGIS)"]
                    : ["SIG-ARIC Infrastructures (PostGIS)", "SIG-ARIC البنيات التحتية (PostGIS)"];

                var pgViews = new (string QueryName, string LayerName, string[] Aliases, string Sql, GeometryType ShapeType)[]
                {
                    (
                        infraQueryName,
                        infraLayerName,
                        infraAliases,
                        $"SELECT objectid, id, code, name, sector_code, sector_name, color_hex, wilaya_code, wilaya_name, commune_code, commune_name, classification, validation_status, is_synthetic, ST_SetSRID(ST_PointOnSurface(geom), 4326)::geometry(Point, 4326) AS geom FROM {infraViewName} WHERE geom IS NOT NULL",
                        GeometryType.Point
                    ),
                    (
                        "sigaric_dependency_links",
                        loc.T("SIG-ARIC Dépendances (PostGIS)", "SIG-ARIC الترابطات (PostGIS)"),
                        ["SIG-ARIC Dépendances (PostGIS)", "SIG-ARIC الترابطات (PostGIS)"],
                        "SELECT objectid, id, upstream_code, upstream_name, downstream_code, downstream_name, nature, intensity, threshold, autonomy_hours, validation_status, is_synthetic, ST_SetSRID(geom, 4326)::geometry(LineString, 4326) AS geom FROM spatial.vw_arcgis_dependency_links WHERE geom IS NOT NULL",
                        GeometryType.Polyline
                    )
                };

                foreach (var view in pgViews)
                {
                    try
                    {
                        var existing = FindExistingLayer(view.Aliases);
                        if (existing is not null)
                        {
                            existing.SetVisibility(true);
                            skippedCount++;
                            continue;
                        }

                        using var queryDescription = datastore.GetQueryDescription(view.Sql, view.QueryName);
                        queryDescription.SetObjectIDFields("objectid");
                        queryDescription.SetShapeType(view.ShapeType);
                        queryDescription.SetSRID("4326");
                        queryDescription.SetSpatialReference(SpatialReferences.WGS84);
                        using var table = datastore.OpenTable(queryDescription);
                        if (table is FeatureClass featureClass)
                        {
                            var flParams = new FeatureLayerCreationParams(featureClass)
                            {
                                Name = view.LayerName,
                                IsVisible = true
                            };
                            var layer = LayerFactory.Instance.CreateLayer<FeatureLayer>(flParams, activeMap);
                            if (layer is not null)
                            {
                                existingLayers.Add(layer);
                                addedCount++;
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        errors.Add($"{view.QueryName}: {ex.Message}");
                    }
                }
            }
        }).ConfigureAwait(false);

        if (addedCount == 0 && skippedCount == 0 && errors.Count > 0)
        {
            throw new InvalidOperationException(string.Join("\n", errors));
        }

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
