import type {
  AlternativeService,
  AuditLogEntry,
  Commune,
  CouplingMatrixData,
  DataVersion,
  InfrastructureRecord,
  ManagedUserAccount,
  NetworkNodeMetric,
  ResilienceWeights,
  RoleCode,
  RoleDefinition,
  Sector,
  SecurityClassification,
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

export interface AuthUser {
  username: string;
  baseRole: RoleCode;
  role: RoleCode;
  wilayaScope: string;
  expiresAt: string;
}

export interface AuthStatusPayload {
  configured: boolean;
  needsSetup: boolean;
  envPasswordActive: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

export interface InfrastructureWritePayload {
  name: string;
  sectorCode: string;
  wilayaCode: string;
  communeCode: string;
  lon: number;
  lat: number;
  classification: string;
  autonomyHours: number;
  ownerName?: string;
  currentState?: import('./shared/types').OperationalState;
  commissioningYear?: number;
  code?: string;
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

// Held strictly in JS memory — never persisted to localStorage or sessionStorage.
let sessionToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function buildHeaders(_actor?: ActorContext): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  return headers;
}

async function handleJson<T>(res: Response): Promise<T> {
  if (res.status === 401 && unauthorizedHandler) {
    unauthorizedHandler();
  }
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

export async function fetchAuthStatus(): Promise<AuthStatusPayload> {
  const res = await fetch('/api/v1/auth/status', { headers: buildHeaders() });
  if (!res.ok) throw new Error(`Erreur HTTP ${res.status}`);
  return res.json() as Promise<AuthStatusPayload>;
}

export async function setupAdmin(payload: {
  username: string;
  password: string;
  confirmPassword: string;
}): Promise<{ token: string; user: AuthUser }> {
  const res = await fetch('/api/v1/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await handleJson<{ token: string; user: AuthUser }>(res);
  sessionToken = data.token;
  return data;
}

export async function loginAdmin(payload: {
  username: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let message = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  const data = (await res.json()) as { token: string; user: AuthUser };
  sessionToken = data.token;
  return data;
}

export async function logoutAdmin(): Promise<void> {
  try {
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: buildHeaders(),
    });
  } finally {
    sessionToken = null;
  }
}

export async function updateSessionScope(scope: ActorContext): Promise<{ user: AuthUser }> {
  const res = await fetch('/api/v1/auth/scope', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(scope),
  });
  return handleJson<{ user: AuthUser }>(res);
}

export async function fetchUsers(): Promise<{ items: ManagedUserAccount[] }> {
  const res = await fetch('/api/v1/users', { headers: buildHeaders() });
  return handleJson<{ items: ManagedUserAccount[] }>(res);
}

export async function createUserAccount(payload: {
  username: string;
  displayName: string;
  password: string;
  role: RoleCode;
  wilayaScope: string;
  active?: boolean;
}): Promise<ManagedUserAccount> {
  const res = await fetch('/api/v1/users', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson<ManagedUserAccount>(res);
}

export async function updateUserAccount(
  id: string,
  payload: {
    displayName?: string;
    password?: string;
    role?: RoleCode;
    wilayaScope?: string;
    active?: boolean;
  },
): Promise<ManagedUserAccount> {
  const res = await fetch(`/api/v1/users/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson<ManagedUserAccount>(res);
}

export async function deleteUserAccount(id: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/v1/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return handleJson<{ deleted: boolean; id: string }>(res);
}

export async function updateRoleConfig(
  code: RoleCode,
  payload: {
    maxClassification: SecurityClassification;
    permissions: string[];
  },
): Promise<RoleDefinition> {
  const res = await fetch(`/api/v1/roles/${encodeURIComponent(code)}`, {
    method: 'PUT',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson<RoleDefinition>(res);
}

export async function fetchReference(actor: ActorContext): Promise<ReferencePayload> {
  const res = await fetch('/api/v1/reference', { headers: buildHeaders(actor), cache: 'no-store' });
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
  const res = await fetch(`/api/v1/infrastructures?${qs.toString()}`, {
    headers: buildHeaders(actor),
    cache: 'no-store',
  });
  return handleJson(res);
}

export async function createInfrastructure(
  actor: ActorContext,
  payload: InfrastructureWritePayload,
): Promise<InfrastructureRecord> {
  const res = await fetch('/api/v1/infrastructures', {
    method: 'POST',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson<InfrastructureRecord>(res);
}

export async function updateInfrastructure(
  actor: ActorContext,
  id: string,
  payload: Partial<InfrastructureWritePayload>,
): Promise<InfrastructureRecord> {
  const res = await fetch(`/api/v1/infrastructures/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: buildHeaders(actor),
    body: JSON.stringify(payload),
  });
  return handleJson<InfrastructureRecord>(res);
}

export async function deleteInfrastructure(
  actor: ActorContext,
  id: string,
): Promise<{ deleted: boolean; id: string; removedServicesCount: number; removedDependenciesCount: number }> {
  const res = await fetch(`/api/v1/infrastructures/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildHeaders(actor),
  });
  return handleJson(res);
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

export async function exportGeoJson(actor: ActorContext, include: 'all' | 'infrastructures' | 'dependencies' = 'all'): Promise<object> {
  const qs = new URLSearchParams({ include });
  const res = await fetch(`/api/v1/export/geojson?${qs.toString()}`, { headers: buildHeaders(actor), cache: 'no-store' });
  return handleJson<object>(res);
}

export async function exportInfrastructures(
  actor: ActorContext,
  format: 'geojson' | 'json',
  filters?: { sector?: string; wilaya?: string },
): Promise<object> {
  const qs = new URLSearchParams({ format });
  if (filters?.sector && filters.sector !== 'ALL') qs.set('sector', filters.sector);
  if (filters?.wilaya && filters.wilaya !== 'ALL') qs.set('wilaya', filters.wilaya);
  const res = await fetch(`/api/v1/export/infrastructures?${qs.toString()}`, { headers: buildHeaders(actor), cache: 'no-store' });
  return handleJson<object>(res);
}

export async function exportDependencies(
  actor: ActorContext,
  format: 'geojson' | 'json',
  wilaya?: string,
): Promise<object> {
  const qs = new URLSearchParams({ format });
  if (wilaya && wilaya !== 'ALL') qs.set('wilaya', wilaya);
  const res = await fetch(`/api/v1/export/dependencies?${qs.toString()}`, { headers: buildHeaders(actor), cache: 'no-store' });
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

export type SampleGeoJsonPack =
  | 'alger-16'
  | 'blida-09'
  | 'boumerdes-35'
  | 'interdependances'
  | 'centre-complet'
  | 'oran-31';

export async function fetchSampleGeoJson(pack: SampleGeoJsonPack): Promise<string> {
  const res = await fetch(`/api/v1/samples/geojson/${encodeURIComponent(pack)}`, { headers: buildHeaders() });
  if (res.status === 401 && unauthorizedHandler) {
    unauthorizedHandler();
  }
  if (!res.ok) {
    throw new Error(`Erreur HTTP ${res.status}`);
  }
  return res.text();
}

export async function fetchOranScenarioGeoJson(): Promise<string> {
  return fetchSampleGeoJson('oran-31');
}

export async function importDependenciesBatch(
  actor: ActorContext,
  payload: {
    content: string;
    dryRun: boolean;
    markAsReal?: boolean;
  },
): Promise<import('./shared/types').ImportDependencyBatchResponse> {
  const res = await fetch('/api/v1/import/dependencies', {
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

export async function upsertWilayaRef(payload: {
  code: string;
  nameFr: string;
  nameAr?: string;
  regionCode: string;
  metricCrsEpsg: number;
  populationEst?: number;
  areaKm2?: number;
  centerLonLat?: [number, number];
}): Promise<Wilaya> {
  const res = await fetch('/api/v1/reference/wilayas', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson<Wilaya>(res);
}

export async function upsertCommuneRef(payload: {
  code: string;
  wilayaCode: string;
  nameFr: string;
  nameAr?: string;
  populationEst?: number;
  centerLonLat?: [number, number];
}): Promise<Commune> {
  const res = await fetch('/api/v1/reference/communes', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson<Commune>(res);
}

export async function importCommunesRef(payload: {
  format: 'csv' | 'json';
  content: string;
}): Promise<{ insertedCount: number; rejectedCount: number; totalCommunes: number; errors: Array<{ row: number; reason: string }> }> {
  const res = await fetch('/api/v1/reference/communes/import', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function deleteCommuneRef(code: string): Promise<{ deleted: boolean; code: string }> {
  const res = await fetch(`/api/v1/reference/communes/${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return handleJson(res);
}

export async function importBoundariesRef(payload: {
  level: 'COMMUNE' | 'WILAYA';
  content: string;
}): Promise<{
  level: 'COMMUNE' | 'WILAYA';
  updatedCount: number;
  createdCount?: number;
  updatedCodes: string[];
  unmatchedCount: number;
  unmatched: string[];
  rejectedCount: number;
}> {
  const res = await fetch('/api/v1/reference/boundaries/import', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function upsertCommuneBoundaryRef(
  code: string,
  geojson: unknown,
): Promise<{ code: string; updated: boolean }> {
  const res = await fetch(`/api/v1/reference/communes/${encodeURIComponent(code)}/boundary`, {
    method: 'PUT',
    headers: buildHeaders(),
    body: JSON.stringify({ geojson }),
  });
  return handleJson(res);
}

export async function deleteCommuneBoundaryRef(code: string): Promise<{ code: string; deleted: boolean }> {
  const res = await fetch(`/api/v1/reference/communes/${encodeURIComponent(code)}/boundary`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return handleJson(res);
}

export async function fetchDatabaseResetSummary(): Promise<import('./shared/types').DatabaseResetSummary> {
  const res = await fetch('/api/v1/admin/reset-summary', {
    headers: buildHeaders(),
  });
  return handleJson(res);
}

export async function resetDatabaseAdmin(payload: {
  scopes: import('./shared/types').DatabaseResetScope[];
  approved: boolean;
  confirmationText: string;
  password: string;
}): Promise<import('./shared/types').DatabaseResetResponse> {
  const res = await fetch('/api/v1/admin/reset-database', {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}
