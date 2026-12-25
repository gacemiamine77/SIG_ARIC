using System.Text.Json;
using ArcGIS.Core.CIM;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.Standalone.Models;

namespace SigAric.Standalone.Services;

/// <summary>
/// Projette sur la carte active ArcGIS Pro :
/// - limites administratives (polygones PostGIS),
/// - toutes les infrastructures (couleurs sectorielles),
/// - toutes les dépendances avec flèches directionnelles amont → aval,
/// - tracés amont/aval et cascades de simulation (avec slider temporel).
/// </summary>
public sealed class StandaloneMapService : IDisposable
{
    private sealed record HitPoint(double Lon, double Lat, string InfraId, string Code, string Title, string Details);
    private sealed record HitLine(double Lon1, double Lat1, double Lon2, double Lat2, string Title, string Details);

    private readonly List<IDisposable> _overlays = new();
    private readonly List<HitPoint> _hitPoints = new();
    private readonly List<HitLine> _hitLines = new();
    private readonly object _sync = new();

    public void ClearOverlays()
    {
        lock (_sync)
        {
            foreach (var h in _overlays)
            {
                try { h.Dispose(); } catch { }
            }
            _overlays.Clear();
            _hitPoints.Clear();
            _hitLines.Clear();
        }
    }

    public (string Title, string Details)? IdentifyAt(double lon, double lat, double toleranceDeg)
    {
        List<HitPoint> pts;
        List<HitLine> lines;
        lock (_sync) { pts = [.. _hitPoints]; lines = [.. _hitLines]; }

        HitPoint? bestPt = null;
        var bestD = toleranceDeg;
        foreach (var p in pts)
        {
            var d = Math.Sqrt(Math.Pow(p.Lon - lon, 2) + Math.Pow(p.Lat - lat, 2));
            if (d <= bestD) { bestD = d; bestPt = p; }
        }
        if (bestPt is not null) return (bestPt.Title, bestPt.Details);

        HitLine? bestLn = null;
        bestD = toleranceDeg;
        foreach (var l in lines)
        {
            var d = DistToSegment(lon, lat, l.Lon1, l.Lat1, l.Lon2, l.Lat2);
            if (d <= bestD) { bestD = d; bestLn = l; }
        }
        return bestLn is not null ? (bestLn.Title, bestLn.Details) : null;
    }

    public InfrastructureRecord? FindInfrastructureNear(IReadOnlyList<InfrastructureRecord> infras, double lon, double lat, double toleranceDeg)
    {
        InfrastructureRecord? best = null;
        var bestD = toleranceDeg;
        foreach (var inf in infras.Where(i => i.HasCoordinates))
        {
            var d = Math.Sqrt(Math.Pow(inf.Lon - lon, 2) + Math.Pow(inf.Lat - lat, 2));
            if (d <= bestD) { bestD = d; best = inf; }
        }
        return best;
    }

    public async Task<(int Boundaries, int Nodes, int Edges)> DrawFullNetworkAsync(
        DatabaseSnapshot snap,
        bool includeBoundaries = true,
        string? natureFilter = null)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro avant de dessiner le réseau.");

        ClearOverlays();
        var extentPts = new List<MapPoint>();
        var bCount = 0;
        var eCount = 0;
        var coordsBySvc = BuildCoordsByService(snap);
        var svcById = snap.Services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);

        var edges = string.IsNullOrWhiteSpace(natureFilter) || natureFilter.Equals("ALL", StringComparison.OrdinalIgnoreCase)
            ? snap.Dependencies
            : snap.Dependencies.Where(d => d.Nature.Equals(natureFilter, StringComparison.OrdinalIgnoreCase)).ToList();

        await QueuedTask.Run(() =>
        {
            if (includeBoundaries)
            {
                foreach (var w in snap.Wilayas.Where(x => !string.IsNullOrWhiteSpace(x.BoundaryGeoJson)))
                    if (AddBoundaryGeoJsonOverlay(mapView, w.BoundaryGeoJson!, ColorFactory.Instance.CreateRGBColor(14, 116, 144, 65), 1.6))
                        bCount++;
                foreach (var c in snap.Communes.Where(x => !string.IsNullOrWhiteSpace(x.BoundaryGeoJson)))
                    if (AddBoundaryGeoJsonOverlay(mapView, c.BoundaryGeoJson!, ColorFactory.Instance.CreateRGBColor(100, 116, 139, 45), 0.7))
                        bCount++;
            }

            foreach (var dep in edges)
            {
                if (!coordsBySvc.TryGetValue(dep.UpstreamServiceId, out var from) ||
                    !coordsBySvc.TryGetValue(dep.DownstreamServiceId, out var to))
                    continue;

                var p1 = CreatePt(from.Lon, from.Lat);
                var p2 = CreatePt(to.Lon, to.Lat);
                extentPts.Add(p1);
                extentPts.Add(p2);

                var color = GetNatureColor(dep.Nature, 92);
                var width = Math.Clamp(1.4 + dep.Intensity * 2.6, 1.4, 4.8);
                var style = dep.ValidationStatus.Equals("VALIDATED", StringComparison.OrdinalIgnoreCase)
                    ? SimpleLineStyle.Solid : SimpleLineStyle.Dash;

                AddLineWithArrowOverlay(mapView, from.Lon, from.Lat, to.Lon, to.Lat, color, width, style);
                var up = svcById.TryGetValue(dep.UpstreamServiceId, out var us) ? us.InfrastructureCode : dep.UpstreamCode;
                var dn = svcById.TryGetValue(dep.DownstreamServiceId, out var ds) ? ds.InfrastructureCode : dep.DownstreamCode;
                lock (_sync)
                {
                    _hitLines.Add(new HitLine(from.Lon, from.Lat, to.Lon, to.Lat,
                        $"Dépendance : {up} → {dn}",
                        $"Nature : {dep.Nature} ({dep.TypeNameFr})\nIntensité : {dep.Intensity * 100:F0} % · Seuil : {dep.Threshold * 100:F0} %\nAutonomie : {dep.AutonomyHours:F1} h · Délai : {dep.TemporalLagMin} min\nTransfert : {dep.TransferFunction}\nStatut : {dep.ValidationStatus}\n{dep.Rationale}"));
                }
                eCount++;
            }

            foreach (var inf in snap.Infrastructures.Where(i => i.HasCoordinates))
            {
                var pt = CreatePt(inf.Lon, inf.Lat);
                extentPts.Add(pt);
                AddPointOverlay(mapView, pt, GetSectorColor(inf.SectorCode), 10.5, ColorFactory.Instance.WhiteRGB, 1.4);
                lock (_sync)
                {
                    _hitPoints.Add(new HitPoint(inf.Lon, inf.Lat, inf.Id, inf.Code,
                        $"{inf.Code} — {inf.Name}",
                        $"Secteur : {inf.SectorCode} · Wilaya : {inf.WilayaCode} ({inf.CommuneName})\nÉtat : {inf.CurrentState} · Perf. : {inf.PerformanceRatio * 100:F0} %\nAutonomie secours : {inf.AutonomyHours:F1} h\nClassification : {inf.Classification}\nValidation : {inf.ValidationStatus}\nCoord. : {inf.Lat:F5}, {inf.Lon:F5}"));
                }
            }
        }).ConfigureAwait(false);

        await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        return (bCount, snap.Infrastructures.Count(i => i.HasCoordinates), eCount);
    }

    public async Task<int> DrawTraceAsync(DatabaseSnapshot snap, TraceResult trace)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro.");
        ClearOverlays();
        var coordsBySvc = BuildCoordsByService(snap);
        var extentPts = new List<MapPoint>();
        var isDown = trace.Direction == TraceDirection.Downstream;

        await QueuedTask.Run(() =>
        {
            var edgeCol = isDown
                ? ColorFactory.Instance.CreateRGBColor(234, 88, 12, 95)
                : ColorFactory.Instance.CreateRGBColor(14, 165, 233, 95);
            var cycleCol = ColorFactory.Instance.CreateRGBColor(192, 38, 211, 95);

            foreach (var edge in trace.Edges)
            {
                if (!coordsBySvc.TryGetValue(edge.UpstreamServiceId, out var from) ||
                    !coordsBySvc.TryGetValue(edge.DownstreamServiceId, out var to)) continue;
                var isCycle = trace.CycleServiceIds.Contains(edge.UpstreamServiceId) &&
                              trace.CycleServiceIds.Contains(edge.DownstreamServiceId);
                AddLineWithArrowOverlay(mapView, from.Lon, from.Lat, to.Lon, to.Lat,
                    isCycle ? cycleCol : edgeCol, 3.0, isCycle ? SimpleLineStyle.Dash : SimpleLineStyle.Solid);
                extentPts.Add(CreatePt(from.Lon, from.Lat));
                extentPts.Add(CreatePt(to.Lon, to.Lat));
            }

            foreach (var node in trace.Nodes)
            {
                if (!coordsBySvc.TryGetValue(node.ServiceId, out var c)) continue;
                var pt = CreatePt(c.Lon, c.Lat);
                extentPts.Add(pt);
                var fill = node.Depth == 0
                    ? ColorFactory.Instance.CreateRGBColor(220, 38, 38)
                    : node.IsCycle
                        ? ColorFactory.Instance.CreateRGBColor(192, 38, 211)
                        : isDown
                            ? ColorFactory.Instance.CreateRGBColor(249, 115, 22)
                            : ColorFactory.Instance.CreateRGBColor(2, 132, 199);
                AddPointOverlay(mapView, pt, fill, node.Depth == 0 ? 16 : Math.Max(9, 14 - node.Depth), ColorFactory.Instance.WhiteRGB, 1.8);
            }
        }).ConfigureAwait(false);

        await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        return trace.Edges.Count;
    }

    public async Task<int> DrawSimulationCascadeAsync(DatabaseSnapshot snap, SimulationRunOutput run, int? maxStepIndex = null)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro.");
        ClearOverlays();
        var coordsBySvc = BuildCoordsByService(snap);
        var extentPts = new List<MapPoint>();
        var steps = maxStepIndex.HasValue
            ? run.CascadingEffects.Where(c => c.StepIndex <= maxStepIndex.Value).ToList()
            : run.CascadingEffects;
        var drawn = 0;

        await QueuedTask.Run(() =>
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var st in steps)
            {
                if (!seen.Add($"{st.UpstreamServiceId}->{st.DownstreamServiceId}")) continue;
                if (!coordsBySvc.TryGetValue(st.UpstreamServiceId, out var from) ||
                    !coordsBySvc.TryGetValue(st.DownstreamServiceId, out var to)) continue;
                var col = st.BufferDepleted
                    ? ColorFactory.Instance.CreateRGBColor(220, 38, 38, 95)
                    : ColorFactory.Instance.CreateRGBColor(245, 158, 11, 90);
                AddLineWithArrowOverlay(mapView, from.Lon, from.Lat, to.Lon, to.Lat, col,
                    st.BufferDepleted ? 3.8 : 2.5, st.BufferDepleted ? SimpleLineStyle.Solid : SimpleLineStyle.Dash);
                extentPts.Add(CreatePt(from.Lon, from.Lat));
                extentPts.Add(CreatePt(to.Lon, to.Lat));
                drawn++;
            }

            foreach (var svc in run.AffectedServices)
            {
                if (!coordsBySvc.TryGetValue(svc.ServiceId, out var c)) continue;
                var pt = CreatePt(c.Lon, c.Lat);
                if (svc.BreachedVitalThreshold || svc.MinPerformance < 0.99) extentPts.Add(pt);
                var fill = svc.BreachedVitalThreshold
                    ? ColorFactory.Instance.CreateRGBColor(220, 38, 38)
                    : svc.MinPerformance < 0.75
                        ? ColorFactory.Instance.CreateRGBColor(234, 88, 12)
                        : svc.MinPerformance < 0.99
                            ? ColorFactory.Instance.CreateRGBColor(245, 158, 11)
                            : ColorFactory.Instance.CreateRGBColor(22, 163, 74);
                var outline = svc.BreachedVitalThreshold
                    ? ColorFactory.Instance.CreateRGBColor(254, 240, 138)
                    : ColorFactory.Instance.WhiteRGB;
                AddPointOverlay(mapView, pt, fill, svc.BreachedVitalThreshold ? 16 : 11, outline, svc.BreachedVitalThreshold ? 2.5 : 1.3);
            }
        }).ConfigureAwait(false);

        if (!maxStepIndex.HasValue)
            await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        return drawn;
    }

    public async Task HighlightSelectionPointAsync(double lon, double lat)
    {
        var mapView = MapView.Active;
        if (mapView is null) return;
        await QueuedTask.Run(() =>
        {
            AddPointOverlay(mapView, CreatePt(lon, lat),
                ColorFactory.Instance.CreateRGBColor(250, 204, 21), 16,
                ColorFactory.Instance.CreateRGBColor(15, 23, 42), 2.2);
        }).ConfigureAwait(false);
    }

    private void AddLineWithArrowOverlay(MapView mapView, double x1, double y1, double x2, double y2, CIMColor color, double width, SimpleLineStyle style)
    {
        var p1 = CreatePt(x1, y1);
        var p2 = CreatePt(x2, y2);
        var line = PolylineBuilderEx.CreatePolyline(new[] { p1, p2 }, SpatialReferences.WGS84);
        var sym = SymbolFactory.Instance.ConstructLineSymbol(color, width, style);
        Track(mapView.AddOverlay(new CIMLineGraphic { Line = line, Symbol = sym.MakeSymbolReference() }, referenceScale: -1));

        // Petite flèche directionnelle à 68 % du trajet amont → aval
        var dx = x2 - x1;
        var dy = y2 - y1;
        var len = Math.Sqrt(dx * dx + dy * dy);
        if (len > 0.0005)
        {
            var ux = dx / len;
            var uy = dy / len;
            var arrowLen = Math.Min(0.018, Math.Max(0.004, len * 0.14));
            var arrowW = arrowLen * 0.48;
            var tipX = x1 + dx * 0.68;
            var tipY = y1 + dy * 0.68;
            var left = CreatePt(tipX - ux * arrowLen - uy * arrowW, tipY - uy * arrowLen + ux * arrowW);
            var tip = CreatePt(tipX, tipY);
            var right = CreatePt(tipX - ux * arrowLen + uy * arrowW, tipY - uy * arrowLen - ux * arrowW);
            var head = PolylineBuilderEx.CreatePolyline(new[] { left, tip, right }, SpatialReferences.WGS84);
            var headSym = SymbolFactory.Instance.ConstructLineSymbol(color, Math.Max(1.6, width * 0.9), SimpleLineStyle.Solid);
            Track(mapView.AddOverlay(new CIMLineGraphic { Line = head, Symbol = headSym.MakeSymbolReference() }, referenceScale: -1));
        }
    }

    private void AddPointOverlay(MapView mapView, MapPoint pt, CIMColor fill, double size, CIMColor outline, double outlineWidth)
    {
        var stroke = SymbolFactory.Instance.ConstructStroke(outline, outlineWidth, SimpleLineStyle.Solid);
        var solidFill = SymbolFactory.Instance.ConstructSolidFill(fill);
        var sym = SymbolFactory.Instance.ConstructPointSymbol(fill, size, SimpleMarkerStyle.Circle);
        if (sym.SymbolLayers is { Length: > 0 } && sym.SymbolLayers[0] is CIMVectorMarker vm &&
            vm.MarkerGraphics is { Length: > 0 } && vm.MarkerGraphics[0].Symbol is CIMPolygonSymbol poly)
        {
            vm.Size = size;
            poly.SymbolLayers = [stroke, solidFill];
        }
        Track(mapView.AddOverlay(new CIMPointGraphic { Location = pt, Symbol = sym.MakeSymbolReference() }, referenceScale: -1));
    }

    private bool AddBoundaryGeoJsonOverlay(MapView mapView, string geoJson, CIMColor strokeColor, double width)
    {
        try
        {
            using var doc = JsonDocument.Parse(geoJson);
            var type = doc.RootElement.GetProperty("type").GetString();
            var coords = doc.RootElement.GetProperty("coordinates");
            var rings = new List<List<MapPoint>>();

            if (type == "Polygon")
            {
                if (coords.GetArrayLength() > 0) rings.Add(ReadRing(coords[0]));
            }
            else if (type == "MultiPolygon")
            {
                foreach (var poly in coords.EnumerateArray())
                    if (poly.GetArrayLength() > 0) rings.Add(ReadRing(poly[0]));
            }

            var sym = SymbolFactory.Instance.ConstructLineSymbol(strokeColor, width, SimpleLineStyle.Solid);
            foreach (var ring in rings.Where(r => r.Count >= 3))
            {
                var line = PolylineBuilderEx.CreatePolyline(ring, SpatialReferences.WGS84);
                Track(mapView.AddOverlay(new CIMLineGraphic { Line = line, Symbol = sym.MakeSymbolReference() }, referenceScale: -1));
            }
            return rings.Count > 0;
        }
        catch
        {
            return false;
        }
    }

    private static List<MapPoint> ReadRing(JsonElement ringEl)
    {
        var pts = new List<MapPoint>();
        foreach (var p in ringEl.EnumerateArray())
            if (p.GetArrayLength() >= 2)
                pts.Add(CreatePt(p[0].GetDouble(), p[1].GetDouble()));
        return pts;
    }

    private void Track(IDisposable handle)
    {
        lock (_sync) _overlays.Add(handle);
    }

    private static async Task ZoomToPointsAsync(MapView mapView, IReadOnlyList<MapPoint> pts)
    {
        if (pts.Count == 0) return;
        await QueuedTask.Run(() =>
        {
            var env = EnvelopeBuilderEx.CreateEnvelope(
                pts.Min(p => p.X) - Math.Max(0.05, (pts.Max(p => p.X) - pts.Min(p => p.X)) * 0.18),
                pts.Min(p => p.Y) - Math.Max(0.04, (pts.Max(p => p.Y) - pts.Min(p => p.Y)) * 0.18),
                pts.Max(p => p.X) + Math.Max(0.05, (pts.Max(p => p.X) - pts.Min(p => p.X)) * 0.18),
                pts.Max(p => p.Y) + Math.Max(0.04, (pts.Max(p => p.Y) - pts.Min(p => p.Y)) * 0.18),
                SpatialReferences.WGS84);
            mapView.ZoomTo(env, TimeSpan.FromMilliseconds(400));
        }).ConfigureAwait(false);
    }

    private static Dictionary<string, (double Lon, double Lat)> BuildCoordsByService(DatabaseSnapshot snap)
    {
        var infraById = snap.Infrastructures.Where(i => i.HasCoordinates).ToDictionary(i => i.Id, i => (i.Lon, i.Lat), StringComparer.OrdinalIgnoreCase);
        var map = new Dictionary<string, (double Lon, double Lat)>(StringComparer.OrdinalIgnoreCase);
        foreach (var s in snap.Services)
            if (infraById.TryGetValue(s.InfrastructureId, out var c)) map[s.Id] = c;
        return map;
    }

    private static double DistToSegment(double px, double py, double x1, double y1, double x2, double y2)
    {
        var dx = x2 - x1; var dy = y2 - y1; var lenSq = dx * dx + dy * dy;
        if (lenSq <= 1e-12) return Math.Sqrt(Math.Pow(px - x1, 2) + Math.Pow(py - y1, 2));
        var t = Math.Clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
        return Math.Sqrt(Math.Pow(px - (x1 + t * dx), 2) + Math.Pow(py - (y1 + t * dy), 2));
    }

    private static MapPoint CreatePt(double lon, double lat) => MapPointBuilderEx.CreateMapPoint(lon, lat, SpatialReferences.WGS84);

    public static CIMColor GetNatureColor(string nature, double alpha) => nature switch
    {
        "PHYSICAL" => ColorFactory.Instance.CreateRGBColor(37, 99, 235, alpha),
        "DIGITAL_CYBER" => ColorFactory.Instance.CreateRGBColor(147, 51, 234, alpha),
        "GEOGRAPHIC" => ColorFactory.Instance.CreateRGBColor(217, 119, 6, alpha),
        "FUNCTIONAL_ORG" => ColorFactory.Instance.CreateRGBColor(13, 148, 136, alpha),
        _ => ColorFactory.Instance.CreateRGBColor(100, 116, 139, alpha),
    };

    public static CIMColor GetSectorColor(string code) => code switch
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
        _ => ColorFactory.Instance.CreateRGBColor(59, 130, 246),
    };

    public void Dispose() => ClearOverlays();
}
