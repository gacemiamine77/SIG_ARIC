import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Network,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import {
  auditLinkQuality,
  buildCascadeNarrative,
  computeHazardClusters,
  computeProtectionPriorities,
  computeRescueReadiness,
  runWeightSensitivity,
} from '../shared/decisionAnalysis';
import type {
  InfrastructureRecord,
  ServiceDependency,
  ServiceRecord,
  SimulationRunOutput,
} from '../shared/types';

type SubTab = 'priorities' | 'sensitivity' | 'clusters' | 'rescue' | 'audit' | 'narrative';

export function ResilienceDecisionSuite({
  infrastructures,
  services,
  dependencies,
  run,
  isArabic,
}: {
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  dependencies: ServiceDependency[];
  run: SimulationRunOutput | null;
  isArabic: boolean;
}) {
  const [subTab, setSubTab] = useState<SubTab>('priorities');
  const [prioSort, setPrioSort] = useState<'RISK' | 'POP' | 'CASCADE'>('RISK');
  const [sensIter, setSensIter] = useState(300);
  const [sensAmp, setSensAmp] = useState(20);
  const [minRisk, setMinRisk] = useState(0.45);
  const [radiusM, setRadiusM] = useState(500);
  const [rescueThresh, setRescueThresh] = useState(15);
  const [rescueSpeed, setRescueSpeed] = useState(40);

  const priorities = useMemo(
    () => computeProtectionPriorities(infrastructures, services, dependencies, prioSort, true),
    [infrastructures, services, dependencies, prioSort],
  );

  const sensitivity = useMemo(
    () =>
      subTab === 'sensitivity'
        ? runWeightSensitivity(infrastructures, services, dependencies, sensIter, sensAmp / 100, 10)
        : null,
    [subTab, infrastructures, services, dependencies, sensIter, sensAmp],
  );

  const clusters = useMemo(
    () =>
      subTab === 'clusters'
        ? computeHazardClusters(infrastructures, services, dependencies, minRisk, radiusM, true)
        : [],
    [subTab, infrastructures, services, dependencies, minRisk, radiusM],
  );

  const readiness = useMemo(
    () =>
      subTab === 'rescue'
        ? computeRescueReadiness(infrastructures, rescueThresh, rescueSpeed)
        : null,
    [subTab, infrastructures, rescueThresh, rescueSpeed],
  );

  const linkAudit = useMemo(
    () => auditLinkQuality(services, dependencies),
    [services, dependencies],
  );

  const narrative = useMemo(() => buildCascadeNarrative(run, isArabic), [run, isArabic]);

  const spofCount = priorities.filter((p) => p.isSpof).length;
  const critCount = priorities.filter((p) => p.priorityClass === 1).length;

  const tabs: Array<{ id: SubTab; labelFr: string; labelAr: string; icon: typeof ShieldAlert }> = [
    { id: 'priorities', labelFr: 'Priorités & SPOF', labelAr: 'الأولويات وSPOF', icon: ShieldAlert },
    { id: 'sensitivity', labelFr: 'Sensibilité (ρ)', labelAr: 'الحساسية (ρ)', icon: SlidersHorizontal },
    { id: 'clusters', labelFr: 'Aléa × Dépendance', labelAr: 'الأخطار والعناقيد', icon: Network },
    { id: 'rescue', labelFr: 'Secours (Jâhiziya)', labelAr: 'جاهزية التدخل', icon: MapPin },
    { id: 'audit', labelFr: 'Audit liens', labelAr: 'فحص الروابط', icon: CheckCircle2 },
    { id: 'narrative', labelFr: 'Récit cascade', labelAr: 'قصة الانهيار', icon: Activity },
  ];

  const prioClassLabel = (c: 1 | 2 | 3 | 4) => {
    if (c === 1) return isArabic ? '1 · أولوية قصوى' : '1 · Critique';
    if (c === 2) return isArabic ? '2 · مراقبة' : '2 · Surveillance';
    if (c === 3) return isArabic ? '3 · تحسين' : '3 · Amélioration';
    return isArabic ? '4 · مستقر' : '4 · Nominal';
  };

  const prioClassColor = (c: 1 | 2 | 3 | 4) =>
    c === 1
      ? 'text-red-700 font-semibold'
      : c === 2
        ? 'text-orange-700 font-medium'
        : c === 3
          ? 'text-amber-700'
          : 'text-emerald-700';

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {isArabic
              ? 'تحليلات دعم القرار المتقدمة (الصمود)'
              : 'Analyses avancées d’aide à la décision (الصمود)'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {isArabic
              ? 'ترتيب نقاط الفشل الوحيدة، حساسية الأوزان (مونت كارلو/سبيرمان)، عناقيد الأخطار، جاهزية الحماية المدنية، جودة الروابط وقصة الانهيار.'
              : 'Classement SPOF, sensibilité Monte Carlo (Spearman ρ), grappes multi-secteurs, couverture des secours, audit des liens et récit chronologique.'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono-tab">
          <span className="text-red-700 font-semibold">
            {isArabic ? `${critCount} حرجة` : `${critCount} critique(s)`}
          </span>
          <span className="text-slate-300">|</span>
          <span className="text-amber-700 font-medium">
            {isArabic ? `${spofCount} نقطة وحيدة` : `${spofCount} SPOF`}
          </span>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-1.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#1E40AF] text-white border-[#1E40AF]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{isArabic ? tab.labelAr : tab.labelFr}</span>
            </button>
          );
        })}
      </div>

      <div className="p-5">
        {/* 1. PRIORITIES & SPOF */}
        {subTab === 'priorities' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                {isArabic
                  ? 'ترتيب المنشآت حسب مؤشر الخطر أو السكان المعرّضين أو عمق التسلسل.'
                  : 'Classement des infrastructures selon l’indice de risque, la population exposée ou le nombre de cascades.'}
              </div>
              <select
                value={prioSort}
                onChange={(e) => setPrioSort(e.target.value as 'RISK' | 'POP' | 'CASCADE')}
                className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700"
              >
                <option value="RISK">{isArabic ? 'الترتيب: مؤشر الخطر' : 'Tri : Indice de risque'}</option>
                <option value="POP">{isArabic ? 'الترتيب: السكان المعرّضون' : 'Tri : Population exposée'}</option>
                <option value="CASCADE">{isArabic ? 'الترتيب: عمق التسلسل' : 'Tri : Nombre de cascades'}</option>
              </select>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2 px-3 text-start">#</th>
                    <th className="py-2 px-3 text-start">{isArabic ? 'المنشأة' : 'Actif'}</th>
                    <th className="py-2 px-3 text-start">{isArabic ? 'الأولوية' : 'Priorité'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'الأهمية%' : 'Crit.%'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'الصمود%' : 'Résil.%'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'الخطر' : 'Risque'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'تسلسل' : 'Casc.'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'السكان' : 'Pop.'}</th>
                    <th className="py-2 px-3 text-start">{isArabic ? 'نقطة وحيدة' : 'SPOF'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {priorities.slice(0, 25).map((p) => (
                    <tr key={p.infraId} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-mono-tab text-slate-500">{p.rank}</td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900">{p.name}</div>
                        <div className="text-[11px] font-mono-tab text-slate-500">
                          {p.code} · {p.sectorCode} · W{p.wilayaCode}
                        </div>
                      </td>
                      <td className={`py-2 px-3 whitespace-nowrap ${prioClassColor(p.priorityClass)}`}>
                        {prioClassLabel(p.priorityClass)}
                      </td>
                      <td className="py-2 px-3 text-end font-mono-tab">{p.criticalityPct.toFixed(1)}</td>
                      <td className="py-2 px-3 text-end font-mono-tab">{p.resiliencePct.toFixed(1)}</td>
                      <td className="py-2 px-3 text-end font-mono-tab font-semibold text-slate-900">
                        {p.riskIndex.toFixed(1)}
                      </td>
                      <td className="py-2 px-3 text-end font-mono-tab">{p.cascadeCount}</td>
                      <td className="py-2 px-3 text-end font-mono-tab">
                        {p.totalPop.toLocaleString(isArabic ? 'ar-DZ' : 'fr-FR')}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {p.isSpof ? (
                          <span className="text-red-700 font-semibold">
                            {isArabic ? 'نعم' : 'OUI'}
                          </span>
                        ) : (
                          <span className="text-slate-400">{isArabic ? 'لا' : 'Non'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 2. MONTE CARLO SENSITIVITY + SPEARMAN */}
        {subTab === 'sensitivity' && sensitivity && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-4">
                <label className="text-xs text-slate-600 space-y-1">
                  <span className="block">{isArabic ? 'التكرارات' : 'Itérations'}</span>
                  <input
                    type="number"
                    min={50}
                    max={1500}
                    step={50}
                    value={sensIter}
                    onChange={(e) => setSensIter(Number(e.target.value) || 300)}
                    className="w-24 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
                <label className="text-xs text-slate-600 space-y-1">
                  <span className="block">{isArabic ? 'السعة (±%)' : 'Amplitude (±%)'}</span>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    step={5}
                    value={sensAmp}
                    onChange={(e) => setSensAmp(Number(e.target.value) || 20)}
                    className="w-24 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs font-mono-tab text-slate-800">
                {isArabic
                  ? `سبيرمان ρ المتوسط : ${sensitivity.spearmanMean.toFixed(3)} · الأدنى : ${sensitivity.spearmanMin.toFixed(3)}`
                  : `Spearman ρ moyen : ${sensitivity.spearmanMean.toFixed(3)} · min : ${sensitivity.spearmanMin.toFixed(3)}`}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2 px-3 text-start">{isArabic ? 'الترتيب' : 'Rang'}</th>
                    <th className="py-2 px-3 text-start">{isArabic ? 'المنشأة' : 'Actif'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'م. الترتيب' : 'Rg moy.'}</th>
                    <th className="py-2 px-3 text-end">P05–P95</th>
                    <th className="py-2 px-3 text-end">{isArabic ? '% أعلى 10' : '% Top 10'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? '% نفس الأولوية' : '% même prio.'}</th>
                    <th className="py-2 px-3 text-start">{isArabic ? 'الاستقرار' : 'Stabilité'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sensitivity.items.slice(0, 20).map((it) => (
                    <tr key={it.code} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-mono-tab">{it.baseRank}</td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900">{it.name}</div>
                        <div className="text-[11px] font-mono-tab text-slate-500">
                          {it.code} · {it.sectorCode}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-end font-mono-tab">{it.meanRank.toFixed(1)}</td>
                      <td className="py-2 px-3 text-end font-mono-tab text-slate-600">
                        {it.rankP05.toFixed(1)}–{it.rankP95.toFixed(1)}
                      </td>
                      <td className="py-2 px-3 text-end font-mono-tab">{it.pctTopN.toFixed(1)}%</td>
                      <td className="py-2 px-3 text-end font-mono-tab">{it.pctSamePriority.toFixed(1)}%</td>
                      <td className="py-2 px-3">
                        <span
                          className={
                            it.stability === 'STABLE'
                              ? 'text-emerald-700 font-medium'
                              : it.stability === 'MODERATE'
                                ? 'text-amber-700'
                                : 'text-red-700 font-semibold'
                          }
                        >
                          {it.stability === 'STABLE'
                            ? isArabic ? 'مستقر' : 'Stable'
                            : it.stability === 'MODERATE'
                              ? isArabic ? 'متوسط' : 'Modéré'
                              : isArabic ? 'حساس' : 'Sensible'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 3. HAZARD x DEPENDENCY CLUSTERS */}
        {subTab === 'clusters' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <label className="text-xs text-slate-600 space-y-1">
                <span className="block">{isArabic ? 'أدنى خطر (0–1)' : 'Risque minimal (0–1)'}</span>
                <input
                  type="number"
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  value={minRisk}
                  onChange={(e) => setMinRisk(Number(e.target.value) || 0.45)}
                  className="w-24 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-tab"
                />
              </label>
              <label className="text-xs text-slate-600 space-y-1">
                <span className="block">{isArabic ? 'نصف قطر التجميع (م)' : 'Rayon de grappe (m)'}</span>
                <input
                  type="number"
                  min={100}
                  max={5000}
                  step={100}
                  value={radiusM}
                  onChange={(e) => setRadiusM(Number(e.target.value) || 500)}
                  className="w-28 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-tab"
                />
              </label>
            </div>
            {clusters.length === 0 ? (
              <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-200 rounded-md">
                {isArabic
                  ? 'لا توجد منشآت معرّضة فوق عتبة الخطر المحددة.'
                  : 'Aucun actif exposé au-dessus du seuil de risque sélectionné.'}
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                      <th className="py-2 px-3 text-start">{isArabic ? 'المنشأة' : 'Actif'}</th>
                      <th className="py-2 px-3 text-end">{isArabic ? 'الخطر%' : 'Risque%'}</th>
                      <th className="py-2 px-3 text-end">{isArabic ? 'التسلسل' : 'Casc.'}</th>
                      <th className="py-2 px-3 text-end">{isArabic ? 'السكان' : 'Pop.'}</th>
                      <th className="py-2 px-3 text-start">{isArabic ? 'العنقود المكاني' : 'Grappe spatiale'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {clusters.map((c) => (
                      <tr key={c.infraId} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">{c.name}</div>
                          <div className="text-[11px] font-mono-tab text-slate-500">
                            {c.code} · {c.sectorCode} · W{c.wilayaCode}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-end font-mono-tab">{c.riskScore.toFixed(1)}</td>
                        <td className="py-2 px-3 text-end font-mono-tab">{c.cascadeCount}</td>
                        <td className="py-2 px-3 text-end font-mono-tab">
                          {c.popAtRisk.toLocaleString(isArabic ? 'ar-DZ' : 'fr-FR')}
                        </td>
                        <td className="py-2 px-3">
                          {c.isMultiSectorNode ? (
                            <span className="text-red-700 font-semibold">
                              {isArabic
                                ? `عقدة #${c.clusterId} (${c.clusterSectorCount} قطاعات)`
                                : `Nœud #${c.clusterId} (${c.clusterSectorCount} secteurs)`}
                            </span>
                          ) : (
                            <span className="text-slate-500">
                              {isArabic ? `فردية #${c.clusterId}` : `Isolée #${c.clusterId}`}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 4. CIVIL PROTECTION RESCUE READINESS (JÂHIZIYA) */}
        {subTab === 'rescue' && readiness && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-4">
                <label className="text-xs text-slate-600 space-y-1">
                  <span className="block">{isArabic ? 'عتبة التدخل (د)' : 'Seuil d’intervention (min)'}</span>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    step={5}
                    value={rescueThresh}
                    onChange={(e) => setRescueThresh(Number(e.target.value) || 15)}
                    className="w-24 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
                <label className="text-xs text-slate-600 space-y-1">
                  <span className="block">{isArabic ? 'السرعة (كم/سا)' : 'Vitesse moyenne (km/h)'}</span>
                  <input
                    type="number"
                    min={15}
                    max={90}
                    step={5}
                    value={rescueSpeed}
                    onChange={(e) => setRescueSpeed(Number(e.target.value) || 40)}
                    className="w-24 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-md px-3.5 py-2 text-xs text-emerald-900">
                <div className="font-semibold font-mono-tab">
                  {isArabic
                    ? `التغطية الحالية : ${readiness.globalCoveragePct.toFixed(1)}% (${readiness.coveredAssets}/${readiness.totalAssets})`
                    : `Couverture actuelle : ${readiness.globalCoveragePct.toFixed(1)}% (${readiness.coveredAssets}/${readiness.totalAssets})`}
                </div>
                {readiness.proposedLonLat && (
                  <div className="text-[11px] font-mono-tab text-emerald-800 mt-0.5">
                    {isArabic
                      ? `الموقع المقترح : (${readiness.proposedLonLat[1]}, ${readiness.proposedLonLat[0]}) · +${readiness.proposedNewCoveredCount} منشأة ← ${readiness.projectedCoveragePct.toFixed(1)}%`
                      : `Site optimal suggéré : (${readiness.proposedLonLat[1]}, ${readiness.proposedLonLat[0]}) · +${readiness.proposedNewCoveredCount} actif(s) → ${readiness.projectedCoveragePct.toFixed(1)}%`}
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2 px-3 text-start">{isArabic ? 'البلدية' : 'Commune'}</th>
                    <th className="py-2 px-3 text-start">{isArabic ? 'الولاية' : 'Wilaya'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'مغطاة / المجموع' : 'Couv. / Total'}</th>
                    <th className="py-2 px-3 text-end">{isArabic ? 'النسبة%' : 'Couverture %'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {readiness.byCommune.map((c) => (
                    <tr key={`${c.wilayaCode}-${c.commune}`} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-medium text-slate-900">{c.commune}</td>
                      <td className="py-2 px-3 font-mono-tab text-slate-500">W{c.wilayaCode}</td>
                      <td className="py-2 px-3 text-end font-mono-tab">
                        {c.coveredAssets} / {c.totalAssets}
                      </td>
                      <td
                        className={`py-2 px-3 text-end font-mono-tab font-semibold ${
                          c.coveragePct >= 80
                            ? 'text-emerald-700'
                            : c.coveragePct >= 40
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {c.coveragePct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 5. LINK QUALITY AUDIT */}
        {subTab === 'audit' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  label: isArabic ? 'إجمالي الروابط' : 'Total des liens',
                  value: linkAudit.totalLinks,
                  warn: false,
                },
                {
                  label: isArabic ? 'حلقات ذاتية' : 'Boucles (self-loops)',
                  value: linkAudit.selfLoops,
                  warn: linkAudit.selfLoops > 0,
                },
                {
                  label: isArabic ? 'روابط مكرّرة' : 'Doublons',
                  value: linkAudit.duplicatePairs,
                  warn: linkAudit.duplicatePairs > 0,
                },
                {
                  label: isArabic ? 'بديل غير معرّف (0)' : 'Substitutabilité nulle',
                  value: linkAudit.unknownSubstitutability,
                  warn: linkAudit.unknownSubstitutability > 0,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className={`border rounded-md p-3 ${
                    stat.warn ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="text-[11px] text-slate-600">{stat.label}</div>
                  <div className={`text-xl font-semibold font-mono-tab mt-0.5 ${stat.warn ? 'text-amber-800' : 'text-slate-900'}`}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
            <div className="border border-slate-200 rounded-md p-3.5 text-xs flex items-start gap-2.5">
              {linkAudit.cycleServiceCodes.length > 0 ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-900">
                      {isArabic ? 'دورات متبادلة مرصودة (Tarjan):' : 'Cycles d’interdépendance détectés (Tarjan) :'}
                    </div>
                    <div className="font-mono-tab text-slate-600 mt-1">
                      {linkAudit.cycleServiceCodes.join(' · ')}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-slate-700">
                    {isArabic
                      ? 'لا توجد دورات مغلقة (Tarjan) في شبكة الاعتماديات الحالية.'
                      : 'Aucun cycle fermé (Tarjan) détecté dans le graphe des dépendances actif.'}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* 6. CHRONOLOGICAL CASCADE NARRATIVE (قصة الانهيار) */}
        {subTab === 'narrative' && (
          <div className="space-y-2">
            {narrative.length === 0 ? (
              <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-200 rounded-md">
                {isArabic
                  ? 'لم تُسجّل أي تأثيرات متسلسلة في هذا السيناريو.'
                  : 'Aucun effet en cascade enregistré dans ce scénario.'}
              </div>
            ) : (
              <div className="border border-amber-200 bg-amber-50/50 rounded-md divide-y divide-amber-100 max-h-80 overflow-y-auto">
                {narrative.map((line, i) => (
                  <div key={i} className="px-4 py-2 text-xs text-slate-800 leading-relaxed">
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
