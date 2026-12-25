using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using SigAric.Standalone.Models;

namespace SigAric.Standalone.Services;

/// <summary>
/// Génère les rapports autonomes complets (HTML imprimable en PDF avec graphiques SVG intégrés,
/// Markdown filigrané, GeoJSON Points+LineStrings et JSON structuré).
/// Toutes les chaînes utilisateur sont échappées contre toute injection HTML.
/// </summary>
public static class ReportExporter
{
    private static string H(string? s) => WebUtility.HtmlEncode(s ?? "");

    public static string BuildFullHtmlReport(
        DatabaseSnapshot snap,
        SimulationRunOutput? run,
        NetworkMetricsResult? metrics,
        string exportedByRole)
    {
        var recs = run is not null
            ? SimulationEngine.BuildRecommendations(run, snap.ContinuityMeasures)
            : [];

        var sb = new StringBuilder();
        sb.Append("""
        <!DOCTYPE html>
        <html lang="fr">
        <head>
        <meta charset="utf-8" />
        <title>Rapport Complet SIG-ARIC Direct</title>
        <style>
          body { font-family: "Segoe UI", system-ui, sans-serif; color: #0f172a; margin: 28px; line-height: 1.45; }
          h1 { margin: 0 0 6px; font-size: 22px; color: #0c4a6e; }
          h2 { margin: 22px 0 8px; font-size: 16px; color: #0369a1; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
          .watermark { background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 8px 12px; font-size: 12px; font-weight: 600; margin-bottom: 16px; }
          .meta { font-size: 12px; color: #475569; margin-bottom: 16px; }
          .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 12px 0; }
          .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
          .kpi .lbl { font-size: 11px; color: #64748b; text-transform: uppercase; }
          .kpi .val { font-size: 20px; font-weight: 700; color: #0f172a; margin-top: 2px; }
          .alert { background: #fef2f2; border: 1px solid #ef4444; color: #991b1b; padding: 10px; border-radius: 6px; margin: 10px 0; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; margin: 8px 0 16px; }
          th, td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; }
          th { background: #e2e8f0; font-weight: 600; }
          .charts { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 12px 0; }
          .chart-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #ffffff; }
          @media print { body { margin: 12px; } .chart-box { break-inside: avoid; } }
        </style>
        </head>
        <body>
        """);

        sb.Append($"<div class=\"watermark\">SIG-ARIC DIRECT (ArcGIS Pro Autonome) — Exporté par {H(exportedByRole)} le {DateTime.Now:yyyy-MM-dd HH:mm}</div>");
        sb.Append("<h1>Rapport décisionnel complet — Résilience des infrastructures critiques (الصمود)</h1>");
        sb.Append($"<div class=\"meta\">Infrastructures : <b>{snap.Infrastructures.Count}</b> · Services : <b>{snap.Services.Count}</b> · Dépendances : <b>{snap.Dependencies.Count}</b> · Wilayas : <b>{snap.Wilayas.Count}</b> · Communes : <b>{snap.Communes.Count}</b></div>");

        if (run is not null)
        {
            sb.Append($"<h2>1. Synthèse de la simulation — {H(run.ScenarioName)}</h2>");
            sb.Append("<div class=\"kpis\">");
            sb.Append($"<div class=\"kpi\"><div class=\"lbl\">Indice composite (الصمود)</div><div class=\"val\">{Math.Round(run.CompositeScore * 100)} / 100</div></div>");
            sb.Append($"<div class=\"kpi\"><div class=\"lbl\">Alertes vitales</div><div class=\"val\">{run.Summary.ServicesCriticalBreach}</div></div>");
            sb.Append($"<div class=\"kpi\"><div class=\"lbl\">Population affectée</div><div class=\"val\">{run.Summary.AffectedPopulationEst:N0}</div></div>");
            sb.Append($"<div class=\"kpi\"><div class=\"lbl\">Récupération estimée</div><div class=\"val\">{run.Summary.EstimatedRecoveryHours:F1} h</div></div>");
            sb.Append("</div>");

            if (run.HasCriticalFailure)
            {
                sb.Append($"<div class=\"alert\"><b>Règle de non-masquage critique active :</b> {run.CriticalFlags.Count} service(s) vital(aux) franchissent leur seuil minimal malgré un indice composite de {Math.Round(run.CompositeScore * 100)}/100.</div>");
            }

            sb.Append("<div class=\"charts\">");
            sb.Append($"<div class=\"chart-box\"><b>Courbe temporelle Q(t) du territoire</b>{BuildQtSvg(run)}</div>");
            sb.Append($"<div class=\"chart-box\"><b>Diagramme Radar — 8 dimensions (الصمود)</b>{BuildRadarSvg(run.Dimensions)}</div>");
            sb.Append("</div>");
            sb.Append($"<div class=\"chart-box\" style=\"margin-bottom:14px;\"><b>Scores normalisés (8 dimensions)</b>{BuildDimensionsSvg(run.Dimensions)}</div>");

            sb.Append("<h2>2. Services les plus impactés</h2>");
            sb.Append("<table><thead><tr><th>Code</th><th>Service</th><th>Secteur</th><th>Wilaya</th><th>Min perf.</th><th>Seuil vital</th><th>Durée &lt; seuil</th><th>Statut</th></tr></thead><tbody>");
            foreach (var s in run.AffectedServices.Take(40))
            {
                sb.Append($"<tr><td>{H(s.ServiceCode)}</td><td>{H(s.ServiceName)}</td><td>{H(s.SectorCode)}</td><td>{H(s.WilayaCode)}</td><td>{s.MinPerformance * 100:F0} %</td><td>{s.VitalThreshold * 100:F0} %</td><td>{s.TimeBelowVitalMin} min</td><td><b>{H(s.StatusText)}</b></td></tr>");
            }
            sb.Append("</tbody></table>");

            sb.Append("<h2>3. Recommandations déterministes</h2>");
            sb.Append("<table><thead><tr><th>Priorité</th><th>Cible</th><th>Observation</th><th>Action recommandée</th></tr></thead><tbody>");
            foreach (var r in recs)
            {
                sb.Append($"<tr><td><b>{H(r.Priority)}</b></td><td>{H(r.TargetServiceCode)} — {H(r.TargetServiceName)}</td><td>{H(r.Observation)}</td><td>{H(r.Action)}</td></tr>");
            }
            sb.Append("</tbody></table>");

            sb.Append("<h2>4. Journal de propagation en cascade</h2>");
            sb.Append("<table><thead><tr><th>Étape</th><th>t (min)</th><th>Prof.</th><th>Flux</th><th>Nature</th><th>Perf.</th><th>Explication</th></tr></thead><tbody>");
            foreach (var c in run.CascadingEffects.Take(50))
            {
                sb.Append($"<tr><td>{c.StepIndex}</td><td>{c.ElapsedMin}</td><td>{c.CascadeDepth}</td><td>{H(c.UpstreamServiceCode)} → {H(c.DownstreamServiceCode)}</td><td>{H(c.DependencyNature)}</td><td>{c.PerformanceBefore * 100:F0} % → {c.PerformanceAfter * 100:F0} %</td><td>{H(c.Explanation)}</td></tr>");
            }
            sb.Append("</tbody></table>");
        }

        sb.Append("<h2>5. Référentiel des infrastructures</h2>");
        sb.Append("<table><thead><tr><th>Code</th><th>Nom</th><th>Secteur</th><th>Wilaya</th><th>Commune</th><th>Autonomie</th><th>État</th><th>Validation</th></tr></thead><tbody>");
        foreach (var inf in snap.Infrastructures)
        {
            sb.Append($"<tr><td>{H(inf.Code)}</td><td>{H(inf.Name)}</td><td>{H(inf.SectorCode)}</td><td>{H(inf.WilayaCode)}</td><td>{H(inf.CommuneName)}</td><td>{inf.AutonomyHours:F1} h</td><td>{H(inf.CurrentState)}</td><td>{H(inf.ValidationStatus)}</td></tr>");
        }
        sb.Append("</tbody></table>");

        sb.Append("<h2>6. Cartographie des dépendances</h2>");
        sb.Append("<table><thead><tr><th>Amont</th><th>Aval</th><th>Nature</th><th>Intensité</th><th>Seuil</th><th>Autonomie</th><th>Fonction</th><th>Statut</th></tr></thead><tbody>");
        foreach (var d in snap.Dependencies)
        {
            sb.Append($"<tr><td>{H(d.UpstreamCode)}</td><td>{H(d.DownstreamCode)}</td><td>{H(d.Nature)}</td><td>{d.Intensity * 100:F0} %</td><td>{d.Threshold * 100:F0} %</td><td>{d.AutonomyHours:F1} h</td><td>{H(d.TransferFunction)}</td><td>{H(d.ValidationStatus)}</td></tr>");
        }
        sb.Append("</tbody></table>");

        if (metrics is not null && metrics.Metrics.Count > 0)
        {
            sb.Append("<h2>7. Centralité réseau (Top 20 nœuds influents)</h2>");
            sb.Append("<table><thead><tr><th>Service</th><th>Secteur</th><th>Entrants</th><th>Sortants</th><th>Influence pondérée</th><th>Centralité</th><th>Cycle</th></tr></thead><tbody>");
            foreach (var m in metrics.Metrics.Take(20))
            {
                sb.Append($"<tr><td>{H(m.ServiceCode)} — {H(m.ServiceName)}</td><td>{H(m.SectorCode)}</td><td>{m.InDegree}</td><td>{m.OutDegree}</td><td>{m.WeightedOutInfluence:F2}</td><td>{m.CentralityIndex:F2}</td><td>{(m.InCycle ? "Oui" : "Non")}</td></tr>");
            }
            sb.Append("</tbody></table>");
        }

        sb.Append("</body></html>");
        return sb.ToString();
    }

    private static string BuildQtSvg(SimulationRunOutput run)
    {
        if (run.TimeProfile.Count < 2) return "<p>Aucune donnée temporelle.</p>";
        const int w = 440, h = 190, padL = 36, padR = 12, padT = 12, padB = 26;
        var maxMin = Math.Max(1, run.TimeProfile.Max(p => p.ElapsedMin));
        var pts = new List<string>();
        foreach (var p in run.TimeProfile)
        {
            var x = padL + (w - padL - padR) * (p.ElapsedMin / (double)maxMin);
            var y = padT + (h - padT - padB) * (1.0 - Math.Clamp(p.TerritoryQ, 0, 1));
            pts.Add($"{x.ToString("F1", CultureInfo.InvariantCulture)},{y.ToString("F1", CultureInfo.InvariantCulture)}");
        }
        var vitalY = padT + (h - padT - padB) * 0.45;
        return $"""
        <svg viewBox="0 0 {w} {h}" width="100%" height="190" xmlns="http://www.w3.org/2000/svg">
          <rect x="{padL}" y="{padT}" width="{w - padL - padR}" height="{h - padT - padB}" fill="#f8fafc" stroke="#cbd5e1"/>
          <line x1="{padL}" y1="{vitalY.ToString("F1", CultureInfo.InvariantCulture)}" x2="{w - padR}" y2="{vitalY.ToString("F1", CultureInfo.InvariantCulture)}" stroke="#ef4444" stroke-dasharray="4,3" stroke-width="1"/>
          <polyline fill="none" stroke="#0284c7" stroke-width="2.5" points="{string.Join(" ", pts)}"/>
          <text x="6" y="{padT + 9}" font-size="10" fill="#475569">100%</text>
          <text x="6" y="{h - padB}" font-size="10" fill="#475569">0%</text>
          <text x="{w / 2}" y="{h - 6}" text-anchor="middle" font-size="10" fill="#475569">Temps (0 → {run.HorizonHours} h)</text>
        </svg>
        """;
    }

    private static string BuildDimensionsSvg(ResilienceDimensions dims)
    {
        var items = dims.AsList();
        const int w = 440, h = 190, labelW = 148, barMaxW = 240;
        var sb = new StringBuilder();
        sb.Append($"<svg viewBox=\"0 0 {w} {h}\" width=\"100%\" height=\"190\" xmlns=\"http://www.w3.org/2000/svg\">");
        for (var i = 0; i < items.Count; i++)
        {
            var y = 10 + i * 22;
            var bw = Math.Max(2, barMaxW * Math.Clamp(items[i].Value, 0, 1));
            var color = items[i].Value < 0.50 ? "#dc2626" : items[i].Value < 0.72 ? "#d97706" : "#0284c7";
            sb.Append($"<text x=\"{labelW - 6}\" y=\"{y + 12}\" text-anchor=\"end\" font-size=\"10\" fill=\"#334155\">{H(items[i].LabelFr)}</text>");
            sb.Append($"<rect x=\"{labelW}\" y=\"{y + 2}\" width=\"{barMaxW}\" height=\"13\" fill=\"#e2e8f0\" rx=\"2\"/>");
            sb.Append($"<rect x=\"{labelW}\" y=\"{y + 2}\" width=\"{bw.ToString("F1", CultureInfo.InvariantCulture)}\" height=\"13\" fill=\"{color}\" rx=\"2\"/>");
            sb.Append($"<text x=\"{labelW + barMaxW + 6}\" y=\"{y + 12}\" font-size=\"10\" fill=\"#0f172a\" font-weight=\"600\">{items[i].Value * 100:F0} %</text>");
        }
        sb.Append("</svg>");
        return sb.ToString();
    }

    public static string BuildMarkdownReport(DatabaseSnapshot snap, SimulationRunOutput? run, string exportedByRole)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"> **FILIGRANE :** SIG-ARIC DIRECT (ArcGIS Pro Autonome) · {exportedByRole} · {DateTime.Now:yyyy-MM-dd HH:mm}");
        sb.AppendLine();
        sb.AppendLine("# Rapport de résilience (الصمود) — SIG-ARIC Direct");
        sb.AppendLine();
        sb.AppendLine($"- **Infrastructures :** {snap.Infrastructures.Count} · **Services :** {snap.Services.Count} · **Dépendances :** {snap.Dependencies.Count}");
        if (run is not null)
        {
            sb.AppendLine($"- **Scénario :** {run.ScenarioName} · **Run ID :** `{run.RunId}` · **Hash :** `{run.ParamsHash[..16]}`");
            sb.AppendLine($"- **Indice composite :** **{Math.Round(run.CompositeScore * 100)} / 100** (±{Math.Round(run.SensitivityRange * 100)})");
            sb.AppendLine($"- **Alertes vitales :** **{run.Summary.ServicesCriticalBreach}** · **Population affectée :** {run.Summary.AffectedPopulationEst:N0}");
            sb.AppendLine();
            sb.AppendLine("## Profil 8 dimensions");
            sb.AppendLine("| Dimension | Score |");
            sb.AppendLine("| :--- | ---: |");
            foreach (var d in run.Dimensions.AsList())
                sb.AppendLine($"| {d.LabelFr} | {d.Value * 100:F0} % |");
            sb.AppendLine();
            sb.AppendLine("## Recommandations");
            foreach (var r in SimulationEngine.BuildRecommendations(run, snap.ContinuityMeasures))
                sb.AppendLine($"- **[{r.Priority}] {r.TargetServiceCode}** : {r.Action}");
        }
        return sb.ToString();
    }

    private static string BuildRadarSvg(ResilienceDimensions dims)
    {
        var items = dims.AsList();
        var n = items.Count;
        const double cx = 210, cy = 115, r = 74;
        var sb = new StringBuilder();
        sb.Append("<svg viewBox=\"0 0 420 230\" width=\"100%\" height=\"220\" xmlns=\"http://www.w3.org/2000/svg\">");
        foreach (var ring in new[] { 0.25, 0.5, 0.75, 1.0 })
        {
            var pts = new List<string>();
            for (var i = 0; i < n; i++)
            {
                var a = -Math.PI / 2 + i * 2 * Math.PI / n;
                pts.Add($"{(cx + Math.Cos(a) * r * ring).ToString("F1", CultureInfo.InvariantCulture)},{(cy + Math.Sin(a) * r * ring).ToString("F1", CultureInfo.InvariantCulture)}");
            }
            sb.Append($"<polygon points=\"{string.Join(" ", pts)}\" fill=\"none\" stroke=\"#cbd5e1\" stroke-width=\"1\"/>");
        }
        var dataPts = new List<string>();
        for (var i = 0; i < n; i++)
        {
            var a = -Math.PI / 2 + i * 2 * Math.PI / n;
            var v = Math.Clamp(items[i].Value, 0.03, 1);
            dataPts.Add($"{(cx + Math.Cos(a) * r * v).ToString("F1", CultureInfo.InvariantCulture)},{(cy + Math.Sin(a) * r * v).ToString("F1", CultureInfo.InvariantCulture)}");
            var lx = cx + Math.Cos(a) * (r + 22);
            var ly = cy + Math.Sin(a) * (r + 18);
            sb.Append($"<text x=\"{lx.ToString("F1", CultureInfo.InvariantCulture)}\" y=\"{ly.ToString("F1", CultureInfo.InvariantCulture)}\" font-size=\"9\" text-anchor=\"middle\" fill=\"#334155\">{H(items[i].LabelFr)} ({v * 100:F0}%)</text>");
        }
        sb.Append($"<polygon points=\"{string.Join(" ", dataPts)}\" fill=\"rgba(2,132,199,0.25)\" stroke=\"#0284c7\" stroke-width=\"2\"/>");
        sb.Append("</svg>");
        return sb.ToString();
    }

    public static string BuildInfrastructuresJsonExport(DatabaseSnapshot snap) =>
        JsonSerializer.Serialize(new
        {
            system = "SIG-ARIC Direct",
            exportedAt = DateTime.UtcNow.ToString("O"),
            count = snap.Infrastructures.Count,
            items = snap.Infrastructures,
        }, new JsonSerializerOptions { WriteIndented = true });

    public static string BuildDependenciesJsonExport(DatabaseSnapshot snap) =>
        JsonSerializer.Serialize(new
        {
            system = "SIG-ARIC Direct",
            exportedAt = DateTime.UtcNow.ToString("O"),
            count = snap.Dependencies.Count,
            items = snap.Dependencies,
        }, new JsonSerializerOptions { WriteIndented = true });

    public static string BuildGeoJsonExport(DatabaseSnapshot snap)
    {
        var infraById = snap.Infrastructures.ToDictionary(i => i.Id, StringComparer.OrdinalIgnoreCase);
        var svcById = snap.Services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var features = new List<object>();

        foreach (var inf in snap.Infrastructures.Where(i => i.HasCoordinates))
        {
            features.Add(new
            {
                type = "Feature",
                properties = new
                {
                    featureType = "infrastructure",
                    code = inf.Code,
                    name = inf.Name,
                    sectorCode = inf.SectorCode,
                    wilayaCode = inf.WilayaCode,
                    communeCode = inf.CommuneCode,
                    communeName = inf.CommuneName,
                    categoryName = inf.CategoryName,
                    typeName = inf.TypeName,
                    ownerName = inf.OwnerName,
                    classification = inf.Classification,
                    validationStatus = inf.ValidationStatus,
                    currentState = inf.CurrentState,
                    autonomyHours = inf.AutonomyHours,
                    isSynthetic = inf.IsSynthetic,
                },
                geometry = new { type = "Point", coordinates = new[] { inf.Lon, inf.Lat } },
            });
        }

        foreach (var dep in snap.Dependencies)
        {
            if (!svcById.TryGetValue(dep.UpstreamServiceId, out var uSvc) ||
                !svcById.TryGetValue(dep.DownstreamServiceId, out var dSvc) ||
                !infraById.TryGetValue(uSvc.InfrastructureId, out var uInf) ||
                !infraById.TryGetValue(dSvc.InfrastructureId, out var dInf) ||
                !uInf.HasCoordinates || !dInf.HasCoordinates)
                continue;

            features.Add(new
            {
                type = "Feature",
                properties = new
                {
                    featureType = "dependency",
                    upstreamCode = uInf.Code,
                    downstreamCode = dInf.Code,
                    nature = dep.Nature,
                    typeCode = dep.TypeCode,
                    typeNameFr = dep.TypeNameFr,
                    intensity = dep.Intensity,
                    threshold = dep.Threshold,
                    temporalLagMin = dep.TemporalLagMin,
                    autonomyHours = dep.AutonomyHours,
                    substitutability = dep.Substitutability,
                    transferFunction = dep.TransferFunction,
                    confidence = dep.Confidence,
                    validationStatus = dep.ValidationStatus,
                    rationale = dep.Rationale,
                },
                geometry = new
                {
                    type = "LineString",
                    coordinates = new[]
                    {
                        new[] { uInf.Lon, uInf.Lat },
                        new[] { dInf.Lon, dInf.Lat },
                    },
                },
            });
        }

        return JsonSerializer.Serialize(new
        {
            type = "FeatureCollection",
            name = "sigaric_standalone_export",
            metadata = new
            {
                system = "SIG-ARIC Direct (ArcGIS Pro)",
                exportedAt = DateTime.UtcNow.ToString("O"),
                infrastructures = snap.Infrastructures.Count,
                dependencies = snap.Dependencies.Count,
            },
            features,
        }, new JsonSerializerOptions { WriteIndented = true });
    }
}
