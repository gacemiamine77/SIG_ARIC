namespace SigAric.Standalone.Models;

public sealed record SectorRecord(
    string Code,
    string NameFr,
    string ColorHex,
    int DisplayOrder);

public sealed record WilayaRecord(
    string Code,
    string NameFr,
    string? NameAr,
    string RegionCode,
    int MetricCrsEpsg,
    int PopulationEst,
    double AreaKm2,
    double CenterLon,
    double CenterLat,
    string? BoundaryGeoJson);

public sealed record CommuneRecord(
    string Code,
    string WilayaCode,
    string NameFr,
    string? NameAr,
    int PopulationEst,
    double CenterLon,
    double CenterLat,
    string? BoundaryGeoJson);

public sealed class InfrastructureRecord
{
    public string Id { get; set; } = "";
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string SectorCode { get; set; } = "ENE";
    public string CategoryName { get; set; } = "Actif critique";
    public string TypeName { get; set; } = "Infrastructure";
    public string OwnerName { get; set; } = "Opérateur public";
    public string WilayaCode { get; set; } = "31";
    public string CommuneCode { get; set; } = "3101";
    public string CommuneName { get; set; } = "Oran";
    public double Lon { get; set; }
    public double Lat { get; set; }
    public string Classification { get; set; } = "N1_RESTRICTED";
    public string ValidationStatus { get; set; } = "PENDING_REVIEW";
    public string CurrentState { get; set; } = "OPERATIONAL";
    public double PerformanceRatio { get; set; } = 1.0;
    public int CommissioningYear { get; set; } = 2020;
    public double AutonomyHours { get; set; } = 6.0;
    public bool IsSynthetic { get; set; } = true;
    public string SourceCode { get; set; } = "SRC-ARCGIS-PRO";
    public double QualityOverall { get; set; } = 0.88;
    public double Criticality { get; set; } = 0.72;
    public double Vulnerability { get; set; } = 0.50;
    public double Exposure { get; set; } = 0.45;
    public double Risk { get; set; } = 0.48;

    public bool HasCoordinates =>
        double.IsFinite(Lon) && double.IsFinite(Lat) && (Math.Abs(Lon) > 0.0001 || Math.Abs(Lat) > 0.0001);

    public string DisplayLabel => $"{Code} — {Name} ({SectorCode} · W{WilayaCode})";
}

public sealed class ServiceRecord
{
    public string Id { get; set; } = "";
    public string Code { get; set; } = "";
    public string InfrastructureId { get; set; } = "";
    public string InfrastructureCode { get; set; } = "";
    public string SectorCode { get; set; } = "ENE";
    public string WilayaCode { get; set; } = "31";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "u";
    public int EssentialityTier { get; set; } = 1;
    public double VitalThreshold { get; set; } = 0.55;
    public double NominalCapacity { get; set; } = 100.0;
    public int ServedPopulation { get; set; } = 50000;
    public double AutonomyHours { get; set; } = 6.0;
    public double DegradedModeRatio { get; set; } = 0.25;
    public string AggregationLogic { get; set; } = "WEIGHTED_SUM";
    public string Confidence { get; set; } = "EXPERT_NORMATIVE";
    public bool IsSynthetic { get; set; } = true;

    public string DisplayLabel => $"{Code} — {Name} ({SectorCode})";
}

public sealed class ServiceDependency
{
    public string Id { get; set; } = "";
    public string UpstreamServiceId { get; set; } = "";
    public string DownstreamServiceId { get; set; } = "";
    public string UpstreamCode { get; set; } = "";
    public string DownstreamCode { get; set; } = "";
    public string TypeCode { get; set; } = "PHYSICAL";
    public string TypeNameFr { get; set; } = "Flux physique";
    public string Nature { get; set; } = "PHYSICAL";
    public double Intensity { get; set; } = 0.70;
    public double Threshold { get; set; } = 0.50;
    public int TemporalLagMin { get; set; } = 15;
    public double AutonomyHours { get; set; } = 4.0;
    public double Substitutability { get; set; } = 0.25;
    public string TransferFunction { get; set; } = "LINEAR";
    public string Confidence { get; set; } = "EXPERT_NORMATIVE";
    public string ValidationStatus { get; set; } = "PENDING_REVIEW";
    public bool IsSynthetic { get; set; } = true;
    public string Rationale { get; set; } = "";

    public string FlowLabel => $"{UpstreamCode} → {DownstreamCode}";
}

public sealed record AlternativeServiceRecord(
    string Id,
    string PrimaryServiceId,
    string AlternativeServiceId,
    double MaxSubstitutionRatio,
    int ActivationDelayMin,
    double SustainableDurationHours,
    int PriorityRank,
    string Notes);

public sealed record ContinuityMeasureRecord(
    string Id,
    string Code,
    string Title,
    string SectorCode,
    string WilayaCode,
    string Status,
    double AutonomyGainHours,
    double EstimatedCostMDzd);

public sealed class ManagedUserRecord
{
    public string Id { get; set; } = "";
    public string Username { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string Role { get; set; } = "ANALYST_SIG";
    public string? WilayaScope { get; set; }
    public bool Active { get; set; } = true;
    public string SaltHex { get; set; } = "";
    public string HashHex { get; set; } = "";
    public string CreatedAt { get; set; } = "";
}

public sealed record AdminCredentialRecord(string Username, string SaltHex, string HashHex);

public sealed record AuditLogRecord(
    string Id,
    string OccurredAt,
    string ActorRole,
    string? ActorScopeWilaya,
    string Action,
    string ModuleCode,
    string EntityType,
    string Classification,
    string Outcome,
    string Summary);

public sealed class DatabaseSnapshot
{
    public List<SectorRecord> Sectors { get; set; } = new();
    public List<WilayaRecord> Wilayas { get; set; } = new();
    public List<CommuneRecord> Communes { get; set; } = new();
    public List<InfrastructureRecord> Infrastructures { get; set; } = new();
    public List<ServiceRecord> Services { get; set; } = new();
    public List<ServiceDependency> Dependencies { get; set; } = new();
    public List<AlternativeServiceRecord> Alternatives { get; set; } = new();
    public List<ContinuityMeasureRecord> ContinuityMeasures { get; set; } = new();
    public List<ManagedUserRecord> Users { get; set; } = new();
    public List<AuditLogRecord> AuditLogs { get; set; } = new();
    public AdminCredentialRecord? AdminCredential { get; set; }
    public DateTime LoadedAt { get; set; } = DateTime.Now;
}

public sealed class ConnectionSettings
{
    public string SdeFilePath { get; set; } = "";
    public string DatabaseUrl { get; set; } = "";
    public string Host { get; set; } = "";
    public int Port { get; set; } = 5432;
    public string Database { get; set; } = "neondb";
    public string Username { get; set; } = "";
    public string Password { get; set; } = "";
    public string SslMode { get; set; } = "prefer";
    public bool RejectUnauthorized { get; set; } = false;
    public string AdminUsername { get; set; } = "admin";
    public bool DataIsReal { get; set; }
}

// ============================================================================
// Modèles de simulation, résilience (الصمود — 8 dimensions) et traçage
// ============================================================================

public sealed record ResilienceWeights(
    double Robustness,
    double Redundancy,
    double Adaptability,
    double Substitutability,
    double Continuity,
    double Recovery,
    double Accessibility,
    double TemporalPerformance)
{
    public static ResilienceWeights Default => new(0.16, 0.12, 0.12, 0.10, 0.16, 0.12, 0.10, 0.12);
}

public sealed record ResilienceDimensions(
    double Robustness,
    double Redundancy,
    double Adaptability,
    double Substitutability,
    double Continuity,
    double Recovery,
    double Accessibility,
    double TemporalPerformance)
{
    public IReadOnlyList<(string Key, string LabelFr, double Value)> AsList() =>
    [
        ("robustness", "Robustesse", Robustness),
        ("redundancy", "Redondance", Redundancy),
        ("adaptability", "Adaptabilité", Adaptability),
        ("substitutability", "Substituabilité", Substitutability),
        ("continuity", "Continuité", Continuity),
        ("recovery", "Récupération", Recovery),
        ("accessibility", "Accessibilité", Accessibility),
        ("temporalPerformance", "Performance temporelle", TemporalPerformance),
    ];
}

public sealed class SimulationEventInput
{
    public string TargetServiceId { get; set; } = "";
    public int StartOffsetMin { get; set; } = 0;
    public int DurationMin { get; set; } = 480;
    public int RestorationDelayMin { get; set; } = 240;
    public double DegradationRatio { get; set; } = 0.85;
}

public sealed class SimulationRequest
{
    public string ScenarioName { get; set; } = "Simulation ArcGIS Pro";
    public int HorizonHours { get; set; } = 48;
    public int TimeStepMin { get; set; } = 30;
    public bool EnableBackups { get; set; } = true;
    public bool EnableSubstitutions { get; set; } = true;
    public double ReinforcedBackupMultiplier { get; set; } = 1.0;
    public double ReinforcedSubstitutionBoost { get; set; } = 0.0;
    public List<SimulationEventInput> Events { get; set; } = new();
    public ResilienceWeights Weights { get; set; } = ResilienceWeights.Default;
}

public sealed record TimeProfilePoint(
    int StepIndex,
    int ElapsedMin,
    double TerritoryQ,
    Dictionary<string, double> ByService,
    Dictionary<string, double> BySector);

public sealed record AffectedServiceResult(
    string ServiceId,
    string ServiceCode,
    string ServiceName,
    string SectorCode,
    string WilayaCode,
    double MinPerformance,
    double VitalThreshold,
    int TimeBelowVitalMin,
    int? FirstImpactMin,
    int? RecoveryMin,
    bool BackupActivated,
    bool AlternativeUsed,
    int ServedPopulation,
    string ImpactCertainty,
    bool BreachedVitalThreshold)
{
    public string MinPerfText => $"{MinPerformance * 100:F0} %";
    public string ThresholdText => $"{VitalThreshold * 100:F0} %";
    public string StatusText => BreachedVitalThreshold ? "ALERTE CRITIQUE" : MinPerformance < 0.95 ? "DÉGRADÉ" : "NOMINAL";
}

public sealed record CriticalBreachFlag(
    string ServiceId,
    string ServiceCode,
    string ServiceName,
    string SectorCode,
    string WilayaCode,
    double MinPerformance,
    double VitalThreshold,
    int TimeBelowVitalMin,
    string ImpactCertainty,
    string Reason);

public sealed record CascadingEffectStep(
    int StepIndex,
    int ElapsedMin,
    int CascadeDepth,
    string UpstreamServiceId,
    string UpstreamServiceCode,
    string DownstreamServiceId,
    string DownstreamServiceCode,
    string DependencyNature,
    bool BufferDepleted,
    double PerformanceBefore,
    double PerformanceAfter,
    string Certainty,
    string Explanation);

public sealed record SimulationSummary(
    int TotalServicesEvaluated,
    int ServicesDegradedCount,
    int ServicesCriticalBreach,
    int AffectedPopulationEst,
    int AffectedHealthFacilities,
    double EstimatedRecoveryHours,
    int MaxCascadeDepth);

public sealed class SimulationRunOutput
{
    public string RunId { get; set; } = "";
    public string ScenarioName { get; set; } = "";
    public string DataVersionTag { get; set; } = "pg-direct";
    public string EngineVersion { get; set; } = "det-v1.0.0";
    public string ParamsHash { get; set; } = "";
    public string ExecutedAt { get; set; } = "";
    public int HorizonHours { get; set; }
    public int TimeStepMin { get; set; }
    public SimulationSummary Summary { get; set; } = new(0, 0, 0, 0, 0, 0, 0);
    public ResilienceDimensions Dimensions { get; set; } = new(1, 1, 1, 1, 1, 1, 1, 1);
    public ResilienceWeights WeightsUsed { get; set; } = ResilienceWeights.Default;
    public double CompositeScore { get; set; }
    public double SensitivityRange { get; set; }
    public bool HasCriticalFailure { get; set; }
    public List<CriticalBreachFlag> CriticalFlags { get; set; } = new();
    public List<AffectedServiceResult> AffectedServices { get; set; } = new();
    public List<CascadingEffectStep> CascadingEffects { get; set; } = new();
    public List<TimeProfilePoint> TimeProfile { get; set; } = new();
}

public sealed record NetworkNodeMetric(
    string ServiceId,
    string ServiceCode,
    string ServiceName,
    string SectorCode,
    string WilayaCode,
    int InDegree,
    int OutDegree,
    double WeightedOutInfluence,
    double CentralityIndex,
    bool InCycle);

public sealed record CouplingMatrixData(
    List<string> Sectors,
    double[,] Values,
    int[,] Counts);

public sealed record NetworkMetricsResult(
    List<NetworkNodeMetric> Metrics,
    CouplingMatrixData Matrix,
    HashSet<string> CycleServiceIds);

public enum TraceDirection
{
    Upstream,
    Downstream
}

public sealed record TraceNode(
    string ServiceId,
    string ServiceCode,
    string ServiceName,
    string SectorCode,
    string WilayaCode,
    int Depth,
    double CumulativeWeight,
    bool IsCycle);

public sealed record TraceResult(
    TraceDirection Direction,
    string OriginServiceId,
    string OriginServiceCode,
    List<TraceNode> Nodes,
    List<ServiceDependency> Edges,
    HashSet<string> CycleServiceIds);

public sealed record ResetScopeOption(string Key, string LabelFr, string Description, bool IsSelected = false);

public sealed record DecisionRecommendation(
    string Priority,
    string SectorCode,
    string WilayaCode,
    string TargetServiceCode,
    string TargetServiceName,
    string Observation,
    string Action,
    string Assumptions);
