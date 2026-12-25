export type SecurityClassification = 'N0_PUBLIC' | 'N1_RESTRICTED' | 'N2_SENSITIVE' | 'N3_CRITICAL';
export type ValidationStatus = 'DRAFT' | 'PENDING_REVIEW' | 'VALIDATED' | 'DEPRECATED' | 'REJECTED';
export type ConfidenceLevel = 'VERIFIED_FIELD' | 'EXPERT_NORMATIVE' | 'INFERRED_MODEL' | 'HYPOTHETICAL';
export type OperationalState = 'OPERATIONAL' | 'DEGRADED' | 'MAINTENANCE' | 'STANDBY' | 'OUT_OF_SERVICE';
export type DependencyNature = 'PHYSICAL' | 'DIGITAL_CYBER' | 'GEOGRAPHIC' | 'FUNCTIONAL_ORG';
export type TransferFunctionType = 'LINEAR' | 'STEP_THRESHOLD' | 'CONCAVE_BUFFER' | 'CONVEX_CRITICAL';
export type AggregationLogic = 'CRITICAL_AND' | 'WEIGHTED_SUM' | 'REDUNDANT_OR';
export type PerturbationType =
  | 'TECHNICAL_FAULT'
  | 'ACCIDENTAL_FAILURE'
  | 'SUPPLY_INTERRUPTION'
  | 'ENVIRONMENTAL_EVENT'
  | 'EARTHQUAKE'
  | 'FLOOD'
  | 'EXTREME_WEATHER'
  | 'SERVICE_UNAVAILABILITY'
  | 'TRANSPORT_DISRUPTION'
  | 'TELECOM_DISRUPTION'
  | 'MULTIPLE_FAILURE'
  | 'ENEMY_SABOTAGE'
  | 'SECOND_STRIKE';
export type ConsequenceCertainty = 'CERTAIN' | 'ESTIMATED' | 'HYPOTHETICAL';
export type RoleCode = 'ADMIN_SEC' | 'ANALYST_GIS' | 'MODELER' | 'DECISION' | 'AUDITOR';

export interface Sector {
  code: string;
  nameFr: string;
  colorHex: string;
  displayOrder: number;
}

export type MultiPolygonCoords = Array<Array<Array<[number, number]>>>;

export interface HazardZone {
  label: string;
  source: 'RADIUS' | 'DRAWN' | 'GEOJSON' | 'COMMUNE' | 'WILAYA';
  perturbationType: PerturbationType;
  centerLonLat?: [number, number];
  radiusKm?: number;
  multiPolygon: MultiPolygonCoords;
}

export interface Wilaya {
  code: string;
  nameFr: string;
  nameAr?: string;
  regionCode: string;
  metricCrsEpsg: number;
  populationEst: number;
  areaKm2: number;
  centerLonLat: [number, number];
  boundary?: MultiPolygonCoords;
}

export interface Commune {
  code: string;
  wilayaCode: string;
  nameFr: string;
  nameAr?: string;
  populationEst: number;
  centerLonLat: [number, number];
  boundary?: MultiPolygonCoords;
}

export interface RoleDefinition {
  code: RoleCode;
  nameFr: string;
  description: string;
  maxClassification: SecurityClassification;
  permissions: string[];
}

export interface ManagedUserAccount {
  id: string;
  username: string;
  displayName: string;
  role: RoleCode;
  wilayaScope: string;
  active: boolean;
  createdAt: string;
  isPrimaryAdmin?: boolean;
}

export interface DataVersion {
  versionTag: string;
  environment: 'DEV' | 'DEMO' | 'PROD';
  description: string;
  isFrozen: boolean;
  isSynthetic: boolean;
  createdAt: string;
}

export interface InfraComponent {
  code: string;
  name: string;
  kind: string;
  isBackup: boolean;
  redundancyCount: number;
  autonomyHours: number;
  state: OperationalState;
}

export interface AssessmentScores {
  criticality: number;
  vulnerability: number;
  exposure: number;
  risk: number;
  uncertaintyBand: number;
  hazardName: string;
}

export interface DataQualityScore {
  completeness: number;
  positional: number;
  consistency: number;
  timeliness: number;
  overall: number;
}

export interface InfrastructureRecord {
  id: string;
  code: string;
  name: string;
  sectorCode: string;
  categoryName: string;
  typeName: string;
  ownerName: string;
  wilayaCode: string;
  communeCode: string;
  communeName: string;
  lonLat: [number, number];
  footprintPolygon?: Array<[number, number]>;
  classification: SecurityClassification;
  validationStatus: ValidationStatus;
  currentState: OperationalState;
  performanceRatio: number;
  commissioningYear: number;
  isSynthetic: boolean;
  sourceCode: string;
  components: InfraComponent[];
  quality: DataQualityScore;
  assessment: AssessmentScores;
  redacted?: boolean;
}

export interface ServiceRecord {
  id: string;
  code: string;
  infrastructureId: string;
  infrastructureCode: string;
  sectorCode: string;
  wilayaCode: string;
  name: string;
  unit: string;
  essentialityTier: 1 | 2 | 3;
  vitalThreshold: number;
  nominalCapacity: number;
  servedPopulation: number;
  autonomyHours: number;
  degradedModeRatio: number;
  aggregationLogic: AggregationLogic;
  confidence: ConfidenceLevel;
  isSynthetic: boolean;
}

export interface ServiceDependency {
  id: string;
  upstreamServiceId: string;
  downstreamServiceId: string;
  typeCode: string;
  typeNameFr: string;
  nature: DependencyNature;
  intensity: number;
  threshold: number;
  temporalLagMin: number;
  autonomyHours: number;
  substitutability: number;
  transferFunction: TransferFunctionType;
  confidence: ConfidenceLevel;
  validationStatus: ValidationStatus;
  isSynthetic: boolean;
  rationale: string;
}

export interface AlternativeService {
  id: string;
  primaryServiceId: string;
  alternativeServiceId: string;
  maxSubstitutionRatio: number;
  activationDelayMin: number;
  sustainableDurationHours: number;
  priorityRank: number;
  notes: string;
}

export interface TransportCorridor {
  code: string;
  name: string;
  mode: 'MOTORWAY' | 'NATIONAL_ROAD' | 'RAIL';
  coordinates: Array<[number, number]>;
}

export interface NetworkNodeMetric {
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  sectorCode: string;
  wilayaCode: string;
  inDegree: number;
  outDegree: number;
  weightedOutInfluence: number;
  centralityIndex: number;
  inCycle: boolean;
}

export interface CouplingMatrixData {
  sectors: string[];
  values: number[][];
  counts: number[][];
}

export interface ResilienceWeights {
  robustness: number;
  redundancy: number;
  adaptability: number;
  substitutability: number;
  continuity: number;
  recovery: number;
  accessibility: number;
  temporalPerformance: number;
}

export interface ResilienceDimensions {
  robustness: number;
  redundancy: number;
  adaptability: number;
  substitutability: number;
  continuity: number;
  recovery: number;
  accessibility: number;
  temporalPerformance: number;
}

export interface CriticalBreachFlag {
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  sectorCode: string;
  wilayaCode: string;
  minPerformance: number;
  vitalThreshold: number;
  timeBelowVitalMin: number;
  impactCertainty: ConsequenceCertainty;
  reason: string;
}

export type InterventionAgency =
  | 'DGPC'
  | 'GENDARMERIE'
  | 'ADE'
  | 'SONELGAZ'
  | 'POLICE'
  | 'SAMU'
  | 'ANP';

export type InterventionStatus = 'STANDBY' | 'EN_ROUTE' | 'DEPLOYED' | 'COMPLETED';

export interface CrisisInterventionInput {
  id: string;
  agency: InterventionAgency;
  targetInfraId: string;
  targetServiceId?: string;
  arrivalMin: number;
  status: InterventionStatus;
  protectsAgainstSecondStrike?: boolean;
  roleNote?: string;
  // Optional per-unit configurable overrides (fallback to agency defaults)
  restorationSpeedup?: number;
  autonomyBonusHours?: number;
  sabotageMitigation?: number;
  secondStrikeMitigation?: number;
  perimeterRadiusM?: number;
}

export interface InterventionEffectSummary {
  activeAgencies: number;
  deployedCount: number;
  sabotageMitigated: boolean;
  secondStrikeDetected: boolean;
  secondStrikeMitigatedByAnp: boolean;
  restorationGainPct: number;
  autonomyBonusHours: number;
  notes: string[];
}

export interface SimulationEventInput {
  targetServiceId: string;
  perturbationType: PerturbationType;
  startOffsetMin: number;
  durationMin: number;
  degradationRatio: number;
  restorationDelayMin: number;
  isSecondStrike?: boolean;
}

export interface SimulationRequest {
  scenarioName: string;
  events: SimulationEventInput[];
  horizonHours: number;
  timeStepMin: number;
  enableBackups: boolean;
  enableSubstitutions: boolean;
  reinforcedBackupMultiplier?: number;
  reinforcedSubstitutionBoost?: number;
  weights?: ResilienceWeights;
  compareReinforced?: boolean;
  interventions?: CrisisInterventionInput[];
  secondStrikeEnabled?: boolean;
  secondStrikeOffsetHours?: number;
  secondStrikeDegradation?: number;
}

export interface AffectedServiceResult {
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  sectorCode: string;
  wilayaCode: string;
  minPerformance: number;
  vitalThreshold: number;
  timeBelowVitalMin: number;
  firstImpactMin: number | null;
  recoveryMin: number | null;
  backupActivated: boolean;
  alternativeUsed: boolean;
  servedPopulation: number;
  impactCertainty: ConsequenceCertainty;
  breachedVitalThreshold: boolean;
}

export interface CascadingEffectStep {
  stepIndex: number;
  elapsedMin: number;
  cascadeDepth: number;
  upstreamServiceId: string;
  upstreamServiceCode: string;
  downstreamServiceId: string;
  downstreamServiceCode: string;
  dependencyNature: DependencyNature;
  bufferDepleted: boolean;
  performanceBefore: number;
  performanceAfter: number;
  certainty: ConsequenceCertainty;
  explanation: string;
}

export interface TimeProfilePoint {
  stepIndex: number;
  elapsedMin: number;
  territoryQ: number;
  byService: Record<string, number>;
  bySector: Record<string, number>;
}

export interface SimulationRunOutput {
  runId: string;
  scenarioName: string;
  dataVersionTag: string;
  engineVersion: string;
  paramsHash: string;
  executedAt: string;
  horizonHours: number;
  timeStepMin: number;
  summary: {
    totalServicesEvaluated: number;
    servicesDegradedCount: number;
    servicesCriticalBreach: number;
    affectedPopulationEst: number;
    affectedHealthFacilities: number;
    estimatedRecoveryHours: number;
    maxCascadeDepth: number;
  };
  dimensions: ResilienceDimensions;
  weightsUsed: ResilienceWeights;
  compositeScore: number;
  sensitivityRange: number;
  hasCriticalFailure: boolean;
  criticalFlags: CriticalBreachFlag[];
  affectedServices: AffectedServiceResult[];
  cascadingEffects: CascadingEffectStep[];
  timeProfile: TimeProfilePoint[];
  interventionSummary?: InterventionEffectSummary;
}

export interface SimulationApiResponse {
  baseline: SimulationRunOutput;
  reinforced?: SimulationRunOutput;
}

export interface AuditLogEntry {
  id: string;
  occurredAt: string;
  actorRole: RoleCode;
  actorScopeWilaya: string | null;
  action: string;
  moduleCode: string;
  entityType: string;
  classification: SecurityClassification;
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
  summary: string;
}

export type ContinuityMeasureStatus = 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'DEPLOYED';

export interface ContinuityMeasure {
  id: string;
  code: string;
  title: string;
  sectorCode: string;
  wilayaCode: string;
  targetInfraCode: string;
  measureType: 'BACKUP_POWER' | 'REDUNDANT_LINK' | 'STRATEGIC_STOCK' | 'MOBILE_UNIT' | 'BYPASS_PROCEDURE' | 'REINFORCEMENT';
  autonomyGainHours: number;
  estimatedCostMDzd: number;
  status: ContinuityMeasureStatus;
  notes: string;
}

export interface DecisionRecommendation {
  id: string;
  priority: 'P1_CRITIQUE' | 'P2_RENFORCEMENT' | 'P3_MAINTIEN';
  sectorCode: string;
  wilayaCode: string;
  targetServiceCode: string;
  targetServiceName: string;
  observation: string;
  action: string;
  linkedMeasure: {
    code: string;
    title: string;
    status: ContinuityMeasureStatus;
    autonomyGainHours: number;
    estimatedCostMDzd: number;
  } | null;
  assumptions: string;
}

export interface DecisionReport {
  reportId: string;
  generatedAt: string;
  watermark: string;
  environment: 'DEMO';
  isSynthetic: true;
  exportedByRole: RoleCode;
  wilayaScope: string;
  run: {
    runId: string;
    scenarioName: string;
    dataVersionTag: string;
    engineVersion: string;
    paramsHash: string;
    executedAt: string;
    horizonHours: number;
    compositeScore: number;
    sensitivityRange: number;
    hasCriticalFailure: boolean;
    summary: SimulationRunOutput['summary'];
    dimensions: ResilienceDimensions;
    criticalFlags: CriticalBreachFlag[];
  };
  recommendations: DecisionRecommendation[];
  topCascades: CascadingEffectStep[];
  limitations: string[];
}

export interface ImportValidationError {
  row: number;
  reason: string;
}

export interface ImportPreviewItem {
  code: string;
  name: string;
  sectorCode: string;
  wilayaCode: string;
  communeName: string;
  lonLat: [number, number];
  classification: SecurityClassification;
  isSynthetic: boolean;
}

export interface ImportDependencyPreviewItem {
  upstreamCode: string;
  downstreamCode: string;
  nature: DependencyNature;
  intensity: number;
  threshold: number;
  autonomyHours: number;
  rationale: string;
}

export interface ImportBatchResponse {
  dryRun: boolean;
  format: 'geojson' | 'csv';
  checksumSha256: string;
  totalRows: number;
  validCount: number;
  rejectedCount: number;
  insertedCount: number;
  isSynthetic: boolean;
  preview: ImportPreviewItem[];
  errors: ImportValidationError[];
  dependenciesValidCount?: number;
  dependenciesInsertedCount?: number;
  dependencyPreview?: ImportDependencyPreviewItem[];
}

export interface ImportDependencyBatchResponse {
  dryRun: boolean;
  checksumSha256: string;
  totalRows: number;
  validCount: number;
  rejectedCount: number;
  insertedCount: number;
  isSynthetic: boolean;
  preview: ImportDependencyPreviewItem[];
  errors: ImportValidationError[];
}

export interface ExternalWmsLayer {
  id: string;
  name: string;
  baseUrl: string;
  layerName: string;
  version: '1.1.1' | '1.3.0';
  opacity: number;
  attribution: string;
  isGeoServer: boolean;
  addedByRole: RoleCode;
  addedAt: string;
}

export type DatabaseResetScope =
  | 'scenarios'
  | 'dependencies'
  | 'infrastructures'
  | 'continuityMeasures'
  | 'boundaries'
  | 'communes'
  | 'wilayas'
  | 'wmsLayers'
  | 'auditLogs';

export interface DatabaseResetSummary {
  postgresConnected: boolean;
  counts: Record<DatabaseResetScope, number>;
}

export interface DatabaseResetResponse {
  ok: boolean;
  resetScopes: DatabaseResetScope[];
  deletedCounts: Record<string, number>;
  postgresApplied: boolean;
  auditMessage: string;
}
