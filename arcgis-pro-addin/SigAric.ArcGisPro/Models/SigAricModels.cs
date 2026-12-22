using System.Text.Json.Serialization;

namespace SigAric.ArcGisPro.Models;

public sealed class AddInConfig
{
    public string ApiBaseUrl { get; set; } = "http://localhost:3000/api/v1";
    public string WebAppUrl { get; set; } = "http://localhost:3000";
    public string PortalUrl { get; set; } = string.Empty;
    public string DefaultRoleDemoHeader { get; set; } = "ADMIN_SEC";
    public string DefaultWilayaScope { get; set; } = string.Empty;
    public string EnterpriseInfrastructuresServiceUrl { get; set; } = string.Empty;
    public string EnterpriseDependenciesServiceUrl { get; set; } = string.Empty;
    public string DefaultSdeConnectionFilePath { get; set; } = string.Empty;
    public bool UseAllInfrastructuresView { get; set; }
}

public sealed class HealthResponse
{
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    [JsonPropertyName("environment")]
    public string Environment { get; set; } = string.Empty;

    [JsonPropertyName("dataIsSynthetic")]
    public bool DataIsSynthetic { get; set; }

    [JsonPropertyName("version")]
    public string Version { get; set; } = string.Empty;
}

public sealed class SectorInfo
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("nameFr")]
    public string NameFr { get; set; } = string.Empty;

    [JsonPropertyName("colorHex")]
    public string ColorHex { get; set; } = "#2563EB";
}

public sealed class WilayaInfo
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("nameFr")]
    public string NameFr { get; set; } = string.Empty;
}

public sealed class RoleInfo
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("nameFr")]
    public string NameFr { get; set; } = string.Empty;

    [JsonPropertyName("maxClassification")]
    public string MaxClassification { get; set; } = string.Empty;
}

public sealed class ReferenceResponse
{
    [JsonPropertyName("sectors")]
    public List<SectorInfo> Sectors { get; set; } = new();

    [JsonPropertyName("wilayas")]
    public List<WilayaInfo> Wilayas { get; set; } = new();

    [JsonPropertyName("roles")]
    public List<RoleInfo> Roles { get; set; } = new();

    [JsonPropertyName("services")]
    public List<ServiceSummary> Services { get; set; } = new();

    [JsonPropertyName("defaultWeights")]
    public ResilienceWeights? DefaultWeights { get; set; }
}

public sealed class ServiceSummary
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("infrastructureId")]
    public string InfrastructureId { get; set; } = string.Empty;

    [JsonPropertyName("infrastructureCode")]
    public string InfrastructureCode { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = string.Empty;

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = string.Empty;

    [JsonPropertyName("essentialityTier")]
    public int EssentialityTier { get; set; } = 2;

    [JsonPropertyName("vitalThreshold")]
    public double VitalThreshold { get; set; } = 0.5;

    [JsonPropertyName("servedPopulation")]
    public int ServedPopulation { get; set; }

    [JsonPropertyName("autonomyHours")]
    public double AutonomyHours { get; set; }

    public string DisplayLabel => $"{Code} — {Name} ({SectorCode} · {WilayaCode})";
}

public sealed class InfrastructuresResponse
{
    [JsonPropertyName("items")]
    public List<InfrastructureRecord> Items { get; set; } = new();

    [JsonPropertyName("total")]
    public int Total { get; set; }

    [JsonPropertyName("isSynthetic")]
    public bool IsSynthetic { get; set; }
}

public sealed class InfrastructureRecord
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = string.Empty;

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = string.Empty;

    [JsonPropertyName("communeName")]
    public string CommuneName { get; set; } = string.Empty;

    [JsonPropertyName("lonLat")]
    public double[] LonLat { get; set; } = [];

    [JsonPropertyName("classification")]
    public string Classification { get; set; } = "N1_RESTRICTED";

    [JsonPropertyName("validationStatus")]
    public string ValidationStatus { get; set; } = "PENDING_REVIEW";

    [JsonPropertyName("currentState")]
    public string CurrentState { get; set; } = "OPERATIONAL";

    [JsonPropertyName("performanceRatio")]
    public double PerformanceRatio { get; set; } = 1.0;

    [JsonPropertyName("isSynthetic")]
    public bool IsSynthetic { get; set; } = true;

    [JsonPropertyName("redacted")]
    public bool Redacted { get; set; }

    [JsonPropertyName("quality")]
    public DataQualityInfo? Quality { get; set; }

    public bool HasCoordinates => LonLat is { Length: >= 2 }
        && double.IsFinite(LonLat[0]) && double.IsFinite(LonLat[1]);

    public double Lon => HasCoordinates ? LonLat[0] : 0;
    public double Lat => HasCoordinates ? LonLat[1] : 0;
    public double QualityPercent => Quality is null ? 0 : Quality.Overall * 100.0;
}

public sealed class DataQualityInfo
{
    [JsonPropertyName("overall")]
    public double Overall { get; set; }
}

public sealed class CreateInfrastructureRequest
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = "ENE";

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = "16";

    [JsonPropertyName("lon")]
    public double Lon { get; set; }

    [JsonPropertyName("lat")]
    public double Lat { get; set; }

    [JsonPropertyName("classification")]
    public string Classification { get; set; } = "N1_RESTRICTED";

    [JsonPropertyName("autonomyHours")]
    public double AutonomyHours { get; set; } = 6;
}

public sealed class DependenciesResponse
{
    [JsonPropertyName("dependencies")]
    public List<ServiceDependency> Dependencies { get; set; } = new();

    [JsonPropertyName("metrics")]
    public List<NetworkNodeMetric> Metrics { get; set; } = new();

    [JsonPropertyName("matrix")]
    public CouplingMatrixData? Matrix { get; set; }

    [JsonPropertyName("cycleServiceIds")]
    public List<string> CycleServiceIds { get; set; } = new();

    [JsonPropertyName("isSynthetic")]
    public bool IsSynthetic { get; set; }
}

public sealed class CouplingMatrixData
{
    [JsonPropertyName("sectors")]
    public List<string> Sectors { get; set; } = new();

    [JsonPropertyName("values")]
    public List<List<double>> Values { get; set; } = new();

    [JsonPropertyName("counts")]
    public List<List<int>> Counts { get; set; } = new();
}

public sealed class ServiceDependency
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("upstreamServiceId")]
    public string UpstreamServiceId { get; set; } = string.Empty;

    [JsonPropertyName("downstreamServiceId")]
    public string DownstreamServiceId { get; set; } = string.Empty;

    [JsonPropertyName("typeCode")]
    public string TypeCode { get; set; } = string.Empty;

    [JsonPropertyName("typeNameFr")]
    public string TypeNameFr { get; set; } = string.Empty;

    [JsonPropertyName("nature")]
    public string Nature { get; set; } = "PHYSICAL";

    [JsonPropertyName("intensity")]
    public double Intensity { get; set; } = 0.6;

    [JsonPropertyName("threshold")]
    public double Threshold { get; set; } = 0.5;

    [JsonPropertyName("temporalLagMin")]
    public int TemporalLagMin { get; set; }

    [JsonPropertyName("autonomyHours")]
    public double AutonomyHours { get; set; }

    [JsonPropertyName("substitutability")]
    public double Substitutability { get; set; }

    [JsonPropertyName("transferFunction")]
    public string TransferFunction { get; set; } = "LINEAR";

    [JsonPropertyName("confidence")]
    public string Confidence { get; set; } = "HYPOTHETICAL";

    [JsonPropertyName("validationStatus")]
    public string ValidationStatus { get; set; } = "PENDING_REVIEW";

    [JsonPropertyName("isSynthetic")]
    public bool IsSynthetic { get; set; } = true;

    [JsonPropertyName("rationale")]
    public string Rationale { get; set; } = string.Empty;
}

public sealed class CreateDependencyRequest
{
    [JsonPropertyName("upstreamServiceId")]
    public string UpstreamServiceId { get; set; } = string.Empty;

    [JsonPropertyName("downstreamServiceId")]
    public string DownstreamServiceId { get; set; } = string.Empty;

    [JsonPropertyName("nature")]
    public string Nature { get; set; } = "PHYSICAL";

    [JsonPropertyName("intensity")]
    public double Intensity { get; set; } = 0.7;

    [JsonPropertyName("threshold")]
    public double Threshold { get; set; } = 0.5;

    [JsonPropertyName("autonomyHours")]
    public double AutonomyHours { get; set; } = 4;

    [JsonPropertyName("rationale")]
    public string Rationale { get; set; } = string.Empty;
}

public sealed class NetworkNodeMetric
{
    [JsonPropertyName("serviceId")]
    public string ServiceId { get; set; } = string.Empty;

    [JsonPropertyName("serviceCode")]
    public string ServiceCode { get; set; } = string.Empty;

    [JsonPropertyName("serviceName")]
    public string ServiceName { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = string.Empty;

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = string.Empty;

    [JsonPropertyName("inDegree")]
    public int InDegree { get; set; }

    [JsonPropertyName("outDegree")]
    public int OutDegree { get; set; }

    [JsonPropertyName("weightedOutInfluence")]
    public double WeightedOutInfluence { get; set; }

    [JsonPropertyName("centralityIndex")]
    public double CentralityIndex { get; set; }

    [JsonPropertyName("inCycle")]
    public bool InCycle { get; set; }
}

public sealed class SimulationEventRequest
{
    [JsonPropertyName("targetServiceId")]
    public string TargetServiceId { get; set; } = string.Empty;

    [JsonPropertyName("perturbationType")]
    public string PerturbationType { get; set; } = "TECHNICAL_FAULT";

    [JsonPropertyName("startOffsetMin")]
    public int StartOffsetMin { get; set; }

    [JsonPropertyName("durationMin")]
    public int DurationMin { get; set; } = 1440;

    [JsonPropertyName("degradationRatio")]
    public double DegradationRatio { get; set; } = 0.85;

    [JsonPropertyName("restorationDelayMin")]
    public int RestorationDelayMin { get; set; } = 180;
}

public sealed class SimulationRunRequest
{
    [JsonPropertyName("scenarioName")]
    public string ScenarioName { get; set; } = string.Empty;

    [JsonPropertyName("events")]
    public List<SimulationEventRequest> Events { get; set; } = new();

    [JsonPropertyName("horizonHours")]
    public int HorizonHours { get; set; } = 48;

    [JsonPropertyName("timeStepMin")]
    public int TimeStepMin { get; set; } = 30;

    [JsonPropertyName("enableBackups")]
    public bool EnableBackups { get; set; } = true;

    [JsonPropertyName("enableSubstitutions")]
    public bool EnableSubstitutions { get; set; } = true;

    [JsonPropertyName("compareReinforced")]
    public bool CompareReinforced { get; set; } = true;

    [JsonPropertyName("weights")]
    public ResilienceWeights? Weights { get; set; }
}

public sealed class ResilienceWeights
{
    [JsonPropertyName("robustness")]
    public double Robustness { get; set; } = 0.16;

    [JsonPropertyName("redundancy")]
    public double Redundancy { get; set; } = 0.12;

    [JsonPropertyName("adaptability")]
    public double Adaptability { get; set; } = 0.12;

    [JsonPropertyName("substitutability")]
    public double Substitutability { get; set; } = 0.12;

    [JsonPropertyName("continuity")]
    public double Continuity { get; set; } = 0.16;

    [JsonPropertyName("recovery")]
    public double Recovery { get; set; } = 0.12;

    [JsonPropertyName("accessibility")]
    public double Accessibility { get; set; } = 0.10;

    [JsonPropertyName("temporalPerformance")]
    public double TemporalPerformance { get; set; } = 0.10;
}

public sealed class SimulationApiResponse
{
    [JsonPropertyName("baseline")]
    public SimulationRunSummary Baseline { get; set; } = new();

    [JsonPropertyName("reinforced")]
    public SimulationRunSummary? Reinforced { get; set; }
}

public sealed class SimulationHistoryResponse
{
    [JsonPropertyName("items")]
    public List<SimulationRunSummary> Items { get; set; } = new();
}

public sealed class ResilienceDimensions
{
    [JsonPropertyName("robustness")]
    public double Robustness { get; set; }

    [JsonPropertyName("redundancy")]
    public double Redundancy { get; set; }

    [JsonPropertyName("adaptability")]
    public double Adaptability { get; set; }

    [JsonPropertyName("substitutability")]
    public double Substitutability { get; set; }

    [JsonPropertyName("continuity")]
    public double Continuity { get; set; }

    [JsonPropertyName("recovery")]
    public double Recovery { get; set; }

    [JsonPropertyName("accessibility")]
    public double Accessibility { get; set; }

    [JsonPropertyName("temporalPerformance")]
    public double TemporalPerformance { get; set; }
}

public sealed class CriticalBreachFlag
{
    [JsonPropertyName("serviceId")]
    public string ServiceId { get; set; } = string.Empty;

    [JsonPropertyName("serviceCode")]
    public string ServiceCode { get; set; } = string.Empty;

    [JsonPropertyName("serviceName")]
    public string ServiceName { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = string.Empty;

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = string.Empty;

    [JsonPropertyName("minPerformance")]
    public double MinPerformance { get; set; }

    [JsonPropertyName("vitalThreshold")]
    public double VitalThreshold { get; set; }

    [JsonPropertyName("timeBelowVitalMin")]
    public int TimeBelowVitalMin { get; set; }

    [JsonPropertyName("impactCertainty")]
    public string ImpactCertainty { get; set; } = string.Empty;

    [JsonPropertyName("reason")]
    public string Reason { get; set; } = string.Empty;
}

public sealed class AffectedServiceResult
{
    [JsonPropertyName("serviceId")]
    public string ServiceId { get; set; } = string.Empty;

    [JsonPropertyName("serviceCode")]
    public string ServiceCode { get; set; } = string.Empty;

    [JsonPropertyName("serviceName")]
    public string ServiceName { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = string.Empty;

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = string.Empty;

    [JsonPropertyName("minPerformance")]
    public double MinPerformance { get; set; }

    [JsonPropertyName("vitalThreshold")]
    public double VitalThreshold { get; set; }

    [JsonPropertyName("timeBelowVitalMin")]
    public int TimeBelowVitalMin { get; set; }

    [JsonPropertyName("firstImpactMin")]
    public int? FirstImpactMin { get; set; }

    [JsonPropertyName("recoveryMin")]
    public int? RecoveryMin { get; set; }

    [JsonPropertyName("backupActivated")]
    public bool BackupActivated { get; set; }

    [JsonPropertyName("alternativeUsed")]
    public bool AlternativeUsed { get; set; }

    [JsonPropertyName("servedPopulation")]
    public int ServedPopulation { get; set; }

    [JsonPropertyName("impactCertainty")]
    public string ImpactCertainty { get; set; } = string.Empty;

    [JsonPropertyName("breachedVitalThreshold")]
    public bool BreachedVitalThreshold { get; set; }

    public double MinPerformancePercent => MinPerformance * 100.0;
    public double VitalThresholdPercent => VitalThreshold * 100.0;
    public string MitigationLabel => (BackupActivated, AlternativeUsed) switch
    {
        (true, true) => "Secours + Substitution",
        (true, false) => "Secours activé",
        (false, true) => "Substitution active",
        _ => "Aucune"
    };
}

public sealed class CascadingEffectStep
{
    [JsonPropertyName("stepIndex")]
    public int StepIndex { get; set; }

    [JsonPropertyName("elapsedMin")]
    public int ElapsedMin { get; set; }

    [JsonPropertyName("cascadeDepth")]
    public int CascadeDepth { get; set; }

    [JsonPropertyName("upstreamServiceId")]
    public string UpstreamServiceId { get; set; } = string.Empty;

    [JsonPropertyName("upstreamServiceCode")]
    public string UpstreamServiceCode { get; set; } = string.Empty;

    [JsonPropertyName("downstreamServiceId")]
    public string DownstreamServiceId { get; set; } = string.Empty;

    [JsonPropertyName("downstreamServiceCode")]
    public string DownstreamServiceCode { get; set; } = string.Empty;

    [JsonPropertyName("dependencyNature")]
    public string DependencyNature { get; set; } = string.Empty;

    [JsonPropertyName("bufferDepleted")]
    public bool BufferDepleted { get; set; }

    [JsonPropertyName("performanceBefore")]
    public double PerformanceBefore { get; set; }

    [JsonPropertyName("performanceAfter")]
    public double PerformanceAfter { get; set; }

    [JsonPropertyName("certainty")]
    public string Certainty { get; set; } = string.Empty;

    [JsonPropertyName("explanation")]
    public string Explanation { get; set; } = string.Empty;
}

public sealed class TimeProfilePoint
{
    [JsonPropertyName("stepIndex")]
    public int StepIndex { get; set; }

    [JsonPropertyName("elapsedMin")]
    public int ElapsedMin { get; set; }

    [JsonPropertyName("territoryQ")]
    public double TerritoryQ { get; set; }
}

public sealed class SimulationRunSummary
{
    [JsonPropertyName("runId")]
    public string RunId { get; set; } = string.Empty;

    [JsonPropertyName("scenarioName")]
    public string ScenarioName { get; set; } = string.Empty;

    [JsonPropertyName("dataVersionTag")]
    public string DataVersionTag { get; set; } = string.Empty;

    [JsonPropertyName("engineVersion")]
    public string EngineVersion { get; set; } = string.Empty;

    [JsonPropertyName("executedAt")]
    public string ExecutedAt { get; set; } = string.Empty;

    [JsonPropertyName("horizonHours")]
    public int HorizonHours { get; set; } = 48;

    [JsonPropertyName("timeStepMin")]
    public int TimeStepMin { get; set; } = 30;

    /// <summary>Indice composite normalisé entre 0 et 1 (utilisez CompositeScorePercent pour l'affichage /100).</summary>
    [JsonPropertyName("compositeScore")]
    public double CompositeScore { get; set; }

    [JsonPropertyName("sensitivityRange")]
    public double SensitivityRange { get; set; }

    [JsonPropertyName("hasCriticalFailure")]
    public bool HasCriticalFailure { get; set; }

    [JsonPropertyName("paramsHash")]
    public string ParamsHash { get; set; } = string.Empty;

    [JsonPropertyName("summary")]
    public SimulationMetricsSummary Summary { get; set; } = new();

    [JsonPropertyName("dimensions")]
    public ResilienceDimensions Dimensions { get; set; } = new();

    [JsonPropertyName("criticalFlags")]
    public List<CriticalBreachFlag> CriticalFlags { get; set; } = new();

    [JsonPropertyName("affectedServices")]
    public List<AffectedServiceResult> AffectedServices { get; set; } = new();

    [JsonPropertyName("cascadingEffects")]
    public List<CascadingEffectStep> CascadingEffects { get; set; } = new();

    [JsonPropertyName("timeProfile")]
    public List<TimeProfilePoint> TimeProfile { get; set; } = new();

    public double CompositeScorePercent => CompositeScore <= 1.0 ? CompositeScore * 100.0 : CompositeScore;
}

public sealed class SimulationMetricsSummary
{
    [JsonPropertyName("totalServicesEvaluated")]
    public int TotalServicesEvaluated { get; set; }

    [JsonPropertyName("servicesDegradedCount")]
    public int ServicesDegradedCount { get; set; }

    [JsonPropertyName("servicesCriticalBreach")]
    public int ServicesCriticalBreach { get; set; }

    [JsonPropertyName("affectedPopulationEst")]
    public int AffectedPopulationEst { get; set; }

    [JsonPropertyName("affectedHealthFacilities")]
    public int AffectedHealthFacilities { get; set; }

    [JsonPropertyName("estimatedRecoveryHours")]
    public double EstimatedRecoveryHours { get; set; }

    [JsonPropertyName("maxCascadeDepth")]
    public int MaxCascadeDepth { get; set; }
}

public sealed class ValidationStatusRequest
{
    [JsonPropertyName("status")]
    public string Status { get; set; } = "PENDING_REVIEW";
}

public sealed class AuditLogsResponse
{
    [JsonPropertyName("items")]
    public List<AuditLogEntry> Items { get; set; } = new();
}

public sealed class AuditLogEntry
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("occurredAt")]
    public string OccurredAt { get; set; } = string.Empty;

    [JsonPropertyName("actorRole")]
    public string ActorRole { get; set; } = string.Empty;

    [JsonPropertyName("action")]
    public string Action { get; set; } = string.Empty;

    [JsonPropertyName("moduleCode")]
    public string ModuleCode { get; set; } = string.Empty;

    [JsonPropertyName("outcome")]
    public string Outcome { get; set; } = string.Empty;

    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;
}

public enum TraceDirection
{
    Upstream,
    Downstream
}

public sealed class TraceNodeItem
{
    public string ServiceId { get; set; } = string.Empty;
    public string ServiceCode { get; set; } = string.Empty;
    public string ServiceName { get; set; } = string.Empty;
    public string SectorCode { get; set; } = string.Empty;
    public string WilayaCode { get; set; } = string.Empty;
    public int Depth { get; set; }
    public double CumulativeWeight { get; set; }
    public bool IsCycle { get; set; }
}

public sealed class TraceResult
{
    public string OriginServiceId { get; set; } = string.Empty;
    public string OriginServiceCode { get; set; } = string.Empty;
    public TraceDirection Direction { get; set; }
    public int MaxDepthReached { get; set; }
    public List<TraceNodeItem> Nodes { get; set; } = new();
    public List<ServiceDependency> Edges { get; set; } = new();
    public HashSet<string> CycleServiceIds { get; set; } = new();
}

public sealed class ContinuityMeasuresResponse
{
    [JsonPropertyName("items")]
    public List<ContinuityMeasure> Items { get; set; } = new();
}

public sealed class ContinuityMeasure
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("sectorCode")]
    public string SectorCode { get; set; } = string.Empty;

    [JsonPropertyName("wilayaCode")]
    public string WilayaCode { get; set; } = string.Empty;

    [JsonPropertyName("targetInfraCode")]
    public string TargetInfraCode { get; set; } = string.Empty;

    [JsonPropertyName("measureType")]
    public string MeasureType { get; set; } = string.Empty;

    [JsonPropertyName("autonomyGainHours")]
    public double AutonomyGainHours { get; set; }

    [JsonPropertyName("estimatedCostMDzd")]
    public double EstimatedCostMDzd { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "PROPOSED";

    [JsonPropertyName("notes")]
    public string Notes { get; set; } = string.Empty;
}

public sealed class ImportInfrastructuresRequest
{
    [JsonPropertyName("format")]
    public string Format { get; set; } = "geojson";

    [JsonPropertyName("content")]
    public string Content { get; set; } = string.Empty;

    [JsonPropertyName("dryRun")]
    public bool DryRun { get; set; } = true;

    [JsonPropertyName("sourceLabel")]
    public string SourceLabel { get; set; } = "ARCGIS-PRO";

    [JsonPropertyName("markAsReal")]
    public bool MarkAsReal { get; set; }
}

public sealed class ImportValidationError
{
    [JsonPropertyName("row")]
    public int Row { get; set; }

    [JsonPropertyName("reason")]
    public string Reason { get; set; } = string.Empty;
}

public sealed class ImportBatchResponse
{
    [JsonPropertyName("dryRun")]
    public bool DryRun { get; set; }

    [JsonPropertyName("totalRows")]
    public int TotalRows { get; set; }

    [JsonPropertyName("validCount")]
    public int ValidCount { get; set; }

    [JsonPropertyName("rejectedCount")]
    public int RejectedCount { get; set; }

    [JsonPropertyName("insertedCount")]
    public int InsertedCount { get; set; }

    [JsonPropertyName("checksumSha256")]
    public string ChecksumSha256 { get; set; } = string.Empty;

    [JsonPropertyName("errors")]
    public List<ImportValidationError> Errors { get; set; } = new();
}

public sealed class WmsLayersResponse
{
    [JsonPropertyName("items")]
    public List<ExternalWmsLayer> Items { get; set; } = new();
}

public sealed class ExternalWmsLayer
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("baseUrl")]
    public string BaseUrl { get; set; } = string.Empty;

    [JsonPropertyName("layerName")]
    public string LayerName { get; set; } = string.Empty;

    [JsonPropertyName("version")]
    public string Version { get; set; } = "1.1.1";

    [JsonPropertyName("opacity")]
    public double Opacity { get; set; } = 0.75;

    [JsonPropertyName("isGeoServer")]
    public bool IsGeoServer { get; set; }
}

public sealed class CreateWmsLayerRequest
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("baseUrl")]
    public string BaseUrl { get; set; } = string.Empty;

    [JsonPropertyName("layerName")]
    public string LayerName { get; set; } = string.Empty;

    [JsonPropertyName("version")]
    public string Version { get; set; } = "1.1.1";

    [JsonPropertyName("opacity")]
    public double Opacity { get; set; } = 0.75;
}
