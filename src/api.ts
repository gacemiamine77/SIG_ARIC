import type {
  AlternativeService,
  AuditLogEntry,
  Commune,
  CouplingMatrixData,
  DataVersion,
  InfrastructureRecord,
  NetworkNodeMetric,
  ResilienceWeights,
  RoleCode,
  RoleDefinition,
  Sector,
  ServiceDependency,
  ServiceRecord,
  SimulationApiResponse,
  SimulationRequest,
  TransportCorridor,
  Wilaya,
} from './shared/types';

export interface ActorContext {
  role: RoleCode;
  wilayaScope: string; // '' = national / all pilot wilayas
}

export interface ReferencePayload {
  sectors: Sector[];
  wilayas: Wilaya[];
  communes: Commune[];
  roles: RoleDefinition[];
  dataVersions: DataVersion[];
  transportCorridors: TransportCorridor[];
  defaultWeights: ResilienceWeights;
  services: ServiceRecord[];
  alternatives: AlternativeService[];
}

export interface DependenciesPayload {
  dependencies: ServiceDependency[];
  metrics: NetworkNodeMetric[];
  matrix: CouplingMatrixData;
  cycleServiceIds: string[];
  isSynthetic: boolean;
}

function buildHeaders(actor: ActorContext): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-SIG-Role': actor.role,
  };
  if (actor.wilayaScope) headers['X-SIG-Wilaya'] = actor.wilayaScope;
  return headers;
}

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchReference(actor: ActorContext): Promise<ReferencePayload> {
  const res = await fetch('/api/v1/reference', { headers: buildHeaders(actor) });
  return handleJson<ReferencePayload>(res);
}

export async function fetchInfrastructures(
  actor: ActorContext,
  params?: { sector?: string; wilaya?: string; q?: string },
): Promise<{ items: InfrastructureRecord[]; total: number; isSynthetic: boolean }> {
  const qs = new URLSearchParams();
  if (params?.sector && params.sector !== 'ALL') qs.set('sector', params.sector);
  if (params?.wilaya && params.wilaya !== 'ALL') qs.set('wilaya', params.wilaya);
  if (params?.q) qs.set('q', params.q);
  const res = await fetch(`/api/v1/infrastructures?${qs.toString()}`, { headers: buildHeaders(actor) });
  return handleJson(res);
}

export async function createInfrastructure(
  actor: ActorContext,
  payload: {
    name: string;
    sectorCode: string;
    wilayaCode: string;
    communeCode: string;
    lon: number;
    lat: number;
    classification: string;
    autonomyHours: number;
  },
): Promise<InfrastructureRecord> {
  const res = await fetch('/api/v1/infrastructures', {
    method: 'POST',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson<InfrastructureRecord>(res);
}

export async function fetchDependencies(actor: ActorContext): Promise<DependenciesPayload> {
  const res = await fetch('/api/v1/dependencies', { headers: buildHeaders(actor) });
  return handleJson<DependenciesPayload>(res);
}

export async function createDependency(
  actor: ActorContext,
  payload: {
    upstreamServiceId: string;
    downstreamServiceId: string;
    nature: string;
    intensity: number;
    threshold: number;
    autonomyHours: number;
    rationale: string;
  },
): Promise<ServiceDependency> {
  const res = await fetch('/api/v1/dependencies', {
    method: 'POST',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson<ServiceDependency>(res);
}

export async function runSimulation(
  actor: ActorContext,
  payload: SimulationRequest,
): Promise<SimulationApiResponse> {
  const res = await fetch('/api/v1/simulations/run', {
    method: 'POST',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson<SimulationApiResponse>(res);
}

export async function fetchAuditLogs(actor: ActorContext): Promise<{ items: AuditLogEntry[] }> {
  const res = await fetch('/api/v1/audit', { headers: buildHeaders(actor) });
  return handleJson(res);
}

export async function exportGeoJson(actor: ActorContext): Promise<object> {
  const res = await fetch('/api/v1/export/geojson', { headers: buildHeaders(actor) });
  return handleJson<object>(res);
}

export async function fetchContinuityMeasures(actor: ActorContext): Promise<{ items: import('./shared/types').ContinuityMeasure[] }> {
  const res = await fetch('/api/v1/continuity-measures', { headers: buildHeaders(actor) });
  return handleJson(res);
}

export async function updateContinuityMeasureStatus(
  actor: ActorContext,
  id: string,
  status: import('./shared/types').ContinuityMeasureStatus,
): Promise<import('./shared/types').ContinuityMeasure> {
  const res = await fetch(`/api/v1/continuity-measures/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: buildHeaders(actor),
    body: JSON.stringify({ status }),
  });
  return handleJson(res);
}

export async function fetchSimulationHistory(
  actor: ActorContext,
): Promise<{ items: import('./shared/types').SimulationRunOutput[] }> {
  const res = await fetch('/api/v1/simulations/history', { headers: buildHeaders(actor) });
  return handleJson(res);
}

export async function fetchDecisionReportJson(
  actor: ActorContext,
  runId: string,
): Promise<import('./shared/types').DecisionReport> {
  const res = await fetch(`/api/v1/reports/decision/${encodeURIComponent(runId)}?format=json`, {
    headers: buildHeaders(actor),
  });
  return handleJson(res);
}

export async function fetchDecisionReportMarkdown(
  actor: ActorContext,
  runId: string,
): Promise<{ markdown: string; filename: string }> {
  const res = await fetch(`/api/v1/reports/decision/${encodeURIComponent(runId)}?format=md`, {
    headers: buildHeaders(actor),
  });
  if (!res.ok) {
    let message = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  const markdown = await res.text();
  const safeId = runId.replace(/[^a-zA-Z0-9_-]/g, '');
  return { markdown, filename: `sigaric-rapport-${safeId || 'decision'}.md` };
}

export async function importInfrastructuresBatch(
  actor: ActorContext,
  payload: {
    format: 'geojson' | 'csv';
    content: string;
    dryRun: boolean;
    sourceLabel?: string;
    markAsReal?: boolean;
  },
): Promise<import('./shared/types').ImportBatchResponse> {
  const res = await fetch('/api/v1/import/infrastructures', {
    method: 'POST',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchWmsLayers(
  actor: ActorContext,
): Promise<{ items: import('./shared/types').ExternalWmsLayer[] }> {
  const res = await fetch('/api/v1/gis/layers', { headers: buildHeaders(actor) });
  return handleJson(res);
}

export async function createWmsLayer(
  actor: ActorContext,
  payload: {
    name: string;
    baseUrl: string;
    layerName: string;
    version: '1.1.1' | '1.3.0';
    opacity: number;
    attribution?: string;
  },
): Promise<import('./shared/types').ExternalWmsLayer> {
  const res = await fetch('/api/v1/gis/layers', {
    method: 'POST',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function deleteWmsLayer(actor: ActorContext, id: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/v1/gis/layers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildHeaders(actor),
  });
  return handleJson(res);
}

export async function updateInfrastructureValidation(
  actor: ActorContext,
  id: string,
  status: 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED',
): Promise<InfrastructureRecord> {
  const res = await fetch(`/api/v1/infrastructures/${encodeURIComponent(id)}/validation`, {
    method: 'PATCH',
    headers: buildHeaders(actor),
    body: JSON.stringify({ status }),
  });
  return handleJson(res);
}

export async function updateDependencyValidation(
  actor: ActorContext,
  id: string,
  status: 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED',
): Promise<ServiceDependency> {
  const res = await fetch(`/api/v1/dependencies/${encodeURIComponent(id)}/validation`, {
    method: 'PATCH',
    headers: buildHeaders(actor),
    body: JSON.stringify({ status }),
  });
  return handleJson(res);
}



