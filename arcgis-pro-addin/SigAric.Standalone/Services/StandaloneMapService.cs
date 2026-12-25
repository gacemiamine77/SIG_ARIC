using System.IO;
using System.Text.Json;
using ArcGIS.Core.CIM;
using ArcGIS.Core.Data;
using ArcGIS.Core.Data.DDL;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.Standalone.Models;
using FieldDescription = ArcGIS.Core.Data.DDL.FieldDescription;

namespace SigAric.Standalone.Services;

/// <summary>
/// Charge de véritables couches SIG dans la Table des matières ArcGIS Pro
/// (groupe « SIG-ARIC Direct », géodatabase fichier locale) avec symbologie complète :
/// - Wilayas & Communes (polygones PostGIS),
/// - Dépendances / liens (polylignes par nature avec flèches directionnelles amont → aval),
/// - Infrastructures / référentiel (points par secteur avec étiquettes).
/// Conserve les superpositions graphiques rapides pour l’animation de la cascade de simulation.
/// </summary>
public sealed class StandaloneMapService : IDisposable
{
    public const string GroupLayerName = "SIG-ARIC Direct";

    private sealed record HitPoint(double Lon, double Lat, string InfraId, string Code, string Title, string Details);
    private sealed record HitLine(double Lon1, double Lat1, double Lon2, double Lat2, string Title, string Details);

    private readonly List<IDisposable> _overlays = new();
    private readonly List<HitPoint> _hitPoints = new();
    private readonly List<HitLine> _hitLines = new();
    private readonly object _sync = new();

    public bool HasActiveMap => MapView.Active is not null;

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
            ?? throw new InvalidOperationException("Ouvrez une carte active dans ArcGIS Pro avant de charger les couches.");

        ClearOverlays();

        var extentPts = new List<MapPoint>();
        var bCount = 0;
        var nCount = 0;
        var eCount = 0;
        var coordsBySvc = BuildCoordsByService(snap);
        var svcById = snap.Services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);

        var edges = string.IsNullOrWhiteSpace(natureFilter) || natureFilter.Equals("ALL", StringComparison.OrdinalIgnoreCase)
            ? snap.Dependencies
            : snap.Dependencies.Where(d => d.Nature.Equals(natureFilter, StringComparison.OrdinalIgnoreCase)).ToList();

        var baseDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SigAricDirect");
        Directory.CreateDirectory(baseDir);
        CleanupOldGdbs(baseDir);
        var gdbPath = Path.Combine(baseDir, $"SigAric_{DateTime.Now:yyyyMMdd_HHmmss_fff}.gdb");

        await QueuedTask.Run(() =>
        {
            var map = mapView.Map;
            if (map is null) return;

            // Retirer l’ancien groupe SIG-ARIC Direct pour éviter les doublons
            var existingGroups = map.Layers
                .OfType<GroupLayer>()
                .Where(g => string.Equals(g.Name, GroupLayerName, StringComparison.OrdinalIgnoreCase))
                .ToList();
            foreach (var g in existingGroups)
                map.RemoveLayer(g);

            // Créer une géodatabase fichier locale fraîche
            var connPath = new FileGeodatabaseConnectionPath(new Uri(gdbPath));
            using (var gdb = SchemaBuilder.CreateGeodatabase(connPath))
            {
                var sb = new SchemaBuilder(gdb);

                // 1. Schéma Wilayas
                sb.Create(new FeatureClassDescription(
                    "Wilayas_Limites",
                    [
                        FieldDescription.CreateObjectIDField(),
                        FieldDescription.CreateStringField("CODE", 16),
                        FieldDescription.CreateStringField("NAME_FR", 140),
                        FieldDescription.CreateStringField("NAME_AR", 140),
                        FieldDescription.CreateStringField("REGION", 32),
                        new FieldDescription("POP_EST", FieldType.Integer),
                    ],
                    new ShapeDescription(GeometryType.Polygon, SpatialReferences.WGS84)));

                // 2. Schéma Communes
                sb.Create(new FeatureClassDescription(
                    "Communes_Limites",
                    [
                        FieldDescription.CreateObjectIDField(),
                        FieldDescription.CreateStringField("CODE", 20),
                        FieldDescription.CreateStringField("WILAYA_CODE", 16),
                        FieldDescription.CreateStringField("NAME_FR", 140),
                        FieldDescription.CreateStringField("NAME_AR", 140),
                        new FieldDescription("POP_EST", FieldType.Integer),
                    ],
                    new ShapeDescription(GeometryType.Polygon, SpatialReferences.WGS84)));

                // 3. Schéma Dépendances (liens amont -> aval)
                sb.Create(new FeatureClassDescription(
                    "Dependances_Liens",
                    [
                        FieldDescription.CreateObjectIDField(),
                        FieldDescription.CreateStringField("FLOW_LABEL", 160),
                        FieldDescription.CreateStringField("UP_CODE", 64),
                        FieldDescription.CreateStringField("DOWN_CODE", 64),
                        FieldDescription.CreateStringField("NATURE", 32),
                        FieldDescription.CreateStringField("TYPE_NAME", 140),
                        new FieldDescription("INTENSITY", FieldType.Double),
                        new FieldDescription("THRESHOLD", FieldType.Double),
                        new FieldDescription("AUTONOMY_H", FieldType.Double),
                        new FieldDescription("LAG_MIN", FieldType.Integer),
                        FieldDescription.CreateStringField("TRANSFER_FN", 32),
                        FieldDescription.CreateStringField("STATUS", 32),
                        FieldDescription.CreateStringField("RATIONALE", 255),
                    ],
                    new ShapeDescription(GeometryType.Polyline, SpatialReferences.WGS84)));

                // 4. Schéma Infrastructures (référentiel)
                sb.Create(new FeatureClassDescription(
                    "Infrastructures_Refs",
                    [
                        FieldDescription.CreateObjectIDField(),
                        FieldDescription.CreateStringField("CODE", 64),
                        FieldDescription.CreateStringField("NAME", 200),
                        FieldDescription.CreateStringField("SECTOR_CODE", 16),
                        FieldDescription.CreateStringField("WILAYA_CODE", 16),
                        FieldDescription.CreateStringField("COMMUNE", 140),
                        FieldDescription.CreateStringField("OWNER", 140),
                        FieldDescription.CreateStringField("CATEGORY", 140),
                        FieldDescription.CreateStringField("ASSET_TYPE", 140),
                        FieldDescription.CreateStringField("STATE", 32),
                        new FieldDescription("PERF_RATIO", FieldType.Double),
                        new FieldDescription("AUTONOMY_H", FieldType.Double),
                        FieldDescription.CreateStringField("CLASSIF", 32),
                        FieldDescription.CreateStringField("VALIDATION", 32),
                        new FieldDescription("LON", FieldType.Double),
                        new FieldDescription("LAT", FieldType.Double),
                    ],
                    new ShapeDescription(GeometryType.Point, SpatialReferences.WGS84)));

                if (!sb.Build())
                {
                    var errs = string.Join(" ; ", sb.ErrorMessages);
                    throw new InvalidOperationException($"Échec création géodatabase locale : {errs}");
                }

                // Remplir toutes les classes d'entités dans une transaction ApplyEdits
                gdb.ApplyEdits(() =>
                {
                    // Remplir Wilayas & Communes
                    if (includeBoundaries)
                    {
                        using (var fcW = gdb.OpenDataset<FeatureClass>("Wilayas_Limites"))
                        using (var insW = fcW.CreateInsertCursor())
                        using (var bufW = fcW.CreateRowBuffer())
                        {
                            var shapeW = fcW.GetDefinition().GetShapeField();
                            foreach (var w in snap.Wilayas.Where(x => !string.IsNullOrWhiteSpace(x.BoundaryGeoJson)))
                            {
                                var poly = ParseBoundaryPolygon(w.BoundaryGeoJson!);
                                if (poly is null) continue;
                                bufW[shapeW] = poly;
                                bufW["CODE"] = Trunc(w.Code, 16);
                                bufW["NAME_FR"] = Trunc(w.NameFr, 140);
                                bufW["NAME_AR"] = Trunc(w.NameAr ?? "", 140);
                                bufW["REGION"] = Trunc(w.RegionCode, 32);
                                bufW["POP_EST"] = w.PopulationEst;
                                insW.Insert(bufW);
                                bCount++;
                            }
                            insW.Flush();
                        }

                        using (var fcC = gdb.OpenDataset<FeatureClass>("Communes_Limites"))
                        using (var insC = fcC.CreateInsertCursor())
                        using (var bufC = fcC.CreateRowBuffer())
                        {
                            var shapeC = fcC.GetDefinition().GetShapeField();
                            foreach (var c in snap.Communes.Where(x => !string.IsNullOrWhiteSpace(x.BoundaryGeoJson)))
                            {
                                var poly = ParseBoundaryPolygon(c.BoundaryGeoJson!);
                                if (poly is null) continue;
                                bufC[shapeC] = poly;
                                bufC["CODE"] = Trunc(c.Code, 20);
                                bufC["WILAYA_CODE"] = Trunc(c.WilayaCode, 16);
                                bufC["NAME_FR"] = Trunc(c.NameFr, 140);
                                bufC["NAME_AR"] = Trunc(c.NameAr ?? "", 140);
                                bufC["POP_EST"] = c.PopulationEst;
                                insC.Insert(bufC);
                                bCount++;
                            }
                            insC.Flush();
                        }
                    }

                    // Remplir Dépendances
                    using (var fcD = gdb.OpenDataset<FeatureClass>("Dependances_Liens"))
                    using (var insD = fcD.CreateInsertCursor())
                    using (var bufD = fcD.CreateRowBuffer())
                    {
                        var shapeD = fcD.GetDefinition().GetShapeField();
                        foreach (var dep in edges)
                        {
                            if (!coordsBySvc.TryGetValue(dep.UpstreamServiceId, out var from) ||
                                !coordsBySvc.TryGetValue(dep.DownstreamServiceId, out var to))
                                continue;

                            var p1 = CreatePt(from.Lon, from.Lat);
                            var p2 = CreatePt(to.Lon, to.Lat);
                            extentPts.Add(p1);
                            extentPts.Add(p2);

                            var up = svcById.TryGetValue(dep.UpstreamServiceId, out var us) ? us.InfrastructureCode : dep.UpstreamCode;
                            var dn = svcById.TryGetValue(dep.DownstreamServiceId, out var ds) ? ds.InfrastructureCode : dep.DownstreamCode;
                            var line = PolylineBuilderEx.CreatePolyline(new[] { p1, p2 }, SpatialReferences.WGS84);

                            bufD[shapeD] = line;
                            bufD["FLOW_LABEL"] = Trunc($"{up} → {dn}", 160);
                            bufD["UP_CODE"] = Trunc(up, 64);
                            bufD["DOWN_CODE"] = Trunc(dn, 64);
                            bufD["NATURE"] = Trunc(dep.Nature, 32);
                            bufD["TYPE_NAME"] = Trunc(dep.TypeNameFr, 140);
                            bufD["INTENSITY"] = dep.Intensity;
                            bufD["THRESHOLD"] = dep.Threshold;
                            bufD["AUTONOMY_H"] = dep.AutonomyHours;
                            bufD["LAG_MIN"] = dep.TemporalLagMin;
                            bufD["TRANSFER_FN"] = Trunc(dep.TransferFunction, 32);
                            bufD["STATUS"] = Trunc(dep.ValidationStatus, 32);
                            bufD["RATIONALE"] = Trunc(dep.Rationale, 255);
                            insD.Insert(bufD);

                            lock (_sync)
                            {
                                _hitLines.Add(new HitLine(from.Lon, from.Lat, to.Lon, to.Lat,
                                    $"Dépendance : {up} → {dn}",
                                    $"Nature : {dep.Nature} ({dep.TypeNameFr})\nIntensité : {dep.Intensity * 100:F0} % · Seuil : {dep.Threshold * 100:F0} %\nAutonomie : {dep.AutonomyHours:F1} h · Délai : {dep.TemporalLagMin} min\nTransfert : {dep.TransferFunction}\nStatut : {dep.ValidationStatus}\n{dep.Rationale}"));
                            }
                            eCount++;
                        }
                        insD.Flush();
                    }

                    // Remplir Infrastructures
                    using (var fcI = gdb.OpenDataset<FeatureClass>("Infrastructures_Refs"))
                    using (var insI = fcI.CreateInsertCursor())
                    using (var bufI = fcI.CreateRowBuffer())
                    {
                        var shapeI = fcI.GetDefinition().GetShapeField();
                        foreach (var inf in snap.Infrastructures.Where(i => i.HasCoordinates))
                        {
                            var pt = CreatePt(inf.Lon, inf.Lat);
                            extentPts.Add(pt);

                            bufI[shapeI] = pt;
                            bufI["CODE"] = Trunc(inf.Code, 64);
                            bufI["NAME"] = Trunc(inf.Name, 200);
                            bufI["SECTOR_CODE"] = Trunc(inf.SectorCode, 16);
                            bufI["WILAYA_CODE"] = Trunc(inf.WilayaCode, 16);
                            bufI["COMMUNE"] = Trunc(inf.CommuneName, 140);
                            bufI["OWNER"] = Trunc(inf.OwnerName, 140);
                            bufI["CATEGORY"] = Trunc(inf.CategoryName, 140);
                            bufI["ASSET_TYPE"] = Trunc(inf.TypeName, 140);
                            bufI["STATE"] = Trunc(inf.CurrentState, 32);
                            bufI["PERF_RATIO"] = inf.PerformanceRatio;
                            bufI["AUTONOMY_H"] = inf.AutonomyHours;
                            bufI["CLASSIF"] = Trunc(inf.Classification, 32);
                            bufI["VALIDATION"] = Trunc(inf.ValidationStatus, 32);
                            bufI["LON"] = inf.Lon;
                            bufI["LAT"] = inf.Lat;
                            insI.Insert(bufI);

                            lock (_sync)
                            {
                                _hitPoints.Add(new HitPoint(inf.Lon, inf.Lat, inf.Id, inf.Code,
                                    $"{inf.Code} — {inf.Name}",
                                    $"Secteur : {inf.SectorCode} · Wilaya : {inf.WilayaCode} ({inf.CommuneName})\nÉtat : {inf.CurrentState} · Perf. : {inf.PerformanceRatio * 100:F0} %\nAutonomie secours : {inf.AutonomyHours:F1} h\nClassification : {inf.Classification}\nValidation : {inf.ValidationStatus}\nCoord. : {inf.Lat:F5}, {inf.Lon:F5}"));
                            }
                            nCount++;
                        }
                        insI.Flush();
                    }
                });
            }

            // Ajouter les 4 couches réelles dans le groupe « SIG-ARIC Direct » (Table des matières)
            var group = LayerFactory.Instance.CreateGroupLayer(map, 0, GroupLayerName);
            group.SetExpanded(true);

            // Ordre d’insertion à l’index 0 : fond -> dessus (Wilayas -> Communes -> Dépendances -> Infrastructures)
            if (includeBoundaries)
            {
                var wilLayer = LayerFactory.Instance.CreateLayer<FeatureLayer>(
                    new FeatureLayerCreationParams(new Uri(Path.Combine(gdbPath, "Wilayas_Limites")))
                    {
                        Name = "Wilayas (Limites)",
                        IsVisible = true,
                        MapMemberPosition = MapMemberPosition.Index,
                        MapMemberIndex = 0,
                    }, group);
                wilLayer.SetRenderer(BuildBoundaryRenderer(
                    ColorFactory.Instance.CreateRGBColor(14, 116, 144, 75),
                    ColorFactory.Instance.CreateRGBColor(14, 116, 144, 8),
                    1.6));

                var comLayer = LayerFactory.Instance.CreateLayer<FeatureLayer>(
                    new FeatureLayerCreationParams(new Uri(Path.Combine(gdbPath, "Communes_Limites")))
                    {
                        Name = "Communes (Limites)",
                        IsVisible = true,
                        MapMemberPosition = MapMemberPosition.Index,
                        MapMemberIndex = 0,
                    }, group);
                comLayer.SetRenderer(BuildBoundaryRenderer(
                    ColorFactory.Instance.CreateRGBColor(100, 116, 139, 55),
                    ColorFactory.Instance.CreateRGBColor(248, 250, 252, 0),
                    0.8));
            }

            var depLayer = LayerFactory.Instance.CreateLayer<FeatureLayer>(
                new FeatureLayerCreationParams(new Uri(Path.Combine(gdbPath, "Dependances_Liens")))
                {
                    Name = "Dépendances (Liens)",
                    IsVisible = true,
                    MapMemberPosition = MapMemberPosition.Index,
                    MapMemberIndex = 0,
                }, group);
            depLayer.SetRenderer(BuildDependenciesRenderer());

            var infraLayer = LayerFactory.Instance.CreateLayer<FeatureLayer>(
                new FeatureLayerCreationParams(new Uri(Path.Combine(gdbPath, "Infrastructures_Refs")))
                {
                    Name = "Infrastructures (Référentiel)",
                    IsVisible = true,
                    MapMemberPosition = MapMemberPosition.Index,
                    MapMemberIndex = 0,
                }, group);
            infraLayer.SetRenderer(BuildInfrastructuresRenderer(snap.Sectors));

            // Activer les étiquettes de code sur la couche Infrastructures
            if (infraLayer.GetDefinition() is CIMFeatureLayer cimFl)
            {
                cimFl.LabelVisibility = true;
                if (cimFl.LabelClasses is { Length: > 0 })
                {
                    cimFl.LabelClasses[0].Expression = "$feature.CODE";
                    cimFl.LabelClasses[0].ExpressionEngine = LabelExpressionEngine.Arcade;
                }
                infraLayer.SetDefinition(cimFl);
            }
        }).ConfigureAwait(false);

        await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);
        return (bCount, nCount, eCount);
    }

    private static CIMSimpleRenderer BuildBoundaryRenderer(CIMColor strokeColor, CIMColor fillColor, double width)
    {
        var stroke = SymbolFactory.Instance.ConstructStroke(strokeColor, width, SimpleLineStyle.Solid);
        var fill = SymbolFactory.Instance.ConstructSolidFill(fillColor);
        var polySym = new CIMPolygonSymbol { SymbolLayers = [stroke, fill] };
        return new CIMSimpleRenderer { Symbol = polySym.MakeSymbolReference() };
    }

    private static CIMUniqueValueRenderer BuildDependenciesRenderer()
    {
        var defs = new (string Code, string Label, double Width)[]
        {
            ("PHYSICAL", "Physique (énergie / eau / gaz)", 2.2),
            ("DIGITAL_CYBER", "Numérique / Cyber / SCADA", 2.0),
            ("GEOGRAPHIC", "Géographique (co-localisation)", 1.9),
            ("FUNCTIONAL_ORG", "Fonctionnelle / Organisationnelle", 1.9),
        };

        var classes = new List<CIMUniqueValueClass>();
        foreach (var (code, label, width) in defs)
        {
            var col = GetNatureColor(code, 95);
            var lineSym = BuildArrowLineSymbol(col, width);
            classes.Add(new CIMUniqueValueClass
            {
                Label = label,
                Visible = true,
                Editable = true,
                Symbol = lineSym.MakeSymbolReference(),
                Values = [new CIMUniqueValue { FieldValues = [code] }],
            });
        }

        var defaultSym = BuildArrowLineSymbol(ColorFactory.Instance.CreateRGBColor(100, 116, 139, 90), 1.7);
        return new CIMUniqueValueRenderer
        {
            Fields = ["NATURE"],
            UseDefaultSymbol = true,
            DefaultLabel = "Autre nature",
            DefaultSymbol = defaultSym.MakeSymbolReference(),
            Groups =
            [
                new CIMUniqueValueGroup
                {
                    Heading = "Nature de dépendance",
                    Classes = classes.ToArray(),
                }
            ],
        };
    }

    private static CIMLineSymbol BuildArrowLineSymbol(CIMColor color, double width)
    {
        var stroke = SymbolFactory.Instance.ConstructStroke(color, width, SimpleLineStyle.Solid);
        var arrow = SymbolFactory.Instance.ConstructMarker(color, 8.5, SimpleMarkerStyle.Triangle);
        arrow.Rotation = -90;
        arrow.MarkerPlacement = new CIMMarkerPlacementAtRatioPositions
        {
            AngleToLine = true,
            PositionArray = [0.68],
            BeginPosition = 0.0,
            EndPosition = 0.0,
            FlipFirst = false,
        };
        return new CIMLineSymbol { SymbolLayers = [stroke, arrow] };
    }

    private static CIMUniqueValueRenderer BuildInfrastructuresRenderer(IReadOnlyList<SectorRecord> sectors)
    {
        var sectorList = new List<(string Code, string Label)>
        {
            ("ENE", "ENE — Énergie"),
            ("HYD", "HYD — Hydrocarbures"),
            ("EAU", "EAU — Eau & Assainissement"),
            ("SAN", "SAN — Santé"),
            ("TRA", "TRA — Transports"),
            ("TEL", "TEL — Télécoms"),
            ("IND", "IND — Industrie"),
            ("AGR", "AGR — Agriculture"),
            ("ADM", "ADM — Administration"),
            ("PRC", "PRC — Protection civile"),
            ("LOG", "LOG — Logistique"),
            ("FIN", "FIN — Finances"),
        };

        var seen = new HashSet<string>(sectorList.Select(s => s.Code), StringComparer.OrdinalIgnoreCase);
        foreach (var s in sectors)
        {
            if (seen.Add(s.Code))
                sectorList.Add((s.Code, $"{s.Code} — {s.NameFr}"));
        }

        var classes = new List<CIMUniqueValueClass>();
        foreach (var (code, label) in sectorList)
        {
            var ptSym = BuildPointSymbolWithOutline(GetSectorColor(code), 10.5, ColorFactory.Instance.WhiteRGB, 1.4);
            classes.Add(new CIMUniqueValueClass
            {
                Label = label,
                Visible = true,
                Editable = true,
                Symbol = ptSym.MakeSymbolReference(),
                Values = [new CIMUniqueValue { FieldValues = [code] }],
            });
        }

        var defaultSym = BuildPointSymbolWithOutline(ColorFactory.Instance.CreateRGBColor(59, 130, 246), 9.5, ColorFactory.Instance.WhiteRGB, 1.2);
        return new CIMUniqueValueRenderer
        {
            Fields = ["SECTOR_CODE"],
            UseDefaultSymbol = true,
            DefaultLabel = "Autre secteur",
            DefaultSymbol = defaultSym.MakeSymbolReference(),
            Groups =
            [
                new CIMUniqueValueGroup
                {
                    Heading = "Secteur d’infrastructure",
                    Classes = classes.ToArray(),
                }
            ],
        };
    }

    private static CIMPointSymbol BuildPointSymbolWithOutline(CIMColor fill, double size, CIMColor outline, double outlineWidth)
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
        return sym;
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

    public async Task<string> RunExploreWaveAsync(DatabaseSnapshot snap, string startInfraId)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                ? "افتح خريطة نشطة في ArcGIS Pro قبل استخدام وضع الاستكشاف."
                : "Ouvrez une carte active dans ArcGIS Pro avant d’utiliser le mode Exploration.");

        var infraById = snap.Infrastructures.ToDictionary(i => i.Id, StringComparer.OrdinalIgnoreCase);
        if (!infraById.TryGetValue(startInfraId, out var startInfra) || !startInfra.HasCoordinates)
            return StandaloneLocalization.IsArabic ? "منشأة غير محددة الموقع." : "Infrastructure sans coordonnées.";

        ClearOverlays();

        var svcById = snap.Services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var outAdj = new Dictionary<string, List<ServiceDependency>>(StringComparer.OrdinalIgnoreCase);
        foreach (var d in snap.Dependencies)
        {
            if (!outAdj.TryGetValue(d.UpstreamServiceId, out var list))
                outAdj[d.UpstreamServiceId] = list = new();
            list.Add(d);
        }

        // BFS par niveau sur les infrastructures
        var levelOfInfra = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) { [startInfra.Id] = 0 };
        var waveEdges = new List<(int Level, InfrastructureRecord From, InfrastructureRecord To, double Substitutability)>();
        var queue = new Queue<(string InfraId, int Level)>();
        queue.Enqueue((startInfra.Id, 0));

        var criticalLinks = 0;
        var seenEdges = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        while (queue.Count > 0)
        {
            var (curId, lvl) = queue.Dequeue();
            if (lvl >= 6) continue;
            var curSvcs = snap.Services.Where(s => string.Equals(s.InfrastructureId, curId, StringComparison.OrdinalIgnoreCase)).ToList();
            foreach (var s in curSvcs)
            {
                if (!outAdj.TryGetValue(s.Id, out var outs)) continue;
                foreach (var d in outs)
                {
                    if (!svcById.TryGetValue(d.DownstreamServiceId, out var ds)) continue;
                    if (!infraById.TryGetValue(ds.InfrastructureId, out var targetInf) || !targetInf.HasCoordinates) continue;
                    if (string.Equals(targetInf.Id, curId, StringComparison.OrdinalIgnoreCase)) continue;
                    var edgeKey = $"{curId}->{targetInf.Id}";
                    if (!seenEdges.Add(edgeKey)) continue;

                    waveEdges.Add((lvl + 1, infraById[curId], targetInf, d.Substitutability));
                    if (d.Substitutability <= 0.15) criticalLinks++;

                    if (!levelOfInfra.ContainsKey(targetInf.Id))
                    {
                        levelOfInfra[targetInf.Id] = lvl + 1;
                        queue.Enqueue((targetInf.Id, lvl + 1));
                    }
                }
            }
        }

        // Dessin animé niveau par niveau
        var maxLvl = levelOfInfra.Values.DefaultIfEmpty(0).Max();
        var extentPts = new List<MapPoint> { CreatePt(startInfra.Lon, startInfra.Lat) };

        await QueuedTask.Run(() =>
        {
            AddPointOverlay(mapView, CreatePt(startInfra.Lon, startInfra.Lat),
                ColorFactory.Instance.CreateRGBColor(147, 51, 234), 19, ColorFactory.Instance.WhiteRGB, 2.5);
        }).ConfigureAwait(false);

        for (var lvl = 1; lvl <= maxLvl; lvl++)
        {
            var edgesAtLevel = waveEdges.Where(e => e.Level == lvl).ToList();
            var infrasAtLevel = levelOfInfra.Where(kv => kv.Value == lvl).Select(kv => infraById[kv.Key]).ToList();
            if (edgesAtLevel.Count == 0 && infrasAtLevel.Count == 0) continue;

            await QueuedTask.Run(() =>
            {
                foreach (var e in edgesAtLevel)
                {
                    CIMColor col;
                    SimpleLineStyle style;
                    double w;
                    if (e.Substitutability <= 0.15)
                    {
                        col = ColorFactory.Instance.CreateRGBColor(220, 38, 38, 95);
                        style = SimpleLineStyle.Solid;
                        w = 3.2;
                    }
                    else if (e.Substitutability < 0.50)
                    {
                        col = ColorFactory.Instance.CreateRGBColor(245, 158, 11, 92);
                        style = SimpleLineStyle.Dash;
                        w = 2.6;
                    }
                    else
                    {
                        col = ColorFactory.Instance.CreateRGBColor(22, 163, 74, 88);
                        style = SimpleLineStyle.Dash;
                        w = 2.1;
                    }
                    AddLineWithArrowOverlay(mapView, e.From.Lon, e.From.Lat, e.To.Lon, e.To.Lat, col, w, style);
                }

                var fill = lvl == 1
                    ? ColorFactory.Instance.CreateRGBColor(220, 38, 38)
                    : lvl == 2
                        ? ColorFactory.Instance.CreateRGBColor(249, 115, 22)
                        : ColorFactory.Instance.CreateRGBColor(234, 179, 8);
                foreach (var inf in infrasAtLevel)
                {
                    var pt = CreatePt(inf.Lon, inf.Lat);
                    extentPts.Add(pt);
                    AddPointOverlay(mapView, pt, fill, Math.Max(11, 16 - lvl), ColorFactory.Instance.WhiteRGB, 1.8);
                }
            }).ConfigureAwait(false);

            if (lvl < maxLvl) await Task.Delay(550).ConfigureAwait(false);
        }

        await ZoomToPointsAsync(mapView, extentPts).ConfigureAwait(false);

        var affectedCount = Math.Max(0, levelOfInfra.Count - 1);
        var pop = snap.Services
            .Where(s => levelOfInfra.ContainsKey(s.InfrastructureId) && !string.Equals(s.InfrastructureId, startInfra.Id, StringComparison.OrdinalIgnoreCase))
            .Sum(s => s.ServedPopulation);

        return StandaloneLocalization.IsArabic
            ? $"{affectedCount} منشأة متأثرة على {maxLvl} مستويات · {criticalLinks} رابط حرج دون بديل · السكان المعرّضون: {pop:N0}"
            : $"{affectedCount} infrastructure(s) impactée(s) sur {maxLvl} niveau(x) · {criticalLinks} lien(s) critique(s) sans substitut · Pop. : {pop:N0}";
    }

    public async Task PlotProposedRescueSiteAsync(double lon, double lat, int newCoveredCount)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                ? "افتح خريطة نشطة في ArcGIS Pro."
                : "Ouvrez une carte active dans ArcGIS Pro.");
        var pt = CreatePt(lon, lat);
        await QueuedTask.Run(() =>
        {
            // Halo extérieur + point central vert émeraude
            AddPointOverlay(mapView, pt, ColorFactory.Instance.CreateRGBColor(16, 185, 129, 35), 28,
                ColorFactory.Instance.CreateRGBColor(5, 150, 105), 2.0);
            AddPointOverlay(mapView, pt, ColorFactory.Instance.CreateRGBColor(5, 150, 105), 14,
                ColorFactory.Instance.WhiteRGB, 2.2);
            var env = EnvelopeBuilderEx.CreateEnvelope(lon - 0.08, lat - 0.06, lon + 0.08, lat + 0.06, SpatialReferences.WGS84);
            mapView.ZoomTo(env, TimeSpan.FromMilliseconds(400));
        }).ConfigureAwait(false);
    }

    private static FeatureLayer? FindInfrasLayer(Map? map)
    {
        if (map is null) return null;
        return map.GetLayersAsFlattenedList()
            .OfType<FeatureLayer>()
            .FirstOrDefault(l => string.Equals(l.Name, "Infrastructures (Référentiel)", StringComparison.OrdinalIgnoreCase));
    }

    public async Task ApplySectorSymbologyAsync(DatabaseSnapshot snap)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                ? "افتح خريطة نشطة أولاً."
                : "Ouvrez une carte active d’abord.");
        await QueuedTask.Run(() =>
        {
            var layer = FindInfrasLayer(mapView.Map)
                ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                    ? "حمّل الطبقات أولاً (زر تحميل الطبقات)."
                    : "Chargez d’abord les couches dans la Table des matières.");
            layer.SetRenderer(BuildInfrastructuresRenderer(snap.Sectors));
        }).ConfigureAwait(false);
    }

    public async Task ApplyPrioritySymbologyAsync(IReadOnlyList<ProtectionPriorityItem> priorities)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                ? "افتح خريطة نشطة أولاً."
                : "Ouvrez une carte active d’abord.");
        await QueuedTask.Run(() =>
        {
            var layer = FindInfrasLayer(mapView.Map)
                ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                    ? "حمّل الطبقات أولاً (زر تحميل الطبقات)."
                    : "Chargez d’abord les couches dans la Table des matières.");

            var ar = StandaloneLocalization.IsArabic;
            var defs = new (int Prio, string Label, CIMColor Color, double Size)[]
            {
                (1, ar ? "1 · أولوية قصوى" : "1 · Critique", ColorFactory.Instance.CreateRGBColor(220, 38, 38), 13.5),
                (2, ar ? "2 · مراقبة" : "2 · Surveillance", ColorFactory.Instance.CreateRGBColor(249, 115, 22), 11.5),
                (3, ar ? "3 · تحسين" : "3 · Amélioration", ColorFactory.Instance.CreateRGBColor(234, 179, 8), 10.5),
                (4, ar ? "4 · مستقر" : "4 · Nominal", ColorFactory.Instance.CreateRGBColor(22, 163, 74), 9.5),
            };

            var classes = new List<CIMUniqueValueClass>();
            foreach (var d in defs)
            {
                var codes = priorities.Where(p => p.PriorityClass == d.Prio).Select(p => p.Code).ToList();
                if (codes.Count == 0) continue;
                var sym = BuildPointSymbolWithOutline(d.Color, d.Size, ColorFactory.Instance.WhiteRGB, 1.5);
                classes.Add(new CIMUniqueValueClass
                {
                    Label = d.Label,
                    Visible = true,
                    Editable = true,
                    Symbol = sym.MakeSymbolReference(),
                    Values = codes.Select(c => new CIMUniqueValue { FieldValues = [Trunc(c, 64)] }).ToArray(),
                });
            }

            var defaultSym = BuildPointSymbolWithOutline(ColorFactory.Instance.CreateRGBColor(148, 163, 184), 9.0, ColorFactory.Instance.WhiteRGB, 1.1);
            layer.SetRenderer(new CIMUniqueValueRenderer
            {
                Fields = ["CODE"],
                UseDefaultSymbol = true,
                DefaultLabel = ar ? "غير مصنّف" : "Non classé",
                DefaultSymbol = defaultSym.MakeSymbolReference(),
                Groups =
                [
                    new CIMUniqueValueGroup
                    {
                        Heading = ar ? "أولوية الحماية" : "Priorité de protection",
                        Classes = classes.ToArray(),
                    }
                ],
            });
        }).ConfigureAwait(false);
    }

    public async Task ApplyResilienceSymbologyAsync(DatabaseSnapshot snap, SimulationRunOutput? run)
    {
        var mapView = MapView.Active
            ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                ? "افتح خريطة نشطة أولاً."
                : "Ouvrez une carte active d’abord.");
        await QueuedTask.Run(() =>
        {
            var layer = FindInfrasLayer(mapView.Map)
                ?? throw new InvalidOperationException(StandaloneLocalization.IsArabic
                    ? "حمّل الطبقات أولاً (زر تحميل الطبقات)."
                    : "Chargez d’abord les couches dans la Table des matières.");

            var prios = ResilienceDecisionEngine.ComputeProtectionPriorities(snap, true);
            var simMinByInfra = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            if (run is not null)
            {
                var svcInfra = snap.Services.ToDictionary(s => s.Id, s => s.InfrastructureId, StringComparer.OrdinalIgnoreCase);
                foreach (var af in run.AffectedServices)
                {
                    if (!svcInfra.TryGetValue(af.ServiceId, out var infId)) continue;
                    var pct = af.MinPerformance * 100.0;
                    simMinByInfra[infId] = simMinByInfra.TryGetValue(infId, out var cur) ? Math.Min(cur, pct) : pct;
                }
            }

            var lowCodes = new List<string>();
            var midCodes = new List<string>();
            var highCodes = new List<string>();
            foreach (var p in prios)
            {
                var score = simMinByInfra.TryGetValue(p.InfraId, out var simPct) ? simPct : p.ResiliencePct;
                if (score < 40) lowCodes.Add(Trunc(p.Code, 64));
                else if (score < 70) midCodes.Add(Trunc(p.Code, 64));
                else highCodes.Add(Trunc(p.Code, 64));
            }

            var ar = StandaloneLocalization.IsArabic;
            var classes = new List<CIMUniqueValueClass>();
            void AddBand(List<string> codes, string label, CIMColor col, double sz)
            {
                if (codes.Count == 0) return;
                classes.Add(new CIMUniqueValueClass
                {
                    Label = label,
                    Visible = true,
                    Editable = true,
                    Symbol = BuildPointSymbolWithOutline(col, sz, ColorFactory.Instance.WhiteRGB, 1.5).MakeSymbolReference(),
                    Values = codes.Select(c => new CIMUniqueValue { FieldValues = [c] }).ToArray(),
                });
            }

            AddBand(lowCodes, ar ? "صمود ضعيف (< 40%)" : "الصمود / Résilience faible (< 40 %)", ColorFactory.Instance.CreateRGBColor(220, 38, 38), 13.0);
            AddBand(midCodes, ar ? "صمود متوسط (40–70%)" : "Résilience moyenne (40–70 %)", ColorFactory.Instance.CreateRGBColor(234, 179, 8), 11.0);
            AddBand(highCodes, ar ? "صمود مرتفع (≥ 70%)" : "Résilience élevée (≥ 70 %)", ColorFactory.Instance.CreateRGBColor(22, 163, 74), 10.0);

            var defaultSym = BuildPointSymbolWithOutline(ColorFactory.Instance.CreateRGBColor(148, 163, 184), 9.0, ColorFactory.Instance.WhiteRGB, 1.1);
            layer.SetRenderer(new CIMUniqueValueRenderer
            {
                Fields = ["CODE"],
                UseDefaultSymbol = true,
                DefaultLabel = ar ? "غير مقيّم" : "Non évalué",
                DefaultSymbol = defaultSym.MakeSymbolReference(),
                Groups =
                [
                    new CIMUniqueValueGroup
                    {
                        Heading = ar ? "مستوى الصمود" : "Niveau de résilience (الصمود)",
                        Classes = classes.ToArray(),
                    }
                ],
            });
        }).ConfigureAwait(false);
    }

    private void AddLineWithArrowOverlay(MapView mapView, double x1, double y1, double x2, double y2, CIMColor color, double width, SimpleLineStyle style)
    {
        var p1 = CreatePt(x1, y1);
        var p2 = CreatePt(x2, y2);
        var line = PolylineBuilderEx.CreatePolyline(new[] { p1, p2 }, SpatialReferences.WGS84);
        var sym = SymbolFactory.Instance.ConstructLineSymbol(color, width, style);
        Track(mapView.AddOverlay(new CIMLineGraphic { Line = line, Symbol = sym.MakeSymbolReference() }, referenceScale: -1));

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
        var sym = BuildPointSymbolWithOutline(fill, size, outline, outlineWidth);
        Track(mapView.AddOverlay(new CIMPointGraphic { Location = pt, Symbol = sym.MakeSymbolReference() }, referenceScale: -1));
    }

    private static Polygon? ParseBoundaryPolygon(string geoJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(geoJson);
            var type = doc.RootElement.GetProperty("type").GetString();
            var coords = doc.RootElement.GetProperty("coordinates");
            var pb = new PolygonBuilderEx(SpatialReferences.WGS84);
            var hasRing = false;

            if (type == "Polygon")
            {
                foreach (var r in coords.EnumerateArray())
                {
                    var pts = ReadRing(r);
                    if (pts.Count >= 3) { pb.AddPart(pts); hasRing = true; }
                }
            }
            else if (type == "MultiPolygon")
            {
                foreach (var poly in coords.EnumerateArray())
                {
                    foreach (var r in poly.EnumerateArray())
                    {
                        var pts = ReadRing(r);
                        if (pts.Count >= 3) { pb.AddPart(pts); hasRing = true; }
                    }
                }
            }

            if (!hasRing) return null;
            return GeometryEngine.Instance.SimplifyAsFeature(pb.ToGeometry(), true) as Polygon ?? pb.ToGeometry();
        }
        catch
        {
            return null;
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

    private static void CleanupOldGdbs(string baseDir)
    {
        try
        {
            foreach (var dir in Directory.GetDirectories(baseDir, "SigAric_*.gdb"))
            {
                try { Directory.Delete(dir, true); } catch { /* Ignoré si verrouillé par une carte ouverte */ }
            }
        }
        catch { }
    }

    private static string Trunc(string? s, int maxLen)
    {
        if (string.IsNullOrEmpty(s)) return "";
        return s.Length <= maxLen ? s : s[..maxLen];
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
