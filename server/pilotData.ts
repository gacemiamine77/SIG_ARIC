import type {
  AlternativeService,
  AuditLogEntry,
  Commune,
  ContinuityMeasure,
  DataVersion,
  InfrastructureRecord,
  ResilienceWeights,
  RoleDefinition,
  Sector,
  SecurityClassification,
  ServiceDependency,
  ServiceRecord,
  TransportCorridor,
  Wilaya,
} from '../src/shared/types';

export const CLASSIFICATION_RANK: Record<SecurityClassification, number> = {
  N0_PUBLIC: 0,
  N1_RESTRICTED: 1,
  N2_SENSITIVE: 2,
  N3_CRITICAL: 3,
};

export const DEFAULT_RESILIENCE_WEIGHTS: ResilienceWeights = {
  robustness: 0.16,
  redundancy: 0.12,
  adaptability: 0.10,
  substitutability: 0.10,
  continuity: 0.18,
  recovery: 0.12,
  accessibility: 0.10,
  temporalPerformance: 0.12,
};

export const SECTORS: Sector[] = [
  { code: 'ENE', nameFr: 'Énergie électrique', colorHex: '#D97706', displayOrder: 1 },
  { code: 'HYD', nameFr: 'Hydrocarbures et gaz', colorHex: '#C2410C', displayOrder: 2 },
  { code: 'EAU', nameFr: 'Eau et assainissement', colorHex: '#0284C7', displayOrder: 3 },
  { code: 'SAN', nameFr: 'Santé', colorHex: '#DC2626', displayOrder: 4 },
  { code: 'TRA', nameFr: 'Transport', colorHex: '#475569', displayOrder: 5 },
  { code: 'TEL', nameFr: 'Télécommunications et numérique', colorHex: '#6D28D9', displayOrder: 6 },
  { code: 'IND', nameFr: 'Industrie et production', colorHex: '#52525B', displayOrder: 7 },
  { code: 'AGR', nameFr: 'Agriculture et alimentation', colorHex: '#15803D', displayOrder: 8 },
  { code: 'ADM', nameFr: 'Administration et services publics', colorHex: '#1D4ED8', displayOrder: 9 },
  { code: 'PRC', nameFr: 'Protection civile et urgences', colorHex: '#BE123C', displayOrder: 10 },
  { code: 'LOG', nameFr: 'Logistique', colorHex: '#0F766E', displayOrder: 11 },
  { code: 'FIN', nameFr: 'Finance et services numériques', colorHex: '#3730A3', displayOrder: 12 },
];

export const WILAYAS: Wilaya[] = [
  { code: '16', nameFr: 'Alger', regionCode: 'DZ-CENTRE', metricCrsEpsg: 32631, populationEst: 3400000, areaKm2: 1190, centerLonLat: [3.08, 36.74] },
  { code: '09', nameFr: 'Blida', regionCode: 'DZ-CENTRE', metricCrsEpsg: 32631, populationEst: 1300000, areaKm2: 1575, centerLonLat: [2.84, 36.50] },
  { code: '35', nameFr: 'Boumerdès', regionCode: 'DZ-CENTRE', metricCrsEpsg: 32631, populationEst: 1050000, areaKm2: 1356, centerLonLat: [3.47, 36.75] },
  { code: '31', nameFr: 'Oran', regionCode: 'DZ-OUEST', metricCrsEpsg: 32630, populationEst: 1650000, areaKm2: 2121, centerLonLat: [-0.63, 35.70] },
];

export const COMMUNES: Commune[] = [
  { code: '1601', wilayaCode: '16', nameFr: 'Alger-Centre', populationEst: 85000, centerLonLat: [3.058, 36.764] },
  { code: '1620', wilayaCode: '16', nameFr: 'El Harrach', populationEst: 62000, centerLonLat: [3.135, 36.721] },
  { code: '1631', wilayaCode: '16', nameFr: 'Dar El Beïda', populationEst: 95000, centerLonLat: [3.204, 36.712] },
  { code: '1644', wilayaCode: '16', nameFr: 'Rouïba', populationEst: 78000, centerLonLat: [3.285, 36.735] },
  { code: '0901', wilayaCode: '09', nameFr: 'Blida', populationEst: 180000, centerLonLat: [2.828, 36.472] },
  { code: '0907', wilayaCode: '09', nameFr: 'Boufarik', populationEst: 84000, centerLonLat: [2.912, 36.578] },
  { code: '3501', wilayaCode: '35', nameFr: 'Boumerdès', populationEst: 65000, centerLonLat: [3.475, 36.752] },
  { code: '3510', wilayaCode: '35', nameFr: 'Corso', populationEst: 35000, centerLonLat: [3.418, 36.774] },
  { code: '3101', wilayaCode: '31', nameFr: 'Oran', populationEst: 645000, centerLonLat: [-0.633, 35.697] },
  { code: '3104', wilayaCode: '31', nameFr: 'Es-Sénia', populationEst: 105000, centerLonLat: [-0.620, 35.647] },
  { code: '3105', wilayaCode: '31', nameFr: 'Bir El Djir', populationEst: 165000, centerLonLat: [-0.550, 35.720] },
  { code: '3107', wilayaCode: '31', nameFr: 'Arzew', populationEst: 92000, centerLonLat: [-0.317, 35.850] },
  { code: '3108', wilayaCode: '31', nameFr: 'Bethioua', populationEst: 20000, centerLonLat: [-0.260, 35.800] },
  { code: '3109', wilayaCode: '31', nameFr: 'Marsat El Hadjadj', populationEst: 16000, centerLonLat: [-0.175, 35.786] },
  { code: '3114', wilayaCode: '31', nameFr: 'Boutlélis', populationEst: 24000, centerLonLat: [-0.900, 35.573] },
  { code: '3115', wilayaCode: '31', nameFr: 'Aïn El Kerma', populationEst: 8000, centerLonLat: [-0.975, 35.635] },
];

export const ROLES: RoleDefinition[] = [
  {
    code: 'ADMIN_SEC',
    nameFr: 'Administrateur Sécurité',
    description: 'Accès complet N0–N3, gestion référentiel, simulation et journal d’audit.',
    maxClassification: 'N3_CRITICAL',
    permissions: ['governance:manage', 'inventory:write', 'network:write', 'simulation:run', 'audit:read', 'export:n3'],
  },
  {
    code: 'MODELER',
    nameFr: 'Modélisateur Résilience',
    description: 'Modélisation des interdépendances, exécution de simulations et analyse N0–N3.',
    maxClassification: 'N3_CRITICAL',
    permissions: ['network:write', 'simulation:run', 'export:n2'],
  },
  {
    code: 'ANALYST_GIS',
    nameFr: 'Analyste SIG & Inventaire',
    description: 'Mise à jour géospatiale, contrôle qualité et liens fonctionnels (N0–N2).',
    maxClassification: 'N2_SENSITIVE',
    permissions: ['inventory:write', 'network:write', 'export:n2'],
  },
  {
    code: 'DECISION',
    nameFr: 'Décideur Territorial',
    description: 'Consultation des cartes, résultats et rapports selon portée territoriale (N0–N2).',
    maxClassification: 'N2_SENSITIVE',
    permissions: ['simulation:run', 'audit:read', 'export:n1'],
  },
  {
    code: 'AUDITOR',
    nameFr: 'Auditeur Lecture Seule',
    description: 'Revue des journaux, versions figées et données non sensibles (N0–N1).',
    maxClassification: 'N1_RESTRICTED',
    permissions: ['audit:read'],
  },
];

export const DATA_VERSIONS: DataVersion[] = [
  {
    versionTag: 'v1.0.0-pilot-demo',
    environment: 'DEMO',
    description: 'Jeu de référence synthétique — corridor Alger (16), Blida (09), Boumerdès (35).',
    isFrozen: true,
    isSynthetic: true,
    createdAt: '2026-01-15T09:00:00Z',
  },
  {
    versionTag: 'v1.1.0-pilot-work',
    environment: 'DEMO',
    description: 'Version de travail modifiable pour les tests d’import et d’interdépendances.',
    isFrozen: false,
    isSynthetic: true,
    createdAt: '2026-02-02T14:30:00Z',
  },
];

export const TRANSPORT_CORRIDORS: TransportCorridor[] = [
  {
    code: 'TR-A1-EST',
    name: 'Corridor Autoroute Est-Ouest (Blida–Alger–Boumerdès)',
    mode: 'MOTORWAY',
    coordinates: [
      [2.828, 36.472],
      [2.912, 36.578],
      [3.058, 36.695],
      [3.204, 36.712],
      [3.285, 36.735],
      [3.418, 36.745],
      [3.475, 36.752],
    ],
  },
  {
    code: 'TR-RAIL-CENTRE',
    name: 'Axe ferroviaire régional Blida–Alger–Boumerdès',
    mode: 'RAIL',
    coordinates: [
      [2.835, 36.480],
      [2.916, 36.582],
      [3.135, 36.721],
      [3.210, 36.720],
      [3.290, 36.742],
      [3.472, 36.758],
    ],
  },
];

// All operational datasets (infrastructures, services, dependencies, alternatives, audit logs,
// and continuity measures) have been moved out of code into downloadable GeoJSON seed packs
// under database/seeds/*.geojson and are stored strictly in PostgreSQL once imported.
export const initialInfrastructures: InfrastructureRecord[] = [];
export const initialServices: ServiceRecord[] = [];
export const initialDependencies: ServiceDependency[] = [];
export const initialAlternatives: AlternativeService[] = [];
export const initialAuditLogs: AuditLogEntry[] = [];
export const initialContinuityMeasures: ContinuityMeasure[] = [];
