using ArcGIS.Core.CIM;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.ArcGisPro.Models;

namespace SigAric.ArcGisPro.Services;

/// <summary>
/// Projette visuellement sur la carte active ArcGIS Pro le réseau de dépendances,
/// les tracés amont/aval et la propagation en cascade d'une simulation (avec filtrage par étape).
/// Utilise les overlays graphiques officiels d'ArcGIS Pro afin de ne pas altérer les données source.
/// </summary>
public sealed class CascadeMapService : IDisposable
{
    private sealed record HitPoint(double Lon, double Lat, string Title, string Details);
    private sealed record HitLine(double Lon1, double Lat1, double Lon2, double Lat2, string Title, string Details);

    private readonly List<IDisposable> _activeOverlays = new();
    private readonly List<HitPoint> _hitPoints = new();
    private readonly List<HitLine> _hitLines = new();
    private readonly object _sync = new();

    public void ClearOverlays()
    {
        lock (_sync)
        {
            foreach (var handle in _activeOverlays)
            {
                try
                {
                    handle.Dispose();
                }
                catch
                {
                    // Ignorer si la vue de carte a été fermée entre-temps.
                }
            }
            _activeOverlays.Clear();
            _hitPoints.Clear();
            _hitLines.Clear();
        }
    }

    public (string Title, string Details)? IdentifyAt(double lon, double lat, double toleranceDeg)
    {
        List<HitPoint> pointsSnapshot;
        List<HitLine> linesSnapshot;
        lock (_sync)
        {
            if (_hitPoints.Count == 0 && _hitLines.Count == 0)
                return null;

            pointsSnapshot = [.. _hitPoints];
            linesSnapshot = [.. _hitLines];
        }

        // Priorité aux points (infrastructures / services)
        HitPoint? bestPoint = null;
        var bestPointDist = toleranceDeg;
        foreach (var p in pointsSnapshot)
        {
            var dx = p.Lon - lon;
            var dy = p.Lat - lat;
            var dist = Math.Sqrt(dx * dx + dy * dy);
            if (dist <= bestPointDist)
            {
                bestPointDist = dist;
                bestPoint = p;
            }
        }

        if (bestPoint is not null)
            return (bestPoint.Title, bestPoint.Details);

        // Sinon recherche du lien (dépendance / cascade) le plus proche
        HitLine? bestLine = null;
        var bestLineDist = toleranceDeg;
        foreach (var l in linesSnapshot)
        {
            var dist = DistancePointToSegment(lon, lat, l.Lon1, l.Lat1, l.Lon2, l.Lat2);
            if (dist <= bestLineDist)
            {
                bestLineDist = dist;
                bestLine = l;
            }
        }

        return bestLine is not null ? (bestLine.Title, bestLine.Details) : null;
    }

    private void RegisterHitPoint(double lon, double lat, string title, string details)
    {
        lock (_sync)
        {
            _hitPoints.Add(new HitPoint(lon, lat, title, details));
        }
    }

    private void RegisterHitLine(double lon1, double lat1, double lon2, double lat2, string title, string details)
    {
        lock (_sync)
        {
            _hitLines.Add(new HitLine(lon1, lat1, lon2, lat2, title, details));
        }
    }

    private static double DistancePointToSegment(
        double px, double py,
        double x1, double y1,
        double x2, double y2)
    {
        var dx = x2 - x1;
        var dy = y2 - y1;
        var lenSq = dx * dx + dy * dy;
        if (lenSq <= 1e-12)
            return Math.Sqrt((px - x1) * (px - x1) + (py - y1) * (py - y1));

        var t = Math.Clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0.0, 1.0);
        var projX = x1 + t * dx;
        var projY = y1 + t * dy;
        return Math.Sqrt((px - projX) * (px - projX) + (py - projY) * (py - projY));
    }

    public async Task<int> DrawDependencyNetworkAsync(
        IReadOnlyList<InfrastructureRecord> infrastructures,
        IReadOnlyList<ServiceSummary> services,
        IReadOnlyList<ServiceDependency> dependencies,
        string? highlightServiceId = null,
        string? natureFilter = null)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro pour afficher le réseau SIG-ARIC.");

        var coordsByService = BuildServiceCoordinateMap(infrastructures, services);
        var filteredEdges = string.IsNullOrWhiteSpace(natureFilter) || natureFilter.Equals("ALL", StringComparison.OrdinalIgnoreCase)
            ? dependencies
            : dependencies.Where(d => d.Nature.Equals(natureFilter, StringComparison.OrdinalIgnoreCase)).ToList();

        ClearOverlays();

        var drawn = 0;
        var extentPts = new List<MapPoint>();

        var svcById = services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var svcByInfra = services
            .GroupBy(s => s.InfrastructureId, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);

        await QueuedTask.Run(() =>
        {
            foreach (var edge in filteredEdges)
            {
                if (!coordsByService.TryGetValue(edge.UpstreamServiceId, out var from) ||
                    !coordsByService.TryGetValue(edge.DownstreamServiceId, out var to))
                {
                    continue;
                }

                var isHighlighted = !string.IsNullOrWhiteSpace(highlightServiceId) &&
                    (edge.UpstreamServiceId.Equals(highlightServiceId, StringComparison.OrdinalIgnoreCase) ||
                     edge.DownstreamServiceId.Equals(highlightServiceId, StringComparison.OrdinalIgnoreCase));

                var color = GetNatureColor(edge.Nature, isHighlighted ? 98 : 72);
                var width = Math.Clamp(1.2 + edge.Intensity * 2.4 + (isHighlighted ? 1.4 : 0), 1.2, 5.5);
                var lineStyle = edge.ValidationStatus.Equals("VALIDATED", StringComparison.OrdinalIgnoreCase)
                    ? SimpleLineStyle.Solid
                    : SimpleLineStyle.Dash;

                var p1 = CreatePoint(from.Lon, from.Lat);
                var p2 = CreatePoint(to.Lon, to.Lat);
                extentPts.Add(p1);
                extentPts.Add(p2);

                AddLineOverlay(mapView, p1, p2, color, width, lineStyle);
                var upCode = svcById.TryGetValue(edge.UpstreamServiceId, out var us) ? us.Code : edge.UpstreamServiceId;
                var downCode = svcById.TryGetValue(edge.DownstreamServiceId, out var ds) ? ds.Code : edge.DownstreamServiceId;
                RegisterHitLine(
                    from.Lon, from.Lat, to.Lon, to.Lat,
                    $"Lien : {upCode} → {downCode}",
                    $"Nature : {DependencyTraceService.FormatNatureFr(edge.Nature)}\n" +
                    $"Intensité : {edge.Intensity * 100:F0} % · Seuil : {edge.Threshold * 100:F0} %\n" +
                    $"Autonomie tampon : {edge.AutonomyHours:F1} h\n" +
                    $"Statut : {edge.ValidationStatus}\n" +
                    (string.IsNullOrWhiteSpace(edge.Rationale) ? string.Empty : $"Justification : {edge.Rationale}\n") +
                    "Source : API SIG-ARIC");
                drawn++;
            }

            foreach (var infra in infrastructures.Where(i => i.HasCoordinates))
            {
                var pt = CreatePoint(infra.Lon, infra.Lat);
                extentPts.Add(pt);
                var sectorColor = GetSectorColor(infra.SectorCode);
                var isHighlightInfra = !string.IsNullOrWhiteSpace(highlightServiceId) &&
                    services.Any(s => s.Id.Equals(highlightServiceId, StringComparison.OrdinalIgnoreCase)
                        && s.InfrastructureId.Equals(infra.Id, StringComparison.OrdinalIgnoreCase));

                AddPointOverlay(mapView, pt, sectorColor, isHighlightInfra ? 15 : 9,
                    isHighlightInfra ? ColorFactory.Instance.CreateRGBColor(250, 204, 21) : ColorFactory.Instance.WhiteRGB,
                    isHighlightInfra ? 2.5 : 1.0);

                var linkedServices = svcByInfra.TryGetValue(infra.Id, out var list) && list.Count > 0
                    ? string.Join(", ", list.Select(s => $"{s.Code} ({s.Name})"))
                    : "Aucun service référencé";
                var qualityText = infra.Quality is null ? "N/A" : $"{infra.QualityPercent:F0} %";
                RegisterHitPoint(
                    infra.Lon, infra.Lat,
                    $"{infra.Code} — {infra.Name}",
                    $"Secteur : {infra.SectorCode} · Wilaya : {infra.WilayaCode}" +
                    (string.IsNullOrWhiteSpace(infra.CommuneName) ? string.Empty : $" ({infra.CommuneName})") + "\n" +
                    $"Classification : {infra.Classification}\n" +
                    $"Statut validation : {infra.ValidationStatus}\n" +
                    $"État : {infra.CurrentState} · Perf. : {infra.PerformanceRatio * 100:F0} %\n" +
                    $"Qualité des données : {qualityText}\n" +
                    $"Coordonnées : {infra.Lat:F5}, {infra.Lon:F5}\n" +
                    $"Services : {linkedServices}\n" +
                    $"Type de donnée : {(infra.IsSynthetic ? "Synthétique (pilote)" : "Réelle")}");
            }
        }).ConfigureAwait(false);

        await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        return drawn;
    }

    public async Task<int> DrawTraceResultAsync(
        IReadOnlyList<InfrastructureRecord> infrastructures,
        IReadOnlyList<ServiceSummary> services,
        TraceResult trace)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro pour tracer les dépendances.");

        var coordsByService = BuildServiceCoordinateMap(infrastructures, services);
        var nodeById = trace.Nodes.ToDictionary(n => n.ServiceId, StringComparer.OrdinalIgnoreCase);

        ClearOverlays();

        var extentPts = new List<MapPoint>();
        var drawnEdges = 0;
        var isDownstream = trace.Direction == TraceDirection.Downstream;

        var svcById = services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);

        await QueuedTask.Run(() =>
        {
            var baseEdgeColor = isDownstream
                ? ColorFactory.Instance.CreateRGBColor(234, 88, 12, 92)   // orange vif pour impacts aval
                : ColorFactory.Instance.CreateRGBColor(14, 165, 233, 92); // cyan pour fournisseurs amont
            var cycleEdgeColor = ColorFactory.Instance.CreateRGBColor(192, 38, 211, 95);

            foreach (var edge in trace.Edges)
            {
                if (!coordsByService.TryGetValue(edge.UpstreamServiceId, out var from) ||
                    !coordsByService.TryGetValue(edge.DownstreamServiceId, out var to))
                {
                    continue;
                }

                var isCycle = trace.CycleServiceIds.Contains(edge.UpstreamServiceId) &&
                              trace.CycleServiceIds.Contains(edge.DownstreamServiceId);
                var p1 = CreatePoint(from.Lon, from.Lat);
                var p2 = CreatePoint(to.Lon, to.Lat);
                extentPts.Add(p1);
                extentPts.Add(p2);

                AddLineOverlay(
                    mapView,
                    p1,
                    p2,
                    isCycle ? cycleEdgeColor : baseEdgeColor,
                    Math.Clamp(2.0 + edge.Intensity * 2.8, 2.0, 5.2),
                    isCycle ? SimpleLineStyle.Dash : SimpleLineStyle.Solid);
                var upCode = svcById.TryGetValue(edge.UpstreamServiceId, out var us) ? us.Code : edge.UpstreamServiceId;
                var downCode = svcById.TryGetValue(edge.DownstreamServiceId, out var ds) ? ds.Code : edge.DownstreamServiceId;
                RegisterHitLine(
                    from.Lon, from.Lat, to.Lon, to.Lat,
                    $"Traçage : {upCode} → {downCode}",
                    $"Nature : {DependencyTraceService.FormatNatureFr(edge.Nature)}\n" +
                    $"Intensité : {edge.Intensity * 100:F0} % · Autonomie : {edge.AutonomyHours:F1} h\n" +
                    $"Cycle détecté : {(isCycle ? "Oui" : "Non")}");
                drawnEdges++;
            }

            foreach (var node in trace.Nodes)
            {
                if (!coordsByService.TryGetValue(node.ServiceId, out var coord))
                    continue;

                var pt = CreatePoint(coord.Lon, coord.Lat);
                extentPts.Add(pt);

                if (node.Depth == 0)
                {
                    AddPointOverlay(
                        mapView,
                        pt,
                        ColorFactory.Instance.CreateRGBColor(220, 38, 38),
                        16,
                        ColorFactory.Instance.CreateRGBColor(254, 240, 138),
                        3.0);
                }
                else
                {
                    var fill = node.IsCycle
                        ? ColorFactory.Instance.CreateRGBColor(192, 38, 211)
                        : isDownstream
                            ? ColorFactory.Instance.CreateRGBColor(249, 115, 22)
                            : ColorFactory.Instance.CreateRGBColor(2, 132, 199);

                    var size = Math.Max(8, 14 - node.Depth * 1.1);
                    AddPointOverlay(mapView, pt, fill, size, ColorFactory.Instance.WhiteRGB, 1.5);
                }

                RegisterHitPoint(
                    coord.Lon, coord.Lat,
                    $"{node.ServiceCode} — {node.ServiceName}",
                    $"Origine du traçage : {trace.OriginServiceCode}\n" +
                    $"Direction : {(isDownstream ? "Aval (impacts)" : "Amont (fournisseurs)")}\n" +
                    $"Profondeur : niveau {node.Depth}\n" +
                    $"Secteur : {node.SectorCode} · Wilaya : {node.WilayaCode}\n" +
                    $"Poids cumulé : {node.CumulativeWeight * 100:F0} %\n" +
                    $"Impliqué dans un cycle : {(node.IsCycle ? "Oui" : "Non")}");
            }

            // Assure la présence du point d'origine si aucun lien n'est tracé.
            if (extentPts.Count == 0 && coordsByService.TryGetValue(trace.OriginServiceId, out var originCoord))
            {
                var pt = CreatePoint(originCoord.Lon, originCoord.Lat);
                extentPts.Add(pt);
                AddPointOverlay(mapView, pt, ColorFactory.Instance.CreateRGBColor(220, 38, 38), 16,
                    ColorFactory.Instance.CreateRGBColor(254, 240, 138), 3.0);
                RegisterHitPoint(
                    originCoord.Lon, originCoord.Lat,
                    $"{trace.OriginServiceCode} (origine)",
                    "Aucun lien rattaché dans la direction sélectionnée.");
            }
        }).ConfigureAwait(false);

        await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        return drawnEdges;
    }

    public async Task<int> DrawSimulationCascadeAsync(
        IReadOnlyList<InfrastructureRecord> infrastructures,
        IReadOnlyList<ServiceSummary> services,
        SimulationRunSummary run,
        int? maxStepIndex = null)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro pour afficher la cascade.");

        var coordsByService = BuildServiceCoordinateMap(infrastructures, services);
        var visibleSteps = maxStepIndex.HasValue
            ? run.CascadingEffects.Where(c => c.StepIndex <= maxStepIndex.Value).ToList()
            : run.CascadingEffects.ToList();

        ClearOverlays();

        var extentPts = new List<MapPoint>();
        var drawnLinks = 0;

        await QueuedTask.Run(() =>
        {
            var drawnEdgeKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var step in visibleSteps)
            {
                var key = $"{step.UpstreamServiceId}->{step.DownstreamServiceId}";
                if (!drawnEdgeKeys.Add(key))
                    continue;

                if (!coordsByService.TryGetValue(step.UpstreamServiceId, out var from) ||
                    !coordsByService.TryGetValue(step.DownstreamServiceId, out var to))
                {
                    continue;
                }

                var p1 = CreatePoint(from.Lon, from.Lat);
                var p2 = CreatePoint(to.Lon, to.Lat);
                extentPts.Add(p1);
                extentPts.Add(p2);

                var color = step.BufferDepleted
                    ? ColorFactory.Instance.CreateRGBColor(220, 38, 38, 95)   // rouge critique : tampon épuisé
                    : ColorFactory.Instance.CreateRGBColor(245, 158, 11, 88); // ambre : cascade amortie

                var width = step.BufferDepleted ? 3.8 : 2.4;
                var style = step.BufferDepleted ? SimpleLineStyle.Solid : SimpleLineStyle.Dash;
                AddLineOverlay(mapView, p1, p2, color, width, style);
                RegisterHitLine(
                    from.Lon, from.Lat, to.Lon, to.Lat,
                    $"Cascade étape {step.StepIndex} : {step.UpstreamServiceCode} → {step.DownstreamServiceCode}",
                    $"Nature : {DependencyTraceService.FormatNatureFr(step.DependencyNature)}\n" +
                    $"Instant : t + {step.ElapsedMin} min · Profondeur : {step.CascadeDepth}\n" +
                    $"Performance : {step.PerformanceBefore * 100:F0} % → {step.PerformanceAfter * 100:F0} %\n" +
                    $"Tampon épuisé : {(step.BufferDepleted ? "Oui (propagation directe)" : "Non (amortie)")}\n" +
                    (string.IsNullOrWhiteSpace(step.Explanation) ? string.Empty : $"Explication : {step.Explanation}"));
                drawnLinks++;
            }

            foreach (var svc in run.AffectedServices)
            {
                if (!coordsByService.TryGetValue(svc.ServiceId, out var coord))
                    continue;

                var pt = CreatePoint(coord.Lon, coord.Lat);
                if (svc.BreachedVitalThreshold || svc.MinPerformance < 0.99)
                    extentPts.Add(pt);

                CIMColor fill;
                CIMColor outline;
                double size;
                double outlineWidth;

                if (svc.BreachedVitalThreshold)
                {
                    fill = ColorFactory.Instance.CreateRGBColor(220, 38, 38, 96);
                    outline = ColorFactory.Instance.CreateRGBColor(254, 240, 138);
                    size = 16;
                    outlineWidth = 2.6;
                }
                else if (svc.MinPerformance < 0.75)
                {
                    fill = ColorFactory.Instance.CreateRGBColor(234, 88, 12, 92);
                    outline = svc.BackupActivated || svc.AlternativeUsed
                        ? ColorFactory.Instance.CreateRGBColor(14, 165, 233)
                        : ColorFactory.Instance.WhiteRGB;
                    size = 13;
                    outlineWidth = 2.0;
                }
                else if (svc.MinPerformance < 0.99)
                {
                    fill = ColorFactory.Instance.CreateRGBColor(245, 158, 11, 88);
                    outline = svc.BackupActivated || svc.AlternativeUsed
                        ? ColorFactory.Instance.CreateRGBColor(14, 165, 233)
                        : ColorFactory.Instance.WhiteRGB;
                    size = 11;
                    outlineWidth = 1.6;
                }
                else
                {
                    fill = ColorFactory.Instance.CreateRGBColor(22, 163, 74, 78);
                    outline = ColorFactory.Instance.WhiteRGB;
                    size = 8;
                    outlineWidth = 1.0;
                }

                AddPointOverlay(mapView, pt, fill, size, outline, outlineWidth);
                RegisterHitPoint(
                    coord.Lon, coord.Lat,
                    $"{svc.ServiceCode} — {svc.ServiceName}",
                    $"Secteur : {svc.SectorCode} · Wilaya : {svc.WilayaCode}\n" +
                    $"Performance minimale : {svc.MinPerformancePercent:F0} % (seuil vital : {svc.VitalThresholdPercent:F0} %)\n" +
                    $"Seuil vital franchi : {(svc.BreachedVitalThreshold ? "OUI (ALERTE)" : "Non")}\n" +
                    $"Durée sous seuil vital : {svc.TimeBelowVitalMin} min\n" +
                    $"Population desservie : {svc.ServedPopulation:N0}\n" +
                    $"Atténuation : {svc.MitigationLabel}\n" +
                    $"Certitude : {svc.ImpactCertainty}");
            }
        }).ConfigureAwait(false);

        if (maxStepIndex is null)
        {
            await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        }

        return drawnLinks;
    }

    public async Task ZoomToServiceAsync(
        string serviceId,
        IReadOnlyList<InfrastructureRecord> infrastructures,
        IReadOnlyList<ServiceSummary> services)
    {
        var mapView = MapView.Active;
        if (mapView is null)
            return;

        var coords = BuildServiceCoordinateMap(infrastructures, services);
        if (!coords.TryGetValue(serviceId, out var c))
            return;

        await QueuedTask.Run(() =>
        {
            var env = EnvelopeBuilderEx.CreateEnvelope(
                c.Lon - 0.04, c.Lat - 0.03, c.Lon + 0.04, c.Lat + 0.03, SpatialReferences.WGS84);
            mapView.ZoomTo(env, TimeSpan.FromMilliseconds(350));
        }).ConfigureAwait(false);
    }

    public async Task ZoomToInfrastructureAsync(InfrastructureRecord infra)
    {
        var mapView = MapView.Active;
        if (mapView is null || !infra.HasCoordinates)
            return;

        await QueuedTask.Run(() =>
        {
            var env = EnvelopeBuilderEx.CreateEnvelope(
                infra.Lon - 0.03, infra.Lat - 0.02, infra.Lon + 0.03, infra.Lat + 0.02, SpatialReferences.WGS84);
            mapView.ZoomTo(env, TimeSpan.FromMilliseconds(350));
        }).ConfigureAwait(false);
    }

    private void AddLineOverlay(
        MapView mapView,
        MapPoint p1,
        MapPoint p2,
        CIMColor color,
        double width,
        SimpleLineStyle style)
    {
        var line = PolylineBuilderEx.CreatePolyline(new[] { p1, p2 }, SpatialReferences.WGS84);
        var symbol = SymbolFactory.Instance.ConstructLineSymbol(color, width, style);
        var graphic = new CIMLineGraphic
        {
            Line = line,
            Symbol = symbol.MakeSymbolReference()
        };

        var handle = mapView.AddOverlay(graphic, referenceScale: -1);
        lock (_sync)
        {
            _activeOverlays.Add(handle);
        }
    }

    private void AddPointOverlay(
        MapView mapView,
        MapPoint point,
        CIMColor fillColor,
        double size,
        CIMColor outlineColor,
        double outlineWidth)
    {
        var stroke = SymbolFactory.Instance.ConstructStroke(outlineColor, outlineWidth, SimpleLineStyle.Solid);
        var fill = SymbolFactory.Instance.ConstructSolidFill(fillColor);
        var symbol = SymbolFactory.Instance.ConstructPointSymbol(fillColor, size, SimpleMarkerStyle.Circle);
        if (symbol.SymbolLayers is { Length: > 0 } && symbol.SymbolLayers[0] is CIMVectorMarker vm)
        {
            vm.Size = size;
            if (vm.MarkerGraphics is { Length: > 0 } && vm.MarkerGraphics[0].Symbol is CIMPolygonSymbol poly)
            {
                poly.SymbolLayers = [stroke, fill];
            }
        }

        var graphic = new CIMPointGraphic
        {
            Location = point,
            Symbol = symbol.MakeSymbolReference()
        };

        var handle = mapView.AddOverlay(graphic, referenceScale: -1);
        lock (_sync)
        {
            _activeOverlays.Add(handle);
        }
    }

    private static async Task ZoomToPointsAsync(MapView mapView, IReadOnlyList<MapPoint> points)
    {
        if (points.Count == 0)
            return;

        await QueuedTask.Run(() =>
        {
            var minX = points.Min(p => p.X);
            var maxX = points.Max(p => p.X);
            var minY = points.Min(p => p.Y);
            var maxY = points.Max(p => p.Y);

            var padX = Math.Max(0.05, (maxX - minX) * 0.2);
            var padY = Math.Max(0.04, (maxY - minY) * 0.2);
            var env = EnvelopeBuilderEx.CreateEnvelope(
                minX - padX, minY - padY, maxX + padX, maxY + padY, SpatialReferences.WGS84);
            mapView.ZoomTo(env, TimeSpan.FromMilliseconds(400));
        }).ConfigureAwait(false);
    }

    private static Dictionary<string, (double Lon, double Lat)> BuildServiceCoordinateMap(
        IReadOnlyList<InfrastructureRecord> infrastructures,
        IReadOnlyList<ServiceSummary> services)
    {
        var infraById = infrastructures
            .Where(i => i.HasCoordinates)
            .ToDictionary(i => i.Id, i => (i.Lon, i.Lat), StringComparer.OrdinalIgnoreCase);

        var map = new Dictionary<string, (double Lon, double Lat)>(StringComparer.OrdinalIgnoreCase);
        foreach (var svc in services)
        {
            if (infraById.TryGetValue(svc.InfrastructureId, out var coord))
            {
                map[svc.Id] = coord;
            }
        }
        return map;
    }

    private static MapPoint CreatePoint(double lon, double lat) =>
        MapPointBuilderEx.CreateMapPoint(lon, lat, SpatialReferences.WGS84);

    private static CIMColor GetNatureColor(string? nature, double alpha) => nature switch
    {
        "PHYSICAL" => ColorFactory.Instance.CreateRGBColor(37, 99, 235, alpha),
        "DIGITAL_CYBER" => ColorFactory.Instance.CreateRGBColor(147, 51, 234, alpha),
        "GEOGRAPHIC" => ColorFactory.Instance.CreateRGBColor(217, 119, 6, alpha),
        "FUNCTIONAL_ORG" => ColorFactory.Instance.CreateRGBColor(13, 148, 136, alpha),
        _ => ColorFactory.Instance.CreateRGBColor(100, 116, 139, alpha)
    };

    private static CIMColor GetSectorColor(string? sectorCode) => sectorCode switch
    {
        "ENE" => ColorFactory.Instance.CreateRGBColor(245, 158, 11),
        "HYD" => ColorFactory.Instance.CreateRGBColor(234, 88, 12),
        "EAU" => ColorFactory.Instance.CreateRGBColor(2, 132, 199),
        "SAN" => ColorFactory.Instance.CreateRGBColor(220, 38, 38),
        "TRA" => ColorFactory.Instance.CreateRGBColor(71, 85, 105),
        "TEL" => ColorFactory.Instance.CreateRGBColor(124, 58, 237),
        "IND" => ColorFactory.Instance.CreateRGBColor(100, 116, 139),
        "AGR" => ColorFactory.Instance.CreateRGBColor(22, 163, 74),
        "ADM" => ColorFactory.Instance.CreateRGBColor(29, 78, 216),
        "PRC" => ColorFactory.Instance.CreateRGBColor(225, 29, 72),
        "LOG" => ColorFactory.Instance.CreateRGBColor(13, 148, 136),
        "FIN" => ColorFactory.Instance.CreateRGBColor(67, 56, 202),
        _ => ColorFactory.Instance.CreateRGBColor(59, 130, 246)
    };

    public void Dispose()
    {
        ClearOverlays();
    }
}
