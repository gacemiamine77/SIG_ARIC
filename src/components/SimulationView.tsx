import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Crosshair, Map as MapIcon, MapPin, Pencil, Play, ShieldAlert, ShieldCheck, Upload, Waves } from 'lucide-react';
import { useUi } from '../i18n/UiContext';
import { CrisisInterventionsPanel } from './CrisisInterventionsPanel';
import { createIntervention } from '../shared/interventions';
import {
  computeConvexHullMultiPolygon,
  createCircleMultiPolygon,
  extractMultiPolygonFromGeoJson,
  pointInMultiPolygon,
} from '../shared/geoUtils';
import type {
  Commune,
  ConsequenceCertainty,
  CrisisInterventionInput,
  HazardZone,
  InfrastructureRecord,
  MultiPolygonCoords,
  PerturbationType,
  ServiceRecord,
  SimulationApiResponse,
  SimulationEventInput,
  SimulationRequest,
  Wilaya,
} from '../shared/types';

const CERTAINTY_LABEL: Record<ConsequenceCertainty, { fr: string; ar: string }> = {
  CERTAIN: { fr: 'Certain', ar: 'مؤكد' },
  ESTIMATED: { fr: 'Estimé', ar: 'مقدّر' },
  HYPOTHETICAL: { fr: 'Hypothétique', ar: 'افتراضي' },
};

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const PRESETS: Array<{
  mode: 'single' | 'zone';
  labelFr: string;
  labelAr: string;
  scenarioNameFr: string;
  scenarioNameAr: string;
  sectorCodes?: string[];
  zoneKind?: 'wilaya' | 'commune' | 'radius';
  radiusKm?: number;
  type: PerturbationType;
  deg: number;
  hours: number;
  secondStrike?: boolean;
  deployFullResponse?: boolean;
}> = [
  {
    mode: 'single',
    labelFr: 'Panne Énergie (24 h)',
    labelAr: 'عطل طاقة كهربائية (24 س)',
    scenarioNameFr: 'Panne critique réseau électrique — 24h',
    scenarioNameAr: 'عطل حرج في الشبكة الكهربائية — 24 ساعة',
    sectorCodes: ['ENE'],
    type: 'TECHNICAL_FAULT',
    deg: 0.85,
    hours: 24,
  },
  {
    mode: 'zone',
    labelFr: 'Séisme (rayon 25 km)',
    labelAr: 'زلزال (نطاق 25 كم)',
    scenarioNameFr: 'Séisme majeur — défaillance zonale (25 km)',
    scenarioNameAr: 'زلزال قوي — تعطل منطقة (25 كم)',
    zoneKind: 'radius',
    radiusKm: 25,
    type: 'EARTHQUAKE',
    deg: 0.9,
    hours: 36,
  },
  {
    mode: 'zone',
    labelFr: 'Inondation (wilaya)',
    labelAr: 'فيضان (ولاية كاملة)',
    scenarioNameFr: 'Inondation étendue — défaillance de wilaya',
    scenarioNameAr: 'فيضان واسع — تعطل ولاية كاملة',
    zoneKind: 'wilaya',
    type: 'FLOOD',
    deg: 0.8,
    hours: 24,
  },
  {
    mode: 'single',
    labelFr: 'Multi-défaillances Énergie + Eau',
    labelAr: 'أعطال متعددة: الطاقة + المياه',
    scenarioNameFr: 'Défaillance simultanée Énergie + Eau',
    scenarioNameAr: 'توقّف متزامن للطاقة + المياه',
    sectorCodes: ['ENE', 'EAU'],
    type: 'MULTIPLE_FAILURE',
    deg: 0.8,
    hours: 24,
  },
  {
    mode: 'single',
    labelFr: 'Sabotage ennemi + riposte ANP',
    labelAr: 'عمل تخريبي معادٍ + استجابة شاملة',
    scenarioNameFr: 'Acte de sabotage ennemi — re-protection 2e frappe (ANP)',
    scenarioNameAr: 'عمل تخريبي معادٍ — إعادة حماية ضد ضربة ثانية (الجيش)',
    sectorCodes: ['ENE', 'EAU'],
    type: 'ENEMY_SABOTAGE',
    deg: 0.9,
    hours: 30,
    secondStrike: true,
    deployFullResponse: true,
  },
];

export function SimulationView({
  services,
  infrastructures,
  wilayas,
  communes,
  result,
  running,
  error,
  onRun,
  hazardZone,
  onHazardZoneChange,
  onViewOnMap,
  onDrawZoneOnMap,
  interventions,
  onInterventionsChange,
}: {
  services: ServiceRecord[];
  infrastructures: InfrastructureRecord[];
  wilayas: Wilaya[];
  communes: Commune[];
  result: SimulationApiResponse | null;
  running: boolean;
  error: string | null;
  onRun: (req: SimulationRequest) => Promise<void>;
  hazardZone: HazardZone | null;
  onHazardZoneChange: (zone: HazardZone | null) => void;
  onViewOnMap: () => void;
  onDrawZoneOnMap: () => void;
  interventions: CrisisInterventionInput[];
  onInterventionsChange: (next: CrisisInterventionInput[]) => void;
}) {
  const { lang, wilayaName } = useUi();
  const ar = lang === 'ar';

  const [simMode, setSimMode] = useState<'single' | 'zone'>(
    hazardZone && (hazardZone.source === 'DRAWN' || hazardZone.source === 'GEOJSON') ? 'zone' : 'single',
  );
  const [scenarioName, setScenarioName] = useState(PRESETS[0].scenarioNameFr);
  const [targetServiceId, setTargetServiceId] = useState(
    services.find((s) => s.sectorCode === 'ENE')?.id ?? services[0]?.id ?? '',
  );
  const [extraTargetId, setExtraTargetId] = useState<string>('');
  const [perturbationType, setPerturbationType] = useState<PerturbationType>(
    hazardZone?.perturbationType ?? 'TECHNICAL_FAULT',
  );
  const [degradationRatio, setDegradationRatio] = useState(0.85);
  const [durationHours, setDurationHours] = useState(24);
  const [horizonHours, setHorizonHours] = useState(48);
  const [enableBackups, setEnableBackups] = useState(true);
  const [enableSubstitutions, setEnableSubstitutions] = useState(true);
  const [compareReinforced, setCompareReinforced] = useState(true);
  const [secondStrikeEnabled, setSecondStrikeEnabled] = useState(false);
  const [secondStrikeOffsetHours, setSecondStrikeOffsetHours] = useState(14);
  const [secondStrikeDegradation, setSecondStrikeDegradation] = useState(0.9);

  // Natural disaster / full zone failure state
  const [zoneKind, setZoneKind] = useState<'wilaya' | 'commune' | 'radius' | 'polygon'>(
    hazardZone && (hazardZone.source === 'DRAWN' || hazardZone.source === 'GEOJSON') ? 'polygon' : 'radius',
  );
  const [zoneWilaya, setZoneWilaya] = useState(wilayas[0]?.code ?? '16');
  const [zoneCommune, setZoneCommune] = useState(
    communes.find((c) => c.wilayaCode === (wilayas[0]?.code ?? '16'))?.code ?? '',
  );
  const [epicenterLon, setEpicenterLon] = useState(String(wilayas[0]?.centerLonLat[0] ?? 3.08));
  const [epicenterLat, setEpicenterLat] = useState(String(wilayas[0]?.centerLonLat[1] ?? 36.74));
  const [radiusKm, setRadiusKm] = useState(25);
  const [distanceAttenuation, setDistanceAttenuation] = useState(true);
  const [customPolygon, setCustomPolygon] = useState<{
    label: string;
    source: 'DRAWN' | 'GEOJSON';
    multiPolygon: MultiPolygonCoords;
  } | null>(
    hazardZone && (hazardZone.source === 'DRAWN' || hazardZone.source === 'GEOJSON')
      ? { label: hazardZone.label, source: hazardZone.source, multiPolygon: hazardZone.multiPolygon }
      : null,
  );
  const [polyError, setPolyError] = useState<string | null>(null);

  useEffect(() => {
    if (hazardZone && (hazardZone.source === 'DRAWN' || hazardZone.source === 'GEOJSON')) {
      const nextSource: 'DRAWN' | 'GEOJSON' = hazardZone.source;
      setCustomPolygon((prev) =>
        prev &&
        prev.source === nextSource &&
        prev.label === hazardZone.label &&
        prev.multiPolygon === hazardZone.multiPolygon
          ? prev
          : {
              label: hazardZone.label,
              source: nextSource,
              multiPolygon: hazardZone.multiPolygon,
            },
      );
    }
  }, [hazardZone]);

  const infraMap = useMemo(() => new Map(infrastructures.map((i) => [i.id, i])), [infrastructures]);
  const zoneCommunes = useMemo(
    () => communes.filter((c) => c.wilayaCode === zoneWilaya),
    [communes, zoneWilaya],
  );

  // Compute the visual hazard boundary polygon from the current zone settings
  const computedHazardZone = useMemo<HazardZone | null>(() => {
    if (simMode !== 'zone') return null;
    if (zoneKind === 'radius') {
      const lon = Number(epicenterLon);
      const lat = Number(epicenterLat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
      return {
        label: ar ? `نطاق ${radiusKm} كم` : `Zone rayon ${radiusKm} km`,
        source: 'RADIUS',
        perturbationType,
        centerLonLat: [lon, lat],
        radiusKm,
        multiPolygon: createCircleMultiPolygon([lon, lat], radiusKm, 64),
      };
    }
    if (zoneKind === 'polygon') {
      if (!customPolygon) return null;
      return {
        label: customPolygon.label,
        source: customPolygon.source,
        perturbationType,
        multiPolygon: customPolygon.multiPolygon,
      };
    }
    if (zoneKind === 'wilaya') {
      const w = wilayas.find((item) => item.code === zoneWilaya);
      if (!w) return null;
      const pts = infrastructures.filter((i) => i.wilayaCode === zoneWilaya).map((i) => i.lonLat);
      const mp = w.boundary ?? computeConvexHullMultiPolygon(pts.length > 0 ? pts : [w.centerLonLat], 6);
      if (!mp) return null;
      return {
        label: `${w.code} — ${wilayaName(w.code, w.nameFr, w.nameAr)}`,
        source: 'WILAYA',
        perturbationType,
        multiPolygon: mp,
      };
    }
    if (zoneKind === 'commune') {
      const c = communes.find((item) => item.code === zoneCommune);
      if (!c) return null;
      const pts = infrastructures.filter((i) => i.communeCode === zoneCommune).map((i) => i.lonLat);
      const mp = c.boundary ?? computeConvexHullMultiPolygon(pts.length > 0 ? pts : [c.centerLonLat], 3);
      if (!mp) return null;
      return {
        label: ar ? c.nameAr || c.nameFr : c.nameFr,
        source: 'COMMUNE',
        perturbationType,
        multiPolygon: mp,
      };
    }
    return null;
  }, [
    simMode,
    zoneKind,
    epicenterLon,
    epicenterLat,
    radiusKm,
    perturbationType,
    customPolygon,
    wilayas,
    communes,
    zoneWilaya,
    zoneCommune,
    infrastructures,
    wilayaName,
    ar,
  ]);

  useEffect(() => {
    if (simMode === 'zone' && computedHazardZone) {
      onHazardZoneChange(computedHazardZone);
    }
  }, [simMode, computedHazardZone, onHazardZoneChange]);

  const zoneTargets = useMemo(() => {
    if (simMode !== 'zone') return [];
    const lon = Number(epicenterLon);
    const lat = Number(epicenterLat);
    const hasEpicenter = Number.isFinite(lon) && Number.isFinite(lat);

    const matched: Array<{
      service: ServiceRecord;
      distanceKm: number | null;
      ratio: number;
    }> = [];

    for (const s of services) {
      const inf = infraMap.get(s.infrastructureId);
      if (zoneKind === 'wilaya') {
        if (s.wilayaCode !== zoneWilaya) continue;
        matched.push({ service: s, distanceKm: null, ratio: degradationRatio });
      } else if (zoneKind === 'commune') {
        if (!inf || inf.communeCode !== zoneCommune) continue;
        matched.push({ service: s, distanceKm: null, ratio: degradationRatio });
      } else if (zoneKind === 'polygon' && customPolygon) {
        if (!inf || !pointInMultiPolygon(inf.lonLat, customPolygon.multiPolygon)) continue;
        matched.push({ service: s, distanceKm: null, ratio: degradationRatio });
      } else if (zoneKind === 'radius' && inf && hasEpicenter) {
        const dist = haversineKm([lon, lat], inf.lonLat);
        if (dist <= radiusKm) {
          const factor =
            distanceAttenuation && radiusKm > 0
              ? Math.max(0.35, 1 - (dist / radiusKm) * 0.65)
              : 1;
          matched.push({
            service: s,
            distanceKm: dist,
            ratio: Math.max(0.1, Math.min(1, Number((degradationRatio * factor).toFixed(2)))),
          });
        }
      }
    }

    return matched.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
  }, [
    simMode,
    services,
    infraMap,
    zoneKind,
    zoneWilaya,
    zoneCommune,
    epicenterLon,
    epicenterLat,
    radiusKm,
    degradationRatio,
    distanceAttenuation,
    customPolygon,
  ]);

  const runNow = async (e?: React.FormEvent) => {
    e?.preventDefault();
    let events: SimulationEventInput[] = [];

    if (simMode === 'zone') {
      events = zoneTargets.map((item) => ({
        targetServiceId: item.service.id,
        perturbationType,
        startOffsetMin: item.distanceKm ? Math.round((item.distanceKm / Math.max(radiusKm, 1)) * 30) : 0,
        durationMin: durationHours * 60,
        degradationRatio: item.ratio,
        restorationDelayMin: perturbationType === 'EARTHQUAKE' ? 360 : 240,
      }));
      if (events.length === 0) return;
    } else {
      if (!targetServiceId) return;
      events = [
        {
          targetServiceId,
          perturbationType,
          startOffsetMin: 0,
          durationMin: durationHours * 60,
          degradationRatio,
          restorationDelayMin: 180,
        },
      ];
      if (extraTargetId && extraTargetId !== targetServiceId) {
        events.push({
          targetServiceId: extraTargetId,
          perturbationType,
          startOffsetMin: 60,
          durationMin: durationHours * 60,
          degradationRatio: Math.min(1, degradationRatio * 0.9),
          restorationDelayMin: 180,
        });
      }
    }

    await onRun({
      scenarioName,
      events,
      horizonHours,
      timeStepMin: 30,
      enableBackups,
      enableSubstitutions,
      compareReinforced,
      interventions,
      secondStrikeEnabled,
      secondStrikeOffsetHours,
      secondStrikeDegradation,
    });
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setSimMode(p.mode);
    setScenarioName(ar ? p.scenarioNameAr : p.scenarioNameFr);
    setPerturbationType(p.type);
    setDegradationRatio(p.deg);
    setDurationHours(p.hours);
    setSecondStrikeEnabled(Boolean(p.secondStrike));

    let primaryInfraId = infrastructures[0]?.id ?? '';
    if (p.mode === 'zone') {
      setZoneKind(p.zoneKind ?? 'wilaya');
      if (p.radiusKm) setRadiusKm(p.radiusKm);
      setDistanceAttenuation(p.type === 'EARTHQUAKE');
      const w = wilayas.find((item) => item.code === zoneWilaya) ?? wilayas[0];
      if (w) {
        setZoneWilaya(w.code);
        setEpicenterLon(String(w.centerLonLat[0]));
        setEpicenterLat(String(w.centerLonLat[1]));
      }
    } else {
      const first = services.find((s) => s.sectorCode === (p.sectorCodes?.[0] ?? 'ENE')) ?? services[0];
      const second = p.sectorCodes?.[1]
        ? services.find((s) => s.sectorCode === p.sectorCodes?.[1] && s.id !== first?.id)
        : undefined;
      setTargetServiceId(first?.id ?? '');
      setExtraTargetId(second?.id ?? '');
      primaryInfraId = first?.infrastructureId ?? primaryInfraId;
    }

    if (p.deployFullResponse && primaryInfraId) {
      const resolveSvc = (infraId: string) =>
        services.find((s) => s.infrastructureId === infraId)?.id;
      const healthId = infrastructures.find((i) => i.sectorCode === 'SAN')?.id ?? primaryInfraId;
      const waterId = infrastructures.find((i) => i.sectorCode === 'EAU')?.id ?? primaryInfraId;
      const energyId = infrastructures.find((i) => i.sectorCode === 'ENE')?.id ?? primaryInfraId;
      onInterventionsChange([
        createIntervention('ANP', primaryInfraId, resolveSvc(primaryInfraId)),
        createIntervention('DGPC', primaryInfraId, resolveSvc(primaryInfraId)),
        createIntervention('GENDARMERIE', primaryInfraId, resolveSvc(primaryInfraId)),
        createIntervention('POLICE', primaryInfraId, resolveSvc(primaryInfraId)),
        createIntervention('SONELGAZ', energyId, resolveSvc(energyId)),
        createIntervention('ADE', waterId, resolveSvc(waterId)),
        createIntervention('SAMU', healthId, resolveSvc(healthId)),
      ]);
    }
  };

  const base = result?.baseline ?? null;
  const reinf = result?.reinforced ?? null;

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'المحاكاة الوقائية والكوارث الطبيعية (M6–M7)' : 'Simulation préventive & catastrophes naturelles (M6–M7)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar
              ? 'انتشار حتمي مع العتبات ومخزونات الاستقلالية، بما يشمل الزلازل والفيضانات وتعطل منطقة كاملة.'
              : 'Propagation déterministe avec seuils et tampons d’autonomie, incluant séismes, inondations et défaillances de zones complètes.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.labelFr}
              type="button"
              onClick={() => applyPreset(p)}
              className="px-3 py-1.5 text-xs border border-slate-200 bg-white rounded-md hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap"
            >
              {ar ? p.labelAr : p.labelFr}
            </button>
          ))}
        </div>
      </div>

      {/* Controls + results layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={runNow} className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4 h-fit">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setSimMode('single')}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                simMode === 'single' ? 'bg-white text-[#1E40AF] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {ar ? 'خدمة محدّدة' : 'Cible unitaire'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSimMode('zone');
                if (perturbationType === 'TECHNICAL_FAULT') setPerturbationType('EARTHQUAKE');
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors flex items-center justify-center gap-1 ${
                simMode === 'zone' ? 'bg-white text-[#1E40AF] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Waves className="w-3.5 h-3.5" />
              {ar ? 'كارثة / منطقة' : 'Catastrophe / zone'}
            </button>
          </div>

          <label className="block text-xs text-slate-600">
            {ar ? 'عنوان السيناريو' : 'Intitulé'}
            <input
              type="text"
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>

          <label className="block text-xs text-slate-600">
            {ar ? 'نوع الاضطراب / الكارثة' : 'Type de perturbation / aléa'}
            <select
              value={perturbationType}
              onChange={(e) => setPerturbationType(e.target.value as PerturbationType)}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
            >
              <option value="ENEMY_SABOTAGE">{ar ? 'عمل تخريبي معادٍ (Acte de sabotage ennemi)' : 'Acte de sabotage ennemi'}</option>
              <option value="SECOND_STRIKE">{ar ? 'ضربة عسكرية معادية ثانية (2e frappe)' : 'Deuxième frappe militaire ennemie'}</option>
              <option value="EARTHQUAKE">{ar ? 'زلزال (Séisme)' : 'Séisme (tremblement de terre)'}</option>
              <option value="FLOOD">{ar ? 'فيضان (Inondation)' : 'Inondation / crue majeure'}</option>
              <option value="EXTREME_WEATHER">{ar ? 'حدث مناخي متطرف' : 'Événement climatique extrême'}</option>
              <option value="ENVIRONMENTAL_EVENT">{ar ? 'حادث بيئي' : 'Événement environnemental'}</option>
              <option value="MULTIPLE_FAILURE">{ar ? 'تعطل كامل لمنطقة / أعطال متعددة' : 'Défaillance complète de zone / multi-pannes'}</option>
              <option value="TECHNICAL_FAULT">{ar ? 'عطل تقني' : 'Panne technique'}</option>
              <option value="ACCIDENTAL_FAILURE">{ar ? 'عطل عارض' : 'Défaillance accidentelle'}</option>
              <option value="SUPPLY_INTERRUPTION">{ar ? 'انقطاع التموين' : 'Interruption d’approvisionnement'}</option>
              <option value="TELECOM_DISRUPTION">{ar ? 'اضطراب في الاتصالات' : 'Perturbation télécommunication'}</option>
            </select>
          </label>

          {simMode === 'single' ? (
            <>
              <label className="block text-xs text-slate-600">
                {ar ? 'الخدمة الأساسية المتضررة' : 'Service primaire perturbé'}
                <select
                  value={targetServiceId}
                  onChange={(e) => setTargetServiceId(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.sectorCode} · {s.name} ({s.wilayaCode})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs text-slate-600">
                {ar ? 'خدمة ثانية (اختيارية — أعطال متعددة)' : 'Second service (optionnel — multi-défaillances)'}
                <select
                  value={extraTargetId}
                  onChange={(e) => setExtraTargetId(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">{ar ? 'لا شيء' : 'Aucun'}</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.sectorCode} · {s.name} ({s.wilayaCode})
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-3 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-slate-800">
                {zoneKind === 'radius' ? <Crosshair className="w-3.5 h-3.5 text-[#1E40AF]" /> : <MapPin className="w-3.5 h-3.5 text-[#1E40AF]" />}
                {ar ? 'نطاق المنطقة المتضررة' : 'Zone géographique touchée'}
              </div>

              <div className="grid grid-cols-2 gap-1">
                {(['radius', 'polygon', 'wilaya', 'commune'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setZoneKind(kind)}
                    className={`py-1 px-2 text-[11px] rounded border transition-colors ${
                      zoneKind === kind
                        ? 'border-[#1E40AF] bg-blue-50 text-[#1E40AF] font-medium'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {kind === 'radius'
                      ? ar ? 'نطاق كم' : 'Rayon km'
                      : kind === 'polygon'
                        ? ar ? 'رسم / GeoJSON' : 'Dessin / GeoJSON'
                        : kind === 'wilaya'
                          ? ar ? 'ولاية' : 'Wilaya'
                          : ar ? 'بلدية' : 'Commune'}
                  </button>
                ))}
              </div>

              {zoneKind === 'wilaya' && (
                <select
                  value={zoneWilaya}
                  onChange={(e) => setZoneWilaya(e.target.value)}
                  className="w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  {wilayas.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.code} — {wilayaName(w.code, w.nameFr, w.nameAr)}
                    </option>
                  ))}
                </select>
              )}

              {zoneKind === 'commune' && (
                <div className="space-y-2">
                  <select
                    value={zoneWilaya}
                    onChange={(e) => {
                      const nextW = e.target.value;
                      setZoneWilaya(nextW);
                      const firstC = communes.find((c) => c.wilayaCode === nextW);
                      setZoneCommune(firstC?.code ?? '');
                    }}
                    className="w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    {wilayas.map((w) => (
                      <option key={w.code} value={w.code}>
                        {w.code} — {wilayaName(w.code, w.nameFr, w.nameAr)}
                      </option>
                    ))}
                  </select>
                  <select
                    value={zoneCommune}
                    onChange={(e) => setZoneCommune(e.target.value)}
                    className="w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    {zoneCommunes.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {ar ? c.nameAr || c.nameFr : c.nameFr}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {zoneKind === 'radius' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {wilayas.map((w) => (
                      <button
                        key={w.code}
                        type="button"
                        onClick={() => {
                          setEpicenterLon(String(w.centerLonLat[0]));
                          setEpicenterLat(String(w.centerLonLat[1]));
                        }}
                        className="text-[10px] px-2 py-0.5 border border-slate-200 bg-white rounded hover:border-[#1E40AF] text-slate-700"
                      >
                        {wilayaName(w.code, w.nameFr, w.nameAr)}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-slate-600">
                      {ar ? 'خط الطول' : 'Lon épicentre'}
                      <input
                        type="number"
                        step="any"
                        dir="ltr"
                        value={epicenterLon}
                        onChange={(e) => setEpicenterLon(e.target.value)}
                        className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs bg-white font-mono-tab"
                      />
                    </label>
                    <label className="text-[11px] text-slate-600">
                      {ar ? 'خط العرض' : 'Lat épicentre'}
                      <input
                        type="number"
                        step="any"
                        dir="ltr"
                        value={epicenterLat}
                        onChange={(e) => setEpicenterLat(e.target.value)}
                        className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs bg-white font-mono-tab"
                      />
                    </label>
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 mb-0.5">
                      <span>{ar ? 'نصف القطر' : 'Rayon d’impact'}</span>
                      <span className="font-mono-tab font-medium text-slate-900">{radiusKm} km</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={120}
                      step={1}
                      value={radiusKm}
                      onChange={(e) => setRadiusKm(Number(e.target.value))}
                      className="w-full accent-[#1E40AF]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={distanceAttenuation}
                      onChange={(e) => setDistanceAttenuation(e.target.checked)}
                      className="accent-[#1E40AF]"
                    />
                    {ar ? 'تخفيف الشدة حسب البعد عن المركز' : 'Atténuation de l’intensité selon la distance'}
                  </label>
                </div>
              )}

              {zoneKind === 'polygon' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onDrawZoneOnMap}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 border border-[#1E40AF]/40 bg-blue-50 text-[#1E40AF] rounded hover:bg-blue-100 text-[11px] font-medium whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3" />
                      {ar ? 'رسم على الخريطة' : 'Dessiner sur carte'}
                    </button>
                    <label className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 border border-slate-200 bg-white text-slate-700 rounded hover:bg-slate-100 text-[11px] font-medium cursor-pointer whitespace-nowrap">
                      <Upload className="w-3 h-3" />
                      {ar ? 'تحميل GeoJSON' : 'Charger GeoJSON'}
                      <input
                        type="file"
                        accept=".geojson,.json"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setPolyError(null);
                          try {
                            const mp = extractMultiPolygonFromGeoJson(JSON.parse(await file.text()));
                            if (!mp) {
                              setPolyError(ar ? 'لا يوجد مضلع صالح في الملف.' : 'Aucun polygone valide dans ce fichier GeoJSON.');
                              return;
                            }
                            const nextPoly = {
                              label: file.name.replace(/\.(geo)?json$/i, ''),
                              source: 'GEOJSON' as const,
                              multiPolygon: mp,
                            };
                            setCustomPolygon(nextPoly);
                            onHazardZoneChange({
                              ...nextPoly,
                              perturbationType,
                            });
                          } catch {
                            setPolyError(ar ? 'ملف GeoJSON غير صالح.' : 'Fichier GeoJSON invalide.');
                          } finally {
                            e.target.value = '';
                          }
                        }}
                      />
                    </label>
                  </div>
                  {customPolygon && (
                    <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate">{customPolygon.label}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomPolygon(null);
                          onHazardZoneChange(null);
                        }}
                        className="text-slate-500 hover:text-red-700 shrink-0"
                      >
                        {ar ? 'مسح' : 'Effacer'}
                      </button>
                    </div>
                  )}
                  {polyError && <div className="text-[11px] text-red-700">{polyError}</div>}
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 text-[11px] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    {ar
                      ? `الخدمات داخل المنطقة : ${zoneTargets.length}`
                      : `Services impactés : ${zoneTargets.length}`}
                  </span>
                  {computedHazardZone && (
                    <button
                      type="button"
                      onClick={() => {
                        onHazardZoneChange(computedHazardZone);
                        onViewOnMap();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[#1E40AF] hover:underline font-medium whitespace-nowrap"
                    >
                      <MapIcon className="w-3 h-3" />
                      {ar ? 'عرض على الخريطة' : 'Voir sur la carte'}
                    </button>
                  )}
                </div>
                {zoneTargets.length === 0 ? (
                  <p className="text-amber-700">
                    {ar ? 'لا توجد خدمات داخل هذا النطاق.' : 'Aucun service trouvé dans cette zone.'}
                  </p>
                ) : (
                  <ul className="max-h-28 overflow-y-auto space-y-0.5 text-slate-600">
                    {zoneTargets.map((item) => (
                      <li key={item.service.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">{item.service.infrastructureCode} · {item.service.name}</span>
                        <span className="font-mono-tab shrink-0 text-slate-800">
                          {item.distanceKm !== null ? `${item.distanceKm.toFixed(1)}km · ` : ''}
                          -{Math.round(item.ratio * 100)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          <div>
            <div className="flex justify-between text-xs text-slate-600 mb-1">
              <span>{ar ? 'مستوى التدهور' : 'Sévérité / dégradation max'}</span>
              <span className="font-mono-tab font-medium text-slate-900">{Math.round(degradationRatio * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={degradationRatio}
              onChange={(e) => setDegradationRatio(Number(e.target.value))}
              className="w-full accent-[#1E40AF]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-600">
              {ar ? 'المدة (ساعات)' : 'Durée (heures)'}
              <input
                type="number"
                min={2}
                max={96}
                value={durationHours}
                onChange={(e) => setDurationHours(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab"
              />
            </label>
            <label className="text-xs text-slate-600">
              {ar ? 'الأفق الزمني (ساعات)' : 'Horizon (heures)'}
              <input
                type="number"
                min={12}
                max={168}
                value={horizonHours}
                onChange={(e) => setHorizonHours(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab"
              />
            </label>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100 text-xs text-slate-700">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={enableBackups} onChange={(e) => setEnableBackups(e.target.checked)} className="accent-[#1E40AF]" />
              {ar ? 'تفعيل الاستقلالية الاحتياطية المحلية' : 'Activer les autonomies de secours locales'}
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={enableSubstitutions} onChange={(e) => setEnableSubstitutions(e.target.checked)} className="accent-[#1E40AF]" />
              {ar ? 'تفعيل الخدمات البديلة' : 'Activer les services alternatifs'}
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={compareReinforced} onChange={(e) => setCompareReinforced(e.target.checked)} className="accent-[#1E40AF]" />
              {ar ? 'المقارنة مع سيناريو معزّز (احتياطي ×2)' : 'Comparer avec un scénario renforcé (secours ×2)'}
            </label>
          </div>

          <div className={`rounded-md border p-3 space-y-2.5 text-xs ${secondStrikeEnabled ? 'bg-red-50/70 border-red-200' : 'bg-slate-50 border-slate-200'}`}>
            <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-900">
              <input
                type="checkbox"
                checked={secondStrikeEnabled}
                onChange={(e) => setSecondStrikeEnabled(e.target.checked)}
                className="accent-red-700"
              />
              <ShieldAlert className={`w-3.5 h-3.5 shrink-0 ${secondStrikeEnabled ? 'text-red-700' : 'text-slate-500'}`} />
              <span>
                {ar
                  ? 'محاكاة ضربة عسكرية معادية ثانية'
                  : 'Simuler une 2e frappe militaire ennemie'}
              </span>
            </label>
            {secondStrikeEnabled && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <label className="text-[11px] text-slate-700">
                  {ar ? 'التأخير (ساعات)' : 'Délai (t + h)'}
                  <input
                    type="number"
                    min={1}
                    max={horizonHours}
                    value={secondStrikeOffsetHours}
                    onChange={(e) => setSecondStrikeOffsetHours(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-0.5 w-full border border-red-200 rounded px-2 py-1 text-xs bg-white font-mono-tab"
                  />
                </label>
                <label className="text-[11px] text-slate-700">
                  {ar ? 'شدة الضربة (%)' : 'Intensité (%)'}
                  <input
                    type="number"
                    min={10}
                    max={100}
                    step={5}
                    value={Math.round(secondStrikeDegradation * 100)}
                    onChange={(e) =>
                      setSecondStrikeDegradation(
                        Math.max(0.1, Math.min(1, (Number(e.target.value) || 90) / 100)),
                      )
                    }
                    className="mt-0.5 w-full border border-red-200 rounded px-2 py-1 text-xs bg-white font-mono-tab"
                  />
                </label>
                <p className="col-span-2 text-[10.5px] text-slate-600 leading-snug">
                  {ar
                    ? 'انشر الجيش الوطني الشعبي (ANP) مع تفعيل «إعادة حماية ضد ضربة ثانية» للتخفيف من أثرها أو اعتراضها.'
                    : 'Déployez l’ANP avec « Re-protection 2e frappe » pour atténuer ou intercepter cette seconde frappe.'}
                </p>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={running || (simMode === 'zone' ? zoneTargets.length === 0 : !targetServiceId)}
            className="w-full flex items-center justify-center gap-2 bg-[#1E40AF] text-white text-xs font-medium py-2.5 px-4 rounded-md hover:bg-[#1E3A8A] disabled:opacity-60 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            {running
              ? ar ? 'جاري الحساب…' : 'Calcul en cours…'
              : simMode === 'zone'
                ? ar ? `تشغيل محاكاة المنطقة (${zoneTargets.length})` : `Simuler la zone (${zoneTargets.length} services)`
                : ar ? 'تشغيل المحاكاة' : 'Exécuter la simulation'}
          </button>

          {error && <p className="text-xs text-red-700">{error}</p>}
        </form>

        {/* Results pane */}
        <div className="lg:col-span-8 space-y-5">
          {base && (base.interventionSummary || perturbationType === 'ENEMY_SABOTAGE' || perturbationType === 'SECOND_STRIKE' || secondStrikeEnabled) && (
            <div
              className={`rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                base.interventionSummary?.secondStrikeDetected && !base.interventionSummary?.secondStrikeMitigatedByAnp
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="space-y-0.5">
                <div className="font-semibold flex items-center gap-1.5">
                  {base.interventionSummary?.secondStrikeMitigatedByAnp ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {base.interventionSummary
                      ? ar
                        ? `أثر الاستجابة: ${base.interventionSummary.deployedCount} وحدة منتشرة · تسريع التعافي +${base.interventionSummary.restorationGainPct}% · استقلالية +${base.interventionSummary.autonomyBonusHours} سا`
                        : `Impact riposte : ${base.interventionSummary.deployedCount} unité(s) déployée(s) · gain rétablissement +${base.interventionSummary.restorationGainPct}% · autonomie +${base.interventionSummary.autonomyBonusHours} h`
                      : ar
                        ? 'سيناريو تخريب أو ضربة ثانية نشط — راجع الخريطة لعرض التغطية الميدانية.'
                        : 'Scénario sabotage / 2e frappe actif — visualisez le dispositif sur la carte.'}
                  </span>
                </div>
                {base.interventionSummary && base.interventionSummary.notes.length > 0 && (
                  <p className="text-[11px] opacity-90">{base.interventionSummary.notes.join(' · ')}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onViewOnMap}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 font-medium whitespace-nowrap"
              >
                <MapIcon className="w-3.5 h-3.5 text-[#1E40AF]" />
                {ar ? 'عرض السيناريو على الخريطة' : 'Voir le scénario sur la carte'}
              </button>
            </div>
          )}

          {!base ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
              {ar
                ? 'اضبط معلمات السيناريو أو اختر كارثة طبيعية ثم انقر على «تشغيل المحاكاة».'
                : 'Configurez un scénario unitaire ou une catastrophe naturelle de zone, puis cliquez sur « Exécuter la simulation ».'}
            </div>
          ) : (
            <>
              {base.hasCriticalFailure && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {ar
                      ? `تنبيه غير محجوب: ${base.criticalFlags.length} خدمة حيوية تحت العتبة الحرجة`
                      : `Alerte non masquée : ${base.criticalFlags.length} service(s) vital(aux) sous le seuil critique`}
                  </div>
                  <div className="mt-2 space-y-1.5 text-xs text-red-800">
                    {base.criticalFlags.map((flag) => (
                      <div key={flag.serviceId}>
                        <span className="font-medium">{flag.serviceName}</span> ({flag.sectorCode} · {flag.wilayaCode}) — {flag.reason}
                        <span className="text-red-700/80">
                          {' '}· {ar ? CERTAINTY_LABEL[flag.impactCertainty].ar : CERTAINTY_LABEL[flag.impactCertainty].fr}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  {
                    label: ar ? 'السكان المقدّرون' : 'Population estimée',
                    value: base.summary.affectedPopulationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR'),
                    sub: reinf
                      ? ar
                        ? `المعزّز : ${reinf.summary.affectedPopulationEst.toLocaleString('ar-DZ')}`
                        : `Renforcé : ${reinf.summary.affectedPopulationEst.toLocaleString('fr-FR')}`
                      : ar ? 'تقدير' : 'Estimation',
                  },
                  {
                    label: ar ? 'الخدمات المتدهورة' : 'Services dégradés',
                    value: `${base.summary.servicesDegradedCount} / ${base.summary.totalServicesEvaluated}`,
                    sub: ar
                      ? `${base.summary.affectedHealthFacilities} منشأة صحية`
                      : `${base.summary.affectedHealthFacilities} établissement(s) santé`,
                  },
                  {
                    label: ar ? 'التعافي المقدّر' : 'Rétablissement estimé',
                    value: `${base.summary.estimatedRecoveryHours} ${ar ? 'س' : 'h'}`,
                    sub: ar
                      ? `عمق التعاقب : المستوى ${base.summary.maxCascadeDepth}`
                      : `Profondeur cascade : rang ${base.summary.maxCascadeDepth}`,
                  },
                  {
                    label: ar ? 'مؤشر الصمود' : 'Score résilience',
                    value: `${Math.round(base.compositeScore * 100)} / 100`,
                    sub: reinf
                      ? ar
                        ? `المعزّز : ${Math.round(reinf.compositeScore * 100)} / 100`
                        : `Renforcé : ${Math.round(reinf.compositeScore * 100)} / 100`
                      : ar
                        ? `الحساسية ±${Math.round(base.sensitivityRange * 100)} نقطة`
                        : `Sensibilité ±${Math.round(base.sensitivityRange * 100)} pts`,
                  },
                ].map((kpi) => (
                  <div key={kpi.label} className="bg-white border border-slate-200 rounded-lg p-3.5">
                    <div className="text-[11px] text-slate-500">{kpi.label}</div>
                    <div className="text-lg font-semibold font-mono-tab text-slate-900 mt-1">{kpi.value}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{kpi.sub}</div>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {ar ? 'الخدمات المعرّضة للتأثر' : 'Services potentiellement affectés'}
                  </h3>
                  <span className="text-[11px] font-mono-tab text-slate-500">
                    {ar ? `قابلية الإعادة : ${base.paramsHash.slice(0, 12)}` : `Reproductibilité : ${base.paramsHash.slice(0, 12)}`}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الخدمة' : 'Service'}</th>
                        <th className="text-end px-3 py-2.5 font-medium">{ar ? 'أدنى Q' : 'Q min'}</th>
                        <th className="text-end px-3 py-2.5 font-medium">{ar ? 'العتبة' : 'Seuil'}</th>
                        <th className="text-end px-3 py-2.5 font-medium">{ar ? 'تحت العتبة' : 'Sous seuil'}</th>
                        <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الاحتياطي' : 'Secours'}</th>
                        <th className="text-start px-4 py-2.5 font-medium">{ar ? 'اليقين' : 'Certitude'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {base.affectedServices.map((s) => (
                        <tr key={s.serviceId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5">
                            <span className="font-medium text-slate-900">{s.serviceName}</span>
                            <span className="text-slate-400 font-mono-tab ms-2">{s.sectorCode} · {s.wilayaCode}</span>
                          </td>
                          <td className={`px-3 py-2.5 text-end font-mono-tab font-medium ${s.breachedVitalThreshold ? 'text-red-700' : 'text-slate-800'}`}>
                            {Math.round(s.minPerformance * 100)}%
                          </td>
                          <td className="px-3 py-2.5 text-end font-mono-tab text-slate-500">
                            {Math.round(s.vitalThreshold * 100)}%
                          </td>
                          <td className="px-3 py-2.5 text-end font-mono-tab text-slate-700">
                            {s.timeBelowVitalMin > 0 ? `${(s.timeBelowVitalMin / 60).toFixed(1)} ${ar ? 'س' : 'h'}` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                            {s.alternativeUsed
                              ? ar ? 'استبدال' : 'Substitution'
                              : s.backupActivated
                                ? ar ? 'مخزون نشط' : 'Tampon actif'
                                : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                            {ar ? CERTAINTY_LABEL[s.impactCertainty].ar : CERTAINTY_LABEL[s.impactCertainty].fr}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  {ar ? 'التسلسل الزمني للانتشار المتعاقب' : 'Chronologie de propagation en cascade'}
                </h3>
                {base.cascadingEffects.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {ar
                      ? 'لا يوجد انتشار يتجاوز العتبات ومخزونات الاستقلالية المضبوطة.'
                      : 'Aucune propagation au-delà des seuils et autonomies configurés.'}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[260px] overflow-y-auto pe-1">
                    {base.cascadingEffects.map((c, idx) => (
                      <div key={idx} className="text-xs flex gap-3 pb-2 border-b border-slate-100 last:border-0">
                        <span className="font-mono-tab text-slate-500 w-16 shrink-0" dir="ltr">
                          t = {(c.elapsedMin / 60).toFixed(1)} h
                        </span>
                        <div className="flex-1 text-slate-700">
                          <span>{c.explanation}</span>
                          <span className="text-slate-400 font-mono-tab ms-2">
                            {ar ? `المستوى ${c.cascadeDepth}` : `Rang ${c.cascadeDepth}`} · {Math.round(c.performanceBefore * 100)}% → {Math.round(c.performanceAfter * 100)}% ·{' '}
                            {ar ? CERTAINTY_LABEL[c.certainty].ar : CERTAINTY_LABEL[c.certainty].fr}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Crisis Interventions & Scenario Change Panel */}
      <CrisisInterventionsPanel
        infrastructures={infrastructures}
        services={services}
        defaultTargetInfraId={
          services.find((s) => s.id === targetServiceId)?.infrastructureId ??
          infrastructures[0]?.id ??
          ''
        }
        interventions={interventions}
        onChange={onInterventionsChange}
        summary={base?.interventionSummary}
        isArabic={ar}
      />
    </div>
  );
}
