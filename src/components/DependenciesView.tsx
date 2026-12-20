import { useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type { DependenciesPayload } from '../api';
import { useUi } from '../i18n/UiContext';
import type { ServiceDependency, ServiceRecord } from '../shared/types';
import { CouplingMatrixHeatmap } from './Charts';
import { MultilayerGraph } from './MultilayerGraph';

const NATURE_LABELS: Record<ServiceDependency['nature'], { fr: string; ar: string }> = {
  PHYSICAL: { fr: 'Physique', ar: 'فيزيائي' },
  DIGITAL_CYBER: { fr: 'Numérique / Cyber', ar: 'رقمي / سيبراني' },
  GEOGRAPHIC: { fr: 'Géographique', ar: 'جغرافي' },
  FUNCTIONAL_ORG: { fr: 'Fonctionnelle / Org.', ar: 'وظيفي / تنظيمي' },
};

export function DependenciesView({
  data,
  services,
  onAddDependency,
  onValidateDependency,
}: {
  data: DependenciesPayload;
  services: ServiceRecord[];
  onAddDependency: (payload: {
    upstreamServiceId: string;
    downstreamServiceId: string;
    nature: string;
    intensity: number;
    threshold: number;
    autonomyHours: number;
    rationale: string;
  }) => Promise<void>;
  onValidateDependency: (id: string, status: 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED') => Promise<void>;
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const [upstreamId, setUpstreamId] = useState(services[0]?.id ?? '');
  const [downstreamId, setDownstreamId] = useState(services[3]?.id ?? '');
  const [nature, setNature] = useState<ServiceDependency['nature']>('PHYSICAL');
  const [intensity, setIntensity] = useState(0.75);
  const [threshold, setThreshold] = useState(0.55);
  const [autonomyHours, setAutonomyHours] = useState(6);
  const [rationale, setRationale] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const serviceMap = new Map(services.map((s) => [s.id, s]));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await onAddDependency({
        upstreamServiceId: upstreamId,
        downstreamServiceId: downstreamId,
        nature,
        intensity,
        threshold,
        autonomyHours,
        rationale,
      });
      setRationale('');
      setFeedback({
        type: 'ok',
        msg: ar ? 'تمت إضافة العلاقة (الحالة: قيد التحقق).' : 'Relation ajoutée (statut : en attente de validation).',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : ar ? 'خطأ أثناء الإضافة.' : 'Erreur lors de l’ajout.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'نمذجة الترابطات والاعتمادات المتبادلة (M4)' : 'Modélisation des interdépendances (M4)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar
              ? `شبكة موجهة متعددة الطبقات على مستوى الخدمة · ${data.dependencies.length} علاقة نشطة · ${data.cycleServiceIds.length} خدمة ضمن حلقة تغذية راجعة.`
              : `Graphe orienté multicouche de niveau service · ${data.dependencies.length} relations actives · ${data.cycleServiceIds.length} service(s) impliqué(s) dans une boucle de rétroaction.`}
          </p>
        </div>
        {data.cycleServiceIds.length > 0 && (
          <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>
              {ar ? 'تم اكتشاف حلقة :' : 'Boucle détectée :'}{' '}
              {data.cycleServiceIds.map((id) => serviceMap.get(id)?.code ?? id).join(' ↔ ')}
            </span>
          </div>
        )}
      </div>

      {/* Interactive layered SVG graph */}
      <MultilayerGraph
        services={services}
        dependencies={data.dependencies}
        cycleServiceIds={data.cycleServiceIds}
      />

      {/* Coupling matrix & add form */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            {ar ? 'مصفوفة الترابط بين القطاعات (12 قطاعًا)' : 'Matrice de couplage intersectoriel (12 secteurs)'}
          </h3>
          <CouplingMatrixHeatmap matrix={data.matrix} />
        </div>

        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'إضافة علاقة ترابط' : 'Ajouter une dépendance'}
          </h3>

          <label className="text-xs text-slate-600">
            {ar ? 'الخدمة المورّدة (المنبع)' : 'Service amont (fournisseur)'}
            <select
              value={upstreamId}
              onChange={(e) => setUpstreamId(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sectorCode} · {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs text-slate-600">
            {ar ? 'الخدمة التابعة (المصب)' : 'Service aval (dépendant)'}
            <select
              value={downstreamId}
              onChange={(e) => setDownstreamId(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sectorCode} · {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs text-slate-600">
            {ar ? 'طبيعة الترابط' : 'Nature du couplage'}
            <select
              value={nature}
              onChange={(e) => setNature(e.target.value as ServiceDependency['nature'])}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
            >
              <option value="PHYSICAL">{ar ? 'فيزيائي (طاقة، مياه، غاز)' : 'Physique (énergie, eau, gaz)'}</option>
              <option value="DIGITAL_CYBER">{ar ? 'رقمي / SCADA / ألياف بصرية' : 'Numérique / SCADA / Fibre'}</option>
              <option value="GEOGRAPHIC">{ar ? 'جغرافي (تجاور مكاني)' : 'Géographique (co-localisation)'}</option>
              <option value="FUNCTIONAL_ORG">{ar ? 'وظيفي / تنظيمي' : 'Fonctionnelle / Organisationnelle'}</option>
            </select>
          </label>

          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs text-slate-600">
              {ar ? 'الشدّة' : 'Intensité'}
              <input
                type="number" min={0.05} max={1} step={0.05}
                value={intensity} onChange={(e) => setIntensity(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
              />
            </label>
            <label className="text-xs text-slate-600">
              {ar ? 'العتبة' : 'Seuil'}
              <input
                type="number" min={0.1} max={0.95} step={0.05}
                value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
              />
            </label>
            <label className="text-xs text-slate-600">
              {ar ? 'الاستقلالية (س)' : 'Autonomie (h)'}
              <input
                type="number" min={0} max={168} step={1}
                value={autonomyHours} onChange={(e) => setAutonomyHours(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
              />
            </label>
          </div>

          <label className="text-xs text-slate-600">
            {ar ? 'المبرر التقني' : 'Justification technique'}
            <input
              type="text"
              placeholder={ar ? 'مثال: تغذية احتياطية مشتركة' : 'Ex. alimentation secours partagée'}
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 flex items-center justify-center gap-1.5 bg-[#1E40AF] text-white text-xs font-medium py-2 px-4 rounded-md hover:bg-[#1E3A8A] disabled:opacity-60 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {submitting
              ? ar ? 'جاري الحفظ…' : 'Enregistrement…'
              : ar ? 'حفظ العلاقة' : 'Enregistrer la relation'}
          </button>

          {feedback && (
            <p className={`text-xs ${feedback.type === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>
              {feedback.msg}
            </p>
          )}
        </form>
      </div>

      {/* Centrality metrics */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'مؤشرات مركزية الخدمات' : 'Indicateurs de centralité des services'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الخدمة' : 'Service'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'القطاع · الولاية' : 'Secteur · Wilaya'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'وارد' : 'Entrant'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'صادر' : 'Sortant'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'التأثير المرجّح' : 'Influence pondérée'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'المركزية' : 'Centralité'}</th>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الحلقة' : 'Boucle'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.metrics.map((m) => (
                <tr key={m.serviceId} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-medium text-slate-900">{m.serviceName}</td>
                  <td className="px-3 py-2.5 text-slate-600 font-mono-tab">{m.sectorCode} · {m.wilayaCode}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-700">{m.inDegree}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-700">{m.outDegree}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-900">{m.weightedOutInfluence.toFixed(2)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-[#1E40AF]">{m.centralityIndex.toFixed(2)}</td>
                  <td className="px-4 py-2.5 text-slate-600">{m.inCycle ? (ar ? 'تغذية راجعة' : 'Rétroaction') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edge catalog */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'دليل العلاقات الموجهة' : 'Catalogue des relations orientées'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الأصل → الوجهة' : 'Origine → Destination'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الطبيعة' : 'Nature'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'الشدّة' : 'Intensité'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'العتبة' : 'Seuil'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'الاستقلالية' : 'Autonomie'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'التحقق' : 'Validation'}</th>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'المبرر' : 'Justification'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.dependencies.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 text-slate-900">
                    {serviceMap.get(d.upstreamServiceId)?.name ?? d.upstreamServiceId}
                    <span className="text-slate-400 mx-1.5">{ar ? '←' : '→'}</span>
                    {serviceMap.get(d.downstreamServiceId)?.name ?? d.downstreamServiceId}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                    {ar ? NATURE_LABELS[d.nature].ar : NATURE_LABELS[d.nature].fr}
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono-tab">{d.intensity.toFixed(2)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab">{Math.round(d.threshold * 100)}%</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab whitespace-nowrap">{d.autonomyHours} {ar ? 'س' : 'h'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <select
                      aria-label={ar ? `حالة التحقق للعلاقة ${d.id}` : `Statut de validation pour ${d.id}`}
                      value={
                        d.validationStatus === 'VALIDATED' || d.validationStatus === 'REJECTED'
                          ? d.validationStatus
                          : 'PENDING_REVIEW'
                      }
                      onChange={async (e) => {
                        setFeedback(null);
                        try {
                          await onValidateDependency(
                            d.id,
                            e.target.value as 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED',
                          );
                          setFeedback({
                            type: 'ok',
                            msg: ar ? 'تم تحديث حالة التحقق من الترابط.' : 'Statut de validation de la dépendance mis à jour.',
                          });
                        } catch (err) {
                          setFeedback({
                            type: 'err',
                            msg: err instanceof Error ? err.message : ar ? 'إجراء مرفوض.' : 'Action refusée.',
                          });
                        }
                      }}
                      className={`border border-slate-200 rounded px-2 py-1 text-[11px] bg-white ${
                        d.validationStatus === 'VALIDATED'
                          ? 'text-emerald-700 font-medium'
                          : d.validationStatus === 'REJECTED'
                            ? 'text-red-700 font-medium'
                            : 'text-amber-700'
                      }`}
                    >
                      <option value="PENDING_REVIEW">{ar ? 'قيد التحقق' : 'À vérifier'}</option>
                      <option value="VALIDATED">{ar ? 'معتمد' : 'Validé'}</option>
                      <option value="REJECTED">{ar ? 'مرفوض' : 'Rejeté'}</option>
                    </select>
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 max-w-[300px] truncate">{d.rationale}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
