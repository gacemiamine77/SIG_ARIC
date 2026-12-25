import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import type {
  AuditLogEntry,
  ContinuityMeasureStatus,
  DatabaseResetScope,
  DecisionRecommendation,
  DecisionReport,
  ExternalWmsLayer,
  ImportBatchResponse,
  ImportDependencyBatchResponse,
  ImportDependencyPreviewItem,
  ImportPreviewItem,
  ImportValidationError,
  InfrastructureRecord,
  RoleCode,
  SecurityClassification,
  ServiceDependency,
  ServiceRecord,
  SimulationApiResponse,
  SimulationRequest,
  SimulationRunOutput,
  MultiPolygonCoords,
  Commune,
  Wilaya,
} from './src/shared/types';
import { extractMultiPolygonFromGeoJson, geometryToMultiPolygon, getMultiPolygonBounds } from './src/shared/geoUtils';
import {
  CLASSIFICATION_RANK,
  COMMUNES,
  DATA_VERSIONS,
  DEFAULT_RESILIENCE_WEIGHTS,
  ROLES as INITIAL_ROLES,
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
import {
  appendAuditLogPg,
  bulkUpsertCommunesPg,
  deleteBoundaryPg,
  deleteCommunePg,
  deleteInfrastructurePg,
  deleteUserPg,
  isPgActive,
  isPgConfigured,
  loadAllFromPostgres,
  resetDatabaseScopesPg,
  saveAdminCredentialPg,
  saveWmsLayersPg,
  updateDependencyValidationPg,
  updateInfraValidationPg,
  updateRoleConfigPg,
  upsertBoundaryPg,
  upsertCommunePg,
  upsertDependencyPg,
  upsertInfrastructurePg,
  upsertUserPg,
  upsertWilayaPg,
} from './server/pgStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
// Derrière le proxy Render : IP client réelle (limitation de connexions, audit)
if (process.env.TRUST_PROXY !== 'false' && (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY)) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
}
const largeJsonParser = express.json({ limit: '60mb' });
app.use('/api/v1/reference/boundaries/import', largeJsonParser);
app.use('/api/v1/reference/communes/import', largeJsonParser);
app.use('/api/v1/reference/communes/:code/boundary', largeJsonParser);
app.use(express.json({ limit: '5mb' }));

// Graceful JSON error for oversized request payloads
app.use((err: { type?: string; status?: number }, _req: Request, res: Response, next: NextFunction) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    res.status(413).json({
      error: 'Fichier trop volumineux (limite maximale : 60 Mo pour les imports de communes et limites GeoJSON).',
    });
    return;
  }
  next(err);
});

// Security headers baseline
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

// In-memory state synced with the synthetic pilot schema (Phase 3 runnable prototype)
const ROLES = structuredClone(INITIAL_ROLES);
const infrastructures = structuredClone(initialInfrastructures);
const services = structuredClone(initialServices);
const dependencies = structuredClone(initialDependencies);
const alternatives = structuredClone(initialAlternatives);
const auditLogs: AuditLogEntry[] = structuredClone(initialAuditLogs);
const continuityMeasures = structuredClone(initialContinuityMeasures);
const simulationHistory: SimulationRunOutput[] = [];
const externalWmsLayers: ExternalWmsLayer[] = [];

// ============================================================================
// Server-side authentication & session store (tokens held only in JS memory)
// ============================================================================
interface AdminCredential {
  username: string;
  saltHex: string;
  hashHex: string;
}

interface ManagedUserRecord {
  id: string;
  username: string;
  displayName: string;
  role: RoleCode;
  wilayaScope: string | null;
  active: boolean;
  saltHex: string;
  hashHex: string;
  createdAt: string;
}

interface AuthSession {
  userId?: string;
  username: string;
  baseRole: RoleCode;
  activeRole: RoleCode;
  wilayaScope: string | null;
  createdAt: number;
  expiresAt: number;
}

interface AuthedRequest extends Request {
  authSession?: AuthSession;
  authTokenHash?: string;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const ALLOWED_PERMISSIONS = [
  'governance:manage',
  'inventory:write',
  'network:write',
  'simulation:run',
  'audit:read',
  'export:n1',
  'export:n2',
  'export:n3',
] as const;

let claimedAdmin: AdminCredential | null = null;
const managedUsers: ManagedUserRecord[] = [];
const sessions = new Map<string, AuthSession>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();

function getEnvAdminPassword(): string {
  return (process.env.SIGARIC_ADMIN_PASSWORD ?? '').trim();
}

function isAuthConfigured(): boolean {
  return Boolean(getEnvAdminPassword()) || claimedAdmin !== null;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function hashPasswordScrypt(password: string, saltHex?: string): { saltHex: string; hashHex: string } {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return { saltHex: salt.toString('hex'), hashHex: derived.toString('hex') };
}

function verifyPasswordConstantTime(candidate: string): boolean {
  if (!candidate) return false;
  const envPwd = getEnvAdminPassword();
  if (envPwd) {
    // Configured process.env password always overrides any first-run claimed credential
    const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
    const b = crypto.createHash('sha256').update(envPwd, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (!claimedAdmin) return false;
  const derived = crypto.scryptSync(candidate, Buffer.from(claimedAdmin.saltHex, 'hex'), 64);
  const stored = Buffer.from(claimedAdmin.hashHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.header('authorization') ?? '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token && token.length >= 16 ? token : null;
}

function getValidSession(req: Request): { session: AuthSession; tokenHash: string } | null {
  const raw = extractBearerToken(req);
  if (!raw) return null;
  const tokenHash = hashToken(raw);
  const session = sessions.get(tokenHash);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(tokenHash);
    return null;
  }
  return { session, tokenHash };
}

function verifyScryptHash(candidate: string, saltHex: string, hashHex: string): boolean {
  if (!candidate) return false;
  const derived = crypto.scryptSync(candidate, Buffer.from(saltHex, 'hex'), 64);
  const stored = Buffer.from(hashHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function serializeManagedUser(user: ManagedUserRecord) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    wilayaScope: user.wilayaScope ?? '',
    active: user.active,
    createdAt: user.createdAt,
  };
}

function revokeUserSessions(userId: string): void {
  for (const [tokenHash, s] of sessions.entries()) {
    if (s.userId === userId) sessions.delete(tokenHash);
  }
}

function createSession(
  username: string,
  baseRole: RoleCode = 'ADMIN_SEC',
  wilayaScope: string | null = null,
  userId?: string,
): { token: string; session: AuthSession } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const now = Date.now();
  const session: AuthSession = {
    userId,
    username,
    baseRole,
    activeRole: baseRole,
    wilayaScope,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(tokenHash, session);
  return { token, session };
}

function serializeSessionUser(session: AuthSession) {
  return {
    username: session.username,
    baseRole: session.baseRole,
    role: session.activeRole,
    wilayaScope: session.wilayaScope ?? '',
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}

function isRateLimited(ipKey: string): boolean {
  const entry = loginFailures.get(ipKey);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    loginFailures.delete(ipKey);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function registerLoginFailure(ipKey: string): void {
  const now = Date.now();
  const entry = loginFailures.get(ipKey);
  if (!entry || now > entry.resetAt) {
    loginFailures.set(ipKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function getActor(req: AuthedRequest): { role: RoleCode; wilayaScope: string | null; maxClassRank: number } {
  const session = req.authSession;
  const roleCode = session?.activeRole ?? 'AUDITOR';
  const found = ROLES.find((r) => r.code === roleCode) ?? ROLES[ROLES.length - 1];
  const wilayaScope = session?.wilayaScope && WILAYAS.some((w) => w.code === session.wilayaScope)
    ? session.wilayaScope
    : null;
  return {
    role: found.code,
    wilayaScope,
    maxClassRank: CLASSIFICATION_RANK[found.maxClassification],
  };
}

let pgErrorCode: string | null = null;
let pgConnectPromise: Promise<boolean> | null = null;
let lastPgRetryFailedAt = 0;

function extractRawPgCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '').trim()
    : '';
}

function classifyPgError(err: unknown): string {
  const code = extractRawPgCode(err);
  const msg = typeof err === 'object' && err !== null && 'message' in err
    ? String((err as { message?: unknown }).message ?? '').toLowerCase()
    : '';
  if (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'CERT_HAS_EXPIRED' ||
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    msg.includes('certificate') ||
    msg.includes('does not support ssl') ||
    msg.includes('ssl/tls required')
  ) {
    return 'SSL_ERROR';
  }
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EHOSTUNREACH' || code === 'EAI_AGAIN') {
    return 'UNREACHABLE';
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNABORTED' || msg.includes('timeout') || msg.includes('terminated')) {
    return 'TIMEOUT';
  }
  if (code === '28P01' || code === '28000') return 'AUTH_FAILED';
  if (code === '3D000') return 'DATABASE_NOT_FOUND';
  if (code === '42883' && (msg.includes('st_') || msg.includes('postgis'))) return 'POSTGIS_MISSING';
  if (code === '42704' && (msg.includes('geometry') || msg.includes('postgis'))) return 'POSTGIS_MISSING';
  if (code === '3F000' || code === '42P01') return 'SCHEMA_MISSING';
  if (code.startsWith('08')) return 'CONNECTION_ERROR';
  return 'CONNECTION_ERROR';
}

function getPgUnavailableMessage(): string {
  switch (pgErrorCode) {
    case 'SCHEMA_MISSING':
      return 'Base PostgreSQL connectée, mais le schéma SIG-ARIC est absent. Exécutez les migrations SQL (database/migrations/001 à 006) sur votre base Neon/PostgreSQL.';
    case 'POSTGIS_MISSING':
      return 'Base PostgreSQL connectée, mais l’extension PostGIS est absente. Exécutez database/migrations/001_extensions_and_schemas.sql sur votre base Neon/PostgreSQL.';
    case 'AUTH_FAILED':
      return 'Authentification PostgreSQL refusée. Vérifiez l’utilisateur et le mot de passe de DATABASE_URL (ou PGUSER/PGPASSWORD) sur Render.';
    case 'DATABASE_NOT_FOUND':
      return 'Base de données PostgreSQL introuvable. Vérifiez le nom de la base dans DATABASE_URL (ou PGDATABASE) sur Render.';
    case 'SSL_ERROR':
      return 'Erreur TLS/SSL lors de la connexion à PostgreSQL. Vérifiez PGSSLMODE=require et le paramètre sslmode=require de DATABASE_URL.';
    case 'TIMEOUT':
      return 'Délai de connexion à PostgreSQL dépassé (réveil de la base Neon ou latence réseau). Patientez quelques secondes et réessayez.';
    case 'UNREACHABLE':
      return 'Serveur PostgreSQL injoignable. Vérifiez l’hôte dans DATABASE_URL (URL directe Neon sans « -pooler ») sur Render.';
    default:
      return 'Base PostgreSQL configurée mais inaccessible. Vérifiez DATABASE_URL (ou les variables PG*) dans l’environnement Render / .env.';
  }
}

function clearInMemoryForDisconnectedPg(): void {
  infrastructures.splice(0, infrastructures.length);
  services.splice(0, services.length);
  dependencies.splice(0, dependencies.length);
  alternatives.splice(0, alternatives.length);
  auditLogs.splice(0, auditLogs.length);
  managedUsers.splice(0, managedUsers.length);
  externalWmsLayers.splice(0, externalWmsLayers.length);
}

async function connectPostgresState(retries = 1): Promise<boolean> {
  if (!isPgConfigured()) return false;
  if (isPgActive()) return true;
  if (pgConnectPromise) return pgConnectPromise;

  pgConnectPromise = (async () => {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const loaded = await loadAllFromPostgres(ROLES);
        if (loaded.sectors.length > 0) SECTORS.splice(0, SECTORS.length, ...loaded.sectors);
        if (loaded.wilayas.length > 0) WILAYAS.splice(0, WILAYAS.length, ...loaded.wilayas);
        if (loaded.communes.length > 0) COMMUNES.splice(0, COMMUNES.length, ...loaded.communes);
        ROLES.splice(0, ROLES.length, ...loaded.roles);
        infrastructures.splice(0, infrastructures.length, ...loaded.infrastructures);
        services.splice(0, services.length, ...loaded.services);
        dependencies.splice(0, dependencies.length, ...loaded.dependencies);
        alternatives.splice(0, alternatives.length, ...loaded.alternatives);
        auditLogs.splice(0, auditLogs.length, ...loaded.auditLogs);
        managedUsers.splice(0, managedUsers.length, ...loaded.managedUsers);
        externalWmsLayers.splice(0, externalWmsLayers.length, ...loaded.wmsLayers);
        if (loaded.adminCredential) {
          claimedAdmin = loaded.adminCredential;
        }
        pgErrorCode = null;
        console.log(
          `[SIG-ARIC] PostgreSQL connecté (${infrastructures.length} infrastructures, ${services.length} services, ${dependencies.length} dépendances).`,
        );
        return true;
      } catch (err) {
        lastErr = err;
        pgErrorCode = classifyPgError(err);
        const nonRetryable =
          pgErrorCode === 'SCHEMA_MISSING' ||
          pgErrorCode === 'POSTGIS_MISSING' ||
          pgErrorCode === 'AUTH_FAILED' ||
          pgErrorCode === 'DATABASE_NOT_FOUND' ||
          pgErrorCode === 'SSL_ERROR';
        if (nonRetryable || attempt >= retries) break;
        await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
      }
    }
    const rawCode = extractRawPgCode(lastErr);
    lastPgRetryFailedAt = Date.now();
    // Never inject pilotData when PostgreSQL is explicitly configured
    clearInMemoryForDisconnectedPg();
    console.error(
      `[SIG-ARIC] PostgreSQL inaccessible (${pgErrorCode}${rawCode ? ` / ${rawCode}` : ''}) — vérifiez DATABASE_URL / PG* et les migrations.`,
    );
    return false;
  })().finally(() => {
    pgConnectPromise = null;
  });

  return pgConnectPromise;
}

function ensurePgWritable(res: Response): boolean {
  if (isPgConfigured() && !isPgActive()) {
    res.status(503).json({
      error: getPgUnavailableMessage(),
      ...(pgErrorCode ? { code: pgErrorCode } : {}),
    });
    return false;
  }
  return true;
}

function registerWilayaCommuneIfMissing(
  wilayaCode: string,
  communeCode: string,
  communeName: string,
  lon: number,
  lat: number,
): void {
  if (!WILAYAS.some((w) => w.code === wilayaCode)) {
    WILAYAS.push({
      code: wilayaCode,
      nameFr: wilayaCode === '31' ? 'Oran' : `Wilaya ${wilayaCode}`,
      regionCode: wilayaCode === '31' ? 'DZ-OUEST' : 'DZ-CENTRE',
      metricCrsEpsg: wilayaCode === '31' ? 32630 : 32631,
      populationEst: 0,
      areaKm2: 1500,
      centerLonLat: [lon, lat],
    });
  }
  if (!COMMUNES.some((c) => c.code === communeCode)) {
    COMMUNES.push({
      code: communeCode,
      wilayaCode,
      nameFr: communeName,
      populationEst: 0,
      centerLonLat: [lon, lat],
    });
  }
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
  const entry: AuditLogEntry = {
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
  };
  auditLogs.unshift(entry);
  if (auditLogs.length > 250) auditLogs.pop();
  if (isPgActive()) {
    void appendAuditLogPg(entry).catch((err) => {
      console.error('[SIG-ARIC PostgreSQL] Échec d’écriture audit:', err instanceof Error ? err.message : err);
    });
  }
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

// Public auth endpoints (no caching of credentials/session status)
app.use('/api/v1/auth', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get('/api/v1/auth/status', (req, res) => {
  const valid = getValidSession(req);
  const envPasswordActive = Boolean(getEnvAdminPassword());
  res.json({
    configured: isAuthConfigured(),
    needsSetup: !isAuthConfigured(),
    envPasswordActive,
    authenticated: Boolean(valid),
    user: valid ? serializeSessionUser(valid.session) : null,
  });
});

let setupInFlight = false;

app.post('/api/v1/auth/setup', async (req, res) => {
  // Sécurité : en production, la prise en main anonyme du compte admin est interdite
  // (définir SIGARIC_ADMIN_PASSWORD, ou SIGARIC_ALLOW_SETUP=true pour une initialisation volontaire).
  if (process.env.NODE_ENV === 'production' && process.env.SIGARIC_ALLOW_SETUP !== 'true' && !isAuthConfigured()) {
    res.status(403).json({ error: 'Initialisation publique désactivée en production : définissez SIGARIC_ADMIN_PASSWORD sur le serveur.' });
    return;
  }
  if (isAuthConfigured() || setupInFlight) {
    res.status(409).json({ error: 'Le compte administrateur est déjà configuré.' });
    return;
  }
  const rawUser = typeof req.body?.username === 'string' ? req.body.username.trim() : 'admin';
  const username = rawUser.replace(/[\r\n\t]/g, '').slice(0, 64) || 'admin';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : password;

  if (username.length < 2) {
    res.status(400).json({ error: 'Identifiant invalide (minimum 2 caractères).' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Le mot de passe doit contenir entre 8 et 128 caractères.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'Les deux mots de passe ne correspondent pas.' });
    return;
  }

  setupInFlight = true;
  try {
    const { saltHex, hashHex } = hashPasswordScrypt(password);
    const newCred: AdminCredential = { username, saltHex, hashHex };
    if (isPgActive()) {
      try {
        await saveAdminCredentialPg(newCred);
      } catch (err) {
        console.error('[SIG-ARIC PostgreSQL] Erreur sauvegarde identifiant admin:', err instanceof Error ? err.message : err);
        res.status(500).json({ error: 'Impossible d’enregistrer le compte administrateur dans PostgreSQL.' });
        return;
      }
    }
    claimedAdmin = newCred;
    const { token, session } = createSession(username);
    recordAudit('ADMIN_SEC', null, 'AUTH_SETUP', 'M1', 'auth', 'N3_CRITICAL', 'SUCCESS', `Compte administrateur initialisé (${username}).`);
    res.status(201).json({ token, user: serializeSessionUser(session) });
  } finally {
    setupInFlight = false;
  }
});

app.post('/api/v1/auth/login', (req, res) => {
  const ipKey = req.ip || 'unknown';
  if (isRateLimited(ipKey)) {
    res.status(429).json({ error: 'Trop de tentatives. Veuillez patienter quelques minutes.' });
    return;
  }

  if (!isAuthConfigured()) {
    res.status(409).json({ error: 'Aucun mot de passe administrateur configuré. Utilisez l’initialisation.' });
    return;
  }

  const rawUser = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 64) : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  // Check managed user accounts first (case-insensitive username)
  const matchedUser = rawUser
    ? managedUsers.find((u) => u.username.toLowerCase() === rawUser.toLowerCase())
    : undefined;

  if (matchedUser) {
    if (!matchedUser.active || !verifyScryptHash(password, matchedUser.saltHex, matchedUser.hashHex)) {
      registerLoginFailure(ipKey);
      recordAudit(
        matchedUser.role,
        matchedUser.wilayaScope,
        'AUTH_LOGIN',
        'M1',
        'auth',
        'N2_SENSITIVE',
        'DENIED',
        `Tentative de connexion refusée (${matchedUser.username}${matchedUser.active ? '' : ', compte désactivé'}).`,
      );
      res.status(401).json({ error: matchedUser.active ? 'Identifiant ou mot de passe incorrect.' : 'Ce compte est désactivé.' });
      return;
    }
    loginFailures.delete(ipKey);
    const { token, session } = createSession(
      matchedUser.username,
      matchedUser.role,
      matchedUser.wilayaScope,
      matchedUser.id,
    );
    recordAudit(
      matchedUser.role,
      matchedUser.wilayaScope,
      'AUTH_LOGIN',
      'M1',
      'auth',
      'N2_SENSITIVE',
      'SUCCESS',
      `Connexion sécurisée ouverte (${matchedUser.username} · ${matchedUser.role}).`,
    );
    res.json({ token, user: serializeSessionUser(session) });
    return;
  }

  // Fallback to primary administrator credential (env secret overrides first-run setup)
  const envPwd = getEnvAdminPassword();
  const envAdminUser = (process.env.SIGARIC_ADMIN_USERNAME ?? 'admin').trim().toLowerCase() || 'admin';
  const primaryMatches =
    envPwd
      ? (!rawUser || rawUser.toLowerCase() === envAdminUser) && verifyPasswordConstantTime(password)
      : Boolean(
          claimedAdmin &&
            (!rawUser || rawUser.toLowerCase() === claimedAdmin.username.toLowerCase()) &&
            verifyPasswordConstantTime(password),
        );

  if (!primaryMatches) {
    registerLoginFailure(ipKey);
    recordAudit('AUDITOR', null, 'AUTH_LOGIN', 'M1', 'auth', 'N2_SENSITIVE', 'DENIED', 'Tentative de connexion refusée (identifiants invalides).');
    res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
    return;
  }

  loginFailures.delete(ipKey);
  const displayName = envPwd
    ? envAdminUser
    : (claimedAdmin?.username || rawUser || 'admin');
  const { token, session } = createSession(displayName, 'ADMIN_SEC', null);
  recordAudit('ADMIN_SEC', null, 'AUTH_LOGIN', 'M1', 'auth', 'N2_SENSITIVE', 'SUCCESS', `Connexion administrateur ouverte (${displayName}).`);
  res.json({ token, user: serializeSessionUser(session) });
});

app.post('/api/v1/auth/logout', (req, res) => {
  const valid = getValidSession(req);
  if (valid) {
    sessions.delete(valid.tokenHash);
    recordAudit(valid.session.activeRole, valid.session.wilayaScope, 'AUTH_LOGOUT', 'M1', 'auth', 'N1_RESTRICTED', 'SUCCESS', `Déconnexion (${valid.session.username}).`);
  }
  res.json({ ok: true });
});

// ============================================================================
// API v1 — Référentiel, Gouvernance, SIG, Interdépendances, Simulation
// ============================================================================

app.get('/api/v1/health', (_req, res) => {
  const storage = isPgActive()
    ? 'postgresql'
    : isPgConfigured()
      ? 'postgresql_disconnected'
      : 'memory';
  res.json({
    status: 'ok',
    environment: isPgActive() ? 'POSTGRESQL' : 'DEMO',
    storage,
    ...(storage === 'postgresql_disconnected' && pgErrorCode ? { storageError: pgErrorCode } : {}),
    // Les données chargées sont fictives tant que SIGARIC_DATA_IS_REAL n'est pas explicitement "true"
    dataIsSynthetic: !isPgActive() || process.env.SIGARIC_DATA_IS_REAL !== 'true',
    version: 'v1.0.0-pilot-demo',
  });
});

// Require a verified Bearer session for all remaining /api/v1/* routes
app.use('/api/v1', async (req: AuthedRequest, res, next) => {
  const valid = getValidSession(req);
  if (!valid) {
    res.status(401).json({ error: 'Authentification requise. Veuillez vous connecter.' });
    return;
  }
  req.authSession = valid.session;
  req.authTokenHash = valid.tokenHash;
  res.setHeader('Cache-Control', 'no-store');
  if (
    isPgConfigured() &&
    !isPgActive() &&
    (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') &&
    Date.now() - lastPgRetryFailedAt > 10_000
  ) {
    await connectPostgresState(1);
  }
  next();
});

app.get('/api/v1/auth/me', (req: AuthedRequest, res) => {
  res.json({ user: serializeSessionUser(req.authSession!) });
});

app.post('/api/v1/auth/scope', (req: AuthedRequest, res) => {
  const session = req.authSession!;
  if (session.baseRole !== 'ADMIN_SEC') {
    res.status(403).json({ error: 'Seul un administrateur authentifié peut simuler un autre rôle RBAC.' });
    return;
  }
  const rawRole = String(req.body?.role ?? session.activeRole);
  const foundRole = ROLES.find((r) => r.code === rawRole);
  if (!foundRole) {
    res.status(400).json({ error: 'Rôle invalide.' });
    return;
  }
  const rawWilaya = typeof req.body?.wilayaScope === 'string' ? req.body.wilayaScope.trim() : '';
  const wilayaScope = rawWilaya && WILAYAS.some((w) => w.code === rawWilaya) ? rawWilaya : null;
  session.activeRole = foundRole.code;
  session.wilayaScope = wilayaScope;
  recordAudit(session.activeRole, wilayaScope, 'SCOPE_SWITCH', 'M1', 'auth', 'N1_RESTRICTED', 'SUCCESS', `Profil simulé actif : ${session.activeRole}${wilayaScope ? ` (W${wilayaScope})` : ' (national)'}.`);
  res.json({ user: serializeSessionUser(session) });
});

function requirePrimaryAdmin(req: AuthedRequest, res: Response): AuthSession | null {
  const session = req.authSession!;
  if (session.baseRole !== 'ADMIN_SEC' || session.activeRole !== 'ADMIN_SEC') {
    recordAudit(
      session.activeRole,
      session.wilayaScope,
      'ADMIN_RBAC_MUTATION',
      'M1',
      'governance',
      'N3_CRITICAL',
      'DENIED',
      `Action d’administration refusée pour ${session.username} (profil actif : ${session.activeRole}).`,
    );
    res.status(403).json({
      error: 'Action réservée à l’administrateur sécurité (ADMIN_SEC actif).',
    });
    return null;
  }
  return session;
}

app.get('/api/v1/users', (req: AuthedRequest, res) => {
  const session = req.authSession!;
  if (session.baseRole !== 'ADMIN_SEC') {
    res.status(403).json({ error: 'Accès réservé à l’administrateur sécurité.' });
    return;
  }
  const primaryUsername = getEnvAdminPassword() ? (process.env.SIGARIC_ADMIN_USERNAME ?? 'admin').trim().toLowerCase() || 'admin' : claimedAdmin?.username ?? 'admin';
  const primaryAccount = {
    id: 'primary-admin',
    username: primaryUsername,
    displayName: 'Administrateur principal',
    role: 'ADMIN_SEC' as RoleCode,
    wilayaScope: '',
    active: true,
    createdAt: DATA_VERSIONS[0]?.createdAt ?? new Date().toISOString(),
    isPrimaryAdmin: true,
  };
  res.json({ items: [primaryAccount, ...managedUsers.map(serializeManagedUser)] });
});

app.post('/api/v1/users', async (req: AuthedRequest, res) => {
  const session = requirePrimaryAdmin(req, res);
  if (!session) return;
  if (!ensurePgWritable(res)) return;

  const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const username = rawUsername.replace(/[\r\n\t]/g, '').slice(0, 64);
  const rawDisplay = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const displayName = rawDisplay.replace(/[\r\n\t]/g, '').slice(0, 100) || username;
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const roleCode = String(req.body?.role ?? 'AUDITOR');
  const rawWilaya = typeof req.body?.wilayaScope === 'string' ? req.body.wilayaScope.trim() : '';
  const active = req.body?.active !== false;

  if (username.length < 2) {
    res.status(400).json({ error: 'Identifiant invalide (minimum 2 caractères).' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Le mot de passe doit contenir entre 8 et 128 caractères.' });
    return;
  }
  const foundRole = ROLES.find((r) => r.code === roleCode);
  if (!foundRole) {
    res.status(400).json({ error: 'Rôle invalide.' });
    return;
  }
  const primaryUsername = (getEnvAdminPassword() ? ((process.env.SIGARIC_ADMIN_USERNAME ?? 'admin').trim() || 'admin') : claimedAdmin?.username ?? 'admin').toLowerCase();
  if (
    username.toLowerCase() === primaryUsername ||
    managedUsers.some((u) => u.username.toLowerCase() === username.toLowerCase())
  ) {
    res.status(409).json({ error: 'Cet identifiant est déjà utilisé.' });
    return;
  }
  const wilayaScope = rawWilaya && WILAYAS.some((w) => w.code === rawWilaya) ? rawWilaya : null;
  const { saltHex, hashHex } = hashPasswordScrypt(password);
  const newUser: ManagedUserRecord = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    username,
    displayName,
    role: foundRole.code,
    wilayaScope,
    active,
    saltHex,
    hashHex,
    createdAt: new Date().toISOString(),
  };
  if (isPgActive()) {
    try {
      newUser.id = await upsertUserPg(newUser);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur création utilisateur:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible d’enregistrer le compte dans PostgreSQL.' });
      return;
    }
  }
  managedUsers.push(newUser);
  recordAudit(
    session.activeRole,
    session.wilayaScope,
    'USER_CREATE',
    'M1',
    'users',
    'N3_CRITICAL',
    'SUCCESS',
    `Compte créé : ${newUser.username} (${newUser.role}${wilayaScope ? ` · W${wilayaScope}` : ''}).`,
  );
  res.status(201).json(serializeManagedUser(newUser));
});

app.put('/api/v1/users/:id', async (req: AuthedRequest, res) => {
  const session = requirePrimaryAdmin(req, res);
  if (!session) return;
  if (!ensurePgWritable(res)) return;

  const target = managedUsers.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Compte utilisateur introuvable.' });
    return;
  }

  const prev = structuredClone(target);
  if (typeof req.body?.displayName === 'string') {
    const clean = req.body.displayName.trim().replace(/[\r\n\t]/g, '').slice(0, 100);
    if (clean) target.displayName = clean;
  }
  if (req.body?.role !== undefined) {
    const foundRole = ROLES.find((r) => r.code === String(req.body.role));
    if (!foundRole) {
      res.status(400).json({ error: 'Rôle invalide.' });
      return;
    }
    target.role = foundRole.code;
  }
  if (req.body?.wilayaScope !== undefined) {
    const rawWilaya = typeof req.body.wilayaScope === 'string' ? req.body.wilayaScope.trim() : '';
    target.wilayaScope = rawWilaya && WILAYAS.some((w) => w.code === rawWilaya) ? rawWilaya : null;
  }
  if (typeof req.body?.active === 'boolean') {
    if (target.id === session.userId && !req.body.active) {
      res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte actif.' });
      return;
    }
    target.active = req.body.active;
  }
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 8 || req.body.password.length > 128) {
      res.status(400).json({ error: 'Le mot de passe doit contenir entre 8 et 128 caractères.' });
      return;
    }
    const { saltHex, hashHex } = hashPasswordScrypt(req.body.password);
    target.saltHex = saltHex;
    target.hashHex = hashHex;
  }

  if (isPgActive()) {
    try {
      await upsertUserPg(target);
    } catch (err) {
      Object.assign(target, prev);
      console.error('[SIG-ARIC PostgreSQL] Erreur mise à jour utilisateur:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de mettre à jour le compte dans PostgreSQL.' });
      return;
    }
  }

  if (!target.active) {
    revokeUserSessions(target.id);
  } else {
    for (const s of sessions.values()) {
      if (s.userId === target.id) {
        s.baseRole = target.role;
        s.activeRole = target.role;
        s.wilayaScope = target.wilayaScope;
      }
    }
  }

  recordAudit(
    session.activeRole,
    session.wilayaScope,
    'USER_UPDATE',
    'M1',
    'users',
    'N3_CRITICAL',
    'SUCCESS',
    `Compte mis à jour : ${target.username} (${target.role}${target.wilayaScope ? ` · W${target.wilayaScope}` : ''}, ${target.active ? 'actif' : 'désactivé'}).`,
  );
  res.json(serializeManagedUser(target));
});

app.delete('/api/v1/users/:id', async (req: AuthedRequest, res) => {
  const session = requirePrimaryAdmin(req, res);
  if (!session) return;
  if (!ensurePgWritable(res)) return;

  const idx = managedUsers.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Compte utilisateur introuvable.' });
    return;
  }
  const target = managedUsers[idx];
  if (target.id === session.userId) {
    res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte connecté.' });
    return;
  }
  if (isPgActive()) {
    try {
      await deleteUserPg(target.username);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur suppression utilisateur:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de supprimer le compte dans PostgreSQL.' });
      return;
    }
  }
  managedUsers.splice(idx, 1);
  revokeUserSessions(target.id);
  recordAudit(
    session.activeRole,
    session.wilayaScope,
    'USER_DELETE',
    'M1',
    'users',
    'N3_CRITICAL',
    'SUCCESS',
    `Compte supprimé : ${target.username}.`,
  );
  res.json({ deleted: true, id: target.id });
});

app.put('/api/v1/roles/:code', async (req: AuthedRequest, res) => {
  const session = requirePrimaryAdmin(req, res);
  if (!session) return;
  if (!ensurePgWritable(res)) return;

  const role = ROLES.find((r) => r.code === req.params.code);
  if (!role) {
    res.status(404).json({ error: 'Rôle introuvable.' });
    return;
  }

  const nextClass = String(req.body?.maxClassification ?? role.maxClassification) as SecurityClassification;
  if (!(nextClass in CLASSIFICATION_RANK)) {
    res.status(400).json({ error: 'Niveau de classification invalide.' });
    return;
  }

  const prev = structuredClone(role);
  const rawPerms: unknown[] = Array.isArray(req.body?.permissions) ? req.body.permissions : role.permissions;
  const cleanPerms: string[] = Array.from(
    new Set(rawPerms.filter((p): p is string => typeof p === 'string' && (ALLOWED_PERMISSIONS as readonly string[]).includes(p))),
  );

  if (role.code === 'ADMIN_SEC') {
    if (!cleanPerms.includes('governance:manage')) {
      cleanPerms.unshift('governance:manage');
    }
    role.maxClassification = 'N3_CRITICAL';
  } else {
    role.maxClassification = nextClass;
  }
  role.permissions = cleanPerms;

  if (isPgActive()) {
    try {
      await updateRoleConfigPg(role);
    } catch (err) {
      role.maxClassification = prev.maxClassification;
      role.permissions = prev.permissions;
      console.error('[SIG-ARIC PostgreSQL] Erreur mise à jour rôle:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de mettre à jour le rôle dans PostgreSQL.' });
      return;
    }
  }

  recordAudit(
    session.activeRole,
    session.wilayaScope,
    'ROLE_CONFIG_UPDATE',
    'M1',
    'roles',
    'N3_CRITICAL',
    'SUCCESS',
    `Rôle ${role.code} mis à jour (max ${role.maxClassification}, ${role.permissions.length} permissions).`,
  );
  res.json(role);
});

function ensureServiceForInfrastructure(infra: InfrastructureRecord) {
  const existing = services.find((s) => s.infrastructureId === infra.id);
  if (existing) return existing;
  const backup = infra.components.find((c) => c.isBackup) ?? infra.components[0];
  const created = {
    id: `svc-${infra.id}`,
    code: `SVC-${infra.code}`,
    infrastructureId: infra.id,
    infrastructureCode: infra.code,
    sectorCode: infra.sectorCode,
    wilayaCode: infra.wilayaCode,
    name: infra.name,
    unit: 'unit',
    essentialityTier: (infra.classification === 'N3_CRITICAL' ? 1 : infra.classification === 'N2_SENSITIVE' ? 2 : 3) as 1 | 2 | 3,
    vitalThreshold: infra.classification === 'N3_CRITICAL' ? 0.70 : 0.55,
    nominalCapacity: 100,
    servedPopulation: 50000,
    autonomyHours: backup?.autonomyHours ?? 6,
    degradedModeRatio: 0.35,
    aggregationLogic: 'CRITICAL_AND' as const,
    confidence: (infra.isSynthetic ? 'HYPOTHETICAL' : 'EXPERT_NORMATIVE') as 'HYPOTHETICAL' | 'EXPERT_NORMATIVE',
    isSynthetic: infra.isSynthetic,
  };
  services.push(created);
  return created;
}

app.get('/api/v1/reference', (_req, res) => {
  if (!isPgActive()) {
    infrastructures.forEach(ensureServiceForInfrastructure);
  }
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

const WILAYA_CODE_REGEX = /^[A-Za-z0-9_-]{1,10}$/;

function normalizeWilayaCode(raw: unknown): string {
  const clean = String(raw ?? '').trim().toUpperCase();
  return /^\d$/.test(clean) ? clean.padStart(2, '0') : clean;
}

function isValidWilayaCode(code: string): boolean {
  return WILAYA_CODE_REGEX.test(code) && !/^0+$/.test(code);
}

app.post('/api/v1/reference/wilayas', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    recordAudit(actor.role, actor.wilayaScope, 'UPSERT_WILAYA', 'M1', 'territorial.wilayas', 'N2_SENSITIVE', 'DENIED', `Refus d’ajout wilaya pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const { code, nameFr, nameAr, regionCode, metricCrsEpsg, populationEst, areaKm2, centerLonLat } = req.body ?? {};
  const wCode = normalizeWilayaCode(code);
  if (!isValidWilayaCode(wCode)) {
    res.status(400).json({ error: 'Code wilaya invalide (1 à 10 caractères alphanumériques attendus).' });
    return;
  }
  const cleanNameFr = String(nameFr ?? '').trim().slice(0, 120);
  if (!cleanNameFr) {
    res.status(400).json({ error: 'Nom de la wilaya requis.' });
    return;
  }
  const epsg = [32629, 32630, 32631, 32632, 30791].includes(Number(metricCrsEpsg))
    ? Number(metricCrsEpsg)
    : 32631;
  const existing = WILAYAS.find((w) => w.code === wCode);
  const center: [number, number] =
    Array.isArray(centerLonLat) &&
    centerLonLat.length === 2 &&
    Number.isFinite(Number(centerLonLat[0])) &&
    Number.isFinite(Number(centerLonLat[1]))
      ? [Number(centerLonLat[0]), Number(centerLonLat[1])]
      : existing?.centerLonLat ?? [3.08, 36.74];

  const record: Wilaya = {
    code: wCode,
    nameFr: cleanNameFr,
    ...(typeof nameAr === 'string' && nameAr.trim() ? { nameAr: nameAr.trim().slice(0, 120) } : existing?.nameAr ? { nameAr: existing.nameAr } : {}),
    regionCode: typeof regionCode === 'string' && regionCode.trim() ? regionCode.trim() : 'DZ-CENTRE',
    metricCrsEpsg: epsg,
    populationEst: Number(populationEst) > 0 ? Math.round(Number(populationEst)) : existing?.populationEst ?? 0,
    areaKm2: Number(areaKm2) > 0 ? Number(areaKm2) : existing?.areaKm2 ?? 1500,
    centerLonLat: center,
  };

  if (isPgActive()) {
    try {
      await upsertWilayaPg(record);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur ajout wilaya:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible d’enregistrer la wilaya dans PostgreSQL.' });
      return;
    }
  }

  const idx = WILAYAS.findIndex((w) => w.code === wCode);
  if (idx >= 0) WILAYAS[idx] = record;
  else {
    WILAYAS.push(record);
    WILAYAS.sort((a, b) => a.code.localeCompare(b.code));
  }
  recordAudit(actor.role, actor.wilayaScope, 'UPSERT_WILAYA', 'M1', 'territorial.wilayas', 'N1_RESTRICTED', 'SUCCESS', `Wilaya configurée : ${wCode} — ${cleanNameFr}.`);
  res.status(200).json(record);
});

app.post('/api/v1/reference/communes', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    recordAudit(actor.role, actor.wilayaScope, 'UPSERT_COMMUNE', 'M1', 'territorial.communes', 'N2_SENSITIVE', 'DENIED', `Refus d’ajout commune pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const { code, wilayaCode, nameFr, nameAr, populationEst, centerLonLat } = req.body ?? {};
  const cCode = String(code ?? '').trim().slice(0, 15);
  const wCode = normalizeWilayaCode(wilayaCode);
  const cleanNameFr = String(nameFr ?? '').trim().slice(0, 140);
  if (!cCode || !isValidWilayaCode(wCode) || !cleanNameFr) {
    res.status(400).json({ error: 'Code commune, code wilaya valide et nom français requis.' });
    return;
  }
  const wilaya = WILAYAS.find((w) => w.code === wCode);
  const existing = COMMUNES.find((c) => c.code === cCode);
  const center: [number, number] =
    Array.isArray(centerLonLat) &&
    centerLonLat.length === 2 &&
    Number.isFinite(Number(centerLonLat[0])) &&
    Number.isFinite(Number(centerLonLat[1]))
      ? [Number(centerLonLat[0]), Number(centerLonLat[1])]
      : existing?.centerLonLat ?? wilaya?.centerLonLat ?? [3.08, 36.74];

  const record: Commune = {
    code: cCode,
    wilayaCode: wCode,
    nameFr: cleanNameFr,
    ...(typeof nameAr === 'string' && nameAr.trim() ? { nameAr: nameAr.trim().slice(0, 140) } : existing?.nameAr ? { nameAr: existing.nameAr } : {}),
    populationEst: Number(populationEst) > 0 ? Math.round(Number(populationEst)) : existing?.populationEst ?? 0,
    centerLonLat: center,
  };

  if (isPgActive()) {
    try {
      await upsertCommunePg(record);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur ajout commune:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible d’enregistrer la commune dans PostgreSQL.' });
      return;
    }
  }

  const idx = COMMUNES.findIndex((c) => c.code === cCode);
  if (idx >= 0) COMMUNES[idx] = record;
  else {
    COMMUNES.push(record);
    COMMUNES.sort((a, b) => a.code.localeCompare(b.code));
  }
  recordAudit(actor.role, actor.wilayaScope, 'UPSERT_COMMUNE', 'M1', 'territorial.communes', 'N1_RESTRICTED', 'SUCCESS', `Commune configurée : ${cCode} — ${cleanNameFr} (W${wCode}).`);
  res.status(200).json(record);
});

app.post('/api/v1/reference/communes/import', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    recordAudit(actor.role, actor.wilayaScope, 'IMPORT_COMMUNES', 'M1', 'territorial.communes', 'N2_SENSITIVE', 'DENIED', `Refus import communes pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const { format, content } = req.body ?? {};
  if (typeof content !== 'string' || !content.trim()) {
    res.status(400).json({ error: 'Contenu CSV ou JSON requis.' });
    return;
  }
  if (content.length > 60_000_000) {
    res.status(413).json({ error: 'Fichier trop volumineux (max 60 Mo).' });
    return;
  }

  const MAX_COMMUNES = 2000;
  const rows: Array<Record<string, unknown>> = [];
  if (format === 'json') {
    try {
      const parsed = JSON.parse(content);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed?.communes) ? parsed.communes : null;
      if (!list) {
        res.status(400).json({ error: 'Le JSON doit être un tableau de communes.' });
        return;
      }
      for (const item of list.slice(0, MAX_COMMUNES)) {
        if (item && typeof item === 'object') rows.push(item as Record<string, unknown>);
      }
    } catch {
      res.status(400).json({ error: 'JSON invalide.' });
      return;
    }
  } else {
    const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      res.status(400).json({ error: 'Le CSV doit contenir un en-tête et au moins une ligne.' });
      return;
    }
    const headers = lines[0].split(/[,;]/).map((h) => h.trim().replace(/^"|"$/g, ''));
    for (const line of lines.slice(1, MAX_COMMUNES + 1)) {
      const cols = line.split(/[,;]/).map((v) => v.trim().replace(/^"|"$/g, ''));
      const obj: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        obj[h] = cols[i] ?? '';
      });
      rows.push(obj);
    }
  }

  const valid: Commune[] = [];
  const errors: Array<{ row: number; reason: string }> = [];
  const seen = new Set<string>();

  rows.forEach((raw, idx) => {
    const rowNum = idx + 1;
    const cCode = String(raw.code ?? raw.communeCode ?? '').trim().slice(0, 15);
    const wRaw = String(raw.wilayaCode ?? raw.wilaya_code ?? (cCode.length >= 4 ? cCode.slice(0, 2) : '')).trim();
    const wCode = normalizeWilayaCode(wRaw);
    const nameFr = String(raw.nameFr ?? raw.name_fr ?? raw.name ?? '').trim().slice(0, 140);
    const nameAr = String(raw.nameAr ?? raw.name_ar ?? '').trim().slice(0, 140);
    const pop = Number(raw.populationEst ?? raw.population_est ?? raw.population ?? 0);
    const lon = Number(raw.lon ?? raw.longitude);
    const lat = Number(raw.lat ?? raw.latitude);

    if (!cCode || !nameFr) {
      errors.push({ row: rowNum, reason: 'Code ou nom français manquant.' });
      return;
    }
    if (!isValidWilayaCode(wCode)) {
      errors.push({ row: rowNum, reason: `Code wilaya invalide (${wRaw}).` });
      return;
    }
    if (seen.has(cCode)) {
      errors.push({ row: rowNum, reason: `Code commune en doublon (${cCode}).` });
      return;
    }
    seen.add(cCode);

    const wCenter = WILAYAS.find((w) => w.code === wCode)?.centerLonLat ?? [3.08, 36.74];
    const center: [number, number] =
      Number.isFinite(lon) && Number.isFinite(lat) && lon >= -9 && lon <= 12 && lat >= 18 && lat <= 38
        ? [lon, lat]
        : wCenter;

    valid.push({
      code: cCode,
      wilayaCode: wCode,
      nameFr,
      ...(nameAr ? { nameAr } : {}),
      populationEst: Number.isFinite(pop) && pop > 0 ? Math.round(pop) : 0,
      centerLonLat: center,
    });
  });

  if (valid.length === 0) {
    res.status(400).json({ error: 'Aucune commune valide détectée.', errors });
    return;
  }

  let insertedCount = valid.length;
  if (isPgActive()) {
    try {
      insertedCount = await bulkUpsertCommunesPg(valid);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur import communes:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Échec de l’import des communes dans PostgreSQL.' });
      return;
    }
  }

  for (const c of valid) {
    const idx = COMMUNES.findIndex((item) => item.code === c.code);
    if (idx >= 0) COMMUNES[idx] = c;
    else COMMUNES.push(c);
    if (!WILAYAS.some((w) => w.code === c.wilayaCode)) {
      WILAYAS.push({
        code: c.wilayaCode,
        nameFr: `Wilaya ${c.wilayaCode}`,
        regionCode: c.wilayaCode === '31' ? 'DZ-OUEST' : 'DZ-CENTRE',
        metricCrsEpsg: c.wilayaCode === '31' ? 32630 : 32631,
        populationEst: 0,
        areaKm2: 1500,
        centerLonLat: c.centerLonLat,
      });
    }
  }
  WILAYAS.sort((a, b) => a.code.localeCompare(b.code));
  COMMUNES.sort((a, b) => a.code.localeCompare(b.code));

  recordAudit(actor.role, actor.wilayaScope, 'IMPORT_COMMUNES', 'M1', 'territorial.communes', 'N1_RESTRICTED', 'SUCCESS', `Import de ${insertedCount} commune(s) (${errors.length} rejetée(s)).`);
  res.json({ insertedCount, rejectedCount: errors.length, totalCommunes: COMMUNES.length, errors });
});

app.delete('/api/v1/reference/communes/:code', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    recordAudit(actor.role, actor.wilayaScope, 'DELETE_COMMUNE', 'M1', 'territorial.communes', 'N2_SENSITIVE', 'DENIED', `Refus suppression commune pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const code = String(req.params.code ?? '').trim();
  if (!code) {
    res.status(400).json({ error: 'Code commune manquant.' });
    return;
  }
  if (infrastructures.some((i) => i.communeCode === code)) {
    res.status(409).json({ error: 'Impossible de supprimer une commune rattachée à une infrastructure.' });
    return;
  }

  if (isPgActive()) {
    try {
      const outcome = await deleteCommunePg(code);
      if (outcome === 'IN_USE') {
        res.status(409).json({ error: 'Cette commune est référencée par au moins une infrastructure dans PostgreSQL.' });
        return;
      }
      if (outcome === 'NOT_FOUND') {
        res.status(404).json({ error: 'Commune introuvable.' });
        return;
      }
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur suppression commune:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de supprimer la commune dans PostgreSQL.' });
      return;
    }
  }

  const idx = COMMUNES.findIndex((c) => c.code === code);
  if (idx >= 0) COMMUNES.splice(idx, 1);
  recordAudit(actor.role, actor.wilayaScope, 'DELETE_COMMUNE', 'M1', 'territorial.communes', 'N1_RESTRICTED', 'SUCCESS', `Commune supprimée : ${code}.`);
  res.json({ deleted: true, code });
});

function normalizeBoundaryKey(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

app.post('/api/v1/reference/boundaries/import', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    recordAudit(actor.role, actor.wilayaScope, 'IMPORT_BOUNDARIES', 'M1', 'territorial.administrative_boundaries', 'N2_SENSITIVE', 'DENIED', `Refus import limites pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const level: 'COMMUNE' | 'WILAYA' = req.body?.level === 'WILAYA' ? 'WILAYA' : 'COMMUNE';
  const rawContent = req.body?.content;
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    res.status(400).json({ error: 'Contenu GeoJSON requis.' });
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    res.status(400).json({ error: 'Fichier GeoJSON invalide.' });
    return;
  }

  const obj = parsed as { type?: string; features?: unknown[]; geometry?: unknown; properties?: Record<string, unknown> };
  const features: Array<{ geometry?: unknown; properties?: Record<string, unknown> }> =
    obj?.type === 'FeatureCollection' && Array.isArray(obj.features)
      ? (obj.features.filter((f) => f && typeof f === 'object') as Array<{ geometry?: unknown; properties?: Record<string, unknown> }>)
      : obj?.type === 'Feature'
        ? [{ geometry: obj.geometry, properties: obj.properties ?? {} }]
        : [];

  if (features.length === 0) {
    res.status(400).json({ error: 'Aucune entité Feature (Polygon / MultiPolygon) détectée dans le GeoJSON.' });
    return;
  }

  const updatedCodes: string[] = [];
  const createdCodes: string[] = [];
  const unmatched: string[] = [];
  let rejectedCount = 0;

  for (const feat of features.slice(0, 10000)) {
    const mp: MultiPolygonCoords | null = geometryToMultiPolygon(feat.geometry);
    if (!mp) {
      rejectedCount++;
      continue;
    }
    const props = feat.properties ?? {};
    const rawCode = String(
      props.code ??
        props.communeCode ??
        props.wilayaCode ??
        props.code_ons ??
        props.code_wilaya ??
        props.CODE ??
        props.city_code ??
        props.insee ??
        props.id ??
        '',
    ).trim();
    const rawName = String(
      props.nameFr ??
        props.name_fr ??
        props.nom_fr ??
        props.wilaya_name_ascii ??
        props.commune_name_ascii ??
        props.name ??
        props.nom ??
        props.name_latin ??
        props.ADM3_FR ??
        props.ADM2_FR ??
        props.ADM1_FR ??
        props.shapeName ??
        props.NAME ??
        '',
    ).trim();
    const rawNameAr = String(
      props.nameAr ??
        props.name_ar ??
        props.nom_ar ??
        props.ar_name ??
        props.wilaya_name ??
        props.commune_name ??
        '',
    ).trim();
    const rawPop = Number(props.populationEst ?? props.population_est ?? props.population ?? props.pop ?? 0);
    const normName = normalizeBoundaryKey(rawName);
    const bounds = getMultiPolygonBounds(mp);
    const centroidLonLat: [number, number] = bounds
      ? [Number(((bounds[0] + bounds[2]) / 2).toFixed(5)), Number(((bounds[1] + bounds[3]) / 2).toFixed(5))]
      : [3.08, 36.74];

    if (level === 'WILAYA') {
      const normalizedCode = normalizeWilayaCode(rawCode);
      let target =
        WILAYAS.find((w) => w.code === rawCode || (normalizedCode && w.code === normalizedCode)) ??
        (normName ? WILAYAS.find((w) => normalizeBoundaryKey(w.nameFr) === normName) : undefined);

      // Auto-create missing wilayas directly from the GeoJSON without capping their count
      if (!target && isValidWilayaCode(normalizedCode)) {
        const padded = normalizedCode;
        const lon = centroidLonLat[0];
        const epsg = lon < 0 ? 32630 : lon > 6 ? 32632 : 32631;
        const regionCode =
          centroidLonLat[1] < 32
            ? 'DZ-SUD'
            : lon < 0.8
              ? 'DZ-OUEST'
              : lon > 4.5
                ? 'DZ-EST'
                : 'DZ-CENTRE';
        const newWilaya: Wilaya = {
          code: padded,
          nameFr: rawName || `Wilaya ${padded}`,
          ...(rawNameAr ? { nameAr: rawNameAr.slice(0, 120) } : {}),
          regionCode,
          metricCrsEpsg: epsg,
          populationEst: Number.isFinite(rawPop) && rawPop > 0 ? Math.round(rawPop) : 0,
          areaKm2: 1500,
          centerLonLat: centroidLonLat,
        };
        if (isPgActive()) {
          await upsertWilayaPg(newWilaya);
        }
        WILAYAS.push(newWilaya);
        target = newWilaya;
        createdCodes.push(padded);
      }

      if (!target) {
        unmatched.push(rawCode || rawName || 'Wilaya inconnue');
        continue;
      }
      if (isPgActive()) {
        await upsertBoundaryPg('WILAYA', target.code, mp);
      }
      target.boundary = mp;
      if (!target.centerLonLat || (target.centerLonLat[0] === 3.08 && target.centerLonLat[1] === 36.74 && target.code !== '16')) {
        target.centerLonLat = centroidLonLat;
      }
      updatedCodes.push(target.code);
    } else {
      let target =
        COMMUNES.find((c) => c.code === rawCode) ??
        (normName ? COMMUNES.find((c) => normalizeBoundaryKey(c.nameFr) === normName) : undefined);

      // Auto-create missing communes when a valid code and wilaya code are present
      if (!target && rawCode && rawName) {
        const wRaw = String(
          props.wilayaCode ?? props.wilaya_code ?? props.code_wilaya ?? (rawCode.length >= 4 ? rawCode.slice(0, 2) : ''),
        ).trim();
        const wCode = normalizeWilayaCode(wRaw);
        if (isValidWilayaCode(wCode)) {
          if (!WILAYAS.some((w) => w.code === wCode)) {
            const lon = centroidLonLat[0];
            const newW: Wilaya = {
              code: wCode,
              nameFr: String(props.wilaya_name_ascii ?? props.wilaya_name ?? `Wilaya ${wCode}`).trim().slice(0, 120),
              regionCode: lon < 0.8 ? 'DZ-OUEST' : lon > 4.5 ? 'DZ-EST' : 'DZ-CENTRE',
              metricCrsEpsg: lon < 0 ? 32630 : lon > 6 ? 32632 : 32631,
              populationEst: 0,
              areaKm2: 1500,
              centerLonLat: centroidLonLat,
            };
            if (isPgActive()) {
              await upsertWilayaPg(newW);
            }
            WILAYAS.push(newW);
          }
          const newCommune: Commune = {
            code: rawCode.slice(0, 15),
            wilayaCode: wCode,
            nameFr: rawName.slice(0, 140),
            ...(rawNameAr ? { nameAr: rawNameAr.slice(0, 140) } : {}),
            populationEst: Number.isFinite(rawPop) && rawPop > 0 ? Math.round(rawPop) : 0,
            centerLonLat: centroidLonLat,
          };
          if (isPgActive()) {
            await upsertCommunePg(newCommune);
          }
          COMMUNES.push(newCommune);
          target = newCommune;
          createdCodes.push(newCommune.code);
        }
      }

      if (!target) {
        unmatched.push(rawCode || rawName || 'Commune inconnue');
        continue;
      }
      if (isPgActive()) {
        await upsertBoundaryPg('COMMUNE', target.code, mp);
      }
      target.boundary = mp;
      updatedCodes.push(target.code);
    }
  }

  WILAYAS.sort((a, b) => a.code.localeCompare(b.code));
  COMMUNES.sort((a, b) => a.code.localeCompare(b.code));

  recordAudit(
    actor.role,
    actor.wilayaScope,
    'IMPORT_BOUNDARIES',
    'M1',
    'territorial.administrative_boundaries',
    'N1_RESTRICTED',
    'SUCCESS',
    `Import limites ${level} : ${updatedCodes.length} associée(s) (${createdCodes.length} créée(s)), ${unmatched.length} non reconnue(s), ${rejectedCount} rejetée(s).`,
  );

  res.json({
    level,
    updatedCount: updatedCodes.length,
    createdCount: createdCodes.length,
    updatedCodes,
    unmatchedCount: unmatched.length,
    unmatched: unmatched.slice(0, 25),
    rejectedCount,
  });
});

const ALLOWED_RESET_SCOPES: ReadonlySet<DatabaseResetScope> = new Set([
  'scenarios',
  'dependencies',
  'infrastructures',
  'continuityMeasures',
  'boundaries',
  'communes',
  'wilayas',
  'wmsLayers',
  'auditLogs',
]);

function countCurrentBoundaries(): number {
  let count = 0;
  for (const w of WILAYAS) if (w.boundary) count += 1;
  for (const c of COMMUNES) if (c.boundary) count += 1;
  return count;
}

function isResetAdminAuthorized(req: AuthedRequest): boolean {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  return (
    req.authSession?.baseRole === 'ADMIN_SEC' &&
    actor.role === 'ADMIN_SEC' &&
    Boolean(roleDef?.permissions.includes('governance:manage'))
  );
}

app.get('/api/v1/admin/reset-summary', (req: AuthedRequest, res) => {
  if (!isResetAdminAuthorized(req)) {
    res.status(403).json({ error: 'Accès réservé à l’administrateur sécurité (ADMIN_SEC).' });
    return;
  }
  res.json({
    postgresConnected: isPgActive(),
    counts: {
      scenarios: simulationHistory.length,
      dependencies: dependencies.length + alternatives.length,
      infrastructures: infrastructures.length,
      continuityMeasures: continuityMeasures.length,
      boundaries: countCurrentBoundaries(),
      communes: COMMUNES.length,
      wilayas: WILAYAS.length,
      wmsLayers: externalWmsLayers.length,
      auditLogs: auditLogs.length,
    },
  });
});

app.post('/api/v1/admin/reset-database', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  if (!isResetAdminAuthorized(req)) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'DATABASE_RESET',
      'M1',
      'database',
      'N3_CRITICAL',
      'DENIED',
      `Tentative non autorisée de réinitialisation de base par ${actor.role}.`,
    );
    res.status(403).json({ error: 'Seul l’administrateur sécurité (ADMIN_SEC) peut réinitialiser la base.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const { scopes: rawScopes, approved, confirmationText, password } = req.body ?? {};
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) {
    res.status(400).json({ error: 'Sélectionnez au moins une catégorie de données à réinitialiser.' });
    return;
  }

  const requested = new Set<DatabaseResetScope>();
  for (const item of rawScopes) {
    if (typeof item === 'string' && ALLOWED_RESET_SCOPES.has(item as DatabaseResetScope)) {
      requested.add(item as DatabaseResetScope);
    }
  }
  if (requested.size === 0) {
    res.status(400).json({ error: 'Aucune catégorie de réinitialisation valide sélectionnée.' });
    return;
  }

  if (approved !== true) {
    res.status(400).json({ error: 'Approbation explicite requise avant la réinitialisation.' });
    return;
  }

  const normalizedConfirm = String(confirmationText ?? '').trim().toUpperCase();
  const validConfirmTokens = new Set(['REINITIALISER', 'RÉINITIALISER', 'إعادة التعيين']);
  if (!validConfirmTokens.has(normalizedConfirm)) {
    res.status(400).json({ error: 'Mot de confirmation invalide (attendu : REINITIALISER).' });
    return;
  }

  // Re-verify administrator password before executing destructive action
  const candidatePassword = typeof password === 'string' ? password : '';
  const session = req.authSession;
  let passwordOk = false;
  if (session?.userId) {
    const userRecord = managedUsers.find((u) => u.id === session.userId && u.active);
    if (userRecord) {
      passwordOk = verifyScryptHash(candidatePassword, userRecord.saltHex, userRecord.hashHex);
    }
  } else {
    passwordOk = verifyPasswordConstantTime(candidatePassword);
  }
  if (!passwordOk) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'DATABASE_RESET',
      'M1',
      'database',
      'N3_CRITICAL',
      'DENIED',
      `Approbation refusée pour réinitialisation (${Array.from(requested).join(', ')}) : mot de passe administrateur invalide.`,
    );
    res.status(403).json({ error: 'Mot de passe administrateur incorrect.' });
    return;
  }

  // Enforce relational dependencies before touching PostgreSQL or memory
  if (requested.has('infrastructures')) {
    requested.add('dependencies');
  }
  if (requested.has('wilayas')) {
    requested.add('communes');
  }
  if ((requested.has('communes') || requested.has('wilayas')) && !requested.has('infrastructures') && infrastructures.length > 0) {
    res.status(409).json({
      error: 'Des infrastructures existent encore : cochez également « Infrastructures » pour supprimer les communes ou wilayas.',
    });
    return;
  }

  const effectiveScopes = Array.from(requested);
  let deletedCounts: Record<string, number> = {};
  let postgresApplied = false;

  if (isPgActive()) {
    try {
      deletedCounts = await resetDatabaseScopesPg(effectiveScopes);
      postgresApplied = true;
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur réinitialisation sélective:', err instanceof Error ? err.message : err);
      recordAudit(
        actor.role,
        actor.wilayaScope,
        'DATABASE_RESET',
        'M1',
        'database',
        'N3_CRITICAL',
        'ERROR',
        `Échec transactionnel de la réinitialisation (${effectiveScopes.join(', ')}).`,
      );
      res.status(500).json({ error: 'Échec de la réinitialisation dans PostgreSQL. Aucune modification appliquée.' });
      return;
    }
  }

  // Synchronize in-memory state after DB transaction succeeds
  if (requested.has('scenarios')) {
    if (!postgresApplied) deletedCounts.scenarios = simulationHistory.length;
    simulationHistory.splice(0, simulationHistory.length);
  }
  if (requested.has('dependencies') || requested.has('infrastructures')) {
    if (!postgresApplied) deletedCounts.dependencies = dependencies.length + alternatives.length;
    dependencies.splice(0, dependencies.length);
    alternatives.splice(0, alternatives.length);
  }
  if (requested.has('infrastructures')) {
    if (!postgresApplied) deletedCounts.infrastructures = infrastructures.length + services.length;
    infrastructures.splice(0, infrastructures.length);
    services.splice(0, services.length);
  }
  if (requested.has('continuityMeasures')) {
    if (!postgresApplied) deletedCounts.continuityMeasures = continuityMeasures.length;
    continuityMeasures.splice(0, continuityMeasures.length);
  }
  if (requested.has('boundaries')) {
    if (!postgresApplied) deletedCounts.boundaries = countCurrentBoundaries();
    for (const w of WILAYAS) delete w.boundary;
    for (const c of COMMUNES) delete c.boundary;
  }
  if (requested.has('communes') || requested.has('wilayas')) {
    if (!postgresApplied) deletedCounts.communes = COMMUNES.length;
    COMMUNES.splice(0, COMMUNES.length);
    for (const w of WILAYAS) {
      if (requested.has('wilayas')) delete w.boundary;
    }
  }
  if (requested.has('wilayas')) {
    if (!postgresApplied) deletedCounts.wilayas = WILAYAS.length;
    WILAYAS.splice(0, WILAYAS.length);
  }
  if (requested.has('wmsLayers')) {
    if (!postgresApplied) deletedCounts.wmsLayers = externalWmsLayers.length;
    externalWmsLayers.splice(0, externalWmsLayers.length);
  }
  if (requested.has('auditLogs')) {
    if (!postgresApplied) deletedCounts.auditLogs = auditLogs.length;
    auditLogs.splice(0, auditLogs.length);
  }

  const auditMessage = `Réinitialisation approuvée par ${session?.username ?? 'admin'} : ${effectiveScopes.join(', ')}${postgresApplied ? ' (PostgreSQL + mémoire)' : ' (mémoire)'}.`;
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'DATABASE_RESET',
    'M1',
    'database',
    'N3_CRITICAL',
    'SUCCESS',
    auditMessage,
  );

  res.json({
    ok: true,
    resetScopes: effectiveScopes,
    deletedCounts,
    postgresApplied,
    auditMessage,
  });
});

app.put('/api/v1/reference/communes/:code/boundary', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const code = String(req.params.code ?? '').trim();
  const target = COMMUNES.find((c) => c.code === code);
  if (!target) {
    res.status(404).json({ error: 'Commune introuvable.' });
    return;
  }
  const mp = extractMultiPolygonFromGeoJson(req.body?.geojson);
  if (!mp) {
    res.status(400).json({ error: 'Géométrie GeoJSON Polygon ou MultiPolygon invalide.' });
    return;
  }

  if (isPgActive()) {
    await upsertBoundaryPg('COMMUNE', target.code, mp);
  }
  target.boundary = mp;
  recordAudit(actor.role, actor.wilayaScope, 'SET_COMMUNE_BOUNDARY', 'M1', 'territorial.administrative_boundaries', 'N1_RESTRICTED', 'SUCCESS', `Limite communale définie pour ${target.code} — ${target.nameFr}.`);
  res.json({ code: target.code, updated: true });
});

app.delete('/api/v1/reference/communes/:code/boundary', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const code = String(req.params.code ?? '').trim();
  const target = COMMUNES.find((c) => c.code === code);
  if (isPgActive()) {
    await deleteBoundaryPg('COMMUNE', code);
  }
  if (target) delete target.boundary;
  recordAudit(actor.role, actor.wilayaScope, 'DELETE_COMMUNE_BOUNDARY', 'M1', 'territorial.administrative_boundaries', 'N1_RESTRICTED', 'SUCCESS', `Limite communale supprimée pour ${code}.`);
  res.json({ code, deleted: true });
});

app.delete('/api/v1/reference/wilayas/:code/boundary', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('governance:manage')) {
    res.status(403).json({ error: 'Permission governance:manage requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const code = String(req.params.code ?? '').trim().padStart(2, '0');
  const target = WILAYAS.find((w) => w.code === code);
  if (isPgActive()) {
    await deleteBoundaryPg('WILAYA', code);
  }
  if (target) delete target.boundary;
  res.json({ code, deleted: true });
});

app.get('/api/v1/infrastructures', (req: AuthedRequest, res) => {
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

const OPERATIONAL_STATES = ['OPERATIONAL', 'DEGRADED', 'MAINTENANCE', 'STANDBY', 'OUT_OF_SERVICE'] as const;
type ValidOperationalState = (typeof OPERATIONAL_STATES)[number];

app.post('/api/v1/infrastructures', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('inventory:write')) {
    recordAudit(actor.role, actor.wilayaScope, 'CREATE_INFRA', 'M2', 'infrastructures', 'N1_RESTRICTED', 'DENIED', `Refus d’écriture pour le rôle ${actor.role}.`);
    res.status(403).json({ error: 'Permission inventory:write requise pour ajouter une infrastructure.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const {
    name,
    sectorCode,
    wilayaCode: rawWilayaCode,
    communeCode,
    lon,
    lat,
    classification,
    autonomyHours,
    ownerName,
    currentState,
    commissioningYear,
    code: rawCustomCode,
  } = req.body ?? {};
  const wilayaCode = typeof rawWilayaCode === 'string' ? normalizeWilayaCode(rawWilayaCode) : '';
  const validWilaya =
    WILAYAS.some((w) => w.code === wilayaCode) ||
    (isPgActive() && isValidWilayaCode(wilayaCode));
  if (!name || typeof name !== 'string' || !name.trim() || !SECTORS.some((s) => s.code === sectorCode) || !validWilaya) {
    res.status(400).json({ error: 'Champs obligatoires invalides (name, sectorCode, wilayaCode).' });
    return;
  }

  if (actor.wilayaScope && actor.wilayaScope !== wilayaCode) {
    recordAudit(actor.role, actor.wilayaScope, 'CREATE_INFRA', 'M2', 'infrastructures', 'N1_RESTRICTED', 'DENIED', `Création hors périmètre wilaya (${wilayaCode}).`);
    res.status(403).json({ error: `Portée territoriale limitée à la wilaya ${actor.wilayaScope}.` });
    return;
  }

  const numLon = Number(lon);
  const numLat = Number(lat);
  if (!Number.isFinite(numLon) || !Number.isFinite(numLat) || numLon < -9 || numLon > 12 || numLat < 18 || numLat > 38) {
    res.status(400).json({ error: 'Coordonnées hors périmètre Algérie (lon -9..12, lat 18..38).' });
    return;
  }

  const commune = COMMUNES.find((c) => c.code === communeCode && c.wilayaCode === wilayaCode)
    ?? COMMUNES.find((c) => c.wilayaCode === wilayaCode)
    ?? { code: `${wilayaCode}01`, nameFr: `Chef-lieu ${wilayaCode}` };
  const cls: SecurityClassification =
    classification && classification in CLASSIFICATION_RANK ? classification : 'N1_RESTRICTED';
  if (CLASSIFICATION_RANK[cls] > actor.maxClassRank) {
    res.status(403).json({ error: `Votre rôle ne peut pas créer un actif classifié ${cls}.` });
    return;
  }

  const state: ValidOperationalState = OPERATIONAL_STATES.includes(currentState) ? currentState : 'OPERATIONAL';
  const cleanOwner = typeof ownerName === 'string' && ownerName.trim()
    ? ownerName.trim().slice(0, 100)
    : 'Opérateur déclaré';
  const yearNum = Number(commissioningYear);
  const safeYear = Number.isFinite(yearNum) && yearNum >= 1950 && yearNum <= 2030 ? Math.round(yearNum) : new Date().getFullYear();
  const safeAutonomy = Math.max(0, Math.min(240, Number(autonomyHours) || 6));

  const id = `infra-user-${crypto.randomUUID().slice(0, 6)}`;
  const sanitizedCode = typeof rawCustomCode === 'string'
    ? rawCustomCode.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
    : '';
  let codeSeq = infrastructures.length + 1;
  let generatedCode = `${isPgActive() ? 'INF' : 'DEMO'}-${wilayaCode}-${sectorCode}-${String(codeSeq).padStart(3, '0')}`;
  while (infrastructures.some((i) => i.code.toLowerCase() === generatedCode.toLowerCase())) {
    codeSeq += 1;
    generatedCode = `${isPgActive() ? 'INF' : 'DEMO'}-${wilayaCode}-${sectorCode}-${String(codeSeq).padStart(3, '0')}`;
  }
  const code = sanitizedCode && !infrastructures.some((i) => i.code.toLowerCase() === sanitizedCode.toLowerCase())
    ? sanitizedCode
    : generatedCode;

  const newInfra: InfrastructureRecord = {
    id,
    code,
    name: name.trim().slice(0, 140),
    sectorCode,
    categoryName: isPgActive() ? 'Infrastructure déclarée' : 'Ajout pilote utilisateur',
    typeName: isPgActive() ? 'Actif critique' : 'Actif critique synthétique',
    ownerName: cleanOwner,
    wilayaCode,
    communeCode: commune.code,
    communeName: commune.nameFr,
    lonLat: [numLon, numLat],
    classification: cls,
    validationStatus: 'PENDING_REVIEW',
    currentState: state,
    performanceRatio: state === 'OUT_OF_SERVICE' ? 0 : state === 'DEGRADED' ? 0.65 : 1,
    commissioningYear: safeYear,
    isSynthetic: !isPgActive(),
    sourceCode: isPgActive() ? 'SRC-WEB-USER' : 'SRC-DEMO-USER',
    components: [
      {
        code: 'COMP-1',
        name: 'Module secours principal',
        kind: 'BACKUP_UNIT',
        isBackup: true,
        redundancyCount: 1,
        autonomyHours: safeAutonomy,
        state,
      },
    ],
    quality: { completeness: 0.85, positional: 0.90, consistency: 0.88, timeliness: 1.0, overall: 0.908 },
    assessment: { criticality: 0.60, vulnerability: 0.50, exposure: 0.35, risk: 0.38, uncertaintyBand: isPgActive() ? 0.08 : 0.14, hazardName: 'À évaluer' },
  };

  infrastructures.push(newInfra);
  const createdSvc = ensureServiceForInfrastructure(newInfra);
  if (isPgActive()) {
    try {
      const saved = await upsertInfrastructurePg(newInfra, createdSvc);
      newInfra.id = saved.infraId;
      createdSvc.infrastructureId = saved.infraId;
      if (saved.serviceId) createdSvc.id = saved.serviceId;
      registerWilayaCommuneIfMissing(wilayaCode, commune.code, commune.nameFr, numLon, numLat);
    } catch (err) {
      const iIdx = infrastructures.indexOf(newInfra);
      if (iIdx !== -1) infrastructures.splice(iIdx, 1);
      const sIdx = services.indexOf(createdSvc);
      if (sIdx !== -1) services.splice(sIdx, 1);
      console.error('[SIG-ARIC PostgreSQL] Erreur création infrastructure:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible d’enregistrer l’infrastructure dans PostgreSQL.' });
      return;
    }
  }
  recordAudit(actor.role, actor.wilayaScope, 'CREATE_INFRA', 'M2', 'infrastructures', cls, 'SUCCESS', `Ajout de ${code} (${newInfra.name}).`);
  res.status(201).json(newInfra);
});

app.put('/api/v1/infrastructures/:id', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('governance:manage'))) {
    recordAudit(actor.role, actor.wilayaScope, 'UPDATE_INFRA', 'M2', 'infrastructures', 'N1_RESTRICTED', 'DENIED', `Modification refusée pour le rôle ${actor.role}.`);
    res.status(403).json({ error: 'Permission inventory:write requise pour modifier une infrastructure.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const infra = infrastructures.find((i) => i.id === req.params.id);
  if (!infra) {
    res.status(404).json({ error: 'Infrastructure introuvable.' });
    return;
  }
  if (actor.wilayaScope && infra.wilayaCode !== actor.wilayaScope) {
    recordAudit(actor.role, actor.wilayaScope, 'UPDATE_INFRA', 'M2', 'infrastructures', infra.classification, 'DENIED', `Modification hors périmètre wilaya pour ${infra.code}.`);
    res.status(403).json({ error: `Portée territoriale limitée à la wilaya ${actor.wilayaScope}.` });
    return;
  }
  if (CLASSIFICATION_RANK[infra.classification] > actor.maxClassRank) {
    recordAudit(actor.role, actor.wilayaScope, 'UPDATE_INFRA', 'M2', 'infrastructures', infra.classification, 'DENIED', `Niveau d’habilitation insuffisant pour ${infra.code}.`);
    res.status(403).json({ error: 'Habilitation insuffisante pour modifier cette infrastructure.' });
    return;
  }

  const prevInfra = structuredClone(infra);
  const {
    name,
    sectorCode,
    wilayaCode,
    communeCode,
    lon,
    lat,
    classification,
    autonomyHours,
    ownerName,
    currentState,
    commissioningYear,
  } = req.body ?? {};

  if (typeof name === 'string') {
    const trimmed = name.trim();
    if (!trimmed) {
      res.status(400).json({ error: 'Le nom de l’infrastructure ne peut pas être vide.' });
      return;
    }
    infra.name = trimmed.slice(0, 140);
  }
  if (sectorCode !== undefined) {
    if (!SECTORS.some((s) => s.code === sectorCode)) {
      res.status(400).json({ error: 'Code secteur invalide.' });
      return;
    }
    infra.sectorCode = sectorCode;
  }
  if (wilayaCode !== undefined) {
    const wClean = normalizeWilayaCode(wilayaCode);
    const validW =
      WILAYAS.some((w) => w.code === wClean) ||
      (isPgActive() && isValidWilayaCode(wClean));
    if (!validW) {
      res.status(400).json({ error: 'Code wilaya invalide.' });
      return;
    }
    if (actor.wilayaScope && actor.wilayaScope !== wClean) {
      res.status(403).json({ error: `Impossible de déplacer l’actif hors de la wilaya ${actor.wilayaScope}.` });
      return;
    }
    infra.wilayaCode = wClean;
  }
  if (communeCode !== undefined || wilayaCode !== undefined) {
    const targetCommune =
      COMMUNES.find((c) => c.code === (communeCode ?? infra.communeCode) && c.wilayaCode === infra.wilayaCode)
      ?? COMMUNES.find((c) => c.wilayaCode === infra.wilayaCode);
    if (targetCommune) {
      infra.communeCode = targetCommune.code;
      infra.communeName = targetCommune.nameFr;
    }
  }
  if (lon !== undefined || lat !== undefined) {
    const numLon = Number(lon ?? infra.lonLat[0]);
    const numLat = Number(lat ?? infra.lonLat[1]);
    if (!Number.isFinite(numLon) || !Number.isFinite(numLat) || numLon < -9 || numLon > 12 || numLat < 18 || numLat > 38) {
      res.status(400).json({ error: 'Coordonnées hors périmètre Algérie (lon -9..12, lat 18..38).' });
      return;
    }
    infra.lonLat = [numLon, numLat];
  }
  if (classification !== undefined) {
    if (!(classification in CLASSIFICATION_RANK)) {
      res.status(400).json({ error: 'Classification invalide.' });
      return;
    }
    const nextCls = classification as SecurityClassification;
    if (CLASSIFICATION_RANK[nextCls] > actor.maxClassRank) {
      res.status(403).json({ error: `Votre rôle ne peut pas attribuer la classification ${nextCls}.` });
      return;
    }
    infra.classification = nextCls;
  }
  if (typeof ownerName === 'string' && ownerName.trim()) {
    infra.ownerName = ownerName.trim().slice(0, 100);
  }
  if (currentState !== undefined) {
    if (!OPERATIONAL_STATES.includes(currentState)) {
      res.status(400).json({ error: 'État opérationnel invalide.' });
      return;
    }
    infra.currentState = currentState;
    infra.performanceRatio = currentState === 'OUT_OF_SERVICE' ? 0 : currentState === 'DEGRADED' ? 0.65 : 1;
  }
  if (commissioningYear !== undefined) {
    const yr = Number(commissioningYear);
    if (Number.isFinite(yr) && yr >= 1950 && yr <= 2030) {
      infra.commissioningYear = Math.round(yr);
    }
  }
  if (autonomyHours !== undefined) {
    const safeAuto = Math.max(0, Math.min(240, Number(autonomyHours) || 0));
    const backup = infra.components.find((c) => c.isBackup) ?? infra.components[0];
    if (backup) {
      backup.autonomyHours = safeAuto;
    } else {
      infra.components.push({
        code: 'COMP-1',
        name: 'Module secours principal',
        kind: 'BACKUP_UNIT',
        isBackup: true,
        redundancyCount: 1,
        autonomyHours: safeAuto,
        state: infra.currentState,
      });
    }
  }

  const linkedSvc = services.find((svc) => svc.infrastructureId === infra.id);
  if (isPgActive()) {
    try {
      await upsertInfrastructurePg(infra, linkedSvc);
      registerWilayaCommuneIfMissing(infra.wilayaCode, infra.communeCode, infra.communeName, infra.lonLat[0], infra.lonLat[1]);
    } catch (err) {
      Object.assign(infra, prevInfra);
      console.error('[SIG-ARIC PostgreSQL] Erreur mise à jour infrastructure:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de mettre à jour l’infrastructure dans PostgreSQL.' });
      return;
    }
  }

  // Keep linked services aligned with updated sector/wilaya
  services.forEach((svc) => {
    if (svc.infrastructureId === infra.id) {
      svc.sectorCode = infra.sectorCode;
      svc.wilayaCode = infra.wilayaCode;
    }
  });

  recordAudit(actor.role, actor.wilayaScope, 'UPDATE_INFRA', 'M2', 'infrastructures', infra.classification, 'SUCCESS', `Mise à jour de ${infra.code} (${infra.name}).`);
  res.json(infra);
});

app.delete('/api/v1/infrastructures/:id', async (req: AuthedRequest, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('governance:manage'))) {
    recordAudit(actor.role, actor.wilayaScope, 'DELETE_INFRA', 'M2', 'infrastructures', 'N1_RESTRICTED', 'DENIED', `Suppression refusée pour le rôle ${actor.role}.`);
    res.status(403).json({ error: 'Permission inventory:write requise pour supprimer une infrastructure.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const idx = infrastructures.findIndex((i) => i.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Infrastructure introuvable.' });
    return;
  }
  const target = infrastructures[idx];
  if (actor.wilayaScope && target.wilayaCode !== actor.wilayaScope) {
    recordAudit(actor.role, actor.wilayaScope, 'DELETE_INFRA', 'M2', 'infrastructures', target.classification, 'DENIED', `Suppression hors périmètre wilaya pour ${target.code}.`);
    res.status(403).json({ error: `Portée territoriale limitée à la wilaya ${actor.wilayaScope}.` });
    return;
  }
  if (CLASSIFICATION_RANK[target.classification] > actor.maxClassRank) {
    recordAudit(actor.role, actor.wilayaScope, 'DELETE_INFRA', 'M2', 'infrastructures', target.classification, 'DENIED', `Habilitation insuffisante pour supprimer ${target.code}.`);
    res.status(403).json({ error: 'Habilitation insuffisante pour supprimer cette infrastructure.' });
    return;
  }

  if (isPgActive()) {
    try {
      await deleteInfrastructurePg(target.code);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur suppression infrastructure:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de supprimer l’infrastructure dans PostgreSQL.' });
      return;
    }
  }

  // Cascade cleanup of linked services, dependencies, and alternatives
  const removedServiceIds = new Set(
    services.filter((s) => s.infrastructureId === target.id).map((s) => s.id),
  );
  let removedServicesCount = 0;
  for (let i = services.length - 1; i >= 0; i--) {
    if (removedServiceIds.has(services[i].id)) {
      services.splice(i, 1);
      removedServicesCount++;
    }
  }
  let removedDependenciesCount = 0;
  for (let i = dependencies.length - 1; i >= 0; i--) {
    if (removedServiceIds.has(dependencies[i].upstreamServiceId) || removedServiceIds.has(dependencies[i].downstreamServiceId)) {
      dependencies.splice(i, 1);
      removedDependenciesCount++;
    }
  }
  for (let i = alternatives.length - 1; i >= 0; i--) {
    if (removedServiceIds.has(alternatives[i].primaryServiceId) || removedServiceIds.has(alternatives[i].alternativeServiceId)) {
      alternatives.splice(i, 1);
    }
  }

  infrastructures.splice(idx, 1);
  recordAudit(
    actor.role,
    actor.wilayaScope,
    'DELETE_INFRA',
    'M2',
    'infrastructures',
    target.classification,
    'SUCCESS',
    `Suppression de ${target.code} (${target.name}) — ${removedServicesCount} service(s), ${removedDependenciesCount} lien(s) retirés.`,
  );
  res.json({ deleted: true, id: target.id, removedServicesCount, removedDependenciesCount });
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
    isSynthetic: !isPgActive(),
  });
});

app.post('/api/v1/dependencies', async (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef?.permissions.includes('network:write')) {
    recordAudit(actor.role, actor.wilayaScope, 'CREATE_DEPENDENCY', 'M4', 'service_dependencies', 'N2_SENSITIVE', 'DENIED', `Refus d’ajout de dépendance pour ${actor.role}.`);
    res.status(403).json({ error: 'Permission network:write requise.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const { upstreamServiceId, downstreamServiceId, nature, intensity, threshold, autonomyHours, rationale } = req.body ?? {};
  if (!upstreamServiceId || !downstreamServiceId || upstreamServiceId === downstreamServiceId) {
    res.status(400).json({ error: 'Origine et destination doivent être deux services distincts.' });
    return;
  }
  const upSvc = services.find((s) => s.id === upstreamServiceId);
  const downSvc = services.find((s) => s.id === downstreamServiceId);
  if (!upSvc || !downSvc) {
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
    confidence: isPgActive() ? 'EXPERT_NORMATIVE' : 'HYPOTHETICAL',
    validationStatus: 'PENDING_REVIEW',
    isSynthetic: !isPgActive(),
    rationale: typeof rationale === 'string' && rationale.trim() ? rationale.trim().slice(0, 240) : 'Dépendance ajoutée.',
  };

  if (isPgActive()) {
    try {
      newDep.id = await upsertDependencyPg(newDep, upSvc.code, downSvc.code);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur ajout dépendance:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible d’enregistrer la dépendance dans PostgreSQL.' });
      return;
    }
  }

  dependencies.push(newDep);
  recordAudit(actor.role, actor.wilayaScope, 'CREATE_DEPENDENCY', 'M4', 'service_dependencies', 'N2_SENSITIVE', 'SUCCESS', `Lien ajouté : ${upSvc.code} → ${downSvc.code} (${validNature}).`);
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
    interventions: Array.isArray(body.interventions)
      ? body.interventions.slice(0, 50).map((raw) => ({
          id: String(raw?.id ?? ''),
          agency: raw.agency,
          targetInfraId: String(raw?.targetInfraId ?? ''),
          targetServiceId: raw?.targetServiceId ? String(raw.targetServiceId) : undefined,
          arrivalMin: Math.max(0, Math.min(10080, Number(raw?.arrivalMin) || 0)),
          status: (['STANDBY', 'EN_ROUTE', 'DEPLOYED', 'COMPLETED'].includes(String(raw?.status))
            ? raw.status
            : 'DEPLOYED'),
          protectsAgainstSecondStrike: raw?.protectsAgainstSecondStrike !== false,
          roleNote: typeof raw?.roleNote === 'string' ? raw.roleNote.slice(0, 200) : undefined,
          restorationSpeedup:
            raw?.restorationSpeedup !== undefined ? Math.max(0, Math.min(0.7, Number(raw.restorationSpeedup) || 0)) : undefined,
          autonomyBonusHours:
            raw?.autonomyBonusHours !== undefined ? Math.max(0, Math.min(48, Number(raw.autonomyBonusHours) || 0)) : undefined,
          sabotageMitigation:
            raw?.sabotageMitigation !== undefined ? Math.max(0, Math.min(0.9, Number(raw.sabotageMitigation) || 0)) : undefined,
          secondStrikeMitigation:
            raw?.secondStrikeMitigation !== undefined ? Math.max(0, Math.min(0.95, Number(raw.secondStrikeMitigation) || 0)) : undefined,
          perimeterRadiusM:
            raw?.perimeterRadiusM !== undefined ? Math.max(100, Math.min(25000, Math.round(Number(raw.perimeterRadiusM) || 700))) : undefined,
        }))
      : [],
    secondStrikeEnabled: Boolean(body.secondStrikeEnabled),
    secondStrikeOffsetHours: body.secondStrikeOffsetHours ? Math.max(1, Math.min(72, Number(body.secondStrikeOffsetHours))) : undefined,
    secondStrikeDegradation: body.secondStrikeDegradation !== undefined ? Math.max(0.1, Math.min(1, Number(body.secondStrikeDegradation))) : undefined,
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

function buildExportMetadata(
  actor: { role: RoleCode; wilayaScope: string | null },
  roleDef: { maxClassification: SecurityClassification },
  allSynthetic: boolean,
  containsRealData: boolean,
  extra?: Record<string, unknown>,
) {
  return {
    system: 'SIG-ARIC',
    environment: containsRealData ? 'MIXED_REVIEW' : 'DEMO',
    isSynthetic: allSynthetic,
    containsRealData,
    exportedAt: new Date().toISOString(),
    exportedByRole: actor.role,
    wilayaScope: actor.wilayaScope ?? 'ALL',
    maxClassification: roleDef.maxClassification,
    watermark: `SIG-ARIC · ${allSynthetic ? 'SYNTHÉTIQUE' : 'DONNÉES MIXTES'} · ${actor.role} · ${new Date().toISOString().slice(0, 10)}`,
    ...extra,
  };
}

function getBackupAutonomyHours(infra: InfrastructureRecord): number {
  const backup = infra.components?.find((c) => c.isBackup) ?? infra.components?.[0];
  return backup?.autonomyHours ?? 6;
}

function buildInfrastructureGeoFeature(i: InfrastructureRecord) {
  return {
    type: 'Feature' as const,
    id: i.id,
    geometry: { type: 'Point' as const, coordinates: i.lonLat },
    properties: {
      entityKind: 'INFRASTRUCTURE',
      code: i.code,
      name: i.name,
      sectorCode: i.sectorCode,
      wilayaCode: i.wilayaCode,
      communeCode: i.communeCode,
      communeName: i.communeName,
      ownerName: i.redacted ? undefined : i.ownerName,
      typeName: i.typeName,
      classification: i.classification,
      currentState: i.currentState,
      validationStatus: i.validationStatus,
      autonomyHours: i.redacted ? undefined : getBackupAutonomyHours(i),
      criticality: i.assessment.criticality,
      vulnerability: i.assessment.vulnerability,
      exposure: i.assessment.exposure,
      risk: i.assessment.risk,
      redacted: Boolean(i.redacted),
      isSynthetic: i.isSynthetic,
    },
  };
}

function filterVisibleDependenciesForExport(
  actor: { role: RoleCode; wilayaScope: string | null; maxClassRank: number },
  wilayaFilter: string | null,
) {
  const visibleInfras = filterInfrastructuresForActor(actor).filter((i) => !i.redacted);
  const infraById = new Map(visibleInfras.map((i) => [i.id, i]));
  const svcById = new Map(services.map((s) => [s.id, s]));

  const rows: Array<{
    dep: ServiceDependency;
    upSvc: ServiceRecord;
    downSvc: ServiceRecord;
    upInfra: InfrastructureRecord;
    downInfra: InfrastructureRecord;
  }> = [];

  for (const dep of dependencies) {
    const upSvc = svcById.get(dep.upstreamServiceId);
    const downSvc = svcById.get(dep.downstreamServiceId);
    if (!upSvc || !downSvc) continue;
    const upInfra = infraById.get(upSvc.infrastructureId);
    const downInfra = infraById.get(downSvc.infrastructureId);
    if (!upInfra || !downInfra) continue;
    if (wilayaFilter && upInfra.wilayaCode !== wilayaFilter && downInfra.wilayaCode !== wilayaFilter) continue;
    rows.push({ dep, upSvc, downSvc, upInfra, downInfra });
  }
  return rows;
}

function buildDependencyGeoFeature(row: ReturnType<typeof filterVisibleDependenciesForExport>[number]) {
  const { dep, upSvc, downSvc, upInfra, downInfra } = row;
  return {
    type: 'Feature' as const,
    id: dep.id,
    geometry: {
      type: 'LineString' as const,
      coordinates: [upInfra.lonLat, downInfra.lonLat],
    },
    properties: {
      entityKind: 'DEPENDENCY',
      upstreamCode: upInfra.code,
      downstreamCode: downInfra.code,
      upstreamServiceCode: upSvc.code,
      downstreamServiceCode: downSvc.code,
      upstreamName: upInfra.name,
      downstreamName: downInfra.name,
      upstreamWilaya: upInfra.wilayaCode,
      downstreamWilaya: downInfra.wilayaCode,
      nature: dep.nature,
      intensity: dep.intensity,
      threshold: dep.threshold,
      autonomyHours: dep.autonomyHours,
      rationale: dep.rationale,
      validationStatus: dep.validationStatus,
      isSynthetic: dep.isSynthetic,
    },
  };
}

app.get('/api/v1/export/infrastructures', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || !roleDef.permissions.some((p) => p.startsWith('export:'))) {
    recordAudit(actor.role, actor.wilayaScope, 'EXPORT_INFRASTRUCTURES', 'M9', 'infrastructures', 'N2_SENSITIVE', 'DENIED', `Export infrastructures refusé pour ${actor.role}.`);
    res.status(403).json({ error: 'Votre rôle ne dispose pas du droit d’export.' });
    return;
  }

  const format = String(req.query.format ?? 'geojson').trim().toLowerCase() === 'json' ? 'json' : 'geojson';
  const sectorFilter = typeof req.query.sector === 'string' && req.query.sector !== 'ALL' ? req.query.sector.trim().toUpperCase() : null;
  const wilayaFilter = typeof req.query.wilaya === 'string' && req.query.wilaya !== 'ALL' ? normalizeWilayaCode(req.query.wilaya) : null;

  let visible = filterInfrastructuresForActor(actor);
  if (sectorFilter) visible = visible.filter((i) => i.sectorCode === sectorFilter);
  if (wilayaFilter) visible = visible.filter((i) => i.wilayaCode === wilayaFilter);

  const containsRealData = visible.some((i) => !i.isSynthetic);
  const allSynthetic = visible.every((i) => i.isSynthetic);
  const dateTag = new Date().toISOString().slice(0, 10);
  const metadata = buildExportMetadata(actor, roleDef, allSynthetic, containsRealData, {
    dataset: 'infrastructures',
    count: visible.length,
    filters: { sector: sectorFilter ?? 'ALL', wilaya: wilayaFilter ?? 'ALL' },
  });

  recordAudit(
    actor.role,
    actor.wilayaScope,
    'EXPORT_INFRASTRUCTURES',
    'M9',
    'infrastructures',
    roleDef.maxClassification,
    'SUCCESS',
    `Export ${format.toUpperCase()} des infrastructures (${visible.length} entité(s)).`,
  );

  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="sigaric-infrastructures-${dateTag}.json"`);
    res.json({
      metadata,
      items: visible.map((i) => ({
        code: i.code,
        name: i.name,
        sectorCode: i.sectorCode,
        wilayaCode: i.wilayaCode,
        communeCode: i.communeCode,
        communeName: i.communeName,
        lon: i.lonLat[0],
        lat: i.lonLat[1],
        ownerName: i.redacted ? undefined : i.ownerName,
        typeName: i.typeName,
        classification: i.classification,
        currentState: i.currentState,
        validationStatus: i.validationStatus,
        autonomyHours: i.redacted ? undefined : getBackupAutonomyHours(i),
        commissioningYear: i.commissioningYear,
        quality: i.quality,
        assessment: i.assessment,
        redacted: Boolean(i.redacted),
        isSynthetic: i.isSynthetic,
      })),
    });
    return;
  }

  res.setHeader('Content-Disposition', `attachment; filename="sigaric-infrastructures-${dateTag}.geojson"`);
  res.json({
    type: 'FeatureCollection',
    name: 'sigaric_infrastructures',
    metadata,
    features: visible.map(buildInfrastructureGeoFeature),
  });
});

app.get('/api/v1/export/dependencies', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || !roleDef.permissions.some((p) => p.startsWith('export:'))) {
    recordAudit(actor.role, actor.wilayaScope, 'EXPORT_DEPENDENCIES', 'M9', 'service_dependencies', 'N2_SENSITIVE', 'DENIED', `Export dépendances refusé pour ${actor.role}.`);
    res.status(403).json({ error: 'Votre rôle ne dispose pas du droit d’export.' });
    return;
  }

  const format = String(req.query.format ?? 'geojson').trim().toLowerCase() === 'json' ? 'json' : 'geojson';
  const wilayaFilter = typeof req.query.wilaya === 'string' && req.query.wilaya !== 'ALL' ? normalizeWilayaCode(req.query.wilaya) : null;
  const rows = filterVisibleDependenciesForExport(actor, wilayaFilter);

  const containsRealData = rows.some((r) => !r.dep.isSynthetic);
  const allSynthetic = rows.every((r) => r.dep.isSynthetic);
  const dateTag = new Date().toISOString().slice(0, 10);
  const metadata = buildExportMetadata(actor, roleDef, allSynthetic, containsRealData, {
    dataset: 'dependencies',
    count: rows.length,
    filters: { wilaya: wilayaFilter ?? 'ALL' },
  });

  recordAudit(
    actor.role,
    actor.wilayaScope,
    'EXPORT_DEPENDENCIES',
    'M9',
    'service_dependencies',
    roleDef.maxClassification,
    'SUCCESS',
    `Export ${format.toUpperCase()} des dépendances (${rows.length} relation(s)).`,
  );

  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="sigaric-dependances-${dateTag}.json"`);
    res.json({
      metadata,
      items: rows.map(({ dep, upSvc, downSvc, upInfra, downInfra }) => ({
        id: dep.id,
        upstreamCode: upInfra.code,
        downstreamCode: downInfra.code,
        upstreamServiceCode: upSvc.code,
        downstreamServiceCode: downSvc.code,
        upstreamName: upInfra.name,
        downstreamName: downInfra.name,
        upstreamWilaya: upInfra.wilayaCode,
        downstreamWilaya: downInfra.wilayaCode,
        nature: dep.nature,
        intensity: dep.intensity,
        threshold: dep.threshold,
        autonomyHours: dep.autonomyHours,
        rationale: dep.rationale,
        validationStatus: dep.validationStatus,
        isSynthetic: dep.isSynthetic,
      })),
    });
    return;
  }

  res.setHeader('Content-Disposition', `attachment; filename="sigaric-dependances-${dateTag}.geojson"`);
  res.json({
    type: 'FeatureCollection',
    name: 'sigaric_dependencies',
    metadata,
    features: rows.map(buildDependencyGeoFeature),
  });
});

app.get('/api/v1/export/geojson', (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || !roleDef.permissions.some((p) => p.startsWith('export:'))) {
    recordAudit(actor.role, actor.wilayaScope, 'EXPORT_GEOJSON', 'M9', 'infrastructures', 'N2_SENSITIVE', 'DENIED', `Export GeoJSON refusé pour le rôle ${actor.role}.`);
    res.status(403).json({ error: 'Votre rôle ne dispose pas du droit d’export.' });
    return;
  }

  const include = String(req.query.include ?? 'all').trim().toLowerCase();
  const visible = include === 'dependencies' ? [] : filterInfrastructuresForActor(actor);
  const depRows = include === 'infrastructures' ? [] : filterVisibleDependenciesForExport(actor, null);
  const containsRealData = visible.some((i) => !i.isSynthetic) || depRows.some((r) => !r.dep.isSynthetic);
  const allSynthetic = visible.every((i) => i.isSynthetic) && depRows.every((r) => r.dep.isSynthetic);
  const featureCollection = {
    type: 'FeatureCollection',
    name: 'sigaric_export',
    metadata: buildExportMetadata(actor, roleDef, allSynthetic, containsRealData, {
      dataset: include,
      infrastructuresCount: visible.length,
      dependenciesCount: depRows.length,
    }),
    features: [
      ...visible.map(buildInfrastructureGeoFeature),
      ...depRows.map(buildDependencyGeoFeature),
    ],
  };

  recordAudit(
    actor.role,
    actor.wilayaScope,
    'EXPORT_GEOJSON',
    'M9',
    'infrastructures',
    roleDef.maxClassification,
    'SUCCESS',
    `Export GeoJSON autorisé (${visible.length} actif(s), ${depRows.length} lien(s), ${containsRealData ? 'mixte' : 'synthétique'}).`,
  );
  res.setHeader('Content-Disposition', `attachment; filename="${allSynthetic ? 'sigaric-pilot-synthetic' : 'sigaric-export-complet'}.geojson"`);
  res.json(featureCollection);
});

app.patch('/api/v1/infrastructures/:id/validation', async (req, res) => {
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
  if (!ensurePgWritable(res)) return;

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
  if (isPgActive()) {
    try {
      await updateInfraValidationPg(infra.code, nextStatus);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur validation infrastructure:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de mettre à jour la validation dans PostgreSQL.' });
      return;
    }
  }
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

app.patch('/api/v1/dependencies/:id/validation', async (req, res) => {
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
  if (!ensurePgWritable(res)) return;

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
  if (isPgActive()) {
    try {
      await updateDependencyValidationPg(dep.id, nextStatus);
    } catch (err) {
      console.error('[SIG-ARIC PostgreSQL] Erreur validation dépendance:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de mettre à jour la validation dans PostgreSQL.' });
      return;
    }
  }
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

  const wilayaRaw = normalizeWilayaCode(raw.wilayaCode ?? raw.wilaya ?? '');
  const existingWilaya = WILAYAS.find((w) => w.code === wilayaRaw);
  const validPgWilaya = isPgActive() && isValidWilayaCode(wilayaRaw);
  if (!existingWilaya && !validPgWilaya) {
    return {
      error: {
        row: rowNum,
        reason: `Wilaya hors périmètre pilote « ${raw.wilayaCode ?? raw.wilaya ?? ''} » (attendu : ${WILAYAS.map((w) => w.code).join(', ')}).`,
      },
    };
  }
  const wilayaObj = existingWilaya ?? {
    code: wilayaRaw,
    nameFr: wilayaRaw === '31' ? 'Oran' : `Wilaya ${wilayaRaw}`,
  };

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
    ) ??
    COMMUNES.find((c) => c.wilayaCode === wilayaObj.code) ?? {
      code: `${wilayaObj.code}01`,
      nameFr: communeInput || `Chef-lieu ${wilayaObj.code}`,
    };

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

const SAMPLE_GEOJSON_FILES: Record<string, string> = {
  'alger-16': 'sigaric_alger_16_demo.geojson',
  'blida-09': 'sigaric_blida_09_demo.geojson',
  'boumerdes-35': 'sigaric_boumerdes_35_demo.geojson',
  interdependances: 'sigaric_interdependances_demo.geojson',
  'centre-complet': 'sigaric_centre_complet_demo.geojson',
  'oran-31': 'sigaric_oran_arzew_scenario.geojson',
};

function sendSampleGeoJson(res: Response, filename: string): void {
  const baseDir = path.resolve(__dirname, 'database', 'seeds');
  const filePath = path.resolve(baseDir, filename);
  if (!filePath.startsWith(baseDir + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: `Fichier GeoJSON introuvable (${filename}).` });
    return;
  }
  res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(fs.readFileSync(filePath, 'utf8'));
}

app.get('/api/v1/samples/geojson/:pack', (req, res) => {
  const filename = SAMPLE_GEOJSON_FILES[String(req.params.pack ?? '')];
  if (!filename) {
    res.status(404).json({ error: 'Pack GeoJSON inconnu.' });
    return;
  }
  sendSampleGeoJson(res, filename);
});

app.get('/api/v1/samples/oran-geojson', (_req, res) => {
  sendSampleGeoJson(res, 'sigaric_oran_arzew_scenario.geojson');
});

function isDependencyFeature(feat: { properties?: Record<string, unknown>; geometry?: { type?: string } }): boolean {
  const props = feat?.properties;
  if (!props || typeof props !== 'object') return false;
  if (String(props.featureType ?? props.entityType ?? '').toLowerCase() === 'dependency') return true;
  const hasUp = Boolean(props.upstreamCode ?? props.upstreamServiceCode ?? props.upstream_code ?? props.upstreamServiceId);
  const hasDown = Boolean(props.downstreamCode ?? props.downstreamServiceCode ?? props.downstream_code ?? props.downstreamServiceId);
  if (hasUp && hasDown) return true;
  return feat?.geometry?.type === 'LineString' && Boolean(props.upstream ?? props.source) && Boolean(props.downstream ?? props.target);
}

interface CandidateDependency {
  dep: ServiceDependency;
  upstreamCode: string;
  downstreamCode: string;
  upstreamServiceCode: string;
  downstreamServiceCode: string;
}

function findServiceForDepRef(ref: string, poolServices: ServiceRecord[]): ServiceRecord | undefined {
  const clean = ref.trim();
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  return (
    poolServices.find((s) => s.id === clean) ??
    poolServices.find((s) => s.code.toLowerCase() === lower) ??
    poolServices.find((s) => s.infrastructureCode.toLowerCase() === lower)
  );
}

function normalizeDependencyCandidate(
  props: Record<string, unknown>,
  rowNum: number,
  poolServices: ServiceRecord[],
  isSynthetic: boolean,
): { item?: CandidateDependency; error?: ImportValidationError } {
  const upRef = String(
    props.upstreamServiceCode ??
      props.upstreamCode ??
      props.upstream_code ??
      props.upstreamServiceId ??
      props.upstream ??
      props.source ??
      '',
  ).trim();
  const dnRef = String(
    props.downstreamServiceCode ??
      props.downstreamCode ??
      props.downstream_code ??
      props.downstreamServiceId ??
      props.downstream ??
      props.target ??
      '',
  ).trim();

  if (!upRef || !dnRef) {
    return {
      error: {
        row: rowNum,
        reason: 'Champs obligatoires manquants : upstreamCode / downstreamCode (ou upstreamServiceCode / downstreamServiceCode).',
      },
    };
  }

  const upSvc = findServiceForDepRef(upRef, poolServices);
  if (!upSvc) {
    return {
      error: {
        row: rowNum,
        reason: `Service/actif amont introuvable : « ${upRef} » (importez d’abord les infrastructures correspondantes).`,
      },
    };
  }
  const dnSvc = findServiceForDepRef(dnRef, poolServices);
  if (!dnSvc) {
    return {
      error: {
        row: rowNum,
        reason: `Service/actif aval introuvable : « ${dnRef} » (importez d’abord les infrastructures correspondantes).`,
      },
    };
  }
  if (upSvc.id === dnSvc.id || upSvc.code === dnSvc.code) {
    return { error: { row: rowNum, reason: `Relation circulaire directe interdite (${upSvc.infrastructureCode} → lui-même).` } };
  }

  const rawNature = String(props.nature ?? 'PHYSICAL').trim().toUpperCase();
  const validNature: ServiceDependency['nature'] =
    rawNature === 'DIGITAL_CYBER' || rawNature === 'GEOGRAPHIC' || rawNature === 'FUNCTIONAL_ORG'
      ? rawNature
      : 'PHYSICAL';
  const natureLabels: Record<ServiceDependency['nature'], string> = {
    PHYSICAL: 'Flux physique',
    DIGITAL_CYBER: 'Télécoms / SCADA',
    GEOGRAPHIC: 'Co-localisation géographique',
    FUNCTIONAL_ORG: 'Soutien organisationnel',
  };

  const rawTransfer = String(props.transferFunction ?? 'LINEAR').trim().toUpperCase();
  const transferFunction: ServiceDependency['transferFunction'] =
    rawTransfer === 'STEP_THRESHOLD' || rawTransfer === 'CONCAVE_BUFFER' || rawTransfer === 'CONVEX_CRITICAL'
      ? rawTransfer
      : 'LINEAR';

  const rawConf = String(props.confidence ?? (isSynthetic ? 'HYPOTHETICAL' : 'EXPERT_NORMATIVE')).trim().toUpperCase();
  const confidence: ServiceDependency['confidence'] =
    rawConf === 'VERIFIED_FIELD' || rawConf === 'EXPERT_NORMATIVE' || rawConf === 'INFERRED_MODEL' || rawConf === 'HYPOTHETICAL'
      ? rawConf
      : isSynthetic
        ? 'HYPOTHETICAL'
        : 'EXPERT_NORMATIVE';

  const typeCode = String(props.typeCode ?? validNature).trim().slice(0, 35) || validNature;
  const typeNameFr = String(props.typeNameFr ?? natureLabels[validNature]).trim().slice(0, 140) || natureLabels[validNature];
  const intensity = Math.max(0.05, Math.min(1, Number(props.intensity ?? 0.65) || 0.65));
  const threshold = Math.max(0.1, Math.min(0.95, Number(props.threshold ?? 0.55) || 0.55));
  const temporalLagMin = Math.max(0, Math.min(1440, Math.round(Number(props.temporalLagMin ?? 0) || 0)));
  const autonomyHours = Math.max(0, Math.min(168, Number(props.autonomyHours ?? 4) || 0));
  const substitutability = Math.max(0, Math.min(1, Number(props.substitutability ?? 0.25) || 0.25));
  const rationale =
    typeof props.rationale === 'string' && props.rationale.trim()
      ? props.rationale.trim().slice(0, 240)
      : 'Dépendance importée via GeoJSON.';

  return {
    item: {
      upstreamCode: upSvc.infrastructureCode,
      downstreamCode: dnSvc.infrastructureCode,
      upstreamServiceCode: upSvc.code,
      downstreamServiceCode: dnSvc.code,
      dep: {
        id: `dep-${crypto.randomUUID().slice(0, 6)}`,
        upstreamServiceId: upSvc.id,
        downstreamServiceId: dnSvc.id,
        typeCode,
        typeNameFr,
        nature: validNature,
        intensity,
        threshold,
        temporalLagMin,
        autonomyHours,
        substitutability,
        transferFunction,
        confidence,
        validationStatus: 'PENDING_REVIEW',
        isSynthetic,
        rationale,
      },
    },
  };
}

app.post('/api/v1/import/dependencies', async (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('network:write') && !roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('governance:manage'))) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'IMPORT_DEPENDENCIES',
      'M4',
      'service_dependencies',
      'N2_SENSITIVE',
      'DENIED',
      `Refus d’import de dépendances pour le rôle ${actor.role}.`,
    );
    res.status(403).json({ error: 'Permission network:write requise pour importer des interdépendances.' });
    return;
  }
  if (!ensurePgWritable(res)) return;

  const { content, dryRun = true, markAsReal = false } = req.body ?? {};
  if (typeof content !== 'string' || !content.trim()) {
    res.status(400).json({ error: 'Contenu GeoJSON non vide requis.' });
    return;
  }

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

  const checksumSha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  const isSynthetic = !Boolean(markAsReal);
  const MAX_ROWS = 300;
  const features = parsed.features.slice(0, MAX_ROWS);
  const totalRows = parsed.features.length;

  const validItems: CandidateDependency[] = [];
  const errors: ImportValidationError[] = [];
  if (totalRows > MAX_ROWS) {
    errors.push({ row: MAX_ROWS + 1, reason: `Limite de ${MAX_ROWS} relations par lot atteinte.` });
  }

  const seenKeys = new Set<string>();
  features.forEach((feat, i) => {
    const f = feat as { properties?: Record<string, unknown>; geometry?: { type?: string } };
    const props = f?.properties && typeof f.properties === 'object' ? f.properties : {};
    const { item, error } = normalizeDependencyCandidate(props, i + 1, services, isSynthetic);
    if (error) {
      errors.push(error);
      return;
    }
    if (!item) return;
    const key = `${item.upstreamServiceCode}::${item.downstreamServiceCode}::${item.dep.typeCode}`.toLowerCase();
    if (seenKeys.has(key)) {
      errors.push({ row: i + 1, reason: `Doublon dans le fichier : ${item.upstreamCode} → ${item.downstreamCode} (${item.dep.typeCode}).` });
      return;
    }
    seenKeys.add(key);
    validItems.push(item);
  });

  let insertedCount = 0;
  if (!dryRun && validItems.length > 0) {
    for (let i = 0; i < validItems.length; i++) {
      const item = validItems[i];
      if (isPgActive()) {
        try {
          item.dep.id = await upsertDependencyPg(item.dep, item.upstreamServiceCode, item.downstreamServiceCode);
        } catch (err) {
          errors.push({
            row: i + 1,
            reason: `Erreur PostgreSQL (${item.upstreamCode} → ${item.downstreamCode}) : ${err instanceof Error ? err.message : 'échec insertion'}`,
          });
          continue;
        }
      }
      const existingIdx = dependencies.findIndex(
        (d) =>
          d.upstreamServiceId === item.dep.upstreamServiceId &&
          d.downstreamServiceId === item.dep.downstreamServiceId &&
          d.typeCode === item.dep.typeCode,
      );
      if (existingIdx !== -1) {
        dependencies[existingIdx] = item.dep;
      } else {
        dependencies.push(item.dep);
      }
      insertedCount++;
    }
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'IMPORT_DEPENDENCIES',
      'M4',
      'service_dependencies',
      'N2_SENSITIVE',
      'SUCCESS',
      `Import GeoJSON dépendances (${insertedCount} intégrées, ${errors.length} rejetées, sha256=${checksumSha256.slice(0, 10)}).`,
    );
  }

  const preview: ImportDependencyPreviewItem[] = validItems.slice(0, 40).map((it) => ({
    upstreamCode: it.upstreamCode,
    downstreamCode: it.downstreamCode,
    nature: it.dep.nature,
    intensity: it.dep.intensity,
    threshold: it.dep.threshold,
    autonomyHours: it.dep.autonomyHours,
    rationale: it.dep.rationale,
  }));

  const response: ImportDependencyBatchResponse = {
    dryRun: Boolean(dryRun),
    checksumSha256,
    totalRows,
    validCount: validItems.length,
    rejectedCount: errors.length,
    insertedCount,
    isSynthetic,
    preview,
    errors: errors.slice(0, 30),
  };
  res.json(response);
});

app.post('/api/v1/import/infrastructures', async (req, res) => {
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
  if (!ensurePgWritable(res)) return;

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
  const rawDepCandidates: Array<{ props: Record<string, unknown>; row: number }> = [];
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
      const f = feat as { properties?: Record<string, unknown>; geometry?: { type?: string } };
      if (isDependencyFeature(f)) {
        rawDepCandidates.push({ props: f.properties ?? {}, row: i + 1 });
        return;
      }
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
    for (const rec of validRecords) {
      const existingInfraIdx = infrastructures.findIndex((i) => i.code.toLowerCase() === rec.code.toLowerCase());
      if (existingInfraIdx !== -1) {
        rec.id = infrastructures[existingInfraIdx].id;
      }
      const svc = ensureServiceForInfrastructure(rec);
      if (isPgActive()) {
        try {
          const saved = await upsertInfrastructurePg(rec, svc);
          rec.id = saved.infraId;
          svc.infrastructureId = saved.infraId;
          if (saved.serviceId) svc.id = saved.serviceId;
          registerWilayaCommuneIfMissing(rec.wilayaCode, rec.communeCode, rec.communeName, rec.lonLat[0], rec.lonLat[1]);
        } catch (err) {
          const sIdx = services.indexOf(svc);
          if (sIdx !== -1 && existingInfraIdx === -1) services.splice(sIdx, 1);
          errors.push({
            row: validRecords.indexOf(rec) + 1,
            reason: `Erreur PostgreSQL pour ${rec.code} : ${err instanceof Error ? err.message : 'échec insertion'}`,
          });
          continue;
        }
      }
      if (existingInfraIdx !== -1) {
        infrastructures[existingInfraIdx] = rec;
      } else {
        infrastructures.push(rec);
      }
      insertedCount++;
    }
  }

  // Validate (and optionally insert) any embedded dependency LineString features
  const simulatedServices: ServiceRecord[] = dryRun
    ? [
        ...services,
        ...validRecords
          .filter((r) => !services.some((s) => s.infrastructureCode.toLowerCase() === r.code.toLowerCase()))
          .map((r) => ({
            id: `svc-preview-${r.code}`,
            code: `SVC-${r.code}`,
            infrastructureId: r.id,
            infrastructureCode: r.code,
            sectorCode: r.sectorCode,
            wilayaCode: r.wilayaCode,
            name: r.name,
            unit: 'unit',
            essentialityTier: 1 as const,
            vitalThreshold: 0.6,
            nominalCapacity: 100,
            servedPopulation: 50000,
            autonomyHours: 6,
            degradedModeRatio: 0.35,
            aggregationLogic: 'CRITICAL_AND' as const,
            confidence: 'HYPOTHETICAL' as const,
            isSynthetic: r.isSynthetic,
          })),
      ]
    : services;

  const validDeps: CandidateDependency[] = [];
  rawDepCandidates.forEach(({ props, row }) => {
    const { item, error } = normalizeDependencyCandidate(props, row, simulatedServices, isSynthetic);
    if (error) errors.push(error);
    else if (item) validDeps.push(item);
  });

  let dependenciesInsertedCount = 0;
  if (!dryRun && validDeps.length > 0) {
    for (const item of validDeps) {
      if (isPgActive()) {
        try {
          item.dep.id = await upsertDependencyPg(item.dep, item.upstreamServiceCode, item.downstreamServiceCode);
        } catch (err) {
          errors.push({
            row: 0,
            reason: `Erreur PostgreSQL dépendance (${item.upstreamCode} → ${item.downstreamCode}) : ${err instanceof Error ? err.message : 'échec insertion'}`,
          });
          continue;
        }
      }
      const existingIdx = dependencies.findIndex(
        (d) =>
          d.upstreamServiceId === item.dep.upstreamServiceId &&
          d.downstreamServiceId === item.dep.downstreamServiceId &&
          d.typeCode === item.dep.typeCode,
      );
      if (existingIdx !== -1) dependencies[existingIdx] = item.dep;
      else dependencies.push(item.dep);
      dependenciesInsertedCount++;
    }
  }

  if (!dryRun && (insertedCount > 0 || dependenciesInsertedCount > 0)) {
    recordAudit(
      actor.role,
      actor.wilayaScope,
      'IMPORT_BATCH',
      'M2',
      'infrastructures',
      roleDef.maxClassification,
      'SUCCESS',
      `Import ${format.toUpperCase()} (${insertedCount} actifs, ${dependenciesInsertedCount} dépendances, ${errors.length} rejetés, ${isSynthetic ? 'synthétique' : 'réel en revue'}, sha256=${checksumSha256.slice(0, 10)}).`,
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

  const dependencyPreview: ImportDependencyPreviewItem[] = validDeps.slice(0, 25).map((it) => ({
    upstreamCode: it.upstreamCode,
    downstreamCode: it.downstreamCode,
    nature: it.dep.nature,
    intensity: it.dep.intensity,
    threshold: it.dep.threshold,
    autonomyHours: it.dep.autonomyHours,
    rationale: it.dep.rationale,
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
    dependenciesValidCount: validDeps.length,
    dependenciesInsertedCount,
    dependencyPreview,
  };
  res.json(response);
});

app.get('/api/v1/gis/layers', (_req, res) => {
  res.json({ items: externalWmsLayers });
});

app.post('/api/v1/gis/layers', async (req, res) => {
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
  if (!ensurePgWritable(res)) return;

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
  if (isPgActive()) {
    try {
      await saveWmsLayersPg(externalWmsLayers);
    } catch (err) {
      externalWmsLayers.pop();
      console.error('[SIG-ARIC PostgreSQL] Erreur sauvegarde couche WMS:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible d’enregistrer la couche WMS dans PostgreSQL.' });
      return;
    }
  }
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

app.delete('/api/v1/gis/layers/:id', async (req, res) => {
  const actor = getActor(req);
  const roleDef = ROLES.find((r) => r.code === actor.role);
  if (!roleDef || (!roleDef.permissions.includes('inventory:write') && !roleDef.permissions.includes('network:write') && !roleDef.permissions.includes('governance:manage'))) {
    res.status(403).json({ error: 'Permission insuffisante pour supprimer une couche WMS.' });
    return;
  }
  if (!ensurePgWritable(res)) return;
  const idx = externalWmsLayers.findIndex((l) => l.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Couche introuvable.' });
    return;
  }
  const [removed] = externalWmsLayers.splice(idx, 1);
  if (isPgActive()) {
    try {
      await saveWmsLayersPg(externalWmsLayers);
    } catch (err) {
      externalWmsLayers.splice(idx, 0, removed);
      console.error('[SIG-ARIC PostgreSQL] Erreur suppression couche WMS:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Impossible de supprimer la couche WMS dans PostgreSQL.' });
      return;
    }
  }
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

  if (isPgConfigured()) {
    await connectPostgresState(3);
  }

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
