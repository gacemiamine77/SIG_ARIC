import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import type {
  AuditLogEntry,
  ContinuityMeasureStatus,
  DecisionRecommendation,
  DecisionReport,
  ExternalWmsLayer,
  ImportBatchResponse,
  ImportPreviewItem,
  ImportValidationError,
  InfrastructureRecord,
  RoleCode,
  SecurityClassification,
  ServiceDependency,
  SimulationApiResponse,
  SimulationRequest,
  SimulationRunOutput,
} from './src/shared/types';
import {
  CLASSIFICATION_RANK,
  COMMUNES,
  DATA_VERSIONS,
  DEFAULT_RESILIENCE_WEIGHTS,
  ROLES,
  SECTORS,
  TRANSPORT_CORRIDORS,
  WILAYAS,
  initialAlternatives,
  initialAuditLogs,
  initialContinuityMeasures,
  initialDependencies,
  initialInfrastructures,
  initialServices,
} from './server/pilotData';
import { computeNetworkMetrics, runDeterministicSimulation } from './server/simulationEngine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

// Security headers baseline
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// In-memory state synced with the synthetic pilot schema (Phase 3 runnable prototype)
const infrastructures = structuredClone(initialInfrastructures);
const services = structuredClone(initialServices);
const dependencies = structuredClone(initialDependencies);
const alternatives = structuredClone(initialAlternatives);
const auditLogs: AuditLogEntry[] = structuredClone(initialAuditLogs);
const continuityMeasures = structuredClone(initialContinuityMeasures);
const simulationHistory: SimulationRunOutput[] = [];
const externalWmsLayers: ExternalWmsLayer[] = [];

function getActor(req: Request): { role: RoleCode; wilayaScope: string | null; maxClassRank: number } {
  const rawRole = String(req.header('x-sig-role') ?? 'ADMIN_SEC');
  const found = ROLES.find((r) => r.code === rawRole) ?? ROLES[0];
  const rawWilaya = req.header('x-sig-wilaya')?.trim();
  const wilayaScope = rawWilaya && WILAYAS.some((w) => w.code === rawWilaya) ? rawWilaya : null;
  return {
    role: found.code,
    wilayaScope,
    maxClassRank: CLASSIFICATION_RANK[found.maxClassification],
  };
}

function recordAudit(
  role: RoleCode,
  wilayaScope: string | null,
  action: string,
  moduleCode: string,
  entityType: string,
  classification: SecurityClassification,
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR',
  summary: string,
): void {
  auditLogs.unshift({
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    occurredAt: new Date().toISOString(),
    actorRole: role,
    actorScopeWilaya: wilayaScope,
    action,
    moduleCode,
    entityType,
    classification,
    outcome,
    summary,
  });
  if (auditLogs.length > 250) auditLogs.pop();
}

function filterInfrastructuresForActor(
  actor: { role: RoleCode; wilayaScope: string | null; maxClassRank: number },
): InfrastructureRecord[] {
  return infrastructures
    .filter((i) => !actor.wilayaScope || i.wilayaCode === actor.wilayaScope)
    .map((i) => {
      const rank = CLASSIFICATION_RANK[i.classification];
      if (rank <= actor.maxClassRank) return i;
      return {
        ...i,
        name: `Actif protégé (${i.sectorCode} · ${i.wilayaCode})`,
        ownerName: 'Masqué par classification',
        components: [],
        redacted: true,
      };
    });
}

// ============================================================================
// API v1 — Référentiel, Gouvernance, SIG, Interdépendances, Simulation
// ============================================================================

app.get('/api/v1/health', (_req, res) => {
  res.json({
    status: 'ok',
    environment: 'DEMO',
    dataIsSynthetic: true,
    version: 'v1.0.0-pilot-demo',
  });
});

app.get('/api/v1/reference', (_req, res) => {
  res.json({
    sectors: SECTORS,
    wilayas: WILAYAS,
    communes: COMMUNES,
    roles: ROLES,
    dataVersions: DATA_VERSIONS,
    transportCorridors: TRANSPORT_CORRIDORS,
    defaultWeights: DEFAULT_RESILIENCE_WEIGHTS,
    services,
    alternatives,
  });
});

app.get('/api/v1/infrastructures', (req, res) => {
  const actor = getActor(req);
  const sectorFilter = typeof req.query.sector === 'string' && req.query.sector !== 'ALL' ? req.query.sector : null;
  const wilayaFilter = typeof req.query.wilaya === 'string' && req.query.wilaya !== 'ALL' ? req.query.wilaya : null;
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  let items = filterInfrastructuresForActor(actor);
  if (sectorFilter) items = items.filter((i) => i.sectorCode === sectorFilter);
  if (wilayaFilter) items = items.filter((i) => i.wilayaCode === wilayaFilter);
  if (search) {
    items = items.filter(
      (i) =>
        i.name.toLowerCase().includes(search) ||
        i.code.toLowerCase().includes(search) ||
        i.communeName.toLowerCase().includes(search),
    );
  }

  res.json({ items, total: items.length, isSynthetic: true });
});

app.post('/api/v1/infrastructures', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('inventory:write')) {
    recordAudit(actor.role, actor.wilayaScope, 'CREATE_INFRA', 'M2', 'infrastructures', 'N1_RESTRICTED', 'DENIED', `Refus d’écriture pour le rôle ${actor.role}.`);
    res.status(403).json({ error: 'Permission inventory:write requise pour ajouter une infrastructure.' });
    return;
  }

  const { name, sectorCode, wilayaCode, communeCode, lon, lat, classification, autonomyHours } = req.body ?? {};
  if (!name || typeof name !== 'string' || !SECTORS.some((s) => s.code === sectorCode) || !WILAYAS.some((w) => w.code === wilayaCode)) {
    res.status(400).json({ error: 'Champs obligatoires invalides (name, sectorCode, wilayaCode).' });
    return;
  }

  const numLon = Number(lon);
  const numLat = Number(lat);
  if (!Number.isFinite(numLon) || !Number.isFinite(numLat) || numLon < -9 || numLon > 12 || numLat < 18 || numLat > 38) {
    res.status(400).json({ error: 'Coordonnées hors périmètre Algérie (lon -9..12, lat 18..38).' });
    return;
  }

  const commune = COMMUNES.find((c) => c.code === communeCode && c.wilayaCode === wilayaCode)
    ?? COMMUNES.find((c) => c.wilayaCode === wilayaCode)!;
  const cls: SecurityClassification =
    classification && classification in CLASSIFICATION_RANK ? classification : 'N1_RESTRICTED';

  const id = `infra-user-${crypto.randomUUID().slice(0, 6)}`;
  const code = `DEMO-${wilayaCode}-${sectorCode}-${String(infrastructures.length + 1).padStart(3, '0')}`;
  const newInfra: InfrastructureRecord = {
    id,
    code,
    name: name.trim().slice(0, 140),
    sectorCode,
    categoryName: 'Ajout pilote utilisateur',
    typeName: 'Actif critique synthétique',
    ownerName: 'Opérateur Pilote (Démo)',
    wilayaCode,
    communeCode: commune.code,
    communeName: commune.nameFr,
    lonLat: [numLon, numLat],
    classification: cls,
    validationStatus: 'PENDING_REVIEW',
    currentState: 'OPERATIONAL',
    performanceRatio: 1,
    commissioningYear: 2026,
    isSynthetic: true,
    sourceCode: 'SRC-DEMO-USER',
    components: [
      {
        code: 'COMP-1',
        name: 'Module secours principal',
        kind: 'BACKUP_UNIT',
        isBackup: true,
        redundancyCount: 1,
        autonomyHours: Math.max(0, Math.min(240, Number(autonomyHours) || 6)),
        state: 'OPERATIONAL',
      },
    ],
    quality: { completeness: 0.80, positional: 0.85, consistency: 0.88, timeliness: 1.0, overall: 0.883 },
    assessment: { criticality: 0.60, vulnerability: 0.50, exposure: 0.35, risk: 0.38, uncertaintyBand: 0.14, hazardName: 'À évaluer' },
  };

  infrastructures.push(newInfra);
  recordAudit(actor.role, actor.wilayaScope, 'CREATE_INFRA', 'M2', 'infrastructures', cls, 'SUCCESS', `Ajout de ${code} (${newInfra.name}) marqué synthétique.`);
  res.status(201).json(newInfra);
});

app.get('/api/v1/dependencies', (req, res) => {
  const actor = getActor(req);
  const allowedServices = actor.wilayaScope
    ? services.filter((s) => s.wilayaCode === actor.wilayaScope)
    : services;
  const { metrics, matrix, cycleServiceIds } = computeNetworkMetrics(services, dependencies);
  res.json({
    dependencies,
    metrics: metrics.filter((m) => allowedServices.some((s) => s.id === m.serviceId)),
    matrix,
    cycleServiceIds,
    isSynthetic: true,
  });
});

app.post('/api/v1/dependencies', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('network:write')) {
    recordAudit(actor.role, actor.wilayaScope, 'CREATE_DEPENDENCY', 'M4', 'service_dependencies', 'N2_SENSITIVE', 'DENIED', `Refus d’ajout de dépendance pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission network:write requise.' });
    return;
  }

  const { upstreamServiceId, downstreamServiceId, nature, intensity, threshold, autonomyHours, rationale } = req.body ?? {};
  if (!upstreamServiceId || !downstreamServiceId || upstreamServiceId === downstreamServiceId) {
    res.status(400).json({ error: 'Origine et destination doivent être deux services distincts.' });
    return;
  }
  if (!services.some((s) => s.id === upstreamServiceId) || !services.some((s) => s.id === downstreamServiceId)) {
    res.status(400).json({ error: 'Service amont ou aval introuvable.' });
    return;
  }

  const validNature: ServiceDependency['nature'] =
    ['PHYSICAL', 'DIGITAL_CYBER', 'GEOGRAPHIC', 'FUNCTIONAL_ORG'].includes(nature) ? nature : 'PHYSICAL';
  const natureLabels: Record<ServiceDependency['nature'], string> = {
    PHYSICAL: 'Flux physique',
    DIGITAL_CYBER: 'Télécoms / SCADA',
    GEOGRAPHIC: 'Co-localisation géographique',
    FUNCTIONAL_ORG: 'Soutien organisationnel',
  };

  const newDep: ServiceDependency = {
    id: `dep-${crypto.randomUUID().slice(0, 6)}`,
    upstreamServiceId,
    downstreamServiceId,
    typeCode: validNature,
    typeNameFr: natureLabels[validNature],
    nature: validNature,
    intensity: Math.max(0.05, Math.min(1, Number(intensity) || 0.6)),
    threshold: Math.max(0.1, Math.min(0.95, Number(threshold) || 0.5)),
    temporalLagMin: 0,
    autonomyHours: Math.max(0, Math.min(168, Number(autonomyHours) || 4)),
    substitutability: 0.25,
    transferFunction: 'LINEAR',
    confidence: 'HYPOTHETICAL',
    validationStatus: 'PENDING_REVIEW',
    isSynthetic: true,
    rationale: typeof rationale === 'string' && rationale.trim() ? rationale.trim().slice(0, 240) : 'Dépendance ajoutée en mode pilote.',
  };

  dependencies.push(newDep);
  recordAudit(actor.role, actor.wilayaScope, 'CREATE_DEPENDENCY', 'M4', 'service_dependencies', 'N2_SENSITIVE', 'SUCCESS', `Lien ajouté : ${upstreamServiceId} → ${downstreamServiceId} (${validNature}).`);
  res.status(201).json(newDep);
});

app.post('/api/v1/simulations/run', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('simulation:run')) {
    recordAudit(actor.role, actor.wilayaScope, 'SIMULATION_RUN', 'M6', 'simulation_runs', 'N3_CRITICAL', 'DENIED', `Rôle ${actor.role} non autorisé à lancer une simulation.`);
    res.status(403).json({ error: 'Permission simulation:run requise.' });
    return;
  }

  const body = req.body as Partial<SimulationRequest>;
  if (!body.events || !Array.isArray(body.events) || body.events.length === 0) {
    res.status(400).json({ error: 'Au moins un événement de perturbation est requis.' });
    return;
  }

  const simReq: SimulationRequest = {
    scenarioName: typeof body.scenarioName === 'string' && body.scenarioName.trim() ? body.scenarioName.trim().slice(0, 120) : 'Scénario préventif pilote',
    events: body.events,
    horizonHours: Math.max(6, Math.min(168, Number(body.horizonHours) || 48)),
    timeStepMin: Math.max(15, Math.min(120, Number(body.timeStepMin) || 30)),
    enableBackups: body.enableBackups !== false,
    enableSubstitutions: body.enableSubstitutions !== false,
    weights: body.weights ?? DEFAULT_RESILIENCE_WEIGHTS,
    compareReinforced: Boolean(body.compareReinforced),
  };

  const baseline = runDeterministicSimulation(simReq, services, dependencies, alternatives, 'v1.0.0-pilot-demo');
  simulationHistory.unshift(baseline);
  if (simulationHistory.length > 20) simulationHistory.pop();

  let reinforced: SimulationRunOutput | undefined;
  if (simReq.compareReinforced) {
    reinforced = runDeterministicSimulation(
      {
        ...simReq,
        scenarioName: `${simReq.scenarioName} — Renforcé`,
        enableBackups: true,
        enableSubstitutions: true,
        reinforcedBackupMultiplier: 2.0,
        reinforcedSubstitutionBoost: 0.25,
      },
      services,
      dependencies,
      alternatives,
      'v1.0.0-pilot-demo',
    );
  }

  recordAudit(
    actor.role,
    actor.wilayaScope,
    'SIMULATION_RUN',
    'M6',
    'simulation_runs',
    'N2_SENSITIVE',
    'SUCCESS',
    `Simulation « ${simReq.scenarioName} » (${baseline.summary.servicesCriticalBreach} alerte(s) critique(s)).`,
  );

  const response: SimulationApiResponse = { baseline, reinforced };
  res.json(response);
});

app.get('/api/v1/simulations/history', (_req, res) => {
  res.json({ items: simulationHistory });
});

app.get('/api/v1/continuity-measures', (req, res) => {
  const actor = getActor(req);
  const items = actor.wilayaScope
    ? continuityMeasures.filter((m) => m.wilayaCode === actor.wilayaScope)
    : continuityMeasures;
  res.json({ items });
});

app.patch('/api/v1/continuity-measures/:id', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('governance:manage') && !roleDef.permissions.includes('network:write'))) {
    recordAudit(actor.role, actor.wilayaScope, 'UPDATE_CONTINUITY', 'M9', 'continuity_measures', 'N1_RESTRICTED', 'DENIED', `Modification de mesure refusée pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission insuffisante pour modifier une mesure de continuité.' });
    return;
  }

  const measure = continuityMeasures.find((m) => m.id === req.params.id);
  if (!measure) {
    res.status(404).json({ error: 'Mesure introuvable.' });
    return;
  }

  const allowed: ContinuityMeasureStatus[] = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'DEPLOYED'];
  const nextStatus = req.body?.status as ContinuityMeasureStatus;
  if (!allowed.includes(nextStatus)) {
    res.status(400).json({ error: 'Statut invalide.' });
    return;
  }

  const prev = measure.status;
  measure.status = nextStatus;
  recordAudit(actor.role, actor.wilayaScope, 'UPDATE_CONTINUITY', 'M9', 'continuity_measures', 'N1_RESTRICTED', 'SUCCESS', `${measure.code} : ${prev} → ${nextStatus}.`);
  res.json(measure);
});

app.get('/api/v1/audit', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('audit:read')) {
    recordAudit(actor.role, actor.wilayaScope, 'READ_AUDIT', 'M1', 'audit_logs', 'N2_SENSITIVE', 'DENIED', `Accès au journal refusé pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission audit:read requise.' });
    return;
  }
  res.json({ items: auditLogs });
});

app.get('/api/v1/export/geojson', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || !roleDef.permissions.some((p) => p.startsWith('export:'))) {
    recordAudit(actor.role, actor.wilayaScope, 'EXPORT_GEOJSON', 'M9', 'infrastructures', 'N2_SENSITIVE', 'DENIED', `Export GeoJSON refusé pour le rôle ${actor.role}.`);
    res.status(403).json({ error: 'Votre rôle ne dispose pas du droit d’export.' });
    return;
  }

  const visible = filterInfrastructuresForActor(actor);
  const containsRealData = visible.some((i) => !i.isSynthetic);
  const allSynthetic = visible.every((i) => i.isSynthetic);
  const featureCollection = {
    type: 'FeatureCollection',
    metadata: {
      system: 'SIG-ARIC',
      environment: containsRealData ? 'MIXED_REVIEW' : 'DEMO',
      isSynthetic: allSynthetic,
      containsRealData,
      exportedAt: new Date().toISOString(),
      exportedByRole: actor.role,
      wilayaScope: actor.wilayaScope ?? 'ALL',
      maxClassification: roleDef.maxClassification,
      watermark: `SIG-ARIC · ${allSynthetic ? 'SYNTHÉTIQUE' : 'DONNÉES MIXTES'} · ${actor.role} · ${new Date().toISOString().slice(0, 10)}`,
    },
    features: visible.map((i) => ({
      type: 'Feature',
      id: i.id,
      geometry: { type: 'Point', coordinates: i.lonLat },
      properties: {
        code: i.code,
        name: i.name,
        sectorCode: i.sectorCode,
        wilayaCode: i.wilayaCode,
        communeName: i.communeName,
        classification: i.classification,
        validationStatus: i.validationStatus,
        redacted: Boolean(i.redacted),
        isSynthetic: i.isSynthetic,
      },
    })),
  };

  recordAudit(actor.role, actor.wilayaScope, 'EXPORT_GEOJSON', 'M9', 'infrastructures', roleDef.maxClassification, 'SUCCESS', `Export GeoJSON autorisé (${visible.length} entités, ${containsRealData ? 'inclut données réelles' : 'synthétique'}, filigrane apposé).`);
  res.setHeader('Content-Disposition', `attachment; filename="${allSynthetic ? 'sigaric-pilot-synthetic' : 'sigaric-export-mixte'}.geojson"`);
  res.json(featureCollection);
});

app.patch('/api/v1/infrastructures/:id/validation', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('governance:manage'))) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'VALIDATE_INFRA',
      'M2',
      'infrastructures',
      'N1_RESTRICTED',
      'DENIED',
      `Validation d’actif refusée pour le rôle ${actor.role}.`,
    );
    res.status(403).json({ error: 'Permission insuffisante pour valider ou rejeter une infrastructure.' });
    return;
  }

  const infra = infrastructures.find((i) => i.id === req.params.id);
  if (!infra) {
    res.status(404).json({ error: 'Infrastructure introuvable.' });
    return;
  }

  const allowed = ['PENDING_REVIEW', 'VALIDATED', 'REJECTED'] as const;
  const nextStatus = req.body?.status;
  if (!allowed.includes(nextStatus)) {
    res.status(400).json({ error: 'Statut de validation invalide (PENDING_REVIEW, VALIDATED ou REJECTED).' });
    return;
  }

  const prev = infra.validationStatus;
  infra.validationStatus = nextStatus;
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'VALIDATE_INFRA',
    'M2',
    'infrastructures',
    infra.classification,
    'SUCCESS',
    `${infra.code} : validation ${prev} → ${nextStatus}.`,
  );
  res.json(infra);
});

app.patch('/api/v1/dependencies/:id/validation', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('network:write') && !roleDef.permissions.includes('governance:manage'))) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'VALIDATE_DEPENDENCY',
      'M4',
      'service_dependencies',
      'N2_SENSITIVE',
      'DENIED',
      `Validation de dépendance refusée pour le rôle ${actor.role}.`,
    );
    res.status(403).json({ error: 'Permission insuffisante pour valider ou rejeter une dépendance.' });
    return;
  }

  const dep = dependencies.find((d) => d.id === req.params.id);
  if (!dep) {
    res.status(404).json({ error: 'Dépendance introuvable.' });
    return;
  }

  const allowed = ['PENDING_REVIEW', 'VALIDATED', 'REJECTED'] as const;
  const nextStatus = req.body?.status;
  if (!allowed.includes(nextStatus)) {
    res.status(400).json({ error: 'Statut de validation invalide (PENDING_REVIEW, VALIDATED ou REJECTED).' });
    return;
  }

  const prev = dep.validationStatus;
  dep.validationStatus = nextStatus;
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'VALIDATE_DEPENDENCY',
    'M4',
    'service_dependencies',
    'N2_SENSITIVE',
    'SUCCESS',
    `Lien ${dep.upstreamServiceId} → ${dep.downstreamServiceId} : ${prev} → ${nextStatus}.`,
  );
  res.json(dep);
});

function sanitizeMdCell(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').trim();
}

function buildExplainableRecommendations(
  run: SimulationRunOutput,
  measures: typeof continuityMeasures,
): DecisionRecommendation[] {
  const recs: DecisionRecommendation[] = [];
  const usedMeasureIds = new Set<string>();

  for (const flag of run.criticalFlags) {
    const exactMatch = measures.find(
      (m) => m.sectorCode === flag.sectorCode && m.wilayaCode === flag.wilayaCode && !usedMeasureIds.has(m.id),
    );
    const sectorMatch =
      exactMatch ?? measures.find((m) => m.sectorCode === flag.sectorCode && !usedMeasureIds.has(m.id));
    if (sectorMatch) usedMeasureIds.add(sectorMatch.id);

    recs.push({
      id: `rec-${flag.serviceCode}`,
      priority: 'P1_CRITIQUE',
      sectorCode: flag.sectorCode,
      wilayaCode: flag.wilayaCode,
      targetServiceCode: flag.serviceCode,
      targetServiceName: flag.serviceName,
      observation: `Performance minimale ${(flag.minPerformance * 100).toFixed(0)}% (seuil vital ${(flag.vitalThreshold * 100).toFixed(0)}%) pendant ${flag.timeBelowVitalMin} min — certitude ${flag.impactCertainty}.`,
      action: sectorMatch
        ? `Prioriser la mesure ${sectorMatch.code} (« ${sectorMatch.title} ») pour augmenter l’autonomie de +${sectorMatch.autonomyGainHours} h et éviter le franchissement du seuil vital.`
        : `Renforcer l’autonomie locale (alimentation de secours ou voie redondante) sur ${flag.serviceCode} et vérifier les seuils de bascule avec l’opérateur sectoriel.`,
      linkedMeasure: sectorMatch
        ? {
            code: sectorMatch.code,
            title: sectorMatch.title,
            status: sectorMatch.status,
            autonomyGainHours: sectorMatch.autonomyGainHours,
            estimatedCostMDzd: sectorMatch.estimatedCostMDzd,
          }
        : null,
      assumptions: `Hypothèse synthétique · version ${run.dataVersionTag} · hash ${run.paramsHash.slice(0, 12)} · isSynthetic=true.`,
    });
  }

  // Highlight weakest resilience dimension below 0.72
  const dimLabels: Record<keyof SimulationRunOutput['dimensions'], string> = {
    robustness: 'Robustesse',
    redundancy: 'Redondance',
    adaptability: 'Adaptabilité',
    substitutability: 'Substituabilité',
    continuity: 'Continuité',
    recovery: 'Récupération',
    accessibility: 'Accessibilité',
    temporalPerformance: 'Performance temporelle',
  };
  const sortedDims = (Object.entries(run.dimensions) as Array<[keyof SimulationRunOutput['dimensions'], number]>)
    .sort((a, b) => a[1] - b[1]);
  const [weakKey, weakVal] = sortedDims[0];
  if (weakVal < 0.72) {
    recs.push({
      id: `rec-dim-${weakKey}`,
      priority: 'P2_RENFORCEMENT',
      sectorCode: 'MULTI',
      wilayaCode: 'ALL',
      targetServiceCode: weakKey.toUpperCase(),
      targetServiceName: `Dimension ${dimLabels[weakKey]}`,
      observation: `Score normalisé le plus faible : ${(weakVal * 100).toFixed(0)}% (référence opérationnelle ≥ 72%).`,
      action: `Cibler des actions structurelles sur la dimension « ${dimLabels[weakKey]} » (stockage, bouclage, procédures de bascule ou délais d’intervention).`,
      linkedMeasure: null,
      assumptions: `Analyse déterministe des 8 dimensions normalisées · sensibilité ±${Math.round(run.sensitivityRange * 100)} pts.`,
    });
  }

  if (recs.length === 0) {
    recs.push({
      id: 'rec-maintain',
      priority: 'P3_MAINTIEN',
      sectorCode: 'MULTI',
      wilayaCode: 'ALL',
      targetServiceCode: 'TERRITOIRE',
      targetServiceName: 'Corridor pilote',
      observation: 'Aucun seuil vital franchi sur la fenêtre simulée.',
      action: 'Maintenir les essais périodiques de secours et documenter les hypothèses terrain lors de la calibration.',
      linkedMeasure: null,
      assumptions: `Données synthétiques · version ${run.dataVersionTag} · hash ${run.paramsHash.slice(0, 12)}.`,
    });
  }

  return recs;
}

function renderDecisionReportMarkdown(report: DecisionReport): string {
  const { run } = report;
  const dimLabels: Array<[keyof DecisionReport['run']['dimensions'], string]> = [
    ['robustness', 'Robustesse'],
    ['redundancy', 'Redondance'],
    ['adaptability', 'Adaptabilité'],
    ['substitutability', 'Substituabilité'],
    ['continuity', 'Continuité'],
    ['recovery', 'Récupération'],
    ['accessibility', 'Accessibilité'],
    ['temporalPerformance', 'Performance temporelle'],
  ];

  const lines: string[] = [
    `> **FILIGRANE :** ${sanitizeMdCell(report.watermark)}`,
    '',
    `# Rapport d’aide à la décision — ${sanitizeMdCell(run.scenarioName)}`,
    '',
    `- **Identifiant rapport :** \`${report.reportId}\``,
    `- **Généré le :** ${report.generatedAt}`,
    `- **Environnement :** ${report.environment} (données exclusivement synthétiques — \`isSynthetic: true\`)`,
    `- **Rôle exportateur :** ${report.exportedByRole} · **Périmètre wilaya :** ${report.wilayaScope}`,
    `- **Run ID :** \`${run.runId}\` · **Version données :** \`${run.dataVersionTag}\` · **Moteur :** \`${run.engineVersion}\``,
    `- **Empreinte paramètres (hash) :** \`${run.paramsHash}\``,
    '',
    '## 1. Synthèse exécutive',
    '',
    '| Indicateur | Valeur |',
    '| :--- | :--- |',
    `| Indice composite pondéré | **${Math.round(run.compositeScore * 100)} / 100** (±${Math.round(run.sensitivityRange * 100)}) |`,
    `| Services évalués / dégradés | ${run.summary.totalServicesEvaluated} / ${run.summary.servicesDegradedCount} |`,
    `| Alertes seuils vitaux (non masquées) | **${run.summary.servicesCriticalBreach}** |`,
    `| Population estimée affectée | ${run.summary.affectedPopulationEst.toLocaleString('fr-FR')} hab. |`,
    `| Établissements de santé touchés | ${run.summary.affectedHealthFacilities} |`,
    `| Temps estimé de récupération | ${run.summary.estimatedRecoveryHours} h |`,
    `| Profondeur maximale de cascade | ${run.summary.maxCascadeDepth} |`,
    '',
  ];

  if (run.hasCriticalFailure) {
    lines.push(
      '## 2. Alertes critiques non masquées',
      '',
      `> **Règle de non-masquage active :** l’indice composite (${Math.round(run.compositeScore * 100)}/100) ne compense pas les ${run.criticalFlags.length} défaillance(s) critique(s) ci-dessous.`,
      '',
      '| Service | Secteur | Wilaya | Min perf. | Seuil vital | Durée < seuil | Certitude |',
      '| :--- | :--- | :--- | ---: | ---: | ---: | :--- |',
    );
    for (const f of run.criticalFlags) {
      lines.push(
        `| ${sanitizeMdCell(f.serviceCode)} — ${sanitizeMdCell(f.serviceName)} | ${f.sectorCode} | ${f.wilayaCode} | ${(f.minPerformance * 100).toFixed(0)}% | ${(f.vitalThreshold * 100).toFixed(0)}% | ${f.timeBelowVitalMin} min | ${f.impactCertainty} |`,
      );
    }
    lines.push('');
  } else {
    lines.push('## 2. Alertes critiques non masquées', '', 'Aucun franchissement de seuil vital détecté sur cette simulation.', '');
  }

  lines.push('## 3. Profil de résilience (8 dimensions)', '', '| Dimension | Score |', '| :--- | ---: |');
  for (const [key, label] of dimLabels) {
    lines.push(`| ${label} | ${(run.dimensions[key] * 100).toFixed(0)}% |`);
  }
  lines.push('');

  lines.push('## 4. Recommandations déterministes explicables (M9)', '');
  for (const rec of report.recommendations) {
    lines.push(
      `### [${rec.priority}] ${sanitizeMdCell(rec.targetServiceCode)} — ${sanitizeMdCell(rec.targetServiceName)}`,
      `- **Observation :** ${sanitizeMdCell(rec.observation)}`,
      `- **Action recommandée :** ${sanitizeMdCell(rec.action)}`,
    );
    if (rec.linkedMeasure) {
      lines.push(
        `- **Mesure liée :** ${sanitizeMdCell(rec.linkedMeasure.code)} (${rec.linkedMeasure.status}) · +${rec.linkedMeasure.autonomyGainHours} h d’autonomie · ~${rec.linkedMeasure.estimatedCostMDzd} MDZD`,
      );
    }
    lines.push(`- **Hypothèses :** ${sanitizeMdCell(rec.assumptions)}`, '');
  }

  if (report.topCascades.length > 0) {
    lines.push('## 5. Extrait des propagations en cascade', '', '| Étape | t (min) | Profondeur | Flux | Nature | Perf. |', '| ---: | ---: | ---: | :--- | :--- | :--- |');
    for (const c of report.topCascades) {
      lines.push(
        `| ${c.stepIndex} | ${c.elapsedMin} | ${c.cascadeDepth} | ${c.upstreamServiceCode} → ${c.downstreamServiceCode} | ${c.dependencyNature} | ${(c.performanceBefore * 100).toFixed(0)}% → ${(c.performanceAfter * 100).toFixed(0)}% |`,
      );
    }
    lines.push('');
  }

  lines.push('## 6. Limites et avertissement', '');
  for (const lim of report.limitations) {
    lines.push(`- ${sanitizeMdCell(lim)}`);
  }
  lines.push('', '---', `*${sanitizeMdCell(report.watermark)}*`);

  return lines.join('\n');
}

app.get('/api/v1/reports/decision/:runId', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || !roleDef.permissions.some((p) => p.startsWith('export:'))) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'EXPORT_REPORT',
      'M9',
      'simulation_runs',
      'N2_SENSITIVE',
      'DENIED',
      `Export du rapport décisionnel refusé pour le rôle ${actor.role}.`,
    );
    res.status(403).json({ error: 'Votre rôle ne dispose pas du droit d’export de rapport.' });
    return;
  }

  const runId = String(req.params.runId ?? '');
  const run = simulationHistory.find((r) => r.runId === runId);
  if (!run) {
    res.status(404).json({ error: 'Simulation introuvable dans l’historique actif.' });
    return;
  }

  const now = new Date();
  const report: DecisionReport = {
    reportId: `rep-${crypto.randomUUID().slice(0, 8)}`,
    generatedAt: now.toISOString(),
    watermark: `SIG-ARIC · SYNTHÉTIQUE · ${actor.role} · ${now.toISOString().slice(0, 10)}`,
    environment: 'DEMO',
    isSynthetic: true,
    exportedByRole: actor.role,
    wilayaScope: actor.wilayaScope ?? 'ALL',
    run: {
      runId: run.runId,
      scenarioName: run.scenarioName,
      dataVersionTag: run.dataVersionTag,
      engineVersion: run.engineVersion,
      paramsHash: run.paramsHash,
      executedAt: run.executedAt,
      horizonHours: run.horizonHours,
      compositeScore: run.compositeScore,
      sensitivityRange: run.sensitivityRange,
      hasCriticalFailure: run.hasCriticalFailure,
      summary: run.summary,
      dimensions: run.dimensions,
      criticalFlags: run.criticalFlags,
    },
    recommendations: buildExplainableRecommendations(run, continuityMeasures),
    topCascades: run.cascadingEffects.slice(0, 10),
    limitations: [
      'Les données du corridor pilote (Alger, Blida, Boumerdès) sont exclusivement synthétiques et non calibrées sur des relevés opérateurs.',
      'Les recommandations sont produites par des règles déterministes explicables (aucun modèle opaque, aucune optimisation offensive).',
      'Les estimations de population et de coûts (MDZD) servent uniquement à comparer des options de continuité entre scénarios.',
    ],
  };

  const format = req.query.format === 'md' ? 'md' : 'json';
  const safeRunId = run.runId.replace(/[^a-zA-Z0-9_-]/g, '') || 'decision';
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'EXPORT_REPORT',
    'M9',
    'simulation_runs',
    roleDef.maxClassification,
    'SUCCESS',
    `Export rapport décisionnel ${format.toUpperCase()} (${run.runId}, filigrane apposé).`,
  );

  if (format === 'md') {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sigaric-rapport-${safeRunId}.md"`);
    res.send(renderDecisionReportMarkdown(report));
    return;
  }

  res.setHeader('Content-Disposition', `attachment; filename="sigaric-rapport-${safeRunId}.json"`);
  res.json(report);
});

// ============================================================================
// Phase 10 — Import GeoJSON / CSV contrôlé & registre de couches WMS/GeoServer
// ============================================================================

function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function extractLonLatFromGeometry(geom: unknown): [number, number] | null {
  if (!geom || typeof geom !== 'object') return null;
  const g = geom as { type?: string; coordinates?: unknown };
  if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
    const lon = Number(g.coordinates[0]);
    const lat = Number(g.coordinates[1]);
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])) {
    const ring = g.coordinates[0] as unknown[];
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const pt of ring) {
      if (Array.isArray(pt) && pt.length >= 2) {
        const lon = Number(pt[0]);
        const lat = Number(pt[1]);
        if (Number.isFinite(lon) && Number.isFinite(lat)) {
          sx += lon;
          sy += lat;
          count++;
        }
      }
    }
    return count > 0 ? [sx / count, sy / count] : null;
  }
  return null;
}

function normalizeCandidateRow(
  raw: Record<string, unknown>,
  rowNum: number,
  idxSeed: number,
  sourceLabel: string,
  isSynthetic: boolean,
): { record?: InfrastructureRecord; error?: ImportValidationError } {
  const nameRaw = String(raw.name ?? raw.nom ?? raw.label ?? '').trim();
  if (!nameRaw) {
    return { error: { row: rowNum, reason: 'Champ obligatoire manquant : name / nom.' } };
  }

  const sectorRaw = String(raw.sectorCode ?? raw.sector ?? raw.secteur ?? '').trim().toUpperCase();
  if (!SECTORS.some((s) => s.code === sectorRaw)) {
    return { error: { row: rowNum, reason: `Secteur invalide « ${sectorRaw || 'vide'} » (codes attendus : ${SECTORS.map((s) => s.code).join(', ')}).` } };
  }

  const wilayaRaw = String(raw.wilayaCode ?? raw.wilaya ?? '').trim().padStart(2, '0');
  const wilayaObj = WILAYAS.find((w) => w.code === wilayaRaw);
  if (!wilayaObj) {
    return { error: { row: rowNum, reason: `Wilaya hors périmètre pilote « ${raw.wilayaCode ?? raw.wilaya ?? ''} » (attendu : 16, 09 ou 35).` } };
  }

  const lon = Number(raw.lon ?? raw.longitude ?? raw.x);
  const lat = Number(raw.lat ?? raw.latitude ?? raw.y);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -9 || lon > 12 || lat < 18 || lat > 38) {
    return { error: { row: rowNum, reason: `Coordonnées WGS84 hors périmètre Algérie (lon=${raw.lon ?? raw.longitude}, lat=${raw.lat ?? raw.latitude}).` } };
  }

  const rawCls = String(raw.classification ?? 'N1_RESTRICTED').trim().toUpperCase();
  const classification: SecurityClassification =
    rawCls in CLASSIFICATION_RANK ? (rawCls as SecurityClassification) : 'N1_RESTRICTED';

  const communeInput = String(raw.communeCode ?? raw.commune ?? '').trim();
  const commune =
    COMMUNES.find(
      (c) =>
        c.wilayaCode === wilayaObj.code &&
        (c.code === communeInput || c.nameFr.toLowerCase() === communeInput.toLowerCase()),
    ) ?? COMMUNES.find((c) => c.wilayaCode === wilayaObj.code)!;

  const rawCode = String(raw.code ?? '').trim();
  const prefix = isSynthetic ? 'IMP-DEMO' : 'IMP-REAL';
  const code = rawCode ? rawCode.slice(0, 40) : `${prefix}-${wilayaObj.code}-${sectorRaw}-${String(idxSeed).padStart(3, '0')}`;
  const autonomyHours = Math.max(0, Math.min(240, Number(raw.autonomyHours ?? raw.autonomie_h ?? 8) || 8));

  const record: InfrastructureRecord = {
    id: `infra-imp-${crypto.randomUUID().slice(0, 8)}`,
    code,
    name: nameRaw.slice(0, 140),
    sectorCode: sectorRaw,
    categoryName: isSynthetic ? 'Import synthétique' : 'Import réel terrain',
    typeName: String(raw.typeName ?? raw.type ?? 'Actif importé').trim().slice(0, 80) || 'Actif importé',
    ownerName: String(raw.ownerName ?? raw.gestionnaire ?? (isSynthetic ? 'Import Démo' : 'Opérateur déclaré')).trim().slice(0, 100),
    wilayaCode: wilayaObj.code,
    communeCode: commune.code,
    communeName: commune.nameFr,
    lonLat: [lon, lat],
    classification,
    validationStatus: 'PENDING_REVIEW',
    currentState: 'OPERATIONAL',
    performanceRatio: 1,
    commissioningYear: Math.max(1950, Math.min(2030, Number(raw.commissioningYear) || new Date().getFullYear())),
    isSynthetic,
    sourceCode: sourceLabel.slice(0, 40) || 'IMPORT-WEB',
    components: [
      {
        code: 'COMP-IMP-1',
        name: 'Unité secours importée',
        kind: 'BACKUP_UNIT',
        isBackup: true,
        redundancyCount: 1,
        autonomyHours,
        state: 'OPERATIONAL',
      },
    ],
    quality: {
      completeness: raw.ownerName || raw.gestionnaire ? 0.9 : 0.78,
      positional: 0.92,
      consistency: 0.9,
      timeliness: 1.0,
      overall: raw.ownerName || raw.gestionnaire ? 0.93 : 0.9,
    },
    assessment: {
      criticality: Math.max(0.1, Math.min(1, Number(raw.criticality ?? 0.6) || 0.6)),
      vulnerability: Math.max(0.1, Math.min(1, Number(raw.vulnerability ?? 0.45) || 0.45)),
      exposure: Math.max(0.1, Math.min(1, Number(raw.exposure ?? 0.35) || 0.35)),
      risk: Math.max(0.1, Math.min(1, Number(raw.risk ?? 0.38) || 0.38)),
      uncertaintyBand: isSynthetic ? 0.14 : 0.08,
      hazardName: 'À évaluer',
    },
  };

  return { record };
}

app.post('/api/v1/import/infrastructures', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('inventory:write')) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'IMPORT_BATCH',
      'M2',
      'infrastructures',
      'N1_RESTRICTED',
      'DENIED',
      `Refus d’import de données pour le rôle ${actor.role}.`,
    );
    res.status(403).json({ error: 'Permission inventory:write requise pour importer des données.' });
    return;
  }

  const { format, content, dryRun = true, sourceLabel = 'IMPORT-WEB', markAsReal = false } = req.body ?? {};
  if ((format !== 'geojson' && format !== 'csv') || typeof content !== 'string' || !content.trim()) {
    res.status(400).json({ error: 'Format (geojson|csv) et contenu texte non vide requis.' });
    return;
  }

  const checksumSha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  const isSynthetic = !Boolean(markAsReal);
  const safeSource = String(sourceLabel).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'IMPORT-WEB';
  const MAX_ROWS = 200;

  const validRecords: InfrastructureRecord[] = [];
  const errors: ImportValidationError[] = [];
  let totalRows = 0;

  if (format === 'geojson') {
    let parsed: { type?: string; features?: unknown[] };
    try {
      parsed = JSON.parse(content);
    } catch {
      res.status(400).json({ error: 'Fichier GeoJSON invalide (erreur de syntaxe JSON).' });
      return;
    }
    if (!parsed || !Array.isArray(parsed.features)) {
      res.status(400).json({ error: 'Un objet GeoJSON FeatureCollection avec un tableau features est attendu.' });
      return;
    }
    const features = parsed.features.slice(0, MAX_ROWS);
    totalRows = parsed.features.length;
    if (parsed.features.length > MAX_ROWS) {
      errors.push({ row: MAX_ROWS + 1, reason: `Limite de ${MAX_ROWS} entités par lot atteinte ; les lignes suivantes ont été ignorées.` });
    }
    features.forEach((feat, i) => {
      const f = feat as { properties?: Record<string, unknown>; geometry?: unknown };
      const coords = extractLonLatFromGeometry(f?.geometry);
      if (!coords) {
        errors.push({ row: i + 1, reason: 'Géométrie absente ou non supportée (Point ou Polygon attendu en EPSG:4326).' });
        return;
      }
      const props = f?.properties && typeof f.properties === 'object' ? f.properties : {};
      const { record, error } = normalizeCandidateRow(
        { ...props, lon: coords[0], lat: coords[1] },
        i + 1,
        infrastructures.length + validRecords.length + 1,
        safeSource,
        isSynthetic,
      );
      if (error) errors.push(error);
      else if (record) validRecords.push(record);
    });
  } else {
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      res.status(400).json({ error: 'Le fichier CSV doit contenir une ligne d’en-tête et au moins une ligne de données.' });
      return;
    }
    const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
    const headers = parseCsvLine(lines[0], delimiter).map((h) => h.trim());
    const dataLines = lines.slice(1, MAX_ROWS + 1);
    totalRows = lines.length - 1;
    if (totalRows > MAX_ROWS) {
      errors.push({ row: MAX_ROWS + 1, reason: `Limite de ${MAX_ROWS} lignes par lot atteinte ; les lignes suivantes ont été ignorées.` });
    }
    dataLines.forEach((line, i) => {
      const cells = parseCsvLine(line, delimiter);
      const rowObj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        rowObj[h] = cells[idx] ?? '';
      });
      const { record, error } = normalizeCandidateRow(
        rowObj,
        i + 2,
        infrastructures.length + validRecords.length + 1,
        safeSource,
        isSynthetic,
      );
      if (error) errors.push(error);
      else if (record) validRecords.push(record);
    });
  }

  let insertedCount = 0;
  if (!dryRun && validRecords.length > 0) {
    infrastructures.push(...validRecords);
    insertedCount = validRecords.length;
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'IMPORT_BATCH',
      'M2',
      'infrastructures',
      roleDef.maxClassification,
      'SUCCESS',
      `Import ${format.toUpperCase()} (${insertedCount} insérés, ${errors.length} rejetés, ${isSynthetic ? 'synthétique' : 'réel en revue'}, sha256=${checksumSha256.slice(0, 10)}).`,
    );
  }

  const preview: ImportPreviewItem[] = validRecords.slice(0, 25).map((r) => ({
    code: r.code,
    name: r.name,
    sectorCode: r.sectorCode,
    wilayaCode: r.wilayaCode,
    communeName: r.communeName,
    lonLat: r.lonLat,
    classification: r.classification,
    isSynthetic: r.isSynthetic,
  }));

  const response: ImportBatchResponse = {
    dryRun: Boolean(dryRun),
    format,
    checksumSha256,
    totalRows,
    validCount: validRecords.length,
    rejectedCount: errors.length,
    insertedCount,
    isSynthetic,
    preview,
    errors: errors.slice(0, 30),
  };
  res.json(response);
});

app.get('/api/v1/gis/layers', (_req, res) => {
  res.json({ items: externalWmsLayers });
});

app.post('/api/v1/gis/layers', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('network:write') && !roleDef.permissions.includes('governance:manage'))) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'REGISTER_WMS_LAYER',
      'M3',
      'wms_layers',
      'N1_RESTRICTED',
      'DENIED',
      `Ajout de couche WMS/GeoServer refusé pour ${actor.role}.`,
    );
    res.status(403).json({ error: 'Permission insuffisante pour déclarer une couche WMS / GeoServer.' });
    return;
  }

  const { name, baseUrl, layerName, version = '1.1.1', opacity = 0.75, attribution = '' } = req.body ?? {};
  if (!name || typeof name !== 'string' || !layerName || typeof layerName !== 'string' || !baseUrl || typeof baseUrl !== 'string') {
    res.status(400).json({ error: 'Nom, URL WMS et identifiant de couche (workspace:layer) requis.' });
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl.trim());
  } catch {
    res.status(400).json({ error: 'URL WMS invalide.' });
    return;
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    res.status(400).json({ error: 'Seuls les protocoles http:// et https:// sont autorisés pour les couches WMS.' });
    return;
  }
  if (parsedUrl.username || parsedUrl.password) {
    res.status(400).json({ error: 'Ne pas inclure d’identifiants dans l’URL WMS.' });
    return;
  }

  const cleanVersion: '1.1.1' | '1.3.0' = version === '1.3.0' ? '1.3.0' : '1.1.1';
  const layer: ExternalWmsLayer = {
    id: `wms-${crypto.randomUUID().slice(0, 8)}`,
    name: name.trim().slice(0, 80),
    baseUrl: parsedUrl.toString(),
    layerName: layerName.trim().slice(0, 120),
    version: cleanVersion,
    opacity: Math.max(0.1, Math.min(1, Number(opacity) || 0.75)),
    attribution: typeof attribution === 'string' ? attribution.trim().slice(0, 120) : '',
    isGeoServer: parsedUrl.pathname.toLowerCase().includes('geoserver'),
    addedByRole: actor.role,
    addedAt: new Date().toISOString(),
  };

  externalWmsLayers.push(layer);
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'REGISTER_WMS_LAYER',
    'M3',
    'wms_layers',
    'N1_RESTRICTED',
    'SUCCESS',
    `Couche WMS déclarée : ${layer.name} (${layer.layerName}).`,
  );
  res.status(201).json(layer);
});

app.delete('/api/v1/gis/layers/:id', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('network:write') && !roleDef.permissions.includes('governance:manage'))) {
    res.status(403).json({ error: 'Permission insuffisante pour supprimer une couche WMS.' });
    return;
  }
  const idx = externalWmsLayers.findIndex((l) => l.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Couche introuvable.' });
    return;
  }
  const [removed] = externalWmsLayers.splice(idx, 1);
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'DELETE_WMS_LAYER',
    'M3',
    'wms_layers',
    'N1_RESTRICTED',
    'SUCCESS',
    `Couche WMS retirée : ${removed.name}.`,
  );
  res.json({ deleted: true, id: removed.id });
});

// Express error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Erreur interne du serveur SIG-ARIC.' });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SIG-ARIC server running on http://localhost:${port}`);
  });
}

startServer();
