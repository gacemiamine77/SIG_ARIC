import { useState } from 'react';
import { AlertTriangle, Play } from 'lucide-react';
import { useUi } from '../i18n/UiContext';
import type {
  ConsequenceCertainty,
  PerturbationType,
  ServiceRecord,
  SimulationApiResponse,
  SimulationRequest,
} from '../shared/types';

const CERTAINTY_LABEL: Record<ConsequenceCertainty, { fr: string; ar: string }> = {
  CERTAIN: { fr: 'Certain', ar: 'مؤكد' },
  ESTIMATED: { fr: 'Estimé', ar: 'مقدّر' },
  HYPOTHETICAL: { fr: 'Hypothétique', ar: 'افتراضي' },
};

const PRESETS: Array<{
  labelFr: string;
  labelAr: string;
  scenarioNameFr: string;
  scenarioNameAr: string;
  targetIds: string[];
  type: PerturbationType;
  deg: number;
  hours: number;
}> = [
  {
    labelFr: 'Panne HT Poste Est (24 h)',
    labelAr: 'عطل جهد عالٍ — محطة الشرق (24 س)',
    scenarioNameFr: 'Panne transformateur Poste Est — 24h',
    scenarioNameAr: 'عطل محوّل محطة الشرق — 24 ساعة',
    targetIds: ['svc-ene-01'],
    type: 'TECHNICAL_FAULT',
    deg: 0.85,
    hours: 24,
  },
  {
    labelFr: 'Perte Datacenter Centre (18 h)',
    labelAr: 'انقطاع مركز البيانات المركزي (18 س)',
    scenarioNameFr: 'Indisponibilité Datacenter Régional — 18h',
    scenarioNameAr: 'توقّف مركز البيانات الإقليمي — 18 ساعة',
    targetIds: ['svc-tel-01'],
    type: 'TELECOM_DISRUPTION',
    deg: 0.90,
    hours: 18,
  },
  {
    labelFr: 'Multi-défaillances Énergie + Eau',
    labelAr: 'أعطال متعددة: الطاقة + المياه',
    scenarioNameFr: 'Défaillance simultanée HT Est + Dessalement',
    scenarioNameAr: 'توقّف متزامن للكهرباء الشرقية + التحلية',
    targetIds: ['svc-ene-01', 'svc-eau-01'],
    type: 'MULTIPLE_FAILURE',
    deg: 0.80,
    hours: 24,
  },
];

export function SimulationView({
  services,
  result,
  running,
  error,
  onRun,
}: {
  services: ServiceRecord[];
  result: SimulationApiResponse | null;
  running: boolean;
  error: string | null;
  onRun: (req: SimulationRequest) => Promise<void>;
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const [scenarioName, setScenarioName] = useState(PRESETS[0].scenarioNameFr);
  const [targetServiceId, setTargetServiceId] = useState(PRESETS[0].targetIds[0]);
  const [extraTargetId, setExtraTargetId] = useState<string>('');
  const [perturbationType, setPerturbationType] = useState<PerturbationType>('TECHNICAL_FAULT');
  const [degradationRatio, setDegradationRatio] = useState(0.85);
  const [durationHours, setDurationHours] = useState(24);
  const [horizonHours, setHorizonHours] = useState(48);
  const [enableBackups, setEnableBackups] = useState(true);
  const [enableSubstitutions, setEnableSubstitutions] = useState(true);
  const [compareReinforced, setCompareReinforced] = useState(true);

  const runNow = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const events = [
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
    await onRun({
      scenarioName,
      events,
      horizonHours,
      timeStepMin: 30,
      enableBackups,
      enableSubstitutions,
      compareReinforced,
    });
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setScenarioName(ar ? p.scenarioNameAr : p.scenarioNameFr);
    setTargetServiceId(p.targetIds[0]);
    setExtraTargetId(p.targetIds[1] ?? '');
    setPerturbationType(p.type);
    setDegradationRatio(p.deg);
    setDurationHours(p.hours);
  };

  const base = result?.baseline ?? null;
  const reinf = result?.reinforced ?? null;

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'المحاكاة الوقائية والآثار الإقليمية (M6–M7)' : 'Simulation préventive & conséquences territoriales (M6–M7)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar
              ? 'انتشار حتمي مع العتبات والمهل ومخزونات الاستقلالية. إطار مخصص حصريًا للوقاية واستمرارية الخدمة.'
              : 'Propagation déterministe avec seuils, délais et tampons d’autonomie. Cadre strictement dédié à la prévention et à la continuité de service.'}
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
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'معلمات السيناريو' : 'Paramètres du scénario'}
          </h3>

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
            {ar ? 'نوع الاضطراب' : 'Type de perturbation'}
            <select
              value={perturbationType}
              onChange={(e) => setPerturbationType(e.target.value as PerturbationType)}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
            >
              <option value="TECHNICAL_FAULT">{ar ? 'عطل تقني' : 'Panne technique'}</option>
              <option value="ACCIDENTAL_FAILURE">{ar ? 'عطل عارض' : 'Défaillance accidentelle'}</option>
              <option value="SUPPLY_INTERRUPTION">{ar ? 'انقطاع التموين' : 'Interruption d’approvisionnement'}</option>
              <option value="EXTREME_WEATHER">{ar ? 'حدث مناخي متطرف' : 'Événement climatique extrême'}</option>
              <option value="TELECOM_DISRUPTION">{ar ? 'اضطراب في الاتصالات' : 'Perturbation télécommunication'}</option>
              <option value="MULTIPLE_FAILURE">{ar ? 'أعطال متعددة' : 'Défaillances multiples'}</option>
            </select>
          </label>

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

          <div>
            <div className="flex justify-between text-xs text-slate-600 mb-1">
              <span>{ar ? 'مستوى التدهور' : 'Niveau de dégradation'}</span>
              <span className="font-mono-tab font-medium text-slate-900">{Math.round(degradationRatio * 100)}%</span>
            </div>
            <input
              type="range" min={0.1} max={1} step={0.05}
              value={degradationRatio}
              onChange={(e) => setDegradationRatio(Number(e.target.value))}
              className="w-full accent-[#1E40AF]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-600">
              {ar ? 'المدة (ساعات)' : 'Durée (heures)'}
              <input
                type="number" min={2} max={96}
                value={durationHours}
                onChange={(e) => setDurationHours(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab"
              />
            </label>
            <label className="text-xs text-slate-600">
              {ar ? 'الأفق الزمني (ساعات)' : 'Horizon (heures)'}
              <input
                type="number" min={12} max={168}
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

          <button
            type="submit"
            disabled={running}
            className="w-full flex items-center justify-center gap-2 bg-[#1E40AF] text-white text-xs font-medium py-2.5 px-4 rounded-md hover:bg-[#1E3A8A] disabled:opacity-60 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            {running
              ? ar
                ? 'جاري الحساب…'
                : 'Calcul en cours…'
              : ar
                ? 'تشغيل المحاكاة'
                : 'Exécuter la simulation'}
          </button>

          {error && <p className="text-xs text-red-700">{error}</p>}
        </form>

        {/* Results pane */}
        <div className="lg:col-span-8 space-y-5">
          {!base ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
              {ar
                ? 'اضبط معلمات السيناريو ثم انقر على «تشغيل المحاكاة».'
                : 'Configurez un scénario et cliquez sur « Exécuter la simulation ».'}
            </div>
          ) : (
            <>
              {/* Non-masked critical flags */}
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

              {/* Summary KPIs strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  {
                    label: ar ? 'السكان المقدّرون' : 'Population estimée',
                    value: base.summary.affectedPopulationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR'),
                    sub: reinf
                      ? ar
                        ? `المعزّز : ${reinf.summary.affectedPopulationEst.toLocaleString('ar-DZ')}`
                        : `Renforcé : ${reinf.summary.affectedPopulationEst.toLocaleString('fr-FR')}`
                      : ar
                        ? 'تقدير اصطناعي'
                        : 'Estimation synthétique',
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
                    label: ar ? 'مؤشر المرونة' : 'Score résilience',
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

              {/* Affected services table */}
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

              {/* Cascading effects trace */}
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
    </div>
  );
}
