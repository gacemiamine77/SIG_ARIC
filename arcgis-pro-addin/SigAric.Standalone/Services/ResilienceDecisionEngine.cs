using SigAric.Standalone.Models;

namespace SigAric.Standalone.Services;

public sealed record ProtectionPriorityItem(
    int Rank,
    string InfraId,
    string Code,
    string Name,
    string SectorCode,
    string WilayaCode,
    double CriticalityPct,
    double ResiliencePct,
    double RiskIndex,
    int CascadeCount,
    int CascadePop,
    int TotalPop,
    bool IsSpof,
    int PriorityClass)
{
    public string SpofLabel => IsSpof ? (StandaloneLocalization.IsArabic ? "نعم (نقطة وحيدة)" : "OUI (SPOF)") : (StandaloneLocalization.IsArabic ? "لا" : "Non");
    public string PriorityLabel => PriorityClass switch
    {
        1 => StandaloneLocalization.IsArabic ? "1 · أولوية قصوى" : "1 · Critique",
        2 => StandaloneLocalization.IsArabic ? "2 · مراقبة وصيانة" : "2 · Surveillance",
        3 => StandaloneLocalization.IsArabic ? "3 · تحسين لاحق" : "3 · Amélioration",
        _ => StandaloneLocalization.IsArabic ? "4 · مستقر" : "4 · Nominal",
    };
}

public sealed record WeightSensitivityItem(
    int BaseRank,
    string Code,
    string Name,
    string SectorCode,
    double RiskIndex,
    double MeanRank,
    double RankP05,
    double RankP95,
    double PctTopN,
    double PctSamePriority,
    string StabilityLabel);

public sealed record WeightSensitivityResult(
    int Iterations,
    double Amplitude,
    int TopN,
    double SpearmanMean,
    double SpearmanMin,
    List<WeightSensitivityItem> Items);

public sealed record HazardClusterItem(
    string InfraId,
    string Code,
    string Name,
    string SectorCode,
    string WilayaCode,
    double RiskScore,
    int CascadeCount,
    int PopAtRisk,
    int ClusterId,
    int ClusterSectorCount,
    bool IsMultiSectorNode)
{
    public string MultiSectorLabel => IsMultiSectorNode
        ? (StandaloneLocalization.IsArabic ? $"عقدة ({ClusterSectorCount} قطاعات)" : $"Nœud ({ClusterSectorCount} sect.)")
        : (StandaloneLocalization.IsArabic ? "فردية" : "Isolée");
}

public sealed record CommuneReadinessItem(
    string Commune,
    string WilayaCode,
    int TotalAssets,
    int CoveredAssets,
    double CoveragePct);

public sealed record RescueReadinessResult(
    double ThresholdMin,
    double SpeedKmh,
    double DetourFactor,
    int TotalAssets,
    int CoveredAssets,
    double GlobalCoveragePct,
    double? ProposedLon,
    double? ProposedLat,
    int ProposedNewCoveredCount,
    double ProjectedCoveragePct,
    List<CommuneReadinessItem> ByCommune);

public sealed record LinkQualityReport(
    int TotalLinks,
    int SelfLoops,
    int DuplicatePairs,
    int UnknownSubstitutability,
    List<string> CyclesSummary);

/// <summary>
/// Moteur d’aide à la décision avancé inspiré de ResilienceIC (analyses_resilience.py) :
/// - Priorités de protection & points uniques de défaillance (SPOF)
/// - Analyse de sensibilité Monte Carlo des poids + corrélation de rang de Spearman
/// - Croisement Aléa × Dépendance & grappes spatiales multi-secteurs (Union-Find)
/// - Disponibilité des secours (Protection civile / جاهزية التدخل) & meilleur site proposé
/// - Contrôle qualité des liens (boucles, doublons, cycles de Tarjan)
/// - Récit chronologique de la cascade (قصة الانهيار)
/// </summary>
public static class ResilienceDecisionEngine
{
    private static bool IsCriticalLink(ServiceDependency d, bool prudence) =>
        d.Substitutability <= 0.15 || (prudence && d.Substitutability < 0.50);

    private static Dictionary<string, List<ServiceDependency>> BuildOutAdj(IReadOnlyList<ServiceDependency> deps)
    {
        var map = new Dictionary<string, List<ServiceDependency>>(StringComparer.OrdinalIgnoreCase);
        foreach (var d in deps)
        {
            if (!map.TryGetValue(d.UpstreamServiceId, out var list))
                map[d.UpstreamServiceId] = list = new();
            list.Add(d);
        }
        return map;
    }

    private static HashSet<string> CascadeFromService(
        string startSvcId,
        Dictionary<string, List<ServiceDependency>> adj,
        bool prudence)
    {
        var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var queue = new Queue<string>();
        queue.Enqueue(startSvcId);
        while (queue.Count > 0)
        {
            var cur = queue.Dequeue();
            if (!adj.TryGetValue(cur, out var outs)) continue;
            foreach (var d in outs)
            {
                if (!IsCriticalLink(d, prudence)) continue;
                if (string.Equals(d.DownstreamServiceId, startSvcId, StringComparison.OrdinalIgnoreCase)) continue;
                if (visited.Add(d.DownstreamServiceId))
                    queue.Enqueue(d.DownstreamServiceId);
            }
        }
        return visited;
    }

    private static double ComputeInfraResiliencePct(InfrastructureRecord inf)
    {
        var perf = Math.Clamp(inf.PerformanceRatio, 0, 1);
        var autoScore = Math.Clamp(inf.AutonomyHours / 24.0, 0, 1);
        var stateBonus = inf.CurrentState == "OPERATIONAL" ? 0.20 : inf.CurrentState == "STANDBY" ? 0.15 : inf.CurrentState == "DEGRADED" ? 0.05 : 0.0;
        var vulnInv = 1.0 - Math.Clamp(inf.Vulnerability, 0, 1);
        return Math.Round(Math.Clamp(perf * 0.35 + autoScore * 0.25 + vulnInv * 0.25 + stateBonus, 0, 1) * 100.0, 1);
    }

    private static double ComputeInfraCriticalityPct(InfrastructureRecord inf, int cascadeCount)
    {
        var baseCrit = Math.Clamp(inf.Criticality, 0, 1);
        var cascBoost = Math.Min(0.25, cascadeCount * 0.05);
        return Math.Round(Math.Clamp(baseCrit * 0.78 + cascBoost + inf.Exposure * 0.08, 0, 1) * 100.0, 1);
    }

    private static int PriorityClass(double critPct, double resiPct, double critThresh = 50, double resiThresh = 50)
    {
        var high = critPct >= critThresh;
        var low = resiPct < resiThresh;
        return high && low ? 1 : high ? 2 : low ? 3 : 4;
    }

    public static List<ProtectionPriorityItem> ComputeProtectionPriorities(
        DatabaseSnapshot snap,
        bool prudence = true,
        string sortMode = "RISK")
    {
        var adj = BuildOutAdj(snap.Dependencies);
        var svcByInfra = snap.Services
            .GroupBy(s => s.InfrastructureId, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);
        var svcById = snap.Services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);

        var items = new List<ProtectionPriorityItem>();
        foreach (var inf in snap.Infrastructures)
        {
            var fallenSvcs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var ownSvcs = svcByInfra.TryGetValue(inf.Id, out var list) ? list : [];
            var ownPop = ownSvcs.Sum(s => s.ServedPopulation);
            foreach (var s in ownSvcs)
            {
                foreach (var f in CascadeFromService(s.Id, adj, prudence))
                    fallenSvcs.Add(f);
            }
            foreach (var s in ownSvcs) fallenSvcs.Remove(s.Id);

            var fallenInfras = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var cascPop = 0;
            foreach (var fId in fallenSvcs)
            {
                if (svcById.TryGetValue(fId, out var fs))
                {
                    cascPop += fs.ServedPopulation;
                    fallenInfras.Add(fs.InfrastructureId);
                }
            }
            fallenInfras.Remove(inf.Id);

            var critPct = ComputeInfraCriticalityPct(inf, fallenInfras.Count);
            var resiPct = ComputeInfraResiliencePct(inf);
            var riskIdx = Math.Round(critPct * (100.0 - resiPct) / 100.0, 1);
            var prio = PriorityClass(critPct, resiPct);

            items.Add(new ProtectionPriorityItem(
                0, inf.Id, inf.Code, inf.Name, inf.SectorCode, inf.WilayaCode,
                critPct, resiPct, riskIdx, fallenInfras.Count, cascPop, ownPop + cascPop,
                fallenInfras.Count > 0, prio));
        }

        items = sortMode.ToUpperInvariant() switch
        {
            "POP" => items.OrderByDescending(i => i.TotalPop).ThenByDescending(i => i.CascadeCount).ToList(),
            "CASCADE" => items.OrderByDescending(i => i.CascadeCount).ThenByDescending(i => i.CascadePop).ToList(),
            _ => items.OrderByDescending(i => i.RiskIndex).ThenByDescending(i => i.CascadePop).ToList(),
        };

        return items.Select((it, idx) => it with { Rank = idx + 1 }).ToList();
    }

    public static WeightSensitivityResult RunWeightSensitivity(
        DatabaseSnapshot snap,
        int iterations = 300,
        double amplitude = 0.20,
        int topN = 10,
        int seed = 42)
    {
        var infras = snap.Infrastructures;
        if (infras.Count == 0)
            return new WeightSensitivityResult(iterations, amplitude, topN, 1.0, 1.0, []);

        var adj = BuildOutAdj(snap.Dependencies);
        var svcByInfra = snap.Services
            .GroupBy(s => s.InfrastructureId, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);

        // 4 composantes résilience (R) & 3 composantes criticité (C)
        var rVecs = new List<double[]>();
        var cVecs = new List<double[]>();
        foreach (var inf in infras)
        {
            var cascCount = 0;
            if (svcByInfra.TryGetValue(inf.Id, out var list))
            {
                var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var s in list)
                    foreach (var f in CascadeFromService(s.Id, adj, true)) set.Add(f);
                cascCount = set.Count;
            }
            var stateScore = inf.CurrentState == "OPERATIONAL" ? 1.0 : inf.CurrentState == "STANDBY" ? 0.75 : inf.CurrentState == "DEGRADED" ? 0.45 : 0.15;
            rVecs.Add([Math.Clamp(inf.PerformanceRatio, 0, 1), Math.Clamp(inf.AutonomyHours / 24.0, 0, 1), 1.0 - Math.Clamp(inf.Vulnerability, 0, 1), stateScore]);
            cVecs.Add([Math.Clamp(inf.Criticality, 0, 1), Math.Clamp(inf.Exposure, 0, 1), Math.Min(1.0, cascCount / 5.0)]);
        }

        static (double[] Indices, int[] Ranks, int[] Prios) Eval(List<double[]> rv, List<double[]> cv, double[] wr, double[] wc)
        {
            var n = rv.Count;
            var idx = new double[n];
            var prio = new int[n];
            var sumWr = wr.Sum();
            var sumWc = wc.Sum();
            for (var i = 0; i < n; i++)
            {
                var r = 100.0 * rv[i].Select((v, k) => v * wr[k]).Sum() / sumWr;
                var c = 100.0 * cv[i].Select((v, k) => v * wc[k]).Sum() / sumWc;
                idx[i] = c * (100.0 - r) / 100.0;
                prio[i] = PriorityClass(c, r);
            }
            var order = Enumerable.Range(0, n).OrderByDescending(i => idx[i]).ToArray();
            var ranks = new int[n];
            for (var k = 0; k < n; k++) ranks[order[k]] = k + 1;
            return (idx, ranks, prio);
        }

        var baseRes = Eval(rVecs, cVecs, [1, 1, 1, 1], [1, 1, 1]);
        var n = infras.Count;
        var allRanks = Enumerable.Range(0, n).Select(_ => new List<int>(iterations)).ToArray();
        var topHits = new int[n];
        var samePrio = new int[n];
        var rhos = new List<double>(iterations);
        var rnd = new Random(seed);

        var clampedIter = Math.Clamp(iterations, 50, 2000);
        var amp = Math.Clamp(amplitude, 0.05, 0.50);
        for (var it = 0; it < clampedIter; it++)
        {
            var wr = Enumerable.Range(0, 4).Select(_ => 1.0 - amp + rnd.NextDouble() * 2 * amp).ToArray();
            var wc = Enumerable.Range(0, 3).Select(_ => 1.0 - amp + rnd.NextDouble() * 2 * amp).ToArray();
            var sim = Eval(rVecs, cVecs, wr, wc);
            for (var i = 0; i < n; i++)
            {
                allRanks[i].Add(sim.Ranks[i]);
                if (sim.Ranks[i] <= topN) topHits[i]++;
                if (sim.Prios[i] == baseRes.Prios[i]) samePrio[i]++;
            }
            rhos.Add(Spearman(baseRes.Ranks, sim.Ranks));
        }

        static double Quantile(List<int> vals, double q)
        {
            var s = vals.OrderBy(x => x).ToList();
            if (s.Count == 0) return 0;
            var pos = q * (s.Count - 1);
            var lo = (int)pos;
            var hi = Math.Min(lo + 1, s.Count - 1);
            return Math.Round(s[lo] + (s[hi] - s[lo]) * (pos - lo), 1);
        }

        var ar = StandaloneLocalization.IsArabic;
        var items = new List<WeightSensitivityItem>(n);
        for (var i = 0; i < n; i++)
        {
            var p05 = Quantile(allRanks[i], 0.05);
            var p95 = Quantile(allRanks[i], 0.95);
            var width = p95 - p05;
            var stability = width <= Math.Max(2, 0.10 * n)
                ? (ar ? "مستقر" : "Stable")
                : width <= Math.Max(5, 0.30 * n)
                    ? (ar ? "متوسط الاستقرار" : "Modéré")
                    : (ar ? "حساس للأوزان" : "Sensible");
            items.Add(new WeightSensitivityItem(
                baseRes.Ranks[i], infras[i].Code, infras[i].Name, infras[i].SectorCode,
                Math.Round(baseRes.Indices[i], 1),
                Math.Round(allRanks[i].Average(), 1),
                p05, p95,
                Math.Round(100.0 * topHits[i] / clampedIter, 1),
                Math.Round(100.0 * samePrio[i] / clampedIter, 1),
                stability));
        }

        items = items.OrderBy(x => x.BaseRank).ToList();
        return new WeightSensitivityResult(
            clampedIter, amp, topN,
            rhos.Count > 0 ? Math.Round(rhos.Average(), 3) : 1.0,
            rhos.Count > 0 ? Math.Round(rhos.Min(), 3) : 1.0,
            items);
    }

    private static double Spearman(int[] r1, int[] r2)
    {
        var n = r1.Length;
        if (n < 3) return 1.0;
        double d2 = 0;
        for (var i = 0; i < n; i++)
        {
            var diff = r1[i] - r2[i];
            d2 += diff * diff;
        }
        return 1.0 - (6.0 * d2) / (n * ((double)n * n - 1.0));
    }

    public static List<HazardClusterItem> ComputeHazardDependencyClusters(
        DatabaseSnapshot snap,
        double minRisk = 0.45,
        double radiusMeters = 500,
        bool prudence = true)
    {
        var exposed = snap.Infrastructures
            .Where(i => i.HasCoordinates && Math.Max(i.Exposure, i.Risk) >= minRisk)
            .ToList();
        if (exposed.Count == 0) return [];

        // Union-Find sur distance Haversine
        var parent = exposed.Select(i => i.Id).ToDictionary(id => id, id => id, StringComparer.OrdinalIgnoreCase);
        string Find(string id)
        {
            while (parent[id] != id)
            {
                parent[id] = parent[parent[id]];
                id = parent[id];
            }
            return id;
        }

        for (var i = 0; i < exposed.Count; i++)
        {
            for (var j = i + 1; j < exposed.Count; j++)
            {
                if (HaversineMeters(exposed[i].Lat, exposed[i].Lon, exposed[j].Lat, exposed[j].Lon) <= radiusMeters)
                {
                    var ra = Find(exposed[i].Id);
                    var rb = Find(exposed[j].Id);
                    if (ra != rb) parent[ra] = rb;
                }
            }
        }

        var rootToCluster = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var clusterSectors = new Dictionary<int, HashSet<string>>();
        var infraCluster = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var inf in exposed)
        {
            var r = Find(inf.Id);
            if (!rootToCluster.TryGetValue(r, out var cid))
            {
                cid = rootToCluster.Count + 1;
                rootToCluster[r] = cid;
                clusterSectors[cid] = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            }
            infraCluster[inf.Id] = cid;
            clusterSectors[cid].Add(inf.SectorCode);
        }

        var priorities = ComputeProtectionPriorities(snap, prudence).ToDictionary(p => p.InfraId, StringComparer.OrdinalIgnoreCase);
        return exposed
            .Select(inf =>
            {
                var cid = infraCluster[inf.Id];
                var sc = clusterSectors[cid].Count;
                var pr = priorities.TryGetValue(inf.Id, out var p) ? p : null;
                return new HazardClusterItem(
                    inf.Id, inf.Code, inf.Name, inf.SectorCode, inf.WilayaCode,
                    Math.Round(Math.Max(inf.Exposure, inf.Risk) * 100.0, 1),
                    pr?.CascadeCount ?? 0,
                    pr?.TotalPop ?? 0,
                    cid, sc, sc >= 2);
            })
            .OrderByDescending(x => x.IsMultiSectorNode)
            .ThenByDescending(x => x.ClusterSectorCount)
            .ThenByDescending(x => x.PopAtRisk)
            .ToList();
    }

    public static RescueReadinessResult ComputeRescueReadiness(
        DatabaseSnapshot snap,
        double thresholdMin = 15,
        double speedKmh = 40,
        double detourFactor = 1.3,
        int gridN = 32)
    {
        var targets = snap.Infrastructures.Where(i => i.HasCoordinates).ToList();
        var rescuers = targets
            .Where(i => string.Equals(i.SectorCode, "PRC", StringComparison.OrdinalIgnoreCase)
                        || i.Name.Contains("Protection", StringComparison.OrdinalIgnoreCase)
                        || i.Name.Contains("حماية", StringComparison.OrdinalIgnoreCase)
                        || i.Name.Contains("Secours", StringComparison.OrdinalIgnoreCase))
            .ToList();

        if (targets.Count == 0)
            return new RescueReadinessResult(thresholdMin, speedKmh, detourFactor, 0, 0, 0, null, null, 0, 0, []);

        double AccessMin(double lat1, double lon1, double lat2, double lon2) =>
            (HaversineMeters(lat1, lon1, lat2, lon2) * detourFactor / 1000.0) / Math.Max(5.0, speedKmh) * 60.0;

        var uncovered = new List<InfrastructureRecord>();
        var byCommune = new Dictionary<string, (string Wilaya, int Total, int Covered)>(StringComparer.OrdinalIgnoreCase);
        var coveredCount = 0;

        foreach (var inf in targets)
        {
            var tMin = rescuers.Count == 0 ? double.PositiveInfinity : rescuers.Min(r => AccessMin(inf.Lat, inf.Lon, r.Lat, r.Lon));
            var ok = tMin <= thresholdMin;
            if (ok) coveredCount++;
            else uncovered.Add(inf);

            var key = string.IsNullOrWhiteSpace(inf.CommuneName) ? $"W{inf.WilayaCode}" : inf.CommuneName;
            var cur = byCommune.TryGetValue(key, out var v) ? v : (Wilaya: inf.WilayaCode, Total: 0, Covered: 0);
            byCommune[key] = (cur.Wilaya, cur.Total + 1, cur.Covered + (ok ? 1 : 0));
        }

        double? bestLon = null, bestLat = null;
        var bestGain = 0.0;
        var bestNewCount = 0;
        if (uncovered.Count > 0)
        {
            var minLon = targets.Min(t => t.Lon);
            var maxLon = targets.Max(t => t.Lon);
            var minLat = targets.Min(t => t.Lat);
            var maxLat = targets.Max(t => t.Lat);
            var steps = Math.Clamp(gridN, 12, 50);
            var dLon = Math.Max(0.001, (maxLon - minLon) / steps);
            var dLat = Math.Max(0.001, (maxLat - minLat) / steps);

            for (var ix = 0; ix <= steps; ix++)
            {
                var cLon = minLon + ix * dLon;
                for (var iy = 0; iy <= steps; iy++)
                {
                    var cLat = minLat + iy * dLat;
                    var gain = 0.0;
                    var count = 0;
                    foreach (var u in uncovered)
                    {
                        if (AccessMin(u.Lat, u.Lon, cLat, cLon) <= thresholdMin)
                        {
                            gain += 1.0 + u.Criticality;
                            count++;
                        }
                    }
                    if (count > 0 && gain > bestGain)
                    {
                        bestGain = gain;
                        bestNewCount = count;
                        bestLon = Math.Round(cLon, 5);
                        bestLat = Math.Round(cLat, 5);
                    }
                }
            }
        }

        var communesList = byCommune
            .Select(kv => new CommuneReadinessItem(kv.Key, kv.Value.Wilaya, kv.Value.Total, kv.Value.Covered, Math.Round(100.0 * kv.Value.Covered / kv.Value.Total, 1)))
            .OrderBy(c => c.CoveragePct)
            .ToList();

        return new RescueReadinessResult(
            thresholdMin, speedKmh, detourFactor,
            targets.Count, coveredCount,
            Math.Round(100.0 * coveredCount / targets.Count, 1),
            bestLon, bestLat, bestNewCount,
            Math.Round(100.0 * (coveredCount + bestNewCount) / targets.Count, 1),
            communesList);
    }

    public static LinkQualityReport AuditLinks(DatabaseSnapshot snap)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var selfLoops = 0;
        var dups = 0;
        var unknownSub = 0;
        foreach (var d in snap.Dependencies)
        {
            if (string.Equals(d.UpstreamServiceId, d.DownstreamServiceId, StringComparison.OrdinalIgnoreCase))
                selfLoops++;
            if (!seen.Add($"{d.UpstreamServiceId}->{d.DownstreamServiceId}"))
                dups++;
            if (d.Substitutability <= 0)
                unknownSub++;
        }

        var cycles = SimulationEngine.DetectCycles(snap.Services, snap.Dependencies);
        var cycleCodes = snap.Services.Where(s => cycles.Contains(s.Id)).Select(s => s.Code).Take(12).ToList();
        return new LinkQualityReport(snap.Dependencies.Count, selfLoops, dups, unknownSub, cycleCodes);
    }

    public static string BuildCascadeNarrative(SimulationRunOutput? run, bool isArabic)
    {
        if (run is null)
            return isArabic ? "قم بتشغيل محاكاة لتوليد قصة الانهيار." : "Lancez une simulation pour générer le récit chronologique.";

        var lines = new List<string>();
        foreach (var st in run.CascadingEffects.OrderBy(c => c.ElapsedMin).ThenBy(c => c.StepIndex))
        {
            var h = st.ElapsedMin / 60.0;
            if (isArabic)
            {
                lines.Add(st.BufferDepleted
                    ? $"الساعة {h:F1}: تعطّل {st.DownstreamServiceCode} ({st.PerformanceBefore:P0} ← {st.PerformanceAfter:P0}) نتيجة اعتماده على {st.UpstreamServiceCode} دون بديل كافٍ."
                    : $"الساعة {h:F1}: تأثّر جزئي لـ {st.DownstreamServiceCode} ({st.PerformanceBefore:P0} ← {st.PerformanceAfter:P0}) من {st.UpstreamServiceCode} (مخزون الأمان ممتص جزئياً).");
            }
            else
            {
                lines.Add(st.BufferDepleted
                    ? $"T+{h:F1} h : chute de {st.DownstreamServiceCode} ({st.PerformanceBefore:P0} → {st.PerformanceAfter:P0}) dépendance critique sur {st.UpstreamServiceCode} (tampon épuisé)."
                    : $"T+{h:F1} h : dégradation amortie de {st.DownstreamServiceCode} ({st.PerformanceBefore:P0} → {st.PerformanceAfter:P0}) via {st.UpstreamServiceCode} (secours/tampon actif).");
            }
        }

        foreach (var af in run.AffectedServices.Where(a => a.RecoveryMin.HasValue).OrderBy(a => a.RecoveryMin))
        {
            var rh = af.RecoveryMin!.Value / 60.0;
            lines.Add(isArabic
                ? $"الساعة {rh:F1}: عودة {af.ServiceCode} إلى الخدمة المستقرة."
                : $"T+{rh:F1} h : retour à la normale estimé de {af.ServiceCode}.");
        }

        if (lines.Count == 0)
            return isArabic ? "لم تُسجّل أي تأثيرات متسلسلة في هذا السيناريو." : "Aucun effet en cascade enregistré dans ce scénario.";
        return string.Join(Environment.NewLine, lines);
    }

    public static double HaversineMeters(double lat1, double lon1, double lat2, double lon2)
    {
        const double R = 6371000.0;
        var dLat = (lat2 - lat1) * Math.PI / 180.0;
        var dLon = (lon2 - lon1) * Math.PI / 180.0;
        var a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2)
                + Math.Cos(lat1 * Math.PI / 180.0) * Math.Cos(lat2 * Math.PI / 180.0)
                * Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return R * 2.0 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1.0 - a));
    }
}
