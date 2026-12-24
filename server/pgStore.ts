import pg from 'pg';
import type {
  AlternativeService,
  AuditLogEntry,
  Commune,
  DatabaseResetScope,
  ExternalWmsLayer,
  InfrastructureRecord,
  MultiPolygonCoords,
  OperationalState,
  RoleCode,
  RoleDefinition,
  Sector,
  SecurityClassification,
  ServiceDependency,
  ServiceRecord,
  ValidationStatus,
  Wilaya,
} from '../src/shared/types';
import { geometryToMultiPolygon } from '../src/shared/geoUtils';

const { Pool } = pg;

export interface PgManagedUser {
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

export interface PgAdminCredential {
  username: string;
  saltHex: string;
  hashHex: string;
}

export interface LoadedPgState {
  sectors: Sector[];
  wilayas: Wilaya[];
  communes: Commune[];
  roles: RoleDefinition[];
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  dependencies: ServiceDependency[];
  alternatives: AlternativeService[];
  auditLogs: AuditLogEntry[];
  managedUsers: PgManagedUser[];
  wmsLayers: ExternalWmsLayer[];
  adminCredential: PgAdminCredential | null;
}

const KNOWN_WILAYA_CENTERS: Record<string, [number, number]> = {
  '16': [3.08, 36.74],
  '09': [2.84, 36.50],
  '35': [3.47, 36.75],
  '31': [-0.63, 35.70],
};

const KNOWN_WILAYA_EPSG: Record<string, number> = {
  '31': 32630,
  '16': 32631,
  '09': 32631,
  '35': 32631,
};

let pool: pg.Pool | null = null;
let pgActive = false;

/** Prend en charge DATABASE_URL (Neon, Render…) en la décomposant en variables PG* si elles sont absentes. */
function applyDatabaseUrl(): void {
  const rawInput = process.env.DATABASE_URL?.trim();
  if (!rawInput || process.env.PGHOST?.trim()) return;
  const raw = rawInput.replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!raw) return;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return;
    process.env.PGHOST = u.hostname;
    if (u.port) process.env.PGPORT = u.port;
    const dbName = decodeURIComponent(u.pathname.replace(/^\//, ''));
    if (dbName) process.env.PGDATABASE = dbName;
    if (u.username) process.env.PGUSER = decodeURIComponent(u.username);
    if (u.password) process.env.PGPASSWORD = decodeURIComponent(u.password);
    if (!process.env.PGSSLMODE) {
      const urlSslMode = (u.searchParams.get('sslmode') ?? '').trim().toLowerCase();
      const isNeon = u.hostname.toLowerCase().endsWith('.neon.tech');
      process.env.PGSSLMODE =
        urlSslMode && (!isNeon || urlSslMode !== 'prefer') ? urlSslMode : 'require';
    }
  } catch {
    console.error('[SIG-ARIC PostgreSQL] DATABASE_URL invalide, ignorée.');
  }
}

export function isPgConfigured(): boolean {
  applyDatabaseUrl();
  return Boolean(
    process.env.PGHOST?.trim() &&
      process.env.PGDATABASE?.trim() &&
      process.env.PGUSER?.trim(),
  );
}

export function isPgActive(): boolean {
  return pgActive;
}

function getPool(): pg.Pool {
  if (pool) return pool;
  applyDatabaseUrl();
  const sslMode = (process.env.PGSSLMODE ?? 'disable').trim().toLowerCase();
  const useSsl = sslMode === 'require' || sslMode === 'verify-full' || sslMode === 'verify-ca';
  pool = new Pool({
    host: process.env.PGHOST?.trim(),
    port: Number(process.env.PGPORT || 5432),
    database: process.env.PGDATABASE?.trim(),
    user: process.env.PGUSER?.trim(),
    password: process.env.PGPASSWORD ?? '',
    // Vérification du certificat : sslmode verify-*, ou PGSSL_REJECT_UNAUTHORIZED=true avec require (Neon : certificat valide)
    ssl: useSsl
      ? { rejectUnauthorized: sslMode !== 'require' || process.env.PGSSL_REJECT_UNAUTHORIZED === 'true' }
      : false,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 20_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  pool.on('error', (err) => {
    const code = 'code' in err && err.code ? String(err.code) : 'POOL_ERROR';
    console.error(`[SIG-ARIC PostgreSQL] Erreur pool (${code}).`);
  });
  return pool;
}

function toStorageEmail(username: string): string {
  const clean = username.trim().toLowerCase();
  return clean.includes('@') ? clean : `${clean}@sigaric.local`;
}

function fromStorageEmail(email: string): string {
  return email.endsWith('@sigaric.local') ? email.slice(0, -'@sigaric.local'.length) : email;
}

async function ensureHelperStore(client: pg.PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS governance.web_kv_store (
      key TEXT PRIMARY KEY,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function ensureDefaultOrg(client: pg.PoolClient): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM governance.organizations ORDER BY created_at ASC LIMIT 1`,
  );
  if (existing.rows[0]?.id) return existing.rows[0].id;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO governance.organizations (code, name, org_type)
     VALUES ('SIGARIC-WEB', 'Administration SIG-ARIC', 'MINISTRY')
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
  );
  return inserted.rows[0].id;
}

async function ensureDataSource(client: pg.PoolClient, code: string, isSynthetic: boolean): Promise<string> {
  const safeCode = (code || 'SRC-WEB').slice(0, 50);
  const found = await client.query<{ id: string }>(
    `SELECT id FROM governance.data_sources WHERE code = $1 LIMIT 1`,
    [safeCode],
  );
  if (found.rows[0]?.id) return found.rows[0].id;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO governance.data_sources (
       code, name, source_type, original_crs, reference_date, validation_status, classification, is_synthetic
     ) VALUES ($1, $2, $3, 'EPSG:4326', CURRENT_DATE, 'PENDING_REVIEW', 'N1_RESTRICTED', $4)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [
      safeCode,
      `Source ${safeCode}`,
      isSynthetic ? 'SYNTHETIC_DEMO' : 'FIELD_SURVEY',
      isSynthetic,
    ],
  );
  return inserted.rows[0].id;
}

async function ensureSector(client: pg.PoolClient, sectorCode: string): Promise<string> {
  const code = sectorCode.trim().toUpperCase().slice(0, 15);
  const found = await client.query<{ id: string }>(
    `SELECT id FROM taxonomy.sectors WHERE code = $1 LIMIT 1`,
    [code],
  );
  if (found.rows[0]?.id) return found.rows[0].id;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO taxonomy.sectors (code, name_fr, color_hex, display_order)
     VALUES ($1, $2, '#475569', 99)
     ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
     RETURNING id`,
    [code, code],
  );
  return inserted.rows[0].id;
}

async function ensureCategoryAndType(
  client: pg.PoolClient,
  sectorId: string,
  sectorCode: string,
  categoryName: string,
  typeName: string,
): Promise<{ categoryId: string; typeId: string }> {
  const catCode = `${sectorCode}-GEN`.slice(0, 25);
  const catFound = await client.query<{ id: string }>(
    `SELECT id FROM taxonomy.infrastructure_categories WHERE sector_id = $1 AND code = $2 LIMIT 1`,
    [sectorId, catCode],
  );
  const categoryId =
    catFound.rows[0]?.id ??
    (
      await client.query<{ id: string }>(
        `INSERT INTO taxonomy.infrastructure_categories (sector_id, code, name_fr)
         VALUES ($1, $2, $3)
         ON CONFLICT (sector_id, code) DO UPDATE SET name_fr = EXCLUDED.name_fr
         RETURNING id`,
        [sectorId, catCode, (categoryName || `Catégorie ${sectorCode}`).slice(0, 150)],
      )
    ).rows[0].id;

  const typeCode = `${sectorCode}-ASSET`.slice(0, 35);
  const typeFound = await client.query<{ id: string }>(
    `SELECT id FROM taxonomy.infrastructure_types WHERE category_id = $1 AND code = $2 LIMIT 1`,
    [categoryId, typeCode],
  );
  const typeId =
    typeFound.rows[0]?.id ??
    (
      await client.query<{ id: string }>(
        `INSERT INTO taxonomy.infrastructure_types (category_id, code, name_fr)
         VALUES ($1, $2, $3)
         ON CONFLICT (category_id, code) DO UPDATE SET name_fr = EXCLUDED.name_fr
         RETURNING id`,
        [categoryId, typeCode, (typeName || `Actif ${sectorCode}`).slice(0, 160)],
      )
    ).rows[0].id;

  return { categoryId, typeId };
}

async function ensureServiceType(
  client: pg.PoolClient,
  sectorId: string,
  sectorCode: string,
  unit = 'unit',
): Promise<string> {
  const stCode = `ST-${sectorCode}-MAIN`.slice(0, 40);
  const found = await client.query<{ id: string }>(
    `SELECT id FROM taxonomy.service_types WHERE code = $1 LIMIT 1`,
    [stCode],
  );
  if (found.rows[0]?.id) return found.rows[0].id;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO taxonomy.service_types (sector_id, code, name_fr, unit, essentiality_tier, default_vital_threshold)
     VALUES ($1, $2, $3, $4, 1, 0.600)
     ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
     RETURNING id`,
    [sectorId, stCode, `Service principal ${sectorCode}`, unit.slice(0, 40)],
  );
  return inserted.rows[0].id;
}

async function ensureOwner(client: pg.PoolClient, ownerName: string): Promise<string> {
  const cleanName = (ownerName || 'Opérateur déclaré').trim().slice(0, 180);
  const slug = cleanName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32) || 'OPERATEUR';
  const code = `OWN_${slug}`.slice(0, 40);
  const found = await client.query<{ id: string }>(
    `SELECT id FROM inventory.infrastructure_owners WHERE code = $1 LIMIT 1`,
    [code],
  );
  if (found.rows[0]?.id) return found.rows[0].id;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO inventory.infrastructure_owners (code, name, operator_type)
     VALUES ($1, $2, 'PUBLIC')
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [code, cleanName],
  );
  return inserted.rows[0].id;
}

async function ensureTerritorial(
  client: pg.PoolClient,
  wilayaCode: string,
  communeCode: string,
  communeName: string,
): Promise<string> {
  const existingCommune = await client.query<{ id: string }>(
    `SELECT id FROM territorial.communes WHERE code = $1 LIMIT 1`,
    [communeCode],
  );
  if (existingCommune.rows[0]?.id) return existingCommune.rows[0].id;

  const wCode = wilayaCode.padStart(2, '0');
  let wilayaRes = await client.query<{ id: string }>(
    `SELECT id FROM territorial.wilayas WHERE code = $1 LIMIT 1`,
    [wCode],
  );
  if (!wilayaRes.rows[0]?.id) {
    let countryRes = await client.query<{ id: string }>(
      `SELECT id FROM territorial.countries WHERE iso_code = 'DZ' LIMIT 1`,
    );
    if (!countryRes.rows[0]?.id) {
      countryRes = await client.query<{ id: string }>(
        `INSERT INTO territorial.countries (iso_code, name_fr, name_ar)
         VALUES ('DZ', 'Algérie', 'الجزائر')
         ON CONFLICT (iso_code) DO UPDATE SET name_fr = EXCLUDED.name_fr
         RETURNING id`,
      );
    }
    const regionCode = wCode === '31' ? 'DZ-OUEST' : 'DZ-CENTRE';
    let regionRes = await client.query<{ id: string }>(
      `SELECT id FROM territorial.regions WHERE code = $1 LIMIT 1`,
      [regionCode],
    );
    if (!regionRes.rows[0]?.id) {
      regionRes = await client.query<{ id: string }>(
        `INSERT INTO territorial.regions (country_id, code, name_fr)
         VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
         RETURNING id`,
        [countryRes.rows[0].id, regionCode, wCode === '31' ? 'Ouest' : 'Centre'],
      );
    }
    const wName = wCode === '31' ? 'Oran' : wCode === '16' ? 'Alger' : wCode === '09' ? 'Blida' : wCode === '35' ? 'Boumerdès' : `Wilaya ${wCode}`;
    const epsg = KNOWN_WILAYA_EPSG[wCode] ?? 32631;
    wilayaRes = await client.query<{ id: string }>(
      `INSERT INTO territorial.wilayas (region_id, code, name_fr, metric_crs_epsg)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
       RETURNING id`,
      [regionRes.rows[0].id, wCode, wName, epsg],
    );
  }

  const insertedCommune = await client.query<{ id: string }>(
    `INSERT INTO territorial.communes (wilaya_id, code, name_fr)
     VALUES ($1, $2, $3)
     ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
     RETURNING id`,
    [wilayaRes.rows[0].id, communeCode, (communeName || `Commune ${communeCode}`).slice(0, 140)],
  );
  return insertedCommune.rows[0].id;
}

export async function loadAllFromPostgres(
  fallbackRoles: RoleDefinition[],
): Promise<LoadedPgState> {
  const client = await getPool().connect();
  try {
    await ensureHelperStore(client);

    // 1. Sectors
    const secRes = await client.query<{
      code: string;
      name_fr: string;
      color_hex: string;
      display_order: number;
    }>(`SELECT code, name_fr, color_hex, display_order FROM taxonomy.sectors WHERE is_active = TRUE ORDER BY display_order ASC, code ASC`);
    const sectors: Sector[] = secRes.rows.map((r) => ({
      code: r.code,
      nameFr: r.name_fr,
      colorHex: r.color_hex,
      displayOrder: Number(r.display_order),
    }));

    // 2. Wilayas & Communes
    const wilRes = await client.query<{
      id: string;
      code: string;
      name_fr: string;
      name_ar: string | null;
      region_code: string;
      metric_crs_epsg: number;
      population_est: number | null;
      area_km2: string | null;
      lon: number | null;
      lat: number | null;
      boundary_geojson: string | null;
    }>(`
      SELECT
        w.id,
        w.code,
        w.name_fr,
        w.name_ar,
        r.code AS region_code,
        w.metric_crs_epsg,
        w.population_est,
        w.area_km2,
        ST_X(b.centroid) AS lon,
        ST_Y(b.centroid) AS lat,
        ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.001), 5) AS boundary_geojson
      FROM territorial.wilayas w
      JOIN territorial.regions r ON r.id = w.region_id
      LEFT JOIN territorial.administrative_boundaries b
        ON b.level = 'WILAYA' AND b.entity_id = w.id
      ORDER BY w.code ASC
    `);

    const comRes = await client.query<{
      code: string;
      wilaya_code: string;
      name_fr: string;
      name_ar: string | null;
      population_est: number | null;
      lon: number | null;
      lat: number | null;
      boundary_geojson: string | null;
    }>(`
      SELECT
        c.code,
        w.code AS wilaya_code,
        c.name_fr,
        c.name_ar,
        c.population_est,
        ST_X(b.centroid) AS lon,
        ST_Y(b.centroid) AS lat,
        ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.001), 5) AS boundary_geojson
      FROM territorial.communes c
      JOIN territorial.wilayas w ON w.id = c.wilaya_id
      LEFT JOIN territorial.administrative_boundaries b
        ON b.level = 'COMMUNE' AND b.entity_id = c.id
      ORDER BY c.code ASC
    `);

    // 3. Roles & permissions
    const roleRes = await client.query<{
      id: string;
      code: string;
      name: string;
      description: string | null;
      max_classification: SecurityClassification;
      permissions: string[] | null;
    }>(`
      SELECT
        r.id,
        r.code,
        r.name,
        r.description,
        r.max_classification,
        ARRAY_REMOVE(ARRAY_AGG(p.code ORDER BY p.code), NULL) AS permissions
      FROM governance.roles r
      LEFT JOIN governance.role_permissions rp ON rp.role_id = r.id
      LEFT JOIN governance.permissions p ON p.id = rp.permission_id
      GROUP BY r.id
      ORDER BY r.code ASC
    `);

    const roles: RoleDefinition[] = fallbackRoles.map((base) => {
      const dbRole = roleRes.rows.find((r) => r.code === base.code);
      if (!dbRole) return structuredClone(base);
      return {
        code: base.code,
        nameFr: dbRole.name || base.nameFr,
        description: dbRole.description || base.description,
        maxClassification: dbRole.max_classification || base.maxClassification,
        permissions: dbRole.permissions && dbRole.permissions.length > 0 ? dbRole.permissions : [...base.permissions],
      };
    });

    // 4. Infrastructures (+ geometry, status, components, latest quality)
    const infRes = await client.query<{
      id: string;
      code: string;
      name: string;
      sector_code: string;
      category_name: string;
      type_name: string;
      owner_name: string;
      wilaya_code: string;
      commune_code: string;
      commune_name: string;
      classification: SecurityClassification;
      validation_status: ValidationStatus;
      is_synthetic: boolean;
      commissioning_year: number | null;
      source_code: string;
      current_state: OperationalState | null;
      performance_ratio: string | null;
      lon: number | null;
      lat: number | null;
      comp_completeness: string | null;
      comp_positional: string | null;
      comp_consistency: string | null;
      comp_timeliness: string | null;
      comp_overall: string | null;
    }>(`
      SELECT
        i.id,
        i.code,
        i.name,
        s.code AS sector_code,
        cat.name_fr AS category_name,
        typ.name_fr AS type_name,
        o.name AS owner_name,
        w.code AS wilaya_code,
        c.code AS commune_code,
        c.name_fr AS commune_name,
        i.classification,
        i.validation_status,
        i.is_synthetic,
        i.commissioning_year,
        ds.code AS source_code,
        st.state AS current_state,
        st.performance_ratio,
        ST_X(ST_Centroid(g.geom)) AS lon,
        ST_Y(ST_Centroid(g.geom)) AS lat,
        q.completeness_score AS comp_completeness,
        q.positional_score AS comp_positional,
        q.consistency_score AS comp_consistency,
        q.timeliness_score AS comp_timeliness,
        q.overall_score AS comp_overall
      FROM inventory.infrastructures i
      JOIN taxonomy.sectors s ON s.id = i.sector_id
      JOIN taxonomy.infrastructure_categories cat ON cat.id = i.category_id
      JOIN taxonomy.infrastructure_types typ ON typ.id = i.type_id
      JOIN inventory.infrastructure_owners o ON o.id = i.owner_id
      JOIN territorial.communes c ON c.id = i.commune_id
      JOIN territorial.wilayas w ON w.id = c.wilaya_id
      JOIN governance.data_sources ds ON ds.id = i.source_id
      LEFT JOIN inventory.infrastructure_status st
        ON st.infrastructure_id = i.id AND st.is_current = TRUE
      LEFT JOIN spatial.infrastructure_geometries g
        ON g.infrastructure_id = i.id AND g.is_primary = TRUE
      LEFT JOIN LATERAL (
        SELECT completeness_score, positional_score, consistency_score, timeliness_score, overall_score
        FROM governance.data_quality dq
        WHERE dq.entity_schema = 'inventory' AND dq.entity_table = 'infrastructures' AND dq.entity_id = i.id
        ORDER BY dq.checked_at DESC
        LIMIT 1
      ) q ON TRUE
      ORDER BY i.code ASC
    `);

    const compRes = await client.query<{
      infrastructure_id: string;
      code: string;
      name: string;
      component_kind: string;
      is_backup: boolean;
      redundancy_count: number;
      autonomy_hours: string;
      state: OperationalState;
    }>(`
      SELECT infrastructure_id, code, name, component_kind, is_backup, redundancy_count, autonomy_hours, state
      FROM inventory.infrastructure_components
      ORDER BY code ASC
    `);

    const compMap = new Map<string, InfrastructureRecord['components']>();
    for (const row of compRes.rows) {
      const list = compMap.get(row.infrastructure_id) ?? [];
      list.push({
        code: row.code,
        name: row.name,
        kind: row.component_kind,
        isBackup: row.is_backup,
        redundancyCount: Number(row.redundancy_count),
        autonomyHours: Number(row.autonomy_hours),
        state: row.state,
      });
      compMap.set(row.infrastructure_id, list);
    }

    const wilayaInfraAvg = new Map<string, { sx: number; sy: number; n: number }>();
    const infrastructures: InfrastructureRecord[] = infRes.rows.map((r) => {
      const fallbackCenter = KNOWN_WILAYA_CENTERS[r.wilaya_code] ?? [3.08, 36.74];
      const lon = r.lon !== null && Number.isFinite(Number(r.lon)) ? Number(r.lon) : fallbackCenter[0];
      const lat = r.lat !== null && Number.isFinite(Number(r.lat)) ? Number(r.lat) : fallbackCenter[1];
      const avg = wilayaInfraAvg.get(r.wilaya_code) ?? { sx: 0, sy: 0, n: 0 };
      avg.sx += lon;
      avg.sy += lat;
      avg.n += 1;
      wilayaInfraAvg.set(r.wilaya_code, avg);

      const completeness = r.comp_completeness !== null ? Number(r.comp_completeness) : 0.85;
      const positional = r.comp_positional !== null ? Number(r.comp_positional) : 0.90;
      const consistency = r.comp_consistency !== null ? Number(r.comp_consistency) : 0.88;
      const timeliness = r.comp_timeliness !== null ? Number(r.comp_timeliness) : 0.90;
      const overall = r.comp_overall !== null ? Number(r.comp_overall) : Number(((completeness + positional + consistency + timeliness) / 4).toFixed(3));

      return {
        id: r.id,
        code: r.code,
        name: r.name,
        sectorCode: r.sector_code,
        categoryName: r.category_name,
        typeName: r.type_name,
        ownerName: r.owner_name,
        wilayaCode: r.wilaya_code,
        communeCode: r.commune_code,
        communeName: r.commune_name,
        lonLat: [lon, lat],
        classification: r.classification,
        validationStatus: r.validation_status === 'DRAFT' || r.validation_status === 'DEPRECATED' ? 'PENDING_REVIEW' : r.validation_status,
        currentState: r.current_state ?? 'OPERATIONAL',
        performanceRatio: r.performance_ratio !== null ? Number(r.performance_ratio) : 1,
        commissioningYear: r.commissioning_year ?? 2020,
        isSynthetic: r.is_synthetic,
        sourceCode: r.source_code,
        components: compMap.get(r.id) ?? [],
        quality: { completeness, positional, consistency, timeliness, overall },
        assessment: {
          criticality: r.classification === 'N3_CRITICAL' ? 0.9 : r.classification === 'N2_SENSITIVE' ? 0.72 : 0.55,
          vulnerability: 0.5,
          exposure: 0.45,
          risk: r.classification === 'N3_CRITICAL' ? 0.65 : 0.42,
          uncertaintyBand: r.is_synthetic ? 0.14 : 0.08,
          hazardName: 'Aléa multi-risques',
        },
      };
    });

    const parseBoundary = (raw: string | null): MultiPolygonCoords | undefined => {
      if (!raw) return undefined;
      try {
        return geometryToMultiPolygon(JSON.parse(raw)) ?? undefined;
      } catch {
        return undefined;
      }
    };

    const wilayas: Wilaya[] = wilRes.rows.map((w) => {
      const avg = wilayaInfraAvg.get(w.code);
      const center: [number, number] =
        w.lon !== null && w.lat !== null
          ? [Number(w.lon), Number(w.lat)]
          : KNOWN_WILAYA_CENTERS[w.code] ?? (avg && avg.n > 0 ? [avg.sx / avg.n, avg.sy / avg.n] : [3.08, 36.74]);
      const boundary = parseBoundary(w.boundary_geojson);
      return {
        code: w.code,
        nameFr: w.name_fr,
        ...(w.name_ar ? { nameAr: w.name_ar } : {}),
        regionCode: w.region_code,
        metricCrsEpsg: Number(w.metric_crs_epsg),
        populationEst: Number(w.population_est ?? 0),
        areaKm2: Number(w.area_km2 ?? 1500),
        centerLonLat: center,
        ...(boundary ? { boundary } : {}),
      };
    });

    const wilayaCenterMap = new Map(wilayas.map((w) => [w.code, w.centerLonLat]));
    const communes: Commune[] = comRes.rows.map((c) => {
      const wCenter = wilayaCenterMap.get(c.wilaya_code) ?? [3.08, 36.74];
      const boundary = parseBoundary(c.boundary_geojson);
      return {
        code: c.code,
        wilayaCode: c.wilaya_code,
        nameFr: c.name_fr,
        ...(c.name_ar ? { nameAr: c.name_ar } : {}),
        populationEst: Number(c.population_est ?? 0),
        centerLonLat: c.lon !== null && c.lat !== null ? [Number(c.lon), Number(c.lat)] : wCenter,
        ...(boundary ? { boundary } : {}),
      };
    });

    // 5. Services
    const svcRes = await client.query<{
      id: string;
      code: string;
      infrastructure_id: string;
      infrastructure_code: string;
      sector_code: string;
      wilaya_code: string;
      name: string;
      unit: string;
      essentiality_tier: number;
      vital_threshold: string;
      nominal_capacity: string | null;
      served_population: number;
      autonomy_hours: string;
      degraded_mode_ratio: string;
      aggregation_logic: ServiceRecord['aggregationLogic'];
      confidence: ServiceRecord['confidence'];
      is_synthetic: boolean;
    }>(`
      SELECT
        sv.id,
        sv.code,
        sv.infrastructure_id,
        i.code AS infrastructure_code,
        s.code AS sector_code,
        w.code AS wilaya_code,
        sv.name,
        COALESCE(sv.capacity_unit, st.unit) AS unit,
        st.essentiality_tier,
        sv.vital_threshold,
        sv.nominal_capacity,
        sv.served_population,
        sv.autonomy_hours,
        sv.degraded_mode_ratio,
        sv.aggregation_logic,
        sv.confidence,
        sv.is_synthetic
      FROM inventory.infrastructure_services sv
      JOIN inventory.infrastructures i ON i.id = sv.infrastructure_id
      JOIN taxonomy.sectors s ON s.id = i.sector_id
      JOIN territorial.communes c ON c.id = i.commune_id
      JOIN territorial.wilayas w ON w.id = c.wilaya_id
      JOIN taxonomy.service_types st ON st.id = sv.service_type_id
      ORDER BY sv.code ASC
    `);

    const services: ServiceRecord[] = svcRes.rows.map((r) => ({
      id: r.id,
      code: r.code,
      infrastructureId: r.infrastructure_id,
      infrastructureCode: r.infrastructure_code,
      sectorCode: r.sector_code,
      wilayaCode: r.wilaya_code,
      name: r.name,
      unit: r.unit,
      essentialityTier: (Number(r.essentiality_tier) === 2 ? 2 : Number(r.essentiality_tier) === 3 ? 3 : 1) as 1 | 2 | 3,
      vitalThreshold: Number(r.vital_threshold),
      nominalCapacity: Number(r.nominal_capacity ?? 100),
      servedPopulation: Number(r.served_population ?? 0),
      autonomyHours: Number(r.autonomy_hours ?? 0),
      degradedModeRatio: Number(r.degraded_mode_ratio ?? 0),
      aggregationLogic: r.aggregation_logic,
      confidence: r.confidence,
      isSynthetic: r.is_synthetic,
    }));

    // 6. Dependencies
    const depRes = await client.query<{
      id: string;
      upstream_service_id: string;
      downstream_service_id: string;
      type_code: string;
      type_name_fr: string;
      nature: ServiceDependency['nature'];
      intensity: string;
      threshold: string;
      temporal_lag_min: number;
      autonomy_hours: string;
      substitutability: string;
      transfer_function: ServiceDependency['transferFunction'];
      confidence: ServiceDependency['confidence'];
      validation_status: ValidationStatus;
      is_synthetic: boolean;
      rationale: string | null;
    }>(`
      SELECT
        d.id,
        d.upstream_service_id,
        d.downstream_service_id,
        dt.code AS type_code,
        dt.name_fr AS type_name_fr,
        dt.nature,
        d.intensity,
        d.threshold,
        d.temporal_lag_min,
        d.autonomy_hours,
        d.substitutability,
        d.transfer_function,
        d.confidence,
        d.validation_status,
        d.is_synthetic,
        d.rationale
      FROM network.service_dependencies d
      JOIN network.dependency_types dt ON dt.id = d.dependency_type_id
      ORDER BY d.created_at ASC
    `);

    const dependencies: ServiceDependency[] = depRes.rows.map((r) => ({
      id: r.id,
      upstreamServiceId: r.upstream_service_id,
      downstreamServiceId: r.downstream_service_id,
      typeCode: r.type_code,
      typeNameFr: r.type_name_fr,
      nature: r.nature,
      intensity: Number(r.intensity),
      threshold: Number(r.threshold),
      temporalLagMin: Number(r.temporal_lag_min),
      autonomyHours: Number(r.autonomy_hours),
      substitutability: Number(r.substitutability),
      transferFunction: r.transfer_function,
      confidence: r.confidence,
      validationStatus: r.validation_status === 'DRAFT' || r.validation_status === 'DEPRECATED' ? 'PENDING_REVIEW' : r.validation_status,
      isSynthetic: r.is_synthetic,
      rationale: r.rationale ?? '',
    }));

    // 7. Alternatives
    const altRes = await client.query<{
      id: string;
      primary_service_id: string;
      alternative_service_id: string;
      max_substitution_ratio: string;
      activation_delay_min: number;
      sustainable_duration_hours: string | null;
      priority_rank: number;
      notes: string | null;
    }>(`
      SELECT id, primary_service_id, alternative_service_id, max_substitution_ratio, activation_delay_min, sustainable_duration_hours, priority_rank, notes
      FROM network.alternative_services
      ORDER BY priority_rank ASC
    `);

    const alternatives: AlternativeService[] = altRes.rows.map((r) => ({
      id: r.id,
      primaryServiceId: r.primary_service_id,
      alternativeServiceId: r.alternative_service_id,
      maxSubstitutionRatio: Number(r.max_substitution_ratio),
      activationDelayMin: Number(r.activation_delay_min),
      sustainableDurationHours: Number(r.sustainable_duration_hours ?? 24),
      priorityRank: Number(r.priority_rank),
      notes: r.notes ?? '',
    }));

    // 8. Managed users stored with scrypt hashes
    const usrRes = await client.query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      is_active: boolean;
      created_at: Date;
      role_code: RoleCode | null;
      wilaya_code: string | null;
    }>(`
      SELECT
        u.id,
        u.email,
        u.full_name,
        u.password_hash,
        u.is_active,
        u.created_at,
        r.code AS role_code,
        w.code AS wilaya_code
      FROM governance.users u
      LEFT JOIN LATERAL (
        SELECT role_id, scope_wilaya_id
        FROM governance.user_role_scopes urs
        WHERE urs.user_id = u.id
        ORDER BY urs.valid_from DESC
        LIMIT 1
      ) sc ON TRUE
      LEFT JOIN governance.roles r ON r.id = sc.role_id
      LEFT JOIN territorial.wilayas w ON w.id = sc.scope_wilaya_id
      WHERE u.password_hash LIKE 'scrypt:%'
      ORDER BY u.created_at ASC
    `);

    const managedUsers: PgManagedUser[] = usrRes.rows
      .map((u) => {
        const parts = u.password_hash.split(':');
        if (parts.length !== 3 || parts[0] !== 'scrypt') return null;
        return {
          id: u.id,
          username: fromStorageEmail(u.email),
          displayName: u.full_name,
          role: u.role_code ?? 'AUDITOR',
          wilayaScope: u.wilaya_code,
          active: u.is_active,
          saltHex: parts[1],
          hashHex: parts[2],
          createdAt: u.created_at.toISOString(),
        };
      })
      .filter((x): x is PgManagedUser => x !== null);

    // 9. Audit logs (latest 150)
    const audRes = await client.query<{
      id: string;
      occurred_at: Date;
      action: string;
      module_code: string;
      entity_table: string | null;
      classification: SecurityClassification | null;
      outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
      details: { role?: RoleCode; wilayaScope?: string | null; summary?: string } | null;
    }>(`
      SELECT id, occurred_at, action, module_code, entity_table, classification, outcome, details
      FROM governance.audit_logs
      ORDER BY occurred_at DESC
      LIMIT 150
    `);

    const auditLogs: AuditLogEntry[] = audRes.rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurred_at.toISOString(),
      actorRole: r.details?.role ?? 'ADMIN_SEC',
      actorScopeWilaya: r.details?.wilayaScope ?? null,
      action: r.action,
      moduleCode: r.module_code,
      entityType: r.entity_table ?? 'system',
      classification: r.classification ?? 'N1_RESTRICTED',
      outcome: r.outcome,
      summary: r.details?.summary ?? r.action,
    }));

    // 10. WMS layers from helper store
    const wmsRes = await client.query<{ payload: { items?: ExternalWmsLayer[] } }>(
      `SELECT payload FROM governance.web_kv_store WHERE key = 'wms_layers' LIMIT 1`,
    );
    const wmsLayers = Array.isArray(wmsRes.rows[0]?.payload?.items)
      ? wmsRes.rows[0].payload.items
      : [];

    // 11. Persisted primary admin credential hash (never plaintext)
    const adminRes = await client.query<{ payload: Partial<PgAdminCredential> }>(
      `SELECT payload FROM governance.web_kv_store WHERE key = 'admin_credential' LIMIT 1`,
    );
    const rawAdmin = adminRes.rows[0]?.payload;
    const adminCredential: PgAdminCredential | null =
      rawAdmin &&
      typeof rawAdmin.username === 'string' &&
      rawAdmin.username.trim().length >= 2 &&
      typeof rawAdmin.saltHex === 'string' &&
      rawAdmin.saltHex.length >= 16 &&
      typeof rawAdmin.hashHex === 'string' &&
      rawAdmin.hashHex.length >= 64
        ? {
            username: rawAdmin.username.trim(),
            saltHex: rawAdmin.saltHex,
            hashHex: rawAdmin.hashHex,
          }
        : null;

    pgActive = true;
    return {
      sectors,
      wilayas,
      communes,
      roles,
      infrastructures,
      services,
      dependencies,
      alternatives,
      auditLogs,
      managedUsers,
      wmsLayers,
      adminCredential,
    };
  } finally {
    client.release();
  }
}

export async function upsertInfrastructurePg(
  infra: InfrastructureRecord,
  service?: ServiceRecord,
): Promise<{ infraId: string; serviceId?: string }> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const sectorId = await ensureSector(client, infra.sectorCode);
    const { categoryId, typeId } = await ensureCategoryAndType(
      client,
      sectorId,
      infra.sectorCode,
      infra.categoryName,
      infra.typeName,
    );
    const ownerId = await ensureOwner(client, infra.ownerName);
    const communeId = await ensureTerritorial(client, infra.wilayaCode, infra.communeCode, infra.communeName);
    const sourceId = await ensureDataSource(client, infra.sourceCode, infra.isSynthetic);

    const infRow = await client.query<{ id: string }>(
      `INSERT INTO inventory.infrastructures (
         code, name, sector_id, category_id, type_id, owner_id, commune_id, source_id,
         classification, validation_status, is_synthetic, commissioning_year
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::governance.security_classification, $10::governance.validation_status, $11, $12)
       ON CONFLICT (code) DO UPDATE SET
         name = EXCLUDED.name,
         sector_id = EXCLUDED.sector_id,
         category_id = EXCLUDED.category_id,
         type_id = EXCLUDED.type_id,
         owner_id = EXCLUDED.owner_id,
         commune_id = EXCLUDED.commune_id,
         classification = EXCLUDED.classification,
         validation_status = EXCLUDED.validation_status,
         commissioning_year = EXCLUDED.commissioning_year
       RETURNING id`,
      [
        infra.code.slice(0, 50),
        infra.name.slice(0, 200),
        sectorId,
        categoryId,
        typeId,
        ownerId,
        communeId,
        sourceId,
        infra.classification,
        infra.validationStatus,
        infra.isSynthetic,
        infra.commissioningYear,
      ],
    );
    const infraId = infRow.rows[0].id;

    // Geometry (primary point)
    await client.query(
      `DELETE FROM spatial.infrastructure_geometries WHERE infrastructure_id = $1 AND is_primary = TRUE`,
      [infraId],
    );
    await client.query(
      `INSERT INTO spatial.infrastructure_geometries (infrastructure_id, geom_role, geom, is_primary, source_id)
       VALUES ($1, 'PRIMARY_LOCATION'::spatial.geometry_role, ST_SetSRID(ST_MakePoint($2, $3), 4326), TRUE, $4)`,
      [infraId, infra.lonLat[0], infra.lonLat[1], sourceId],
    );

    // Current operational status
    await client.query(
      `UPDATE inventory.infrastructure_status SET is_current = FALSE, valid_to = NOW()
       WHERE infrastructure_id = $1 AND is_current = TRUE`,
      [infraId],
    );
    await client.query(
      `INSERT INTO inventory.infrastructure_status (infrastructure_id, state, performance_ratio, is_current)
       VALUES ($1, $2::inventory.operational_state, $3, TRUE)`,
      [infraId, infra.currentState, infra.performanceRatio],
    );

    // Components
    await client.query(
      `DELETE FROM inventory.infrastructure_components WHERE infrastructure_id = $1`,
      [infraId],
    );
    for (const c of infra.components) {
      await client.query(
        `INSERT INTO inventory.infrastructure_components (
           infrastructure_id, code, name, component_kind, is_backup, redundancy_count, autonomy_hours, state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::inventory.operational_state)`,
        [
          infraId,
          c.code.slice(0, 50),
          c.name.slice(0, 160),
          c.kind.slice(0, 60),
          c.isBackup,
          Math.max(1, Math.round(c.redundancyCount)),
          Math.max(0, c.autonomyHours),
          c.state,
        ],
      );
    }

    // Quality snapshot
    await client.query(
      `INSERT INTO governance.data_quality (
         entity_schema, entity_table, entity_id, source_id,
         completeness_score, positional_score, consistency_score, timeliness_score
       ) VALUES ('inventory', 'infrastructures', $1, $2, $3, $4, $5, $6)`,
      [
        infraId,
        sourceId,
        infra.quality.completeness,
        infra.quality.positional,
        infra.quality.consistency,
        infra.quality.timeliness,
      ],
    );

    // Linked service
    let serviceId: string | undefined;
    if (service) {
      const stId = await ensureServiceType(client, sectorId, infra.sectorCode, service.unit);
      const svRow = await client.query<{ id: string }>(
        `INSERT INTO inventory.infrastructure_services (
           code, infrastructure_id, service_type_id, name, is_essential, vital_threshold,
           nominal_capacity, capacity_unit, served_population, autonomy_hours,
           degraded_mode_ratio, aggregation_logic, confidence, is_synthetic
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::network.aggregation_logic, $13::governance.confidence_level, $14)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           autonomy_hours = EXCLUDED.autonomy_hours,
           vital_threshold = EXCLUDED.vital_threshold
         RETURNING id`,
        [
          service.code.slice(0, 60),
          infraId,
          stId,
          service.name.slice(0, 180),
          service.essentialityTier === 1,
          service.vitalThreshold,
          Math.max(1, service.nominalCapacity),
          service.unit.slice(0, 40),
          Math.max(0, Math.round(service.servedPopulation)),
          Math.max(0, service.autonomyHours),
          service.degradedModeRatio,
          service.aggregationLogic,
          service.confidence,
          service.isSynthetic,
        ],
      );
      serviceId = svRow.rows[0].id;
    }

    await client.query('COMMIT');
    return { infraId, serviceId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteInfrastructurePg(code: string): Promise<void> {
  await getPool().query(`DELETE FROM inventory.infrastructures WHERE code = $1`, [code]);
}

export async function updateInfraValidationPg(code: string, status: ValidationStatus): Promise<void> {
  await getPool().query(
    `UPDATE inventory.infrastructures SET validation_status = $1::governance.validation_status WHERE code = $2`,
    [status, code],
  );
}

export async function upsertDependencyPg(
  dep: ServiceDependency,
  upstreamServiceCode: string,
  downstreamServiceCode: string,
): Promise<string> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const upRes = await client.query<{ id: string }>(
      `SELECT id FROM inventory.infrastructure_services WHERE code = $1 LIMIT 1`,
      [upstreamServiceCode],
    );
    const dnRes = await client.query<{ id: string }>(
      `SELECT id FROM inventory.infrastructure_services WHERE code = $1 LIMIT 1`,
      [downstreamServiceCode],
    );
    if (!upRes.rows[0]?.id || !dnRes.rows[0]?.id) {
      throw new Error('Services liés introuvables dans PostgreSQL.');
    }

    const dtRes = await client.query<{ id: string }>(
      `INSERT INTO network.dependency_types (code, name_fr, nature, default_lag_min)
       VALUES ($1, $2, $3::network.dependency_nature, $4)
       ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
       RETURNING id`,
      [dep.typeCode.slice(0, 35), dep.typeNameFr.slice(0, 140), dep.nature, dep.temporalLagMin],
    );

    const row = await client.query<{ id: string }>(
      `INSERT INTO network.service_dependencies (
         upstream_service_id, downstream_service_id, dependency_type_id,
         intensity, threshold, temporal_lag_min, autonomy_hours, substitutability,
         transfer_function, confidence, validation_status, is_synthetic, rationale
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::network.transfer_function_type, $10::governance.confidence_level, $11::governance.validation_status, $12, $13)
       ON CONFLICT (upstream_service_id, downstream_service_id, dependency_type_id) DO UPDATE SET
         intensity = EXCLUDED.intensity,
         threshold = EXCLUDED.threshold,
         autonomy_hours = EXCLUDED.autonomy_hours,
         rationale = EXCLUDED.rationale,
         validation_status = EXCLUDED.validation_status
       RETURNING id`,
      [
        upRes.rows[0].id,
        dnRes.rows[0].id,
        dtRes.rows[0].id,
        dep.intensity,
        dep.threshold,
        dep.temporalLagMin,
        dep.autonomyHours,
        dep.substitutability,
        dep.transferFunction,
        dep.confidence,
        dep.validationStatus,
        dep.isSynthetic,
        dep.rationale,
      ],
    );
    await client.query('COMMIT');
    return row.rows[0].id;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function updateDependencyValidationPg(depId: string, status: ValidationStatus): Promise<void> {
  await getPool().query(
    `UPDATE network.service_dependencies SET validation_status = $1::governance.validation_status WHERE id::text = $2`,
    [status, depId],
  );
}

export async function upsertUserPg(user: PgManagedUser): Promise<string> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const orgId = await ensureDefaultOrg(client);
    const email = toStorageEmail(user.username);
    const hashVal = `scrypt:${user.saltHex}:${user.hashHex}`;

    const uRow = await client.query<{ id: string }>(
      `INSERT INTO governance.users (email, full_name, password_hash, organization_id, is_active)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         password_hash = EXCLUDED.password_hash,
         is_active = EXCLUDED.is_active
       RETURNING id`,
      [email, user.displayName.slice(0, 160), hashVal, orgId, user.active],
    );
    const userId = uRow.rows[0].id;

    let roleRes = await client.query<{ id: string; max_classification: SecurityClassification }>(
      `SELECT id, max_classification FROM governance.roles WHERE code = $1 LIMIT 1`,
      [user.role],
    );
    if (!roleRes.rows[0]?.id) {
      roleRes = await client.query<{ id: string; max_classification: SecurityClassification }>(
        `INSERT INTO governance.roles (code, name, max_classification)
         VALUES ($1, $1, 'N1_RESTRICTED')
         ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
         RETURNING id, max_classification`,
        [user.role],
      );
    }

    let wilayaId: string | null = null;
    if (user.wilayaScope) {
      const wRes = await client.query<{ id: string }>(
        `SELECT id FROM territorial.wilayas WHERE code = $1 LIMIT 1`,
        [user.wilayaScope],
      );
      wilayaId = wRes.rows[0]?.id ?? null;
    }

    await client.query(`DELETE FROM governance.user_role_scopes WHERE user_id = $1`, [userId]);
    await client.query(
      `INSERT INTO governance.user_role_scopes (user_id, role_id, scope_wilaya_id, max_classification)
       VALUES ($1, $2, $3, $4::governance.security_classification)`,
      [userId, roleRes.rows[0].id, wilayaId, roleRes.rows[0].max_classification],
    );

    await client.query('COMMIT');
    return userId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteUserPg(username: string): Promise<void> {
  await getPool().query(`DELETE FROM governance.users WHERE email = $1`, [toStorageEmail(username)]);
}

export async function updateRoleConfigPg(role: RoleDefinition): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const rRow = await client.query<{ id: string }>(
      `INSERT INTO governance.roles (code, name, description, max_classification)
       VALUES ($1, $2, $3, $4::governance.security_classification)
       ON CONFLICT (code) DO UPDATE SET max_classification = EXCLUDED.max_classification
       RETURNING id`,
      [role.code, role.nameFr.slice(0, 120), role.description, role.maxClassification],
    );
    const roleId = rRow.rows[0].id;

    await client.query(`DELETE FROM governance.role_permissions WHERE role_id = $1`, [roleId]);
    for (const permCode of role.permissions) {
      const pRow = await client.query<{ id: string }>(
        `INSERT INTO governance.permissions (code, module_code, description)
         VALUES ($1, 'M1', $2)
         ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
         RETURNING id`,
        [permCode.slice(0, 80), permCode],
      );
      await client.query(
        `INSERT INTO governance.role_permissions (role_id, permission_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [roleId, pRow.rows[0].id],
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function appendAuditLogPg(entry: AuditLogEntry): Promise<void> {
  await getPool().query(
    `INSERT INTO governance.audit_logs (
       action, module_code, entity_table, classification, outcome, details
     ) VALUES ($1, $2, $3, $4::governance.security_classification, $5, $6::jsonb)`,
    [
      entry.action.slice(0, 60),
      entry.moduleCode.slice(0, 10),
      entry.entityType.slice(0, 60),
      entry.classification,
      entry.outcome,
      JSON.stringify({
        role: entry.actorRole,
        wilayaScope: entry.actorScopeWilaya,
        summary: entry.summary,
      }),
    ],
  );
}

export async function saveWmsLayersPg(layers: ExternalWmsLayer[]): Promise<void> {
  await getPool().query(
    `INSERT INTO governance.web_kv_store (key, payload, updated_at)
     VALUES ('wms_layers', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [JSON.stringify({ items: layers })],
  );
}

export async function saveAdminCredentialPg(cred: PgAdminCredential): Promise<void> {
  await getPool().query(
    `INSERT INTO governance.web_kv_store (key, payload, updated_at)
     VALUES ('admin_credential', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [JSON.stringify({ username: cred.username, saltHex: cred.saltHex, hashHex: cred.hashHex })],
  );
}

const REGION_NAMES_FR: Record<string, { fr: string; ar: string }> = {
  'DZ-CENTRE': { fr: 'Centre', ar: 'الوسط' },
  'DZ-OUEST': { fr: 'Ouest', ar: 'الغرب' },
  'DZ-EST': { fr: 'Est', ar: 'الشرق' },
  'DZ-SUD': { fr: 'Sud', ar: 'الجنوب' },
  'DZ-HAUTS-PLATEAUX': { fr: 'Hauts Plateaux', ar: 'الهضاب العليا' },
};

async function ensureRegionId(client: pg.PoolClient, regionCode: string): Promise<string> {
  let countryRes = await client.query<{ id: string }>(
    `SELECT id FROM territorial.countries WHERE iso_code = 'DZ' LIMIT 1`,
  );
  if (!countryRes.rows[0]?.id) {
    countryRes = await client.query<{ id: string }>(
      `INSERT INTO territorial.countries (iso_code, name_fr, name_ar)
       VALUES ('DZ', 'Algérie', 'الجزائر')
       ON CONFLICT (iso_code) DO UPDATE SET name_fr = EXCLUDED.name_fr
       RETURNING id`,
    );
  }
  const code = REGION_NAMES_FR[regionCode] ? regionCode : 'DZ-CENTRE';
  const meta = REGION_NAMES_FR[code];
  const regionRes = await client.query<{ id: string }>(
    `INSERT INTO territorial.regions (country_id, code, name_fr, name_ar)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
     RETURNING id`,
    [countryRes.rows[0].id, code, meta.fr, meta.ar],
  );
  return regionRes.rows[0].id;
}

export async function upsertWilayaPg(wilaya: Wilaya): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const regionId = await ensureRegionId(client, wilaya.regionCode);
    const wCode = wilaya.code.padStart(2, '0');
    const epsg = [32629, 32630, 32631, 32632, 30791].includes(wilaya.metricCrsEpsg)
      ? wilaya.metricCrsEpsg
      : (KNOWN_WILAYA_EPSG[wCode] ?? 32631);
    const pop = wilaya.populationEst > 0 ? Math.round(wilaya.populationEst) : null;
    const area = wilaya.areaKm2 > 0 ? wilaya.areaKm2 : null;
    await client.query(
      `INSERT INTO territorial.wilayas (region_id, code, name_fr, name_ar, metric_crs_epsg, population_est, area_km2)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (code) DO UPDATE SET
         region_id = EXCLUDED.region_id,
         name_fr = EXCLUDED.name_fr,
         name_ar = COALESCE(EXCLUDED.name_ar, territorial.wilayas.name_ar),
         metric_crs_epsg = EXCLUDED.metric_crs_epsg,
         population_est = COALESCE(EXCLUDED.population_est, territorial.wilayas.population_est),
         area_km2 = COALESCE(EXCLUDED.area_km2, territorial.wilayas.area_km2)`,
      [regionId, wCode, wilaya.nameFr.slice(0, 120), wilaya.nameAr?.slice(0, 120) || null, epsg, pop, area],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function upsertCommunePg(commune: Commune): Promise<void> {
  await bulkUpsertCommunesPg([commune]);
}

export async function bulkUpsertCommunesPg(items: Commune[]): Promise<number> {
  if (items.length === 0) return 0;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const wilayaIdCache = new Map<string, string>();
    let count = 0;

    for (const c of items) {
      const wCode = c.wilayaCode.padStart(2, '0');
      let wilayaId = wilayaIdCache.get(wCode);
      if (!wilayaId) {
        let wRes = await client.query<{ id: string }>(
          `SELECT id FROM territorial.wilayas WHERE code = $1 LIMIT 1`,
          [wCode],
        );
        if (!wRes.rows[0]?.id) {
          const regionId = await ensureRegionId(client, wCode === '31' ? 'DZ-OUEST' : 'DZ-CENTRE');
          const epsg = KNOWN_WILAYA_EPSG[wCode] ?? 32631;
          wRes = await client.query<{ id: string }>(
            `INSERT INTO territorial.wilayas (region_id, code, name_fr, metric_crs_epsg)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
             RETURNING id`,
            [regionId, wCode, `Wilaya ${wCode}`, epsg],
          );
        }
        wilayaId = wRes.rows[0].id;
        wilayaIdCache.set(wCode, wilayaId);
      }

      const pop = c.populationEst > 0 ? Math.round(c.populationEst) : null;
      await client.query(
        `INSERT INTO territorial.communes (wilaya_id, code, name_fr, name_ar, population_est)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (code) DO UPDATE SET
           wilaya_id = EXCLUDED.wilaya_id,
           name_fr = EXCLUDED.name_fr,
           name_ar = COALESCE(EXCLUDED.name_ar, territorial.communes.name_ar),
           population_est = COALESCE(EXCLUDED.population_est, territorial.communes.population_est)`,
        [wilayaId, c.code.slice(0, 15), c.nameFr.slice(0, 140), c.nameAr?.slice(0, 140) || null, pop],
      );
      count++;
    }

    await client.query('COMMIT');
    return count;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteCommunePg(code: string): Promise<'DELETED' | 'NOT_FOUND' | 'IN_USE'> {
  const client = await getPool().connect();
  try {
    const cRes = await client.query<{ id: string }>(
      `SELECT id FROM territorial.communes WHERE code = $1 LIMIT 1`,
      [code],
    );
    const communeId = cRes.rows[0]?.id;
    if (!communeId) return 'NOT_FOUND';

    const refRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM core.infrastructures WHERE commune_id = $1`,
      [communeId],
    );
    if (Number(refRes.rows[0]?.cnt ?? 0) > 0) return 'IN_USE';

    await client.query(`DELETE FROM territorial.communes WHERE id = $1`, [communeId]);
    return 'DELETED';
  } finally {
    client.release();
  }
}

export async function upsertBoundaryPg(
  level: 'WILAYA' | 'COMMUNE',
  code: string,
  multiPolygon: MultiPolygonCoords,
): Promise<boolean> {
  const client = await getPool().connect();
  try {
    const table = level === 'WILAYA' ? 'territorial.wilayas' : 'territorial.communes';
    const lookup = await client.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE code = $1 LIMIT 1`,
      [code],
    );
    const entityId = lookup.rows[0]?.id;
    if (!entityId) return false;

    const geoJson = JSON.stringify({ type: 'MultiPolygon', coordinates: multiPolygon });
    await client.query(
      `INSERT INTO territorial.administrative_boundaries (level, entity_id, geom, is_synthetic, updated_at)
       VALUES ($1::territorial.admin_level, $2, ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)), 3)), FALSE, NOW())
       ON CONFLICT (level, entity_id) DO UPDATE SET
         geom = EXCLUDED.geom,
         updated_at = NOW()`,
      [level, entityId, geoJson],
    );
    return true;
  } finally {
    client.release();
  }
}

export async function deleteBoundaryPg(
  level: 'WILAYA' | 'COMMUNE',
  code: string,
): Promise<'DELETED' | 'NOT_FOUND'> {
  const client = await getPool().connect();
  try {
    const table = level === 'WILAYA' ? 'territorial.wilayas' : 'territorial.communes';
    const lookup = await client.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE code = $1 LIMIT 1`,
      [code],
    );
    const entityId = lookup.rows[0]?.id;
    if (!entityId) return 'NOT_FOUND';

    const del = await client.query(
      `DELETE FROM territorial.administrative_boundaries WHERE level = $1::territorial.admin_level AND entity_id = $2`,
      [level, entityId],
    );
    return (del.rowCount ?? 0) > 0 ? 'DELETED' : 'NOT_FOUND';
  } finally {
    client.release();
  }
}

async function deleteTableIfExists(
  client: pg.PoolClient,
  qualifiedTable: string,
  whereSql?: string,
  params?: unknown[],
): Promise<number> {
  const exists = await client.query<{ tbl: string | null }>(
    `SELECT to_regclass($1) AS tbl`,
    [qualifiedTable],
  );
  if (!exists.rows[0]?.tbl) return 0;
  const sql = whereSql
    ? `DELETE FROM ${qualifiedTable} WHERE ${whereSql}`
    : `DELETE FROM ${qualifiedTable}`;
  const res = params ? await client.query(sql, params) : await client.query(sql);
  return res.rowCount ?? 0;
}

export async function resetDatabaseScopesPg(
  scopes: DatabaseResetScope[],
): Promise<Record<string, number>> {
  const scopeSet = new Set<DatabaseResetScope>(scopes);
  const counts: Record<string, number> = {};
  const client = await getPool().connect();

  try {
    await client.query('BEGIN');

    if (scopeSet.has('scenarios')) {
      let total = 0;
      total += await deleteTableIfExists(client, 'simulation.cascading_effects');
      total += await deleteTableIfExists(client, 'simulation.affected_services');
      total += await deleteTableIfExists(client, 'simulation.simulation_results');
      total += await deleteTableIfExists(client, 'simulation.simulation_runs');
      total += await deleteTableIfExists(client, 'simulation.scenario_events');
      total += await deleteTableIfExists(client, 'simulation.scenario_parameters');
      total += await deleteTableIfExists(client, 'simulation.scenarios');
      total += await deleteTableIfExists(client, 'resilience.restoration_scenarios');
      counts.scenarios = total;
    }

    if (scopeSet.has('dependencies') || scopeSet.has('infrastructures')) {
      let total = 0;
      total += await deleteTableIfExists(client, 'network.dependency_parameters');
      total += await deleteTableIfExists(client, 'network.service_dependencies');
      total += await deleteTableIfExists(client, 'network.infrastructure_dependencies');
      total += await deleteTableIfExists(client, 'network.alternative_services');
      counts.dependencies = (counts.dependencies ?? 0) + total;
    }

    if (scopeSet.has('infrastructures')) {
      let total = 0;
      // Clear referencing assessment and simulation rows first to preserve FK integrity
      await deleteTableIfExists(client, 'simulation.cascading_effects');
      await deleteTableIfExists(client, 'simulation.affected_services');
      await deleteTableIfExists(client, 'assessment.risk_assessments');
      await deleteTableIfExists(client, 'assessment.exposure_assessments');
      await deleteTableIfExists(client, 'assessment.vulnerability_indicators');
      await deleteTableIfExists(client, 'assessment.criticality_indicators');
      await deleteTableIfExists(client, 'spatial.infrastructure_geometries');
      await deleteTableIfExists(client, 'inventory.infrastructure_capacity');
      await deleteTableIfExists(client, 'inventory.infrastructure_status');
      await deleteTableIfExists(client, 'inventory.infrastructure_components');
      total += await deleteTableIfExists(client, 'inventory.infrastructure_services');
      total += await deleteTableIfExists(client, 'inventory.infrastructures');
      counts.infrastructures = total;
    }

    if (scopeSet.has('continuityMeasures')) {
      let total = 0;
      total += await deleteTableIfExists(client, 'resilience.recovery_resources');
      total += await deleteTableIfExists(client, 'resilience.recovery_plans');
      total += await deleteTableIfExists(client, 'resilience.continuity_measures');
      total += await deleteTableIfExists(client, 'resilience.resilience_indicators');
      total += await deleteTableIfExists(client, 'resilience.performance_profiles');
      counts.continuityMeasures = total;
    }

    if (scopeSet.has('boundaries')) {
      counts.boundaries = await deleteTableIfExists(client, 'territorial.administrative_boundaries');
    }

    if (scopeSet.has('communes') || scopeSet.has('wilayas')) {
      if (!scopeSet.has('boundaries')) {
        if (scopeSet.has('wilayas')) {
          counts.boundaries = await deleteTableIfExists(client, 'territorial.administrative_boundaries');
        } else {
          counts.boundaries = await deleteTableIfExists(
            client,
            'territorial.administrative_boundaries',
            `level = $1::territorial.admin_level`,
            ['COMMUNE'],
          );
        }
      }
      await deleteTableIfExists(client, 'territorial.population_distribution');
      counts.communes = await deleteTableIfExists(client, 'territorial.communes');
    }

    if (scopeSet.has('wilayas')) {
      counts.wilayas = await deleteTableIfExists(client, 'territorial.wilayas');
    }

    if (scopeSet.has('wmsLayers')) {
      counts.wmsLayers = await deleteTableIfExists(
        client,
        'governance.web_kv_store',
        `key = $1`,
        ['wms_layers'],
      );
    }

    if (scopeSet.has('auditLogs')) {
      counts.auditLogs = await deleteTableIfExists(client, 'governance.audit_logs');
    }

    await client.query('COMMIT');
    return counts;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

