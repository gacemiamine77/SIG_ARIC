using SigAric.ArcGisPro.Models;

namespace SigAric.ArcGisPro.Services;

/// <summary>
/// Moteur local de traçage amont (fournisseurs) / aval (impacts potentiels) avec détection de cycles.
/// Complète le moteur de simulation serveur pour une exploration instantanée sur la carte ArcGIS Pro.
/// </summary>
public sealed class DependencyTraceService
{
    public TraceResult Trace(
        string originServiceId,
        TraceDirection direction,
        IReadOnlyList<ServiceSummary> services,
        IReadOnlyList<ServiceDependency> dependencies,
        IEnumerable<string>? knownCycleServiceIds = null,
        int maxDepth = 6)
    {
        if (string.IsNullOrWhiteSpace(originServiceId))
            throw new ArgumentException("Service d’origine manquant.", nameof(originServiceId));

        var serviceById = services.ToDictionary(s => s.Id, StringComparer.OrdinalIgnoreCase);
        var cycleSet = knownCycleServiceIds is null
            ? new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            : new HashSet<string>(knownCycleServiceIds, StringComparer.OrdinalIgnoreCase);

        serviceById.TryGetValue(originServiceId, out var originSvc);
        var result = new TraceResult
        {
            OriginServiceId = originServiceId,
            OriginServiceCode = originSvc?.Code ?? originServiceId,
            Direction = direction,
            CycleServiceIds = cycleSet
        };

        var visitedDepth = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
        {
            [originServiceId] = 0
        };
        var visitedWeight = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase)
        {
            [originServiceId] = 1.0
        };
        var includedEdgeIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var queue = new Queue<(string ServiceId, int Depth, double Weight)>();
        queue.Enqueue((originServiceId, 0, 1.0));

        while (queue.Count > 0)
        {
            var (currentId, depth, weight) = queue.Dequeue();
            if (depth >= maxDepth)
                continue;

            var neighbors = direction == TraceDirection.Downstream
                ? dependencies.Where(d => d.UpstreamServiceId.Equals(currentId, StringComparison.OrdinalIgnoreCase))
                : dependencies.Where(d => d.DownstreamServiceId.Equals(currentId, StringComparison.OrdinalIgnoreCase));

            foreach (var edge in neighbors)
            {
                var nextId = direction == TraceDirection.Downstream
                    ? edge.DownstreamServiceId
                    : edge.UpstreamServiceId;

                if (includedEdgeIds.Add(edge.Id))
                {
                    result.Edges.Add(edge);
                }

                var nextDepth = depth + 1;
                var nextWeight = Math.Round(weight * Math.Clamp(edge.Intensity, 0.05, 1.0), 3);

                if (visitedDepth.TryGetValue(nextId, out var existingDepth))
                {
                    if (nextId.Equals(originServiceId, StringComparison.OrdinalIgnoreCase) || existingDepth < nextDepth)
                    {
                        cycleSet.Add(nextId);
                    }
                    continue;
                }

                visitedDepth[nextId] = nextDepth;
                visitedWeight[nextId] = nextWeight;
                if (nextDepth > result.MaxDepthReached)
                    result.MaxDepthReached = nextDepth;

                queue.Enqueue((nextId, nextDepth, nextWeight));
            }
        }

        foreach (var (svcId, depth) in visitedDepth.OrderBy(kv => kv.Value).ThenBy(kv => kv.Key))
        {
            serviceById.TryGetValue(svcId, out var svc);
            result.Nodes.Add(new TraceNodeItem
            {
                ServiceId = svcId,
                ServiceCode = svc?.Code ?? svcId,
                ServiceName = svc?.Name ?? svcId,
                SectorCode = svc?.SectorCode ?? "?",
                WilayaCode = svc?.WilayaCode ?? "?",
                Depth = depth,
                CumulativeWeight = visitedWeight.TryGetValue(svcId, out var w) ? w : 1.0,
                IsCycle = cycleSet.Contains(svcId)
            });
        }

        return result;
    }

    public static string FormatNatureFr(string? nature) => nature switch
    {
        "PHYSICAL" => "Physique",
        "DIGITAL_CYBER" => "Télécoms / SCADA",
        "GEOGRAPHIC" => "Géographique",
        "FUNCTIONAL_ORG" => "Organisationnel",
        _ => nature ?? "Inconnu"
    };

    public static string FormatPerturbationFr(string? perturbationType) => perturbationType switch
    {
        "TECHNICAL_FAULT" => "Panne technique",
        "ACCIDENTAL_FAILURE" => "Défaillance accidentelle",
        "SUPPLY_INTERRUPTION" => "Rupture d’approvisionnement",
        "ENVIRONMENTAL_EVENT" => "Aléa environnemental",
        "EXTREME_WEATHER" => "Météo extrême",
        "SERVICE_UNAVAILABILITY" => "Indisponibilité de service",
        "TRANSPORT_DISRUPTION" => "Coupure transport",
        "TELECOM_DISRUPTION" => "Coupure télécoms",
        "MULTIPLE_FAILURE" => "Pannes multiples",
        _ => perturbationType ?? "Inconnu"
    };
}
