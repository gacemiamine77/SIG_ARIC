import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type AppLang = 'fr' | 'ar';
export type AppTheme = 'light' | 'dark' | 'ocean' | 'terracotta' | 'terracotta_dark' | 'emerald';

export const APP_THEMES: Array<{
  id: AppTheme;
  labelFr: string;
  labelAr: string;
  swatchPrimary: string;
  swatchBg: string;
}> = [
  { id: 'light', labelFr: 'Clair', labelAr: 'فاتح', swatchPrimary: '#1E40AF', swatchBg: '#F4F6F9' },
  { id: 'dark', labelFr: 'Sombre', labelAr: 'داكن', swatchPrimary: '#60A5FA', swatchBg: '#0B1120' },
  { id: 'ocean', labelFr: 'Océan', labelAr: 'محيطي', swatchPrimary: '#0E7490', swatchBg: '#EBF5F9' },
  { id: 'terracotta', labelFr: 'Terracotta', labelAr: 'تيراكوتا', swatchPrimary: '#C2410C', swatchBg: '#FAF2EB' },
  { id: 'terracotta_dark', labelFr: 'Terracotta foncé', labelAr: 'تيراكوتا داكن', swatchPrimary: '#9A3412', swatchBg: '#EBD5C2' },
  { id: 'emerald', labelFr: 'Émeraude', labelAr: 'زمردي', swatchPrimary: '#047857', swatchBg: '#EDF7F2' },
];

export const SECTOR_NAMES_AR: Record<string, string> = {
  ENE: 'الطاقة الكهربائية',
  HYD: 'المحروقات والغاز',
  EAU: 'المياه والتطهير',
  SAN: 'الصحة',
  TRA: 'النقل',
  TEL: 'الاتصالات والرقمنة',
  FIN: 'المالية والبنوك',
  ADM: 'الإدارة والخدمات العمومية',
  ALI: 'الأمن الغذائي والتموين',
  LOG: 'اللوجستيك والتخزين',
  SEC: 'الحماية المدنية والأمن',
  IND: 'الصناعات الاستراتيجية',
};

export const WILAYA_NAMES_AR: Record<string, string> = {
  '16': 'الجزائر',
  '09': 'البليدة',
  '35': 'بومرداس',
  '31': 'وهران',
};

interface UiStrings {
  brand: string;
  corridorLabel: string;
  pilotScope: string;
  pilotWilayas: string;
  syntheticOnly: string;
  configureSim: string;
  wilayasCount: string;
  loadingRef: string;
  dataUnavailable: string;
  langSwitchLabel: string;
  themeLightLabel: string;
  themeDarkLabel: string;
  nav: {
    dashboard: string;
    map: string;
    deps: string;
    sim: string;
    resilience: string;
    inventory: string;
    governance: string;
  };
  dashboard: {
    title: string;
    subtitle: string;
    openMap: string;
    kpiInfra: string;
    sectorsCovered: string;
    kpiQuality: string;
    qualitySub: string;
    kpiResilience: string;
    reinforcedLabel: string;
    awaitingSim: string;
    kpiMeasures: string;
    autonomyGainSub: string;
    unmaskedAlerts: string;
    estRecovery: string;
    analyzeResilience: string;
    sectorChart: string;
    sensitivityClass: string;
    registryState: string;
    markedSynthetic: string;
    realVerified: string;
    essentialServices: string;
    wilayaCompare: string;
    colWilaya: string;
    colPop: string;
    colAssets: string;
    colSectors: string;
    colQuality: string;
    colCrit: string;
    colVuln: string;
    colAuto: string;
    continuityTitle: string;
    colMeasure: string;
    colType: string;
    colSectorWilaya: string;
    colGain: string;
    colCost: string;
    colStatus: string;
    status: Record<'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'DEPLOYED', string>;
    measureType: Record<'BACKUP_POWER' | 'REDUNDANT_LINK' | 'STRATEGIC_STOCK' | 'MOBILE_UNIT' | 'BYPASS_PROCEDURE' | 'REINFORCEMENT', string>;
  };
}

const FR_STRINGS: UiStrings = {
  brand: 'SIG-ARIC',
  corridorLabel: 'Corridor Centre',
  pilotScope: 'Périmètre pilote · Démo',
  pilotWilayas: 'Alger (16) · Blida (09) · Boumerdès (35)',
  syntheticOnly: 'Données exclusivement synthétiques',
  configureSim: 'Configurer simulation',
  wilayasCount: '4 wilayas',
  loadingRef: 'Chargement du référentiel SIG-ARIC…',
  dataUnavailable: 'Données indisponibles.',
  langSwitchLabel: 'العربية',
  themeLightLabel: 'Clair',
  themeDarkLabel: 'Sombre',
  nav: {
    dashboard: 'Tableau de bord',
    map: 'SIG central',
    deps: 'Interdépendances',
    sim: 'Simulation',
    resilience: 'Résilience',
    inventory: 'Référentiel',
    governance: 'Administration',
  },
  dashboard: {
    title: 'Tableau de bord territorial',
    subtitle: 'Synthèse du périmètre pilote · Alger (16), Blida (09), Boumerdès (35) · Données exclusivement synthétiques.',
    openMap: 'Ouvrir la carte OpenStreetMap',
    kpiInfra: 'Infrastructures recensées',
    sectorsCovered: 'secteurs couverts',
    kpiQuality: 'Qualité moyenne des données',
    qualitySub: 'Complétude · Précision · Cohérence',
    kpiResilience: 'Indice de résilience actif',
    reinforcedLabel: 'Renforcé',
    awaitingSim: 'En attente de simulation',
    kpiMeasures: 'Mesures de continuité',
    autonomyGainSub: 'd’autonomie cumulée visée',
    unmaskedAlerts: 'alerte(s) critique(s) non masquée(s)',
    estRecovery: 'récupération estimée',
    analyzeResilience: 'Analyser la résilience',
    sectorChart: 'Répartition des infrastructures par secteur (12 secteurs)',
    sensitivityClass: 'Classification de sensibilité',
    registryState: 'État du référentiel',
    markedSynthetic: 'Actifs marqués synthétiques',
    realVerified: 'Actifs réels déclarés',
    essentialServices: 'Services essentiels suivis',
    wilayaCompare: 'Comparaison territoriale par wilaya',
    colWilaya: 'Wilaya',
    colPop: 'Population est.',
    colAssets: 'Actifs',
    colSectors: 'Secteurs',
    colQuality: 'Qualité moy.',
    colCrit: 'Criticité moy.',
    colVuln: 'Vulnérabilité moy.',
    colAuto: 'Autonomie moy.',
    continuityTitle: 'Suivi des mesures de continuité & renforcement',
    colMeasure: 'Mesure',
    colType: 'Type',
    colSectorWilaya: 'Secteur · Wilaya',
    colGain: 'Gain autonomie',
    colCost: 'Coût est.',
    colStatus: 'Statut',
    status: {
      PROPOSED: 'Proposée',
      APPROVED: 'Approuvée',
      IN_PROGRESS: 'En cours',
      DEPLOYED: 'Déployée',
    },
    measureType: {
      BACKUP_POWER: 'Énergie de secours',
      REDUNDANT_LINK: 'Liaison redondante',
      STRATEGIC_STOCK: 'Stock / tampon',
      MOBILE_UNIT: 'Unité mobile',
      BYPASS_PROCEDURE: 'Contournement',
      REINFORCEMENT: 'Renforcement',
    },
  },
};

const AR_STRINGS: UiStrings = {
  brand: 'SIG-ARIC',
  corridorLabel: 'الممر الأوسط',
  pilotScope: 'النطاق التجريبي · عرض',
  pilotWilayas: 'الجزائر (16) · البليدة (09) · بومرداس (35)',
  syntheticOnly: 'بيانات اصطناعية للعرض فقط',
  configureSim: 'إعداد المحاكاة',
  wilayasCount: '4 ولايات',
  loadingRef: 'جاري تحميل المرجع الجغرافي SIG-ARIC…',
  dataUnavailable: 'البيانات غير متاحة.',
  langSwitchLabel: 'Français',
  themeLightLabel: 'فاتح',
  themeDarkLabel: 'داكن',
  nav: {
    dashboard: 'لوحة القيادة',
    map: 'الخريطة المركزية',
    deps: 'الترابطات',
    sim: 'المحاكاة',
    resilience: 'الصمود',
    inventory: 'المرجع الوطني',
    governance: 'الإدارة',
  },
  dashboard: {
    title: 'لوحة القيادة الإقليمية',
    subtitle: 'ملخص النطاق التجريبي · الجزائر (16)، البليدة (09)، بومرداس (35) · بيانات اصطناعية حصرًا.',
    openMap: 'فتح خريطة OpenStreetMap',
    kpiInfra: 'المنشآت المُحصاة',
    sectorsCovered: 'قطاعات مغطاة',
    kpiQuality: 'متوسط جودة البيانات',
    qualitySub: 'الاكتمال · الدقة · التناسق',
    kpiResilience: 'مؤشر الصمود النشط',
    reinforcedLabel: 'معزّز',
    awaitingSim: 'في انتظار المحاكاة',
    kpiMeasures: 'تدابير الاستمرارية',
    autonomyGainSub: 'استقلالية إضافية مستهدفة',
    unmaskedAlerts: 'تنبيه(ات) حرجة غير مُقنّعة',
    estRecovery: 'مدة الاستعادة المقدّرة',
    analyzeResilience: 'تحليل الصمود',
    sectorChart: 'توزيع المنشآت حسب القطاع (12 قطاعًا)',
    sensitivityClass: 'تصنيف الحساسية',
    registryState: 'حالة المرجع',
    markedSynthetic: 'أصول اصطناعية',
    realVerified: 'أصول حقيقية مصرّح بها',
    essentialServices: 'الخدمات الأساسية المتابَعة',
    wilayaCompare: 'المقارنة الإقليمية حسب الولاية',
    colWilaya: 'الولاية',
    colPop: 'السكان المقدرون',
    colAssets: 'الأصول',
    colSectors: 'القطاعات',
    colQuality: 'متوسط الجودة',
    colCrit: 'متوسط الحرجية',
    colVuln: 'متوسط الهشاشة',
    colAuto: 'متوسط الاستقلالية',
    continuityTitle: 'متابعة تدابير الاستمرارية والتعزيز',
    colMeasure: 'التدبير',
    colType: 'النوع',
    colSectorWilaya: 'القطاع · الولاية',
    colGain: 'مكسب الاستقلالية',
    colCost: 'التكلفة التقديرية',
    colStatus: 'الحالة',
    status: {
      PROPOSED: 'مقترَح',
      APPROVED: 'معتمد',
      IN_PROGRESS: 'قيد التنفيذ',
      DEPLOYED: 'منفّذ',
    },
    measureType: {
      BACKUP_POWER: 'طاقة احتياطية',
      REDUNDANT_LINK: 'رابط بديل',
      STRATEGIC_STOCK: 'مخزون استراتيجي',
      MOBILE_UNIT: 'وحدة متنقلة',
      BYPASS_PROCEDURE: 'إجراء التفافي',
      REINFORCEMENT: 'تعزيز بنيوي',
    },
  },
};

interface UiContextValue {
  lang: AppLang;
  isRtl: boolean;
  theme: AppTheme;
  t: UiStrings;
  setLang: (lang: AppLang) => void;
  toggleLang: () => void;
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
  sectorName: (code: string, fallback: string) => string;
  wilayaName: (code: string, fallback: string, nameAr?: string) => string;
}

const UiContext = createContext<UiContextValue | null>(null);

function readStoredLang(): AppLang {
  try {
    return localStorage.getItem('sigaric_lang') === 'ar' ? 'ar' : 'fr';
  } catch {
    return 'fr';
  }
}

function readStoredTheme(): AppTheme {
  try {
    const val = localStorage.getItem('sigaric_theme');
    if (
      val === 'dark' ||
      val === 'ocean' ||
      val === 'terracotta' ||
      val === 'terracotta_dark' ||
      val === 'emerald'
    ) {
      return val;
    }
    return 'light';
  } catch {
    return 'light';
  }
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>(readStoredLang);
  const [theme, setThemeState] = useState<AppTheme>(readStoredTheme);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      localStorage.setItem('sigaric_lang', lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('sigaric_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const value = useMemo<UiContextValue>(
    () => ({
      lang,
      isRtl: lang === 'ar',
      theme,
      t: lang === 'ar' ? AR_STRINGS : FR_STRINGS,
      setLang: setLangState,
      toggleLang: () => setLangState((l) => (l === 'fr' ? 'ar' : 'fr')),
      setTheme: setThemeState,
      toggleTheme: () => setThemeState((th) => (th === 'light' ? 'dark' : 'light')),
      sectorName: (code: string, fallback: string) =>
        lang === 'ar' ? SECTOR_NAMES_AR[code] ?? fallback : fallback,
      wilayaName: (code: string, fallback: string, nameAr?: string) =>
        lang === 'ar' ? nameAr || WILAYA_NAMES_AR[code] || fallback : fallback,
    }),
    [lang, theme],
  );

  return <UiContext.Provider value={value}>{children}</UiContext.Provider>;
}

export function useUi(): UiContextValue {
  const ctx = useContext(UiContext);
  if (!ctx) {
    throw new Error('useUi must be used inside UiProvider');
  }
  return ctx;
}
