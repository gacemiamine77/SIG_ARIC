import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileJson, RotateCcw } from 'lucide-react';
import { type ActorContext, fetchDecisionReportJson, fetchDecisionReportMarkdown } from '../api';
import { useUi } from '../i18n/UiContext';
import type {
  ContinuityMeasure,
  DecisionRecommendation,
  InfrastructureRecord,
  ResilienceDimensions,
  ResilienceWeights,
  ServiceDependency,
  ServiceRecord,
  SimulationApiResponse,
  SimulationRunOutput,
} from '../shared/types';
import { PerformanceCurveChart, ResilienceRadarChart } from './Charts';
import { ResilienceDecisionSuite } from './ResilienceDecisionSuite';

const DIM_META: Array<{ key: keyof ResilienceDimensions; labelFr: string; labelAr: string; descFr: string; descAr: string }> = [
  { key: 'robustness', labelFr: 'Robustesse', labelAr: 'المتانة', descFr: 'Performance minimale maintenue au pic.', descAr: 'أدنى أداء محفوظ عند ذروة الاضطراب.' },
  { key: 'redundancy', labelFr: 'Redondance', labelAr: 'الازدواجية', descFr: 'Part des services vitaux disposant de voies/secours.', descAr: 'نسبة الخدمات الحيوية المزوّدة ببدائل أو احتياطي.' },
  { key: 'adaptability', labelFr: 'Adaptabilité', labelAr: 'القابلية للتكيّف', descFr: 'Efficacité des modes dégradés et tampons.', descAr: 'فعالية أنماط العمل المتدهور ومخزونات الأمان.' },
  { key: 'substitutability', labelFr: 'Substituabilité', labelAr: 'القابلية للاستبدال', descFr: 'Bascule vers services alternatifs.', descAr: 'القدرة على التحويل نحو خدمات بديلة.' },
  { key: 'continuity', labelFr: 'Continuité', labelAr: 'الاستمرارية', descFr: 'Temps respectant le seuil vital.', descAr: 'المدة الزمنية فوق العتبة الحيوية.' },
  { key: 'recovery', labelFr: 'Récupération', labelAr: 'التعافي', descFr: 'Rapidité de retour à 95% du nominal.', descAr: 'سرعة العودة إلى 95% من الأداء الاسمي.' },
  { key: 'accessibility', labelFr: 'Accessibilité', labelAr: 'سهولة الوصول', descFr: 'Accès territorial maintenu aux soins essentiels.', descAr: 'استمرارية وصول السكان إلى الخدمات الصحية الأساسية.' },
  { key: 'temporalPerformance', labelFr: 'Performance temporelle', labelAr: 'الأداء الزمني', descFr: 'Aire conservée sous la courbe Q(t).', descAr: 'المساحة المحفوظة تحت منحنى Q(t).' },
];

const STATUS_LABEL: Record<ContinuityMeasure['status'], { fr: string; ar: string }> = {
  PROPOSED: { fr: 'Proposée', ar: 'مقترَح' },
  APPROVED: { fr: 'Approuvée', ar: 'معتمد' },
  IN_PROGRESS: { fr: 'En cours', ar: 'قيد التنفيذ' },
  DEPLOYED: { fr: 'Déployée', ar: 'منفّذ' },
};

const PRIORITY_TEXT: Record<DecisionRecommendation['priority'], { fr: string; ar: string; color: string }> = {
  P1_CRITIQUE: { fr: 'P1 · Critique', ar: 'P1 · حرج', color: 'text-red-700' },
  P2_RENFORCEMENT: { fr: 'P2 · Renforcement', ar: 'P2 · تعزيز', color: 'text-amber-700' },
  P3_MAINTIEN: { fr: 'P3 · Maintien', ar: 'P3 · استبقاء', color: 'text-emerald-700' },
};

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function deriveLocalRecommendations(
  run: SimulationRunOutput,
  measures: ContinuityMeasure[],
  ar: boolean,
): DecisionRecommendation[] {
  const recs: DecisionRecommendation[] = [];
  const used = new Set<string>();

  for (const flag of run.criticalFlags) {
    const exact = measures.find(
      (m) => m.sectorCode === flag.sectorCode && m.wilayaCode === flag.wilayaCode && !used.has(m.id),
    );
    const match = exact ?? measures.find((m) => m.sectorCode === flag.sectorCode && !used.has(m.id));
    if (match) used.add(match.id);

    recs.push({
      id: `rec-${flag.serviceCode}`,
      priority: 'P1_CRITIQUE',
      sectorCode: flag.sectorCode,
      wilayaCode: flag.wilayaCode,
      targetServiceCode: flag.serviceCode,
      targetServiceName: flag.serviceName,
      observation: ar
        ? `أدنى أداء ${(flag.minPerformance * 100).toFixed(0)}% (العتبة الحيوية ${(flag.vitalThreshold * 100).toFixed(0)}%) لمدة ${flag.timeBelowVitalMin} د — اليقين ${flag.impactCertainty}.`
        : `Performance minimale ${(flag.minPerformance * 100).toFixed(0)}% (seuil vital ${(flag.vitalThreshold * 100).toFixed(0)}%) pendant ${flag.timeBelowVitalMin} min — certitude ${flag.impactCertainty}.`,
      action: match
        ? ar
          ? `إعطاء الأولوية للإجراء ${match.code} («${match.title}») لإضافة +${match.autonomyGainHours} ساعة استقلالية وتقليص البقاء تحت العتبة الحيوية.`
          : `Prioriser ${match.code} (« ${match.title} ») pour ajouter +${match.autonomyGainHours} h d’autonomie et limiter le passage sous seuil vital.`
        : ar
          ? `تعزيز الاستقلالية المحلية أو الازدواجية للخدمة ${flag.serviceCode} بالتنسيق مع المتعامل القطاعي.`
          : `Renforcer l’autonomie locale ou la redondance sur ${flag.serviceCode} avec l’opérateur sectoriel.`,
      linkedMeasure: match
        ? {
            code: match.code,
            title: match.title,
            status: match.status,
            autonomyGainHours: match.autonomyGainHours,
            estimatedCostMDzd: match.estimatedCostMDzd,
          }
        : null,
      assumptions: ar
        ? `فرضية اصطناعية · الإصدار ${run.dataVersionTag} · المعرّف ${run.paramsHash.slice(0, 12)}.`
        : `Hypothèse synthétique · version ${run.dataVersionTag} · hash ${run.paramsHash.slice(0, 12)}.`,
    });
  }

  const sortedDims = (Object.entries(run.dimensions) as Array<[keyof ResilienceDimensions, number]>).sort(
    (a, b) => a[1] - b[1],
  );
  const [weakKey, weakVal] = sortedDims[0];
  if (weakVal < 0.72) {
    const meta = DIM_META.find((d) => d.key === weakKey);
    const label = meta ? (ar ? meta.labelAr : meta.labelFr) : weakKey;
    const desc = meta ? (ar ? meta.descAr : meta.descFr.toLowerCase()) : '';
    recs.push({
      id: `rec-dim-${weakKey}`,
      priority: 'P2_RENFORCEMENT',
      sectorCode: 'MULTI',
      wilayaCode: 'ALL',
      targetServiceCode: weakKey.toUpperCase(),
      targetServiceName: ar ? `بُعد ${label}` : `Dimension ${label}`,
      observation: ar
        ? `أدنى درجة معيارية: ${(weakVal * 100).toFixed(0)}% (الهدف ≥ 72%).`
        : `Score normalisé le plus faible : ${(weakVal * 100).toFixed(0)}% (cible ≥ 72%).`,
      action: ar
        ? `استهداف إجراءات هيكلية لتعزيز «${label}» (${desc}).`
        : `Cibler des mesures structurelles sur « ${label} » (${desc}).`,
      linkedMeasure: null,
      assumptions: ar
        ? `تحليل حتمي للأبعاد الثمانية · الحساسية ±${Math.round(run.sensitivityRange * 100)} نقطة.`
        : `Analyse déterministe des 8 dimensions · sensibilité ±${Math.round(run.sensitivityRange * 100)} pts.`,
    });
  }

  if (recs.length === 0) {
    recs.push({
      id: 'rec-maintain',
      priority: 'P3_MAINTIEN',
      sectorCode: 'MULTI',
      wilayaCode: 'ALL',
      targetServiceCode: 'TERRITOIRE',
      targetServiceName: ar ? 'الممر التجريبي' : 'Corridor pilote',
      observation: ar
        ? 'لم يُسجَّل أي تجاوز للعتبة الحيوية ضمن النافذة الزمنية للمحاكاة.'
        : 'Aucun franchissement de seuil vital détecté sur la fenêtre simulée.',
      action: ar
        ? 'الحفاظ على اختبارات الأنظمة الاحتياطية الدورية وتوثيق الفرضيات الميدانية عند المعايرة.'
        : 'Maintenir les essais périodiques de secours et documenter les hypothèses terrain lors de la calibration.',
      linkedMeasure: null,
      assumptions: ar
        ? `بيانات اصطناعية · الإصدار ${run.dataVersionTag} · المعرّف ${run.paramsHash.slice(0, 12)}.`
        : `Données synthétiques · version ${run.dataVersionTag} · hash ${run.paramsHash.slice(0, 12)}.`,
    });
  }

  return recs;
}

export function ResilienceView({
  result,
  defaultWeights,
  actor,
  history,
  continuityMeasures,
  infrastructures,
  services,
  dependencies,
  onRefreshAudit,
}: {
  result: SimulationApiResponse | null;
  defaultWeights: ResilienceWeights;
  actor: ActorContext;
  history: SimulationRunOutput[];
  continuityMeasures: ContinuityMeasure[];
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  dependencies: ServiceDependency[];
  onRefreshAudit: () => void;
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const [weights, setWeights] = useState<ResilienceWeights>(defaultWeights);
  const [exporting, setExporting] = useState<'md' | 'json' | null>(null);
  const [exportFeedback, setExportFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [compareAId, setCompareAId] = useState<string>('');
  const [compareBId, setCompareBId] = useState<string>('');

  useEffect(() => {
    setExportFeedback(null);
  }, [actor.role, actor.wilayaScope, result?.baseline.runId]);

  useEffect(() => {
    if (history.length === 0) return;
    if (!compareAId || !history.some((h) => h.runId === compareAId)) {
      setCompareAId(history[0].runId);
    }
    if (history.length >= 2 && (!compareBId || !history.some((h) => h.runId === compareBId))) {
      setCompareBId(history[1].runId);
    }
  }, [history, compareAId, compareBId]);

  const calcComposite = (dims: ResilienceDimensions, w: ResilienceWeights) => {
    const keys = Object.keys(w) as Array<keyof ResilienceWeights>;
    const sumW = keys.reduce((a, k) => a + w[k], 0);
    if (sumW <= 0) return 0;
    return keys.reduce((a, k) => a + dims[k] * w[k], 0) / sumW;
  };

  const liveMetrics = useMemo(() => {
    if (!result) return null;
    const baseScore = calcComposite(result.baseline.dimensions, weights);
    const reinfScore = result.reinforced ? calcComposite(result.reinforced.dimensions, weights) : null;
    const keys = Object.keys(weights) as Array<keyof ResilienceWeights>;
    let maxDelta = 0;
    for (const k of keys) {
      const dUp = Math.abs(calcComposite(result.baseline.dimensions, { ...weights, [k]: weights[k] * 1.2 }) - baseScore);
      const dDn = Math.abs(calcComposite(result.baseline.dimensions, { ...weights, [k]: weights[k] * 0.8 }) - baseScore);
      maxDelta = Math.max(maxDelta, dUp, dDn);
    }
    return { baseScore, reinfScore, sensitivity: maxDelta };
  }, [result, weights]);

  const recommendations = useMemo(() => {
    if (!result) return [];
    return deriveLocalRecommendations(result.baseline, continuityMeasures, ar);
  }, [result, continuityMeasures, ar]);

  const runA = history.find((h) => h.runId === compareAId) ?? null;
  const runB = history.find((h) => h.runId === compareBId) ?? null;

  const handleExport = async (format: 'md' | 'json') => {
    if (!result) return;
    setExporting(format);
    setExportFeedback(null);
    try {
      if (format === 'md') {
        const { markdown, filename } = await fetchDecisionReportMarkdown(actor, result.baseline.runId);
        triggerDownload(markdown, filename, 'text/markdown;charset=utf-8');
        setExportFeedback({
          kind: 'ok',
          text: ar ? `تم تصدير التقرير الموسوم (${filename}).` : `Rapport filigrané exporté (${filename}).`,
        });
      } else {
        const report = await fetchDecisionReportJson(actor, result.baseline.runId);
        const safeId = result.baseline.runId.replace(/[^a-zA-Z0-9_-]/g, '') || 'decision';
        const filename = `sigaric-rapport-${safeId}.json`;
        triggerDownload(JSON.stringify(report, null, 2), filename, 'application/json;charset=utf-8');
        setExportFeedback({
          kind: 'ok',
          text: ar ? `تم تصدير تقرير JSON الموسوم (${filename}).` : `Rapport JSON filigrané exporté (${filename}).`,
        });
      }
      onRefreshAudit();
    } catch (err) {
      setExportFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : ar ? 'تم رفض التصدير بموجب سياسة الوصول.' : 'Export refusé par la politique d’accès.',
      });
      onRefreshAudit();
    } finally {
      setExporting(null);
    }
  };

  if (!result || !liveMetrics) {
    return (
      <div className="p-6 max-w-[1380px] mx-auto space-y-6">
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          {ar
            ? 'شغّل محاكاة لحساب الأبعاد الثمانية ومنحنى الصمود الزمني.'
            : 'Exécutez une simulation pour calculer les 8 dimensions et la courbe de résilience temporelle.'}
        </div>
        <ResilienceDecisionSuite
          infrastructures={infrastructures}
          services={services}
          dependencies={dependencies}
          run={null}
          isArabic={ar}
        />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'تقييم الصمود ودعم اتخاذ القرار (M8–M10)' : 'Évaluation de la résilience & aide à la décision (M8–M10)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar
              ? `السيناريو النشط : ${result.baseline.scenarioName} · الإصدار المثبّت ${result.baseline.dataVersionTag} · أوزان قابلة للتعديل مع حساسية ±20%.`
              : `Scénario actif : ${result.baseline.scenarioName} · Version figée ${result.baseline.dataVersionTag} · Pondérations modifiables avec sensibilité ±20%.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => handleExport('md')}
            disabled={exporting !== null}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting === 'md'
              ? ar ? 'جاري التصدير…' : 'Export…'
              : ar ? 'تصدير التقرير .md' : 'Exporter rapport .md'}
          </button>
          <button
            onClick={() => handleExport('json')}
            disabled={exporting !== null}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 disabled:opacity-50 whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5" />
            {exporting === 'json'
              ? ar ? 'جاري التصدير…' : 'Export…'
              : ar ? 'تصدير JSON' : 'Exporter JSON'}
          </button>
          <button
            onClick={() => setWeights(defaultWeights)}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {ar ? 'إعادة ضبط الأوزان' : 'Réinitialiser poids'}
          </button>
        </div>
      </div>

      {exportFeedback && (
        <div
          className={`rounded-lg px-4 py-2.5 flex items-center gap-2.5 text-xs border ${
            exportFeedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {exportFeedback.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{exportFeedback.text}</span>
        </div>
      )}

      {/* Explicit non-masking rule banner */}
      {result.baseline.hasCriticalFailure && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-center gap-3 text-xs text-red-900">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {ar ? (
              <>
                <strong>قاعدة عدم الحجب نشطة :</strong> المؤشر المركّب ({Math.round(liveMetrics.baseScore * 100)} / 100) لا يُعوّض الـ {result.baseline.criticalFlags.length} إخفاقًا حرجًا المرصود على الخدمات الحيوية.
              </>
            ) : (
              <>
                <strong>Règle de non-masquage active :</strong> l’indice composite ({Math.round(liveMetrics.baseScore * 100)} / 100) ne compense pas les {result.baseline.criticalFlags.length} défaillance(s) critique(s) détectée(s) sur des services vitaux.
              </>
            )}
          </span>
        </div>
      )}

      {/* Radar + Bruneau Q(t) curve */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {ar ? 'مخطط الرادار ذو 8 أبعاد' : 'Profil radar à 8 dimensions'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {ar
                ? 'مقارنة معيارية [0–1] بين السيناريو المرجعي والمعزّز.'
                : 'Comparaison normalisée [0–1] entre référence et scénario renforcé.'}
            </p>
          </div>
          <div className="mt-4">
            <ResilienceRadarChart
              baseline={result.baseline.dimensions}
              reinforced={result.reinforced?.dimensions}
            />
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {ar ? 'الأداء الزمني Q(t) — مثلث الصمود' : 'Performance temporelle Q(t) — Triangle de résilience'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {ar
                  ? `قبل وأثناء وبعد الاضطراب على مدى ${result.baseline.horizonHours} ساعة.`
                  : `Avant, pendant et après perturbation sur ${result.baseline.horizonHours} h.`}
              </p>
            </div>
            <div className="text-end">
              <div className="text-xs text-slate-500">
                {ar ? 'المؤشر المركّب المرجّح' : 'Indice composite pondéré'}
              </div>
              <div className="text-2xl font-semibold font-mono-tab text-[#1E40AF]">
                {Math.round(liveMetrics.baseScore * 100)} <span className="text-xs font-normal text-slate-500">/ 100 (±{Math.round(liveMetrics.sensitivity * 100)})</span>
              </div>
              {liveMetrics.reinfScore !== null && (
                <div className="text-xs font-mono-tab text-emerald-700">
                  {ar
                    ? `المعزّز : ${Math.round(liveMetrics.reinfScore * 100)} / 100 (+${Math.round((liveMetrics.reinfScore - liveMetrics.baseScore) * 100)} نقطة)`
                    : `Renforcé : ${Math.round(liveMetrics.reinfScore * 100)} / 100 (+${Math.round((liveMetrics.reinfScore - liveMetrics.baseScore) * 100)} pts)`}
                </div>
              )}
            </div>
          </div>

          <PerformanceCurveChart
            baseline={result.baseline.timeProfile}
            reinforced={result.reinforced?.timeProfile}
            vitalThreshold={0.65}
          />
        </div>
      </div>

      {/* Adjustable weights + comparison table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-900 mb-4">
          {ar ? 'الأوزان القابلة للتعديل والمقارنة' : 'Pondérations paramétrables & comparaison'}
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
          {DIM_META.map((dim) => {
            const bVal = result.baseline.dimensions[dim.key];
            const rVal = result.reinforced?.dimensions[dim.key];
            const label = ar ? dim.labelAr : dim.labelFr;
            const desc = ar ? dim.descAr : dim.descFr;
            return (
              <div key={dim.key} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <div>
                    <span className="font-medium text-slate-900">{label}</span>
                    <span className="text-slate-500 ms-2">{desc}</span>
                  </div>
                  <span className="font-mono-tab text-slate-800 whitespace-nowrap">
                    {(bVal * 100).toFixed(0)}%
                    {rVal !== undefined && (
                      <span className="text-emerald-700"> → {(rVal * 100).toFixed(0)}%</span>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={0.4}
                    step={0.02}
                    aria-label={ar ? `وزن ${label}` : `Poids ${label}`}
                    value={weights[dim.key]}
                    onChange={(e) => setWeights((prev) => ({ ...prev, [dim.key]: Number(e.target.value) }))}
                    className="flex-1 accent-[#1E40AF]"
                  />
                  <span className="font-mono-tab text-[11px] text-slate-600 w-12 text-end">
                    p={weights[dim.key].toFixed(2)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* M9: Explainable deterministic recommendations */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {ar ? 'توصيات حتمية قابلة للتفسير (M9)' : 'Recommandations déterministes explicables (M9)'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {ar
                ? 'قواعد شفافة تربط كل تجاوز للعتبة الحيوية بإجراءات استمرارية الخدمة في الممر التجريبي.'
                : 'Règles transparentes reliant chaque franchissement de seuil vital aux mesures de continuité du corridor pilote.'}
            </p>
          </div>
          <span className="text-[11px] font-mono-tab text-slate-500 whitespace-nowrap">
            {ar
              ? `${recommendations.length} توصية · اصطناعية`
              : `${recommendations.length} recommandation(s) · SYNTHÉTIQUE`}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                <th className="py-2.5 px-4 text-start whitespace-nowrap">{ar ? 'الأولوية' : 'Priorité'}</th>
                <th className="py-2.5 px-4 text-start">{ar ? 'الهدف' : 'Cible'}</th>
                <th className="py-2.5 px-4 text-start">{ar ? 'الملاحظة' : 'Observation'}</th>
                <th className="py-2.5 px-4 text-start">{ar ? 'الإجراء والتدبير المرتبط' : 'Action & mesure liée'}</th>
                <th className="py-2.5 px-4 text-start">{ar ? 'الفرضيات' : 'Hypothèses'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recommendations.map((rec) => {
                const prio = PRIORITY_TEXT[rec.priority];
                return (
                  <tr key={rec.id} className="align-top hover:bg-slate-50/60">
                    <td className={`py-3 px-4 font-semibold whitespace-nowrap ${prio.color}`}>
                      {ar ? prio.ar : prio.fr}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{rec.targetServiceName}</div>
                      <div className="text-[11px] font-mono-tab text-slate-500">
                        {rec.targetServiceCode} · {rec.sectorCode} · W{rec.wilayaCode}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 max-w-[260px]">{rec.observation}</td>
                    <td className="py-3 px-4 text-slate-800 max-w-[340px]">
                      <div>{rec.action}</div>
                      {rec.linkedMeasure && (
                        <div className="mt-1 text-[11px] font-mono-tab text-[#1E40AF]">
                          {rec.linkedMeasure.code} · {ar ? STATUS_LABEL[rec.linkedMeasure.status].ar : STATUS_LABEL[rec.linkedMeasure.status].fr} · +{rec.linkedMeasure.autonomyGainHours} {ar ? 'س' : 'h'} · ~{rec.linkedMeasure.estimatedCostMDzd} MDZD
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[11px] text-slate-500 max-w-[220px]">{rec.assumptions}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* M10: History & multi-scenario comparison */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {ar ? 'السجل ومقارنة السيناريوهات المتعددة (M10)' : 'Historique & comparaison multi-scénarios (M10)'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {ar
                ? 'اختر عمليتي محاكاة مؤرشفتين لقياس الفارق في الصمود والآثار الإقليمية.'
                : 'Sélectionnez deux exécutions archivées pour mesurer l’écart de résilience et de conséquences territoriales.'}
            </p>
          </div>
          <span className="text-[11px] font-mono-tab text-slate-500 whitespace-nowrap">
            {ar ? `${history.length} عملية مسجّلة` : `${history.length} exécution(s) enregistrée(s)`}
          </span>
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            {ar ? 'لا يوجد سجل متاح لهذه الجلسة.' : 'Aucun historique disponible pour cette session.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                    <th className="py-2.5 px-4 text-start whitespace-nowrap">{ar ? 'سيناريو A' : 'Scénario A'}</th>
                    <th className="py-2.5 px-4 text-start whitespace-nowrap">{ar ? 'سيناريو B' : 'Scénario B'}</th>
                    <th className="py-2.5 px-4 text-start">{ar ? 'السيناريو' : 'Scénario'}</th>
                    <th className="py-2.5 px-4 text-start whitespace-nowrap">{ar ? 'تاريخ التشغيل' : 'Exécuté le'}</th>
                    <th className="py-2.5 px-4 text-start whitespace-nowrap">{ar ? 'البصمة' : 'Hash'}</th>
                    <th className="py-2.5 px-4 text-end whitespace-nowrap">{ar ? 'المؤشر' : 'Indice'}</th>
                    <th className="py-2.5 px-4 text-end whitespace-nowrap">{ar ? 'التنبيهات' : 'Alertes'}</th>
                    <th className="py-2.5 px-4 text-end whitespace-nowrap">{ar ? 'السكان المتضررون' : 'Pop. affectée'}</th>
                    <th className="py-2.5 px-4 text-end whitespace-nowrap">{ar ? 'التعافي' : 'Récup.'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((run) => (
                    <tr key={run.runId} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-4">
                        <input
                          type="radio"
                          name="compareA"
                          aria-label={ar ? `اختيار ${run.scenarioName} كسيناريو A` : `Choisir ${run.scenarioName} comme Scénario A`}
                          checked={compareAId === run.runId}
                          onChange={() => setCompareAId(run.runId)}
                          className="accent-[#1E40AF]"
                        />
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="radio"
                          name="compareB"
                          aria-label={ar ? `اختيار ${run.scenarioName} كسيناريو B` : `Choisir ${run.scenarioName} comme Scénario B`}
                          checked={compareBId === run.runId}
                          onChange={() => setCompareBId(run.runId)}
                          className="accent-emerald-700"
                        />
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{run.scenarioName}</td>
                      <td className="py-2.5 px-4 font-mono-tab text-[11px] text-slate-500 whitespace-nowrap">
                        {run.executedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tab text-[11px] text-slate-500 whitespace-nowrap">
                        {run.paramsHash.slice(0, 8)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tab text-slate-900 whitespace-nowrap">
                        {Math.round(run.compositeScore * 100)} / 100
                      </td>
                      <td
                        className={`py-2.5 px-4 text-end font-mono-tab whitespace-nowrap ${
                          run.summary.servicesCriticalBreach > 0 ? 'text-red-700 font-semibold' : 'text-emerald-700'
                        }`}
                      >
                        {run.summary.servicesCriticalBreach}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tab text-slate-700 whitespace-nowrap">
                        {run.summary.affectedPopulationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR')}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tab text-slate-700 whitespace-nowrap">
                        {run.summary.estimatedRecoveryHours} {ar ? 'س' : 'h'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {runA && runB ? (
              <div className="p-5 space-y-4 bg-slate-50/40">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">
                    {ar ? 'مقارنة مباشرة :' : 'Comparaison directe :'}{' '}
                    <span className="text-[#1E40AF]">A · {runA.scenarioName}</span> vs{' '}
                    <span className="text-emerald-700">B · {runB.scenarioName}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {ar ? 'الفارق المحسوب = B − A' : 'Écart calculé = B − A'}
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  {[
                    {
                      label: ar ? 'المؤشر المركّب' : 'Indice composite',
                      a: `${Math.round(runA.compositeScore * 100)}`,
                      b: `${Math.round(runB.compositeScore * 100)}`,
                      delta: Math.round((runB.compositeScore - runA.compositeScore) * 100),
                      unit: ar ? ' ن' : ' pts',
                      goodWhenPositive: true,
                    },
                    {
                      label: ar ? 'التنبيهات الحرجة' : 'Alertes critiques',
                      a: `${runA.summary.servicesCriticalBreach}`,
                      b: `${runB.summary.servicesCriticalBreach}`,
                      delta: runB.summary.servicesCriticalBreach - runA.summary.servicesCriticalBreach,
                      unit: '',
                      goodWhenPositive: false,
                    },
                    {
                      label: ar ? 'السكان المتضررون' : 'Pop. affectée',
                      a: runA.summary.affectedPopulationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR'),
                      b: runB.summary.affectedPopulationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR'),
                      delta: runB.summary.affectedPopulationEst - runA.summary.affectedPopulationEst,
                      unit: '',
                      goodWhenPositive: false,
                    },
                    {
                      label: ar ? 'التعافي' : 'Récupération',
                      a: `${runA.summary.estimatedRecoveryHours} ${ar ? 'س' : 'h'}`,
                      b: `${runB.summary.estimatedRecoveryHours} ${ar ? 'س' : 'h'}`,
                      delta: Number((runB.summary.estimatedRecoveryHours - runA.summary.estimatedRecoveryHours).toFixed(1)),
                      unit: ar ? ' س' : ' h',
                      goodWhenPositive: false,
                    },
                    {
                      label: ar ? 'عمق التعاقب' : 'Prof. cascade',
                      a: `${runA.summary.maxCascadeDepth}`,
                      b: `${runB.summary.maxCascadeDepth}`,
                      delta: runB.summary.maxCascadeDepth - runA.summary.maxCascadeDepth,
                      unit: '',
                      goodWhenPositive: false,
                    },
                  ].map((item) => {
                    const deltaColor =
                      item.delta === 0
                        ? 'text-slate-500'
                        : (item.delta > 0) === item.goodWhenPositive
                          ? 'text-emerald-700'
                          : 'text-red-700';
                    const sign = item.delta > 0 ? '+' : '';
                    return (
                      <div key={item.label} className="bg-white border border-slate-200 rounded-md p-3">
                        <div className="text-[11px] text-slate-500">{item.label}</div>
                        <div className="mt-1 flex items-baseline justify-between gap-2 font-mono-tab text-xs">
                          <span className="text-slate-700">
                            {item.a} → {item.b}
                          </span>
                          <span className={`font-semibold ${deltaColor}`}>
                            {sign}
                            {typeof item.delta === 'number' && Math.abs(item.delta) >= 1000
                              ? item.delta.toLocaleString(ar ? 'ar-DZ' : 'fr-FR')
                              : item.delta}
                            {item.unit}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                  {DIM_META.map((dim) => {
                    const aVal = Math.round(runA.dimensions[dim.key] * 100);
                    const bVal = Math.round(runB.dimensions[dim.key] * 100);
                    const diff = bVal - aVal;
                    return (
                      <div key={dim.key} className="bg-white border border-slate-200 rounded-md px-3 py-2 text-xs">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-slate-700 truncate">{ar ? dim.labelAr : dim.labelFr}</span>
                          <span
                            className={`font-mono-tab font-semibold whitespace-nowrap ${
                              diff === 0 ? 'text-slate-500' : diff > 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {diff > 0 ? '+' : ''}
                            {diff}%
                          </span>
                        </div>
                        <div className="mt-1.5 space-y-1">
                          <div className="h-1.5 bg-slate-100 rounded overflow-hidden">
                            <div className="h-full bg-[#1E40AF]" style={{ width: `${aVal}%` }} />
                          </div>
                          <div className="h-1.5 bg-slate-100 rounded overflow-hidden">
                            <div className="h-full bg-emerald-600" style={{ width: `${bVal}%` }} />
                          </div>
                        </div>
                        <div className="mt-1 flex justify-between font-mono-tab text-[10px] text-slate-500">
                          <span>A: {aVal}%</span>
                          <span>B: {bVal}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="px-5 py-4 text-xs text-slate-500 bg-slate-50/40">
                {ar ? (
                  <>
                    شغّل سيناريو ثانٍ في تبويب <strong>المحاكاة</strong> لتفعيل المقارنة المباشرة A مقابل B.
                  </>
                ) : (
                  <>
                    Exécutez un second scénario dans l’onglet <strong>Simulation</strong> pour activer la comparaison directe A vs B.
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ResilienceIC advanced decision-support suite */}
      <ResilienceDecisionSuite
        infrastructures={infrastructures}
        services={services}
        dependencies={dependencies}
        run={result.baseline}
        isArabic={ar}
      />
    </div>
  );
}
