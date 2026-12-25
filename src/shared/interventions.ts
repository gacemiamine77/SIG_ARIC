import type { CrisisInterventionInput, InterventionAgency, InterventionStatus } from './types';

export interface AgencyMeta {
  code: InterventionAgency;
  shortLabel: string;
  nameFr: string;
  nameAr: string;
  roleFr: string;
  roleAr: string;
  colorHex: string;
  ringColorRgba: string;
  perimeterRadiusM: number;
  defaultArrivalMin: number;
  restorationSpeedup: number; // fraction reduction of restoration delay
  autonomyBonusHours: number; // extra backup hours provided
  sabotageMitigation: number; // fraction reduction if deployed against sabotage
  secondStrikeMitigation: number; // fraction reduction against 2nd military strike (ANP)
  preferredSectors: string[];
}

export const INTERVENTION_AGENCIES: Record<InterventionAgency, AgencyMeta> = {
  DGPC: {
    code: 'DGPC',
    shortLabel: 'DGPC',
    nameFr: 'Protection Civile (DGPC)',
    nameAr: 'الحماية المدنية (DGPC)',
    roleFr: 'Extinction incendie, secours, désincarcération, évacuation et sécurisation du périmètre d’urgence.',
    roleAr: 'إطفاء الحرائق، الإنقاذ، الإجلاء وتأمين محيط الطوارئ.',
    colorHex: '#DC2626',
    ringColorRgba: 'rgba(220, 38, 38, 0.20)',
    perimeterRadiusM: 650,
    defaultArrivalMin: 15,
    restorationSpeedup: 0.20,
    autonomyBonusHours: 1.5,
    sabotageMitigation: 0.10,
    secondStrikeMitigation: 0.05,
    preferredSectors: ['PRC', 'IND', 'HYD', 'SAN'],
  },
  GENDARMERIE: {
    code: 'GENDARMERIE',
    shortLabel: 'GN',
    nameFr: 'Gendarmerie Nationale',
    nameAr: 'الدرك الوطني',
    roleFr: 'Sécurisation des corridors périurbains/ruraux, contrôle des accès, escorte technique et enquête de sabotage.',
    roleAr: 'تأمين المحاور خارج المدن، مراقبة المداخل، مرافقة الفرق التقنية والتحقيق في التخريب.',
    colorHex: '#1D4ED8',
    ringColorRgba: 'rgba(29, 78, 216, 0.18)',
    perimeterRadiusM: 1200,
    defaultArrivalMin: 20,
    restorationSpeedup: 0.15,
    autonomyBonusHours: 0,
    sabotageMitigation: 0.22,
    secondStrikeMitigation: 0.10,
    preferredSectors: ['TRA', 'ENE', 'HYD', 'EAU'],
  },
  ADE: {
    code: 'ADE',
    shortLabel: 'ADE',
    nameFr: 'Algérienne des Eaux (ADE)',
    nameAr: 'الجزائرية للمياه (ADE)',
    roleFr: 'Isolement des conduites touchées, bypass hydraulique, citernage d’urgence et rétablissement AEP.',
    roleAr: 'عزل القنوات المتضررة، التحويل المائي، التزويد بالصهاريج وإعادة توزيع المياه.',
    colorHex: '#0284C7',
    ringColorRgba: 'rgba(2, 132, 199, 0.18)',
    perimeterRadiusM: 700,
    defaultArrivalMin: 30,
    restorationSpeedup: 0.30,
    autonomyBonusHours: 6,
    sabotageMitigation: 0.05,
    secondStrikeMitigation: 0,
    preferredSectors: ['EAU', 'SAN'],
  },
  SONELGAZ: {
    code: 'SONELGAZ',
    shortLabel: 'SLG',
    nameFr: 'Sonelgaz (Électricité & Gaz)',
    nameAr: 'سونلغاز (كهرباء وغاز)',
    roleFr: 'Consignation HT/Gaz, groupes électrogènes mobiles, bascule de poste et réalimentation prioritaire.',
    roleAr: 'فصل الخطوط، المولدات المتنقلة، تحويل المحطات وإعادة التزويد الأولوي بالطاقة.',
    colorHex: '#D97706',
    ringColorRgba: 'rgba(217, 119, 6, 0.20)',
    perimeterRadiusM: 750,
    defaultArrivalMin: 25,
    restorationSpeedup: 0.32,
    autonomyBonusHours: 6,
    sabotageMitigation: 0.05,
    secondStrikeMitigation: 0,
    preferredSectors: ['ENE', 'HYD', 'TEL', 'SAN'],
  },
  POLICE: {
    code: 'POLICE',
    shortLabel: 'DGSN',
    nameFr: 'Police Nationale (DGSN)',
    nameAr: 'الأمن الوطني (DGSN)',
    roleFr: 'Bouclage urbain, protection des sites critiques en ville et régulation des axes vers les hôpitaux.',
    roleAr: 'تطويق حضري، حماية المنشآت داخل المدن وتنظيم حركة المرور نحو المستشفيات.',
    colorHex: '#2563EB',
    ringColorRgba: 'rgba(37, 99, 235, 0.18)',
    perimeterRadiusM: 900,
    defaultArrivalMin: 15,
    restorationSpeedup: 0.14,
    autonomyBonusHours: 0,
    sabotageMitigation: 0.20,
    secondStrikeMitigation: 0.05,
    preferredSectors: ['ADM', 'FIN', 'SAN', 'TEL'],
  },
  SAMU: {
    code: 'SAMU',
    shortLabel: 'SAMU',
    nameFr: 'Urgences Médicales (SAMU)',
    nameAr: 'الاستعجالات الطبية (SAMU)',
    roleFr: 'Triage, évacuation sanitaire, postes médicaux avancés et continuité des soins vitaux.',
    roleAr: 'الفرز الطبي، الإجلاء الصحي، المراكز الطبية المتقدمة وضمان استمرارية العلاج الحيوي.',
    colorHex: '#E11D48',
    ringColorRgba: 'rgba(225, 29, 72, 0.18)',
    perimeterRadiusM: 550,
    defaultArrivalMin: 15,
    restorationSpeedup: 0.12,
    autonomyBonusHours: 2.5,
    sabotageMitigation: 0,
    secondStrikeMitigation: 0,
    preferredSectors: ['SAN'],
  },
  ANP: {
    code: 'ANP',
    shortLabel: 'ANP',
    nameFr: 'Armée Nationale Populaire (ANP)',
    nameAr: 'الجيش الوطني الشعبي (ANP)',
    roleFr: 'Protection périmétrique renforcée, neutralisation des sabotages et re-protection active contre une deuxième frappe militaire ennemie.',
    roleAr: 'حماية محيطية مشددة، تحييد أعمال التخريب وإعادة الحماية ضد ضربة عسكرية معادية ثانية.',
    colorHex: '#15803D',
    ringColorRgba: 'rgba(21, 128, 61, 0.22)',
    perimeterRadiusM: 1900,
    defaultArrivalMin: 20,
    restorationSpeedup: 0.18,
    autonomyBonusHours: 4,
    sabotageMitigation: 0.45,
    secondStrikeMitigation: 0.80,
    preferredSectors: ['ENE', 'HYD', 'EAU', 'TEL', 'TRA', 'SAN', 'ADM'],
  },
};

export const AGENCY_LIST: AgencyMeta[] = [
  INTERVENTION_AGENCIES.ANP,
  INTERVENTION_AGENCIES.DGPC,
  INTERVENTION_AGENCIES.GENDARMERIE,
  INTERVENTION_AGENCIES.POLICE,
  INTERVENTION_AGENCIES.SONELGAZ,
  INTERVENTION_AGENCIES.ADE,
  INTERVENTION_AGENCIES.SAMU,
];

export const INTERVENTION_STATUS_META: Record<
  InterventionStatus,
  { fr: string; ar: string; badgeClass: string }
> = {
  STANDBY: {
    fr: 'En alerte',
    ar: 'في حالة تأهّب',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  EN_ROUTE: {
    fr: 'En route',
    ar: 'في الطريق',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  DEPLOYED: {
    fr: 'Déployée',
    ar: 'منتشرة ميدانياً',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  COMPLETED: {
    fr: 'Mission terminée',
    ar: 'مهمة منجزة',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
};

export interface AgencyOverrideParams {
  restorationSpeedup: number;
  autonomyBonusHours: number;
  sabotageMitigation: number;
  secondStrikeMitigation: number;
  perimeterRadiusM: number;
}

const clampNum = (val: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

export function resolveInterventionParams(
  iv: CrisisInterventionInput,
  agencyOverrides?: Partial<Record<InterventionAgency, Partial<AgencyOverrideParams>>>,
): AgencyOverrideParams {
  const base = INTERVENTION_AGENCIES[iv.agency];
  const ov = agencyOverrides?.[iv.agency];
  return {
    restorationSpeedup: clampNum(
      iv.restorationSpeedup ?? ov?.restorationSpeedup,
      0,
      0.7,
      base.restorationSpeedup,
    ),
    autonomyBonusHours: clampNum(
      iv.autonomyBonusHours ?? ov?.autonomyBonusHours,
      0,
      48,
      base.autonomyBonusHours,
    ),
    sabotageMitigation: clampNum(
      iv.sabotageMitigation ?? ov?.sabotageMitigation,
      0,
      0.9,
      base.sabotageMitigation,
    ),
    secondStrikeMitigation: clampNum(
      iv.secondStrikeMitigation ?? ov?.secondStrikeMitigation,
      0,
      0.95,
      base.secondStrikeMitigation,
    ),
    perimeterRadiusM: Math.round(
      clampNum(
        iv.perimeterRadiusM ?? ov?.perimeterRadiusM,
        100,
        25000,
        base.perimeterRadiusM,
      ),
    ),
  };
}

export function createIntervention(
  agency: InterventionAgency,
  targetInfraId: string,
  targetServiceId?: string,
  agencyOverrides?: Partial<Record<InterventionAgency, Partial<AgencyOverrideParams>>>,
): CrisisInterventionInput {
  const meta = INTERVENTION_AGENCIES[agency];
  const ov = agencyOverrides?.[agency];
  return {
    id: `intv-${agency.toLowerCase()}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    agency,
    targetInfraId,
    targetServiceId,
    arrivalMin: meta.defaultArrivalMin,
    status: 'DEPLOYED',
    protectsAgainstSecondStrike: agency === 'ANP',
    restorationSpeedup: clampNum(ov?.restorationSpeedup, 0, 0.7, meta.restorationSpeedup),
    autonomyBonusHours: clampNum(ov?.autonomyBonusHours, 0, 48, meta.autonomyBonusHours),
    sabotageMitigation: clampNum(ov?.sabotageMitigation, 0, 0.9, meta.sabotageMitigation),
    secondStrikeMitigation: clampNum(ov?.secondStrikeMitigation, 0, 0.95, meta.secondStrikeMitigation),
    perimeterRadiusM: Math.round(clampNum(ov?.perimeterRadiusM, 100, 25000, meta.perimeterRadiusM)),
  };
}
