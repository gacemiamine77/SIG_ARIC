using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SigAric.Standalone.Models;

namespace SigAric.Standalone.Services;

/// <summary>
/// Reproduction exacte du moteur déterministe SIG-ARIC (server/simulationEngine.ts) :
/// fonctions de transfert, buffers d'autonomie, délais temporels, substitution,
/// courbe Q(t), 8 dimensions de résilience (الصمود), matrice de couplage et traçage amont/aval.
/// </summary>
public static class SimulationEngine
{
    private static double Clamp01(double v) => double.IsFinite(v) ? Math.Max(0, Math.Min(1, v)) : 0;
    private static double Round3(double v) => Math.Round(v * 1000.0) / 1000.0;

    private static double ApplyTransfer(double upstreamQ, double threshold, string fnType)
    {
        if (upstreamQ >= threshold) return 0;
        var deficit = (threshold - upstreamQ) / Math.Max(threshold, 0.001);
        return fnType switch
        {
            "STEP_THRESHOLD" => upstreamQ < threshold * 0.5 ? 1.0 : Math.Min(1.0, deficit * 1.25),
            "CONCAVE_BUFFER" => Math.Pow(Clamp01(deficit), 0.72),
            "CONVEX_CRITICAL" => Math.Pow(Clamp01(deficit), 1.45),
            _ => Clamp01(deficit),
        };
    }

    private static string ConfidenceToCertainty(string confidence) => confidence switch
    {
        "VERIFIED_FIELD" => "CERTAIN",
        "EXPERT_NORMATIVE" => "ESTIMATED",
        _ => "HYPOTHETICAL",
    };

    private static double ComputeComposite(ResilienceDimensions d, ResilienceWeights w)
    {
        var pairs = new (double Val, double Weight)[]
        {
            (d.Robustness, Math.Max(0, w.Robustness)),
            (d.Redundancy, Math.Max(0, w.Redundancy)),
            (d.Adaptability, Math.Max(0, w.Adaptability)),
            (d.Substitutability, Math.Max(0, w.Substitutability)),
            (d.Continuity, Math.Max(0, w.Continuity)),
            (d.Recovery, Math.Max(0, w.Recovery)),
            (d.Accessibility, Math.Max(0, w.Accessibility)),
            (d.TemporalPerformance, Math.Max(0, w.TemporalPerformance)),
        };
        var sumW = pairs.Sum(p => p.Weight);
        if (sumW <= 0) return 0;
        return Round3(Clamp01(pairs.Sum(p => p.Val * p.Weight) / sumW));
    }

    private static double ComputeSensitivityRange(ResilienceDimensions d, ResilienceWeights w)
    {
        var baseScore = ComputeComposite(d, w);
        double maxDelta = 0;
        var variants = new[]
        {
            w with { Robustness = w.Robustness * 1.2 }, w with { Robustness = w.Robustness * 0.8 },
            w with { Redundancy = w.Redundancy * 1.2 }, w with { Redundancy = w.Redundancy * 0.8 },
            w with { Adaptability = w.Adaptability * 1.2 }, w with { Adaptability = w.Adaptability * 0.8 },
            w with { Substitutability = w.Substitutability * 1.2 }, w with { Substitutability = w.Substitutability * 0.8 },
            w with { Continuity = w.Continuity * 1.2 }, w with { Continuity = w.Continuity * 0.8 },
            w with { Recovery = w.Recovery * 1.2 }, w with { Recovery = w.Recovery * 0.8 },
            w with { Accessibility = w.Accessibility * 1.2 }, w with { Accessibility = w.Accessibility * 0.8 },
            w with { TemporalPerformance = w.TemporalPerformance * 1.2 }, w with { TemporalPerformance = w.TemporalPerformance * 0.8 },
        };
        foreach (var v in variants)
            maxDelta = Math.Max(maxDelta, Math.Abs(ComputeComposite(d, v) - baseScore));
        return Round3(maxDelta);
    }

    public static HashSet<string> DetectCycles(IReadOnlyList<ServiceRecord> services, IReadOnlyList<ServiceDependency> deps)
    {
        var adj = services.ToDictionary(s => s.Id, _ => new List<string>(), StringComparer.OrdinalIgnoreCase);
        foreach (var d in deps)
        {
            if (adj.TryGetValue(d.UpstreamServiceId, out var list))
                list.Add(d.DownstreamServiceId);
        }

        var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var stack = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var inCycle = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var path = new List<string>();

        void Dfs(string u)
        {
            visited.Add(u);
            stack.Add(u);
            path.Add(u);
            if (adj.TryGetValue(u, out var neighbors))
            {
                foreach (var v in neighbors)
                {
                    if (!visited.Contains(v))
                        Dfs(v);
                    else if (stack.Contains(v))
                    {
                        var idx = path.FindIndex(p => p.Equals(v, StringComparison.OrdinalIgnoreCase));
                        if (idx >= 0)
                        {
                            for (var i = idx; i < path.Count; i++)
                                inCycle.Add(path[i]);
                        }
                    }
                }
            }
            path.RemoveAt(path.Count - 1);
            stack.Remove(u);
        }

        foreach (var s in services)
        {
            if (!visited.Contains(s.Id)) Dfs(s.Id);
        }
        return inCycle;
    }

    public static NetworkMetricsResult ComputeNetworkMetrics(
        IReadOnlyList<SectorRecord> sectors,
        IReadOnlyList<ServiceRecord> services,
        IReadOnlyList<ServiceDependency> deps)
    {
        var svcMap = services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var cycles = DetectCycles(services, deps);

        var metrics = services.Select(s =>
        {
            var incoming = deps.Count(d => d.DownstreamServiceId.Equals(s.Id, StringComparison.OrdinalIgnoreCase));
            var outgoing = deps.Where(d => d.UpstreamServiceId.Equals(s.Id, StringComparison.OrdinalIgnoreCase)).ToList();
            var wOut = outgoing.Sum(d => d.Intensity);
            var centrality = outgoing.Count > 0 ? wOut / Math.Max(1, services.Count - 1) : 0;
            return new NetworkNodeMetric(
                s.Id, s.Code, s.Name, s.SectorCode, s.WilayaCode,
                incoming, outgoing.Count, Round3(wOut), Round3(Clamp01(centrality * 2.5)),
                cycles.Contains(s.Id));
        }).OrderByDescending(m => m.WeightedOutInfluence).ToList();

        var sectorCodes = sectors.Count > 0
            ? sectors.Select(s => s.Code).Distinct().ToList()
            : services.Select(s => s.SectorCode).Distinct().OrderBy(x => x).ToList();
        var idxMap = sectorCodes.Select((c, i) => (c, i)).ToDictionary(x => x.c, x => x.i, StringComparer.OrdinalIgnoreCase);
        var vals = new double[sectorCodes.Count, sectorCodes.Count];
        var cnts = new int[sectorCodes.Count, sectorCodes.Count];

        foreach (var d in deps)
        {
            if (!svcMap.TryGetValue(d.UpstreamServiceId, out var u) ||
                !svcMap.TryGetValue(d.DownstreamServiceId, out var v)) continue;
            if (!idxMap.TryGetValue(u.SectorCode, out var i) ||
                !idxMap.TryGetValue(v.SectorCode, out var j)) continue;
            vals[i, j] = Round3(Math.Min(1.0, vals[i, j] + d.Intensity * 0.5));
            cnts[i, j] += 1;
        }

        return new NetworkMetricsResult(metrics, new CouplingMatrixData(sectorCodes, vals, cnts), cycles);
    }

    public static TraceResult Trace(
        TraceDirection direction,
        string originServiceId,
        IReadOnlyList<ServiceRecord> services,
        IReadOnlyList<ServiceDependency> deps)
    {
        var svcMap = services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var cycles = DetectCycles(services, deps);
        var origin = svcMap.TryGetValue(originServiceId, out var os) ? os : null;
        var originCode = origin?.Code ?? originServiceId;

        var visited = new Dictionary<string, (int Depth, double Weight)>(StringComparer.OrdinalIgnoreCase)
        {
            [originServiceId] = (0, 1.0)
        };
        var queue = new Queue<(string Id, int Depth, double Weight)>();
        queue.Enqueue((originServiceId, 0, 1.0));
        var tracedEdges = new List<ServiceDependency>();
        var edgeSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        while (queue.Count > 0)
        {
            var (curr, depth, weight) = queue.Dequeue();
            if (depth >= 8) continue;

            var related = direction == TraceDirection.Downstream
                ? deps.Where(d => d.UpstreamServiceId.Equals(curr, StringComparison.OrdinalIgnoreCase))
                : deps.Where(d => d.DownstreamServiceId.Equals(curr, StringComparison.OrdinalIgnoreCase));

            foreach (var edge in related)
            {
                var nextId = direction == TraceDirection.Downstream ? edge.DownstreamServiceId : edge.UpstreamServiceId;
                var nextWeight = weight * edge.Intensity;
                if (edgeSet.Add(edge.Id))
                    tracedEdges.Add(edge);

                if (!visited.ContainsKey(nextId))
                {
                    visited[nextId] = (depth + 1, nextWeight);
                    queue.Enqueue((nextId, depth + 1, nextWeight));
                }
            }
        }

        var nodes = visited.Select(kv =>
        {
            svcMap.TryGetValue(kv.Key, out var s);
            return new TraceNode(
                kv.Key,
                s?.Code ?? kv.Key,
                s?.Name ?? kv.Key,
                s?.SectorCode ?? "?",
                s?.WilayaCode ?? "?",
                kv.Value.Depth,
                Round3(kv.Value.Weight),
                cycles.Contains(kv.Key));
        }).OrderBy(n => n.Depth).ThenByDescending(n => n.CumulativeWeight).ToList();

        return new TraceResult(direction, originServiceId, originCode, nodes, tracedEdges, cycles);
    }

    public static SimulationRunOutput RunDeterministic(
        SimulationRequest req,
        IReadOnlyList<ServiceRecord> services,
        IReadOnlyList<ServiceDependency> deps,
        IReadOnlyList<AlternativeServiceRecord> alternatives,
        string dataVersionTag = "pg-direct")
    {
        var stepMin = Math.Clamp(req.TimeStepMin <= 0 ? 30 : req.TimeStepMin, 15, 120);
        var horizonHours = Math.Clamp(req.HorizonHours <= 0 ? 48 : req.HorizonHours, 6, 168);
        var totalMinutes = horizonHours * 60;
        var totalSteps = totalMinutes / stepMin;
        var backupMult = req.ReinforcedBackupMultiplier <= 0 ? 1.0 : req.ReinforcedBackupMultiplier;
        var subBoost = Math.Max(0, req.ReinforcedSubstitutionBoost);
        var weights = req.Weights ?? ResilienceWeights.Default;

        var svcMap = services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var incomingDeps = services.ToDictionary(s => s.Id, _ => new List<ServiceDependency>(), StringComparer.OrdinalIgnoreCase);
        var altsByPrimary = services.ToDictionary(s => s.Id, _ => new List<AlternativeServiceRecord>(), StringComparer.OrdinalIgnoreCase);

        foreach (var d in deps)
            if (incomingDeps.TryGetValue(d.DownstreamServiceId, out var l)) l.Add(d);
        foreach (var a in alternatives)
            if (altsByPrimary.TryGetValue(a.PrimaryServiceId, out var l)) l.Add(a);

        var edgeBuffers = deps.ToDictionary(
            d => d.Id,
            d => req.EnableBackups ? d.AutonomyHours * 60.0 * backupMult : 0.0,
            StringComparer.OrdinalIgnoreCase);

        var qHistory = new List<Dictionary<string, double>>();
        var depthMap = services.ToDictionary(s => s.Id, _ => 0, StringComparer.OrdinalIgnoreCase);
        var firstImpactMin = services.ToDictionary(s => s.Id, _ => (int?)null, StringComparer.OrdinalIgnoreCase);
        var recoveryMin = services.ToDictionary(s => s.Id, _ => (int?)null, StringComparer.OrdinalIgnoreCase);
        var minQ = services.ToDictionary(s => s.Id, _ => 1.0, StringComparer.OrdinalIgnoreCase);
        var timeBelowVital = services.ToDictionary(s => s.Id, _ => 0, StringComparer.OrdinalIgnoreCase);
        var backupActivated = services.ToDictionary(s => s.Id, _ => false, StringComparer.OrdinalIgnoreCase);
        var altUsed = services.ToDictionary(s => s.Id, _ => false, StringComparer.OrdinalIgnoreCase);
        var impactCertainty = services.ToDictionary(s => s.Id, _ => "CERTAIN", StringComparer.OrdinalIgnoreCase);

        var cascadingEffects = new List<CascadingEffectStep>();
        var loggedEdgeEvent = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var timeProfile = new List<TimeProfilePoint>();

        for (var step = 0; step <= totalSteps; step++)
        {
            var elapsedMin = step * stepMin;
            var currentQ = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            var directCap = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);

            foreach (var s in services)
            {
                var cap = 1.0;
                foreach (var ev in req.Events)
                {
                    if (!ev.TargetServiceId.Equals(s.Id, StringComparison.OrdinalIgnoreCase)) continue;
                    var endMin = ev.StartOffsetMin + ev.DurationMin;
                    var restoredEnd = endMin + ev.RestorationDelayMin;
                    if (elapsedMin >= ev.StartOffsetMin && elapsedMin < endMin)
                    {
                        cap = Math.Min(cap, 1.0 - Clamp01(ev.DegradationRatio));
                        depthMap[s.Id] = 0;
                        impactCertainty[s.Id] = "CERTAIN";
                    }
                    else if (elapsedMin >= endMin && elapsedMin < restoredEnd && ev.RestorationDelayMin > 0)
                    {
                        var progress = (elapsedMin - endMin) / (double)ev.RestorationDelayMin;
                        var degNow = ev.DegradationRatio * (1.0 - progress);
                        cap = Math.Min(cap, 1.0 - Clamp01(degNow));
                    }
                }

                if (req.EnableSubstitutions && cap < 1.0 && altsByPrimary.TryGetValue(s.Id, out var alts))
                {
                    foreach (var alt in alts)
                    {
                        if (elapsedMin < alt.ActivationDelayMin) continue;
                        var prevAltQ = step > 0 && qHistory[step - 1].TryGetValue(alt.AlternativeServiceId, out var paq) ? paq : 1.0;
                        var effRatio = Math.Min(0.85, alt.MaxSubstitutionRatio + subBoost);
                        var comp = Math.Min(1.0, cap + (1.0 - cap) * effRatio * prevAltQ);
                        if (comp > cap)
                        {
                            cap = comp;
                            altUsed[s.Id] = true;
                        }
                    }
                }
                directCap[s.Id] = cap;
            }

            foreach (var s in services)
            {
                var inDeps = incomingDeps[s.Id];
                if (inDeps.Count == 0)
                {
                    currentQ[s.Id] = Round3(directCap[s.Id]);
                    continue;
                }

                var prevSelfQ = step > 0 && qHistory[step - 1].TryGetValue(s.Id, out var pq) ? pq : 1.0;
                double depPerfMin = 1.0, weightedLoss = 0, totalWeight = 0, maxAltComp = 0;

                foreach (var d in inDeps)
                {
                    var lagSteps = (int)Math.Round(d.TemporalLagMin / (double)stepMin);
                    var refStep = step - Math.Max(1, lagSteps);
                    var upQ = refStep >= 0 && qHistory[refStep].TryGetValue(d.UpstreamServiceId, out var uq) ? uq : 1.0;

                    var rawLoss = ApplyTransfer(upQ, d.Threshold, d.TransferFunction);
                    var bufferDepleted = false;

                    if (rawLoss > 0.02)
                    {
                        var remaining = edgeBuffers[d.Id];
                        if (remaining > 0)
                        {
                            var consumed = Math.Min(remaining, stepMin * (0.65 + 0.35 * rawLoss));
                            edgeBuffers[d.Id] = Math.Max(0, remaining - consumed);
                            backupActivated[s.Id] = true;
                            rawLoss *= 0.12;
                        }
                        else
                        {
                            bufferDepleted = d.AutonomyHours > 0;
                        }

                        if (req.EnableSubstitutions)
                        {
                            var subEff = Math.Min(0.9, d.Substitutability + subBoost);
                            if (subEff > 0.05)
                            {
                                rawLoss *= 1.0 - subEff * 0.55;
                                maxAltComp = Math.Max(maxAltComp, subEff);
                            }
                        }
                    }
                    else
                    {
                        var maxBuf = req.EnableBackups ? d.AutonomyHours * 60.0 * backupMult : 0;
                        var remaining = edgeBuffers[d.Id];
                        if (remaining < maxBuf)
                            edgeBuffers[d.Id] = Math.Min(maxBuf, remaining + stepMin * 0.35);
                    }

                    var effLoss = Clamp01(rawLoss * d.Intensity);
                    var candQ = 1.0 - effLoss;
                    depPerfMin = Math.Min(depPerfMin, candQ);
                    weightedLoss += effLoss * d.Intensity;
                    totalWeight += d.Intensity;

                    if (effLoss > 0.08)
                    {
                        var upDepth = depthMap.TryGetValue(d.UpstreamServiceId, out var ud) ? ud : 0;
                        var newDepth = Math.Min(6, upDepth + 1);
                        if (depthMap[s.Id] == 0 || newDepth < depthMap[s.Id])
                            depthMap[s.Id] = newDepth;

                        var cert = ConfidenceToCertainty(d.Confidence);
                        if (impactCertainty[s.Id] == "CERTAIN" || cert == "HYPOTHETICAL")
                            impactCertainty[s.Id] = cert;

                        var key = $"{d.Id}-{(bufferDepleted ? "dep" : "act")}";
                        if (loggedEdgeEvent.Add(key) && cascadingEffects.Count < 60)
                        {
                            var upSvc = svcMap.TryGetValue(d.UpstreamServiceId, out var us) ? us : null;
                            cascadingEffects.Add(new CascadingEffectStep(
                                step, elapsedMin, newDepth,
                                d.UpstreamServiceId, upSvc?.Code ?? d.UpstreamServiceId,
                                s.Id, s.Code, d.Nature, bufferDepleted,
                                Round3(prevSelfQ), Round3(Math.Min(directCap[s.Id], candQ)), cert,
                                bufferDepleted
                                    ? $"Autonomie locale épuisée sur {s.Name} : perte propagée depuis {upSvc?.Name ?? "amont"} ({d.Nature})."
                                    : $"Dégradation transmise de {upSvc?.Name ?? "amont"} vers {s.Name} (seuil {Math.Round(d.Threshold * 100)} %)."));
                        }
                    }
                }

                if (maxAltComp > 0.4 && depPerfMin < 0.95) altUsed[s.Id] = true;

                var aggDepQ = s.AggregationLogic switch
                {
                    "CRITICAL_AND" => depPerfMin,
                    "REDUNDANT_OR" => 1.0 - (totalWeight > 0 ? weightedLoss / totalWeight : 0) * 0.55,
                    _ => 1.0 - (totalWeight > 0 ? weightedLoss / totalWeight : 0),
                };

                currentQ[s.Id] = Round3(Clamp01(Math.Min(directCap[s.Id], Math.Max(s.DegradedModeRatio * 0.35, aggDepQ))));
            }

            qHistory.Add(currentQ);

            double popWeightedSum = 0, totalPop = 0;
            var secAcc = new Dictionary<string, (double Sum, int Count)>(StringComparer.OrdinalIgnoreCase);

            foreach (var s in services)
            {
                var q = currentQ[s.Id];
                minQ[s.Id] = Math.Min(minQ[s.Id], q);
                if (q < 0.95 && firstImpactMin[s.Id] is null) firstImpactMin[s.Id] = elapsedMin;
                if (q < s.VitalThreshold) timeBelowVital[s.Id] += stepMin;
                if (firstImpactMin[s.Id] is not null && q >= 0.95 && recoveryMin[s.Id] is null) recoveryMin[s.Id] = elapsedMin;

                var wPop = s.EssentialityTier == 1 ? s.ServedPopulation * 1.4 : s.ServedPopulation;
                popWeightedSum += q * wPop;
                totalPop += wPop;

                secAcc.TryGetValue(s.SectorCode, out var acc);
                secAcc[s.SectorCode] = (acc.Sum + q, acc.Count + 1);
            }

            var bySector = secAcc.ToDictionary(kv => kv.Key, kv => Round3(kv.Value.Sum / Math.Max(1, kv.Value.Count)));
            timeProfile.Add(new TimeProfilePoint(
                step, elapsedMin,
                Round3(totalPop > 0 ? popWeightedSum / totalPop : 1.0),
                currentQ, bySector));
        }

        var affected = new List<AffectedServiceResult>();
        var criticalFlags = new List<CriticalBreachFlag>();
        int maxCascadeDepth = 0, affectedPop = 0, affectedHealth = 0;

        foreach (var s in services)
        {
            var mq = Round3(minQ[s.Id]);
            var tbv = timeBelowVital[s.Id];
            var breached = mq < s.VitalThreshold;
            maxCascadeDepth = Math.Max(maxCascadeDepth, depthMap[s.Id]);

            if (mq < 0.95)
            {
                affectedPop += (int)Math.Round(s.ServedPopulation * (1.0 - mq) * 0.65);
                if (s.SectorCode.Equals("SAN", StringComparison.OrdinalIgnoreCase)) affectedHealth++;
            }

            var cert = impactCertainty[s.Id];
            affected.Add(new AffectedServiceResult(
                s.Id, s.Code, s.Name, s.SectorCode, s.WilayaCode,
                mq, s.VitalThreshold, tbv, firstImpactMin[s.Id],
                recoveryMin[s.Id] ?? (mq < 0.95 ? totalMinutes : null),
                backupActivated[s.Id], altUsed[s.Id], s.ServedPopulation, cert, breached));

            if (breached && s.EssentialityTier == 1)
            {
                criticalFlags.Add(new CriticalBreachFlag(
                    s.Id, s.Code, s.Name, s.SectorCode, s.WilayaCode,
                    mq, s.VitalThreshold, tbv, cert,
                    $"Performance minimale ({Math.Round(mq * 100)} %) sous le seuil vital ({Math.Round(s.VitalThreshold * 100)} %) pendant {Math.Round(tbv / 6.0) / 10.0} h."));
            }
        }

        var minTerritoryQ = timeProfile.Count > 0 ? timeProfile.Min(p => p.TerritoryQ) : 1.0;
        var avgTerritoryQ = timeProfile.Count > 0 ? timeProfile.Average(p => p.TerritoryQ) : 1.0;
        var essentialSvcs = services.Where(s => s.EssentialityTier == 1).ToList();
        var redundantCount = essentialSvcs.Count(s =>
            alternatives.Any(a => a.PrimaryServiceId.Equals(s.Id, StringComparison.OrdinalIgnoreCase)) || s.AutonomyHours >= 12);
        var degradedCount = affected.Count(s => s.MinPerformance < 0.95);
        var backupRatio = affected.Count(s => s.BackupActivated || s.AlternativeUsed) / (double)Math.Max(1, degradedCount);
        var subRatio = Math.Min(1.0, alternatives.Sum(a => a.MaxSubstitutionRatio + subBoost) / Math.Max(1.0, essentialSvcs.Count * 0.45));
        var continuityScore = essentialSvcs.Count > 0
            ? essentialSvcs.Average(s => 1.0 - timeBelowVital[s.Id] / (double)Math.Max(1, totalMinutes))
            : 1.0;
        var longestRecoveryMin = affected.Where(s => s.MinPerformance < 0.95).Select(s => s.RecoveryMin ?? totalMinutes).DefaultIfEmpty(0).Max();
        var recoveryScore = Clamp01(1.0 - longestRecoveryMin / (totalMinutes * 1.15));
        var healthSvcs = affected.Where(s => s.SectorCode.Equals("SAN", StringComparison.OrdinalIgnoreCase)).ToList();
        var healthAvg = healthSvcs.Count > 0 ? healthSvcs.Average(s => s.MinPerformance) : avgTerritoryQ;

        var dims = new ResilienceDimensions(
            Round3(Clamp01(minTerritoryQ)),
            Round3(Clamp01(redundantCount / (double)Math.Max(1, essentialSvcs.Count))),
            Round3(Clamp01(0.35 + backupRatio * 0.55)),
            Round3(Clamp01(subRatio)),
            Round3(Clamp01(continuityScore)),
            Round3(recoveryScore),
            Round3(Clamp01(healthAvg * 0.7 + avgTerritoryQ * 0.3)),
            Round3(Clamp01(avgTerritoryQ)));

        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { req, dataVersionTag, engine = "det-v1.0.0" })));
        var paramsHash = Convert.ToHexString(hashBytes).ToLowerInvariant();

        return new SimulationRunOutput
        {
            RunId = $"run-{Guid.NewGuid().ToString("N")[..8]}",
            ScenarioName = req.ScenarioName,
            DataVersionTag = dataVersionTag,
            EngineVersion = "det-v1.0.0",
            ParamsHash = paramsHash,
            ExecutedAt = DateTime.UtcNow.ToString("O"),
            HorizonHours = horizonHours,
            TimeStepMin = stepMin,
            Summary = new SimulationSummary(
                services.Count, degradedCount, criticalFlags.Count,
                Math.Min(5_750_000, affectedPop), affectedHealth,
                Math.Round((longestRecoveryMin / 60.0) * 10.0) / 10.0,
                maxCascadeDepth),
            Dimensions = dims,
            WeightsUsed = weights,
            CompositeScore = ComputeComposite(dims, weights),
            SensitivityRange = ComputeSensitivityRange(dims, weights),
            HasCriticalFailure = criticalFlags.Count > 0,
            CriticalFlags = criticalFlags,
            AffectedServices = affected.OrderBy(a => a.MinPerformance).ToList(),
            CascadingEffects = cascadingEffects,
            TimeProfile = timeProfile,
        };
    }

    public static List<DecisionRecommendation> BuildRecommendations(
        SimulationRunOutput run,
        IReadOnlyList<ContinuityMeasureRecord> measures)
    {
        var recs = new List<DecisionRecommendation>();
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var flag in run.CriticalFlags)
        {
            var match = measures.FirstOrDefault(m => m.SectorCode == flag.SectorCode && m.WilayaCode == flag.WilayaCode && !used.Contains(m.Id))
                     ?? measures.FirstOrDefault(m => m.SectorCode == flag.SectorCode && !used.Contains(m.Id));
            if (match is not null) used.Add(match.Id);

            recs.Add(new DecisionRecommendation(
                "P1_CRITIQUE", flag.SectorCode, flag.WilayaCode, flag.ServiceCode, flag.ServiceName,
                $"Performance minimale {flag.MinPerformance * 100:F0} % (seuil vital {flag.VitalThreshold * 100:F0} %) pendant {flag.TimeBelowVitalMin} min — certitude {flag.ImpactCertainty}.",
                match is not null
                    ? $"Prioriser la mesure {match.Code} (« {match.Title} ») pour augmenter l’autonomie de +{match.AutonomyGainHours} h."
                    : $"Renforcer l’autonomie locale (secours ou redondance) sur {flag.ServiceCode} et vérifier les seuils de bascule avec l’opérateur.",
                $"Version {run.DataVersionTag} · empreinte {run.ParamsHash[..12]}."));
        }

        var weakest = run.Dimensions.AsList().OrderBy(x => x.Value).First();
        if (weakest.Value < 0.72)
        {
            recs.Add(new DecisionRecommendation(
                "P2_RENFORCEMENT", "MULTI", "ALL", weakest.Key.ToUpperInvariant(), $"Dimension {weakest.LabelFr}",
                $"Score normalisé le plus faible : {weakest.Value * 100:F0} % (référence opérationnelle ≥ 72 %).",
                $"Cibler des actions structurelles sur la dimension « {weakest.LabelFr} » (stockage, bouclage, procédures de bascule ou délais d’intervention).",
                $"Sensibilité ±{Math.Round(run.SensitivityRange * 100)} pts."));
        }

        if (recs.Count == 0)
        {
            recs.Add(new DecisionRecommendation(
                "P3_MAINTIEN", "MULTI", "ALL", "TERRITOIRE", "Périmètre évalué",
                "Aucun seuil vital franchi sur la fenêtre simulée.",
                "Maintenir les essais périodiques de secours et documenter les hypothèses terrain lors de la calibration.",
                $"Version {run.DataVersionTag} · empreinte {run.ParamsHash[..12]}."));
        }
        return recs;
    }
}
