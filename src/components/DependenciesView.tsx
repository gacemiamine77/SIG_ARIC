import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Plus, RefreshCw, Upload, X } from 'lucide-react';
import {
  exportDependencies,
  fetchSampleGeoJson,
  importDependenciesBatch,
  type ActorContext,
  type DependenciesPayload,
} from '../api';
import { useUi } from '../i18n/UiContext';
import type { ImportDependencyBatchResponse, ServiceDependency, ServiceRecord, Wilaya } from '../shared/types';
import { CouplingMatrixHeatmap } from './Charts';
import { MultilayerGraph } from './MultilayerGraph';

const NATURE_LABELS: Record<ServiceDependency['nature'], { fr: string; ar: string }> = {
  PHYSICAL: { fr: 'Physique', ar: 'فيزيائي' },
  DIGITAL_CYBER: { fr: 'Numérique / Cyber', ar: 'رقمي / سيبراني' },
  GEOGRAPHIC: { fr: 'Géographique', ar: 'جغرافي' },
  FUNCTIONAL_ORG: { fr: 'Fonctionnelle / Org.', ar: 'وظيفي / تنظيمي' },
};

export function DependenciesView({
  actor,
  data,
  services,
  wilayas,
  onAddDependency,
  onValidateDependency,
  onRefreshData,
}: {
  actor: ActorContext;
  data: DependenciesPayload;
  services: ServiceRecord[];
  wilayas: Wilaya[];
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
  onRefreshData: () => Promise<void>;
}) {
  const { lang, wilayaName } = useUi();
  const ar = lang === 'ar';
  const [upstreamWilaya, setUpstreamWilaya] = useState<string>('ALL');
  const [downstreamWilaya, setDownstreamWilaya] = useState<string>('ALL');
  const [upstreamId, setUpstreamId] = useState(services[0]?.id ?? '');
  const [downstreamId, setDownstreamId] = useState(services[3]?.id ?? services[1]?.id ?? '');
  const [nature, setNature] = useState<ServiceDependency['nature']>('PHYSICAL');
  const [intensity, setIntensity] = useState(0.75);
  const [threshold, setThreshold] = useState(0.55);
  const [autonomyHours, setAutonomyHours] = useState(6);
  const [rationale, setRationale] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importContent, setImportContent] = useState('');
  const [importMarkReal, setImportMarkReal] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importResult, setImportResult] = useState<ImportDependencyBatchResponse | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [exportingDeps, setExportingDeps] = useState<'geojson' | 'json' | null>(null);

  const downloadBlob = (content: string, filename: string, mime = 'application/geo+json;charset=utf-8') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportDeps = async (format: 'geojson' | 'json') => {
    setExportingDeps(format);
    setFeedback(null);
    try {
      const payload = await exportDependencies(actor, format);
      const dateTag = new Date().toISOString().slice(0, 10);
      const mime = format === 'geojson' ? 'application/geo+json;charset=utf-8' : 'application/json;charset=utf-8';
      const ext = format === 'geojson' ? 'geojson' : 'json';
      downloadBlob(JSON.stringify(payload, null, 2), `sigaric-dependances-${dateTag}.${ext}`, mime);
      setFeedback({
        type: 'ok',
        msg: ar
          ? `تم تصدير الترابطات بصيغة ${format.toUpperCase()} بنجاح.`
          : `Export ${format.toUpperCase()} des dépendances téléchargé.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : ar ? 'تم رفض التصدير.' : 'Export refusé.',
      });
    } finally {
      setExportingDeps(null);
    }
  };

  const handleDepFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportResult(null);
    const text = await file.text();
    setImportFileName(file.name);
    setImportContent(text);
    setImportBusy(true);
    try {
      const preview = await importDependenciesBatch(actor, {
        content: text,
        dryRun: true,
        markAsReal: importMarkReal,
      });
      setImportResult(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : ar ? 'خطأ في التحقق من الملف.' : 'Erreur lors de la pré-validation.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleDepDryRun = async () => {
    if (!importContent.trim()) return;
    setImportBusy(true);
    setImportError(null);
    try {
      const preview = await importDependenciesBatch(actor, {
        content: importContent,
        dryRun: true,
        markAsReal: importMarkReal,
      });
      setImportResult(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : ar ? 'خطأ في التحقق من الملف.' : 'Erreur lors de la pré-validation.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleDepCommit = async () => {
    if (!importContent.trim()) return;
    setImportBusy(true);
    setImportError(null);
    try {
      const committed = await importDependenciesBatch(actor, {
        content: importContent,
        dryRun: false,
        markAsReal: importMarkReal,
      });
      setImportResult(committed);
      await onRefreshData();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : ar ? 'خطأ أثناء الاستيراد.' : 'Erreur lors de l’import.');
    } finally {
      setImportBusy(false);
    }
  };

  const serviceMap = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);

  const wilayaOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of services) {
      counts.set(s.wilayaCode, (counts.get(s.wilayaCode) ?? 0) + 1);
    }
    const nameMap = new Map<string, string>(wilayas.map((w) => [w.code, w.nameFr]));
    const codes = Array.from(new Set([...wilayas.map((w) => w.code), ...counts.keys()])).sort();
    return codes.map((code) => ({
      code,
      label: `${code} — ${wilayaName(code, nameMap.get(code) ?? code)}`,
      count: counts.get(code) ?? 0,
    }));
  }, [services, wilayas, wilayaName]);

  const upstreamServices = useMemo(
    () => (upstreamWilaya === 'ALL' ? services : services.filter((s) => s.wilayaCode === upstreamWilaya)),
    [services, upstreamWilaya],
  );

  const downstreamServices = useMemo(
    () => (downstreamWilaya === 'ALL' ? services : services.filter((s) => s.wilayaCode === downstreamWilaya)),
    [services, downstreamWilaya],
  );

  useEffect(() => {
    if (upstreamServices.length === 0) {
      if (upstreamId !== '') setUpstreamId('');
      return;
    }
    if (!upstreamServices.some((s) => s.id === upstreamId)) {
      setUpstreamId(upstreamServices[0].id);
    }
  }, [upstreamServices, upstreamId]);

  useEffect(() => {
    if (downstreamServices.length === 0) {
      if (downstreamId !== '') setDownstreamId('');
      return;
    }
    if (!downstreamServices.some((s) => s.id === downstreamId)) {
      const alternate = downstreamServices.find((s) => s.id !== upstreamId) ?? downstreamServices[0];
      setDownstreamId(alternate.id);
    }
  }, [downstreamServices, downstreamId, upstreamId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upstreamId || !downstreamId) {
      setFeedback({
        type: 'err',
        msg: ar ? 'يرجى اختيار خدمتي المنبع والمصب.' : 'Veuillez sélectionner un service amont et un service aval.',
      });
      return;
    }
    if (upstreamId === downstreamId) {
      setFeedback({
        type: 'err',
        msg: ar ? 'لا يمكن ربط خدمة بنفسها.' : 'Un service ne peut pas dépendre de lui-même.',
      });
      return;
    }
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
        <div className="flex flex-wrap items-center gap-2">
          {data.cycleServiceIds.length > 0 && (
            <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>
                {ar ? 'تم اكتشاف حلقة :' : 'Boucle détectée :'}{' '}
                {data.cycleServiceIds.map((id) => serviceMap.get(id)?.code ?? id).join(' ↔ ')}
              </span>
            </div>
          )}
          <button
            type="button"
            disabled={exportingDeps !== null}
            onClick={() => handleExportDeps('geojson')}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 font-medium disabled:opacity-60 whitespace-nowrap"
            title={ar ? 'تصدير الترابطات بصيغة GeoJSON' : 'Exporter les dépendances en GeoJSON (LineString)'}
          >
            <Download className="w-3.5 h-3.5 text-[#1E40AF]" />
            {ar ? 'تصدير GeoJSON' : 'GeoJSON'}
          </button>
          <button
            type="button"
            disabled={exportingDeps !== null}
            onClick={() => handleExportDeps('json')}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 font-medium disabled:opacity-60 whitespace-nowrap"
            title={ar ? 'تصدير الترابطات بصيغة JSON' : 'Exporter les dépendances en JSON'}
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            {ar ? 'تصدير JSON' : 'JSON'}
          </button>
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 font-medium whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#1E40AF]" />
            {ar ? 'استيراد GeoJSON للترابطات' : 'Importer GeoJSON (dépendances)'}
          </button>
        </div>
      </div>

      {showImport && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {ar ? 'استيراد الترابطات عبر GeoJSON (LineString + SHA-256)' : 'Import des interdépendances en GeoJSON (LineString + SHA-256)'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {ar
                  ? 'ارفع ملف GeoJSON يحتوي على علاقات (upstreamCode → downstreamCode). بعد التحقق والدمج تُسجّل مباشرة في PostgreSQL.'
                  : 'Chargez un FeatureCollection GeoJSON avec upstreamCode et downstreamCode (ou upstreamServiceCode / downstreamServiceCode). Une fois validées et intégrées, les relations sont enregistrées dans PostgreSQL.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="p-1 text-slate-400 hover:text-slate-700"
              aria-label={ar ? 'إغلاق لوحة الاستيراد' : "Fermer le panneau d'import"}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={importMarkReal}
                onChange={(e) => setImportMarkReal(e.target.checked)}
                className="accent-[#1E40AF]"
              />
              {ar ? 'تمييز كبيانات حقيقية (قيد المراجعة)' : 'Marquer comme données réelles (en revue)'}
            </label>
            <button
              type="button"
              onClick={async () => {
                setImportError(null);
                try {
                  const text = await fetchSampleGeoJson('interdependances');
                  downloadBlob(text, 'sigaric_interdependances_demo.geojson');
                } catch (err) {
                  setImportError(err instanceof Error ? err.message : ar ? 'تعذّر التحميل.' : 'Impossible de télécharger le fichier.');
                }
              }}
              className="flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 border border-[#1E40AF]/40 bg-blue-50 rounded hover:bg-blue-100 text-[#1E40AF] font-medium whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              {ar ? 'نموذج الترابطات (.geojson)' : 'Dépendances démo (.geojson)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs px-3.5 py-2 border border-dashed border-slate-300 bg-slate-50 rounded-md hover:bg-slate-100 cursor-pointer text-slate-700 whitespace-nowrap">
              <Upload className="w-3.5 h-3.5 text-[#1E40AF]" />
              {importFileName
                ? ar ? `الملف : ${importFileName}` : `Fichier : ${importFileName}`
                : ar ? 'اختر ملف .geojson / .json' : 'Choisir un fichier .geojson / .json'}
              <input type="file" accept=".geojson,.json" onChange={handleDepFileSelected} className="hidden" />
            </label>
            {importContent && (
              <button
                type="button"
                disabled={importBusy}
                onClick={handleDepDryRun}
                className="text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                {ar ? 'إعادة التحقق (تجريبي)' : 'Re-valider (dry-run)'}
              </button>
            )}
            {importResult && importResult.dryRun && importResult.validCount > 0 && (
              <button
                type="button"
                disabled={importBusy}
                onClick={handleDepCommit}
                className="flex items-center gap-1.5 text-xs px-3.5 py-2 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {ar
                  ? `دمج ${importResult.validCount} علاقة في PostgreSQL`
                  : `Intégrer ${importResult.validCount} dépendance(s) dans PostgreSQL`}
              </button>
            )}
          </div>

          {importError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {importError}
            </p>
          )}

          {importResult && (
            <div className="border border-slate-200 rounded-md p-3.5 space-y-3 bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className={importResult.insertedCount > 0 ? 'text-emerald-700 font-medium' : 'text-slate-800 font-medium'}>
                  {importResult.dryRun
                    ? ar
                      ? `تحقق مسبق : ${importResult.validCount} علاقة صالحة، ${importResult.rejectedCount} مرفوضة من أصل ${importResult.totalRows}.`
                      : `Pré-validation : ${importResult.validCount} relation(s) valide(s), ${importResult.rejectedCount} rejetée(s) sur ${importResult.totalRows}.`
                    : ar
                      ? `تم حفظ ${importResult.insertedCount} علاقة في PostgreSQL.`
                      : `Import enregistré dans PostgreSQL : ${importResult.insertedCount} relation(s).`}
                </span>
                <span className="text-[11px] text-slate-500 font-mono-tab">
                  SHA-256: {importResult.checksumSha256.slice(0, 12)}
                </span>
              </div>

              {importResult.errors.length > 0 && (
                <ul className="text-[11px] text-red-700 space-y-1 max-h-32 overflow-y-auto bg-red-50/70 border border-red-100 rounded p-2">
                  {importResult.errors.slice(0, 10).map((err, idx) => (
                    <li key={idx}>
                      {ar ? `سطر ${err.row}` : `Ligne ${err.row}`} : {err.reason}
                    </li>
                  ))}
                </ul>
              )}

              {importResult.preview.length > 0 && (
                <div className="overflow-x-auto max-h-48 border border-slate-200 rounded bg-white">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-start px-3 py-1.5 font-medium">{ar ? 'الأصل → الوجهة' : 'Origine → Destination'}</th>
                        <th className="text-start px-2 py-1.5 font-medium">{ar ? 'الطبيعة' : 'Nature'}</th>
                        <th className="text-end px-2 py-1.5 font-medium">{ar ? 'الشدّة' : 'Intensité'}</th>
                        <th className="text-end px-2 py-1.5 font-medium">{ar ? 'العتبة' : 'Seuil'}</th>
                        <th className="text-start px-3 py-1.5 font-medium">{ar ? 'المبرر' : 'Justification'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importResult.preview.slice(0, 12).map((p, idx) => (
                        <tr key={idx}>
                          <td className="px-3 py-1.5 font-mono-tab text-slate-900 whitespace-nowrap">
                            {p.upstreamCode} → {p.downstreamCode}
                          </td>
                          <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">{p.nature}</td>
                          <td className="px-2 py-1.5 text-end font-mono-tab">{p.intensity.toFixed(2)}</td>
                          <td className="px-2 py-1.5 text-end font-mono-tab">{Math.round(p.threshold * 100)}%</td>
                          <td className="px-3 py-1.5 text-slate-500 max-w-[260px] truncate">{p.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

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

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-md p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                {ar ? 'الخدمة المورّدة (المنبع)' : 'Service amont (fournisseur)'}
              </span>
              <span className="text-[11px] text-slate-500 font-mono-tab">
                {upstreamServices.length} {ar ? 'خدمة' : upstreamServices.length > 1 ? 'services' : 'service'}
              </span>
            </div>
            <label className="block text-[11px] text-slate-500">
              {ar ? 'تصفية حسب الولاية (المنبع)' : 'Wilaya du fournisseur'}
              <select
                aria-label={ar ? 'ولاية الخدمة المورّدة' : 'Wilaya du service amont'}
                value={upstreamWilaya}
                onChange={(e) => setUpstreamWilaya(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
              >
                <option value="ALL">
                  {ar ? `جميع الولايات (${services.length})` : `Toutes les wilayas (${services.length})`}
                </option>
                {wilayaOptions.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.label} ({w.count})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] text-slate-500">
              {ar ? 'الخدمة المورّدة' : 'Service'}
              <select
                aria-label={ar ? 'اختيار الخدمة المورّدة' : 'Sélection du service amont'}
                value={upstreamId}
                onChange={(e) => setUpstreamId(e.target.value)}
                disabled={upstreamServices.length === 0}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
              >
                {upstreamServices.length === 0 ? (
                  <option value="">
                    {ar ? 'لا توجد خدمات في هذه الولاية' : 'Aucun service dans cette wilaya'}
                  </option>
                ) : (
                  upstreamServices.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.sectorCode} · {s.infrastructureCode} — {s.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-md p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                {ar ? 'الخدمة التابعة (المصب)' : 'Service aval (dépendant)'}
              </span>
              <span className="text-[11px] text-slate-500 font-mono-tab">
                {downstreamServices.length} {ar ? 'خدمة' : downstreamServices.length > 1 ? 'services' : 'service'}
              </span>
            </div>
            <label className="block text-[11px] text-slate-500">
              {ar ? 'تصفية حسب الولاية (المصب)' : 'Wilaya du service aval'}
              <select
                aria-label={ar ? 'ولاية الخدمة التابعة' : 'Wilaya du service aval'}
                value={downstreamWilaya}
                onChange={(e) => setDownstreamWilaya(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
              >
                <option value="ALL">
                  {ar ? `جميع الولايات (${services.length})` : `Toutes les wilayas (${services.length})`}
                </option>
                {wilayaOptions.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.label} ({w.count})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] text-slate-500">
              {ar ? 'الخدمة التابعة' : 'Service'}
              <select
                aria-label={ar ? 'اختيار الخدمة التابعة' : 'Sélection du service aval'}
                value={downstreamId}
                onChange={(e) => setDownstreamId(e.target.value)}
                disabled={downstreamServices.length === 0}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
              >
                {downstreamServices.length === 0 ? (
                  <option value="">
                    {ar ? 'لا توجد خدمات في هذه الولاية' : 'Aucun service dans cette wilaya'}
                  </option>
                ) : (
                  downstreamServices.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.sectorCode} · {s.infrastructureCode} — {s.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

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
            disabled={submitting || !upstreamId || !downstreamId || upstreamId === downstreamId}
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
