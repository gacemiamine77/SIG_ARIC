import { useMemo, useState } from 'react';
import { CheckCircle2, Download, Layers, MapPin, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import {
  deleteCommuneBoundaryRef,
  deleteCommuneRef,
  importBoundariesRef,
  importCommunesRef,
  upsertCommuneBoundaryRef,
  upsertCommuneRef,
  upsertWilayaRef,
} from '../api';
import { useUi } from '../i18n/UiContext';
import type { Commune, Wilaya } from '../shared/types';

const REGIONS = [
  { code: 'DZ-CENTRE', fr: 'Centre', ar: 'الوسط' },
  { code: 'DZ-OUEST', fr: 'Ouest', ar: 'الغرب' },
  { code: 'DZ-EST', fr: 'Est', ar: 'الشرق' },
  { code: 'DZ-SUD', fr: 'Sud', ar: 'الجنوب' },
  { code: 'DZ-HAUTS-PLATEAUX', fr: 'Hauts Plateaux', ar: 'الهضاب العليا' },
];

const EPSG_OPTIONS = [
  { value: 32630, label: 'EPSG:32630 (UTM 30N — Ouest)' },
  { value: 32631, label: 'EPSG:32631 (UTM 31N — Centre)' },
  { value: 32632, label: 'EPSG:32632 (UTM 32N — Est)' },
  { value: 32629, label: 'EPSG:32629 (UTM 29N — Sud-Ouest)' },
  { value: 30791, label: 'EPSG:30791 (Nord Sahara)' },
];

const COMMUNES_TEMPLATE_CSV = [
  'code,wilayaCode,nameFr,nameAr,populationEst,lon,lat',
  '3101,31,Oran,وهران,645000,-0.633,35.697',
  '3102,31,Gdyel,قديل,39000,-0.422,35.783',
  '3103,31,Bir El Djir,بئر الجير,165000,-0.550,35.720',
  '3106,31,Arzew,أرزيو,92000,-0.317,35.850',
].join('\n');

export function ReferenceConfigPanel({
  wilayas,
  communes,
  canEdit,
  onChanged,
}: {
  wilayas: Wilaya[];
  communes: Commune[];
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const { lang, wilayaName } = useUi();
  const ar = lang === 'ar';

  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Wilaya form
  const [showWilayaForm, setShowWilayaForm] = useState(false);
  const [editingWilayaCode, setEditingWilayaCode] = useState<string | null>(null);
  const [wCode, setWCode] = useState('');
  const [wNameFr, setWNameFr] = useState('');
  const [wNameAr, setWNameAr] = useState('');
  const [wRegion, setWRegion] = useState('DZ-CENTRE');
  const [wEpsg, setWEpsg] = useState(32631);
  const [wPop, setWPop] = useState('');
  const [wArea, setWArea] = useState('');
  const [wLon, setWLon] = useState('');
  const [wLat, setWLat] = useState('');

  // Commune filter & form
  const [filterWilaya, setFilterWilaya] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [showCommuneForm, setShowCommuneForm] = useState(false);
  const [editingCommuneCode, setEditingCommuneCode] = useState<string | null>(null);
  const [cCode, setCCode] = useState('');
  const [cWilaya, setCWilaya] = useState(wilayas[0]?.code ?? '31');
  const [cNameFr, setCNameFr] = useState('');
  const [cNameAr, setCNameAr] = useState('');
  const [cPop, setCPop] = useState('');
  const [cLon, setCLon] = useState('');
  const [cLat, setCLat] = useState('');
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);

  // Bulk import communes
  const [showImport, setShowImport] = useState(false);
  const [importFormat, setImportFormat] = useState<'csv' | 'json'>('csv');
  const [importFileName, setImportFileName] = useState('');
  const [importContent, setImportContent] = useState('');
  const [importSummary, setImportSummary] = useState<{
    insertedCount: number;
    rejectedCount: number;
    totalCommunes: number;
    errors: Array<{ row: number; reason: string }>;
  } | null>(null);

  // GeoJSON administrative boundaries import
  const [boundaryLevel, setBoundaryLevel] = useState<'COMMUNE' | 'WILAYA'>('COMMUNE');
  const [boundaryFileName, setBoundaryFileName] = useState('');
  const [boundaryContent, setBoundaryContent] = useState('');
  const [boundarySummary, setBoundarySummary] = useState<{
    level: 'COMMUNE' | 'WILAYA';
    updatedCount: number;
    unmatchedCount: number;
    unmatched: string[];
    rejectedCount: number;
  } | null>(null);

  const communeCountByWilaya = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of communes) {
      map.set(c.wilayaCode, (map.get(c.wilayaCode) ?? 0) + 1);
    }
    return map;
  }, [communes]);

  const filteredCommunes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return communes.filter((c) => {
      if (filterWilaya !== 'ALL' && c.wilayaCode !== filterWilaya) return false;
      if (q) {
        return (
          c.code.toLowerCase().includes(q) ||
          c.nameFr.toLowerCase().includes(q) ||
          (c.nameAr ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [communes, filterWilaya, search]);

  const wilayaMap = useMemo(() => new Map(wilayas.map((w) => [w.code, w])), [wilayas]);

  const downloadTemplate = () => {
    const blob = new Blob([COMMUNES_TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modele_communes_sigaric.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveWilaya = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const lon = wLon.trim() ? Number(wLon) : undefined;
      const lat = wLat.trim() ? Number(wLat) : undefined;
      await upsertWilayaRef({
        code: wCode.trim().padStart(2, '0'),
        nameFr: wNameFr.trim(),
        nameAr: wNameAr.trim() || undefined,
        regionCode: wRegion,
        metricCrsEpsg: wEpsg,
        populationEst: wPop.trim() ? Number(wPop) : undefined,
        areaKm2: wArea.trim() ? Number(wArea) : undefined,
        centerLonLat:
          lon !== undefined && lat !== undefined && Number.isFinite(lon) && Number.isFinite(lat)
            ? [lon, lat]
            : undefined,
      });
      setMsg({
        type: 'ok',
        text: ar
          ? `تم حفظ الولاية ${wCode.trim().padStart(2, '0')} — ${wNameFr.trim()} في PostgreSQL.`
          : `Wilaya ${wCode.trim().padStart(2, '0')} — ${wNameFr.trim()} enregistrée dans PostgreSQL.`,
      });
      setWCode('');
      setWNameFr('');
      setWNameAr('');
      setWPop('');
      setWArea('');
      setWLon('');
      setWLat('');
      setEditingWilayaCode(null);
      setShowWilayaForm(false);
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر حفظ الولاية.' : 'Impossible d’enregistrer la wilaya.',
      });
    } finally {
      setBusy(false);
    }
  };

  const startEditWilaya = (w: Wilaya) => {
    setEditingWilayaCode(w.code);
    setWCode(w.code);
    setWNameFr(w.nameFr);
    setWNameAr(w.nameAr ?? '');
    setWRegion(w.regionCode);
    setWEpsg(w.metricCrsEpsg);
    setWPop(w.populationEst > 0 ? String(w.populationEst) : '');
    setWArea(w.areaKm2 > 0 ? String(w.areaKm2) : '');
    setWLon(String(w.centerLonLat[0]));
    setWLat(String(w.centerLonLat[1]));
    setShowWilayaForm(true);
    setMsg(null);
  };

  const startEditCommune = (c: Commune) => {
    setEditingCommuneCode(c.code);
    setCCode(c.code);
    setCWilaya(c.wilayaCode);
    setCNameFr(c.nameFr);
    setCNameAr(c.nameAr ?? '');
    setCPop(c.populationEst > 0 ? String(c.populationEst) : '');
    setCLon(String(c.centerLonLat[0]));
    setCLat(String(c.centerLonLat[1]));
    setShowCommuneForm(true);
    setMsg(null);
  };

  const handleSaveCommune = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const lon = cLon.trim() ? Number(cLon) : undefined;
      const lat = cLat.trim() ? Number(cLat) : undefined;
      await upsertCommuneRef({
        code: cCode.trim(),
        wilayaCode: cWilaya,
        nameFr: cNameFr.trim(),
        nameAr: cNameAr.trim() || undefined,
        populationEst: cPop.trim() ? Number(cPop) : undefined,
        centerLonLat:
          lon !== undefined && lat !== undefined && Number.isFinite(lon) && Number.isFinite(lat)
            ? [lon, lat]
            : undefined,
      });
      setMsg({
        type: 'ok',
        text: ar
          ? `تم حفظ البلدية ${cCode.trim()} — ${cNameFr.trim()} في PostgreSQL.`
          : `Commune ${cCode.trim()} — ${cNameFr.trim()} enregistrée dans PostgreSQL.`,
      });
      setCCode('');
      setCNameFr('');
      setCNameAr('');
      setCPop('');
      setCLon('');
      setCLat('');
      setEditingCommuneCode(null);
      setShowCommuneForm(false);
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر حفظ البلدية.' : 'Impossible d’enregistrer la commune.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCommune = async (code: string) => {
    setMsg(null);
    setBusy(true);
    try {
      await deleteCommuneRef(code);
      setConfirmDeleteCode(null);
      setMsg({
        type: 'ok',
        text: ar ? `تم حذف البلدية ${code}.` : `Commune ${code} supprimée.`,
      });
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر حذف البلدية.' : 'Suppression impossible.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportFileName(file.name);
    setImportFormat(file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv');
    setImportContent(text);
    setImportSummary(null);
    setMsg(null);
  };

  const handleBulkImport = async () => {
    if (!importContent.trim()) return;
    setBusy(true);
    setMsg(null);
    setImportSummary(null);
    try {
      const res = await importCommunesRef({
        format: importFormat,
        content: importContent,
      });
      setImportSummary(res);
      setMsg({
        type: 'ok',
        text: ar
          ? `تم استيراد ${res.insertedCount} بلدية في PostgreSQL (المرفوض: ${res.rejectedCount}).`
          : `${res.insertedCount} commune(s) importée(s) dans PostgreSQL (${res.rejectedCount} rejetée(s)).`,
      });
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'خطأ في الاستيراد.' : 'Erreur lors de l’import.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleBoundaryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setBoundaryFileName(file.name);
    setBoundaryContent(text);
    setBoundarySummary(null);
    setMsg(null);
  };

  const handleImportBoundaries = async () => {
    if (!boundaryContent.trim()) return;
    setBusy(true);
    setMsg(null);
    setBoundarySummary(null);
    try {
      const res = await importBoundariesRef({
        level: boundaryLevel,
        content: boundaryContent,
      });
      setBoundarySummary(res);
      const createdPart = res.createdCount
        ? ar ? ` (تم إنشاء ${res.createdCount})` : ` (${res.createdCount} créée(s))`
        : '';
      setMsg({
        type: 'ok',
        text: ar
          ? `تم ربط ${res.updatedCount} حدود ${res.level === 'WILAYA' ? 'ولاية' : 'بلدية'}${createdPart} في PostgreSQL (غير متطابقة: ${res.unmatchedCount}).`
          : `${res.updatedCount} limite(s) de ${res.level === 'WILAYA' ? 'wilaya' : 'commune'} importée(s)${createdPart} dans PostgreSQL (${res.unmatchedCount} non associée(s)).`,
      });
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر استيراد الحدود.' : 'Erreur lors de l’import des limites.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSingleCommuneBoundaryUpload = async (
    code: string,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const parsed = JSON.parse(await file.text());
      await upsertCommuneBoundaryRef(code, parsed);
      setMsg({
        type: 'ok',
        text: ar
          ? `تم حفظ حدود البلدية ${code} في PostgreSQL.`
          : `Limite communale enregistrée pour ${code} dans PostgreSQL.`,
      });
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'ملف GeoJSON غير صالح.' : 'Fichier GeoJSON invalide.',
      });
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleDeleteCommuneBoundary = async (code: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await deleteCommuneBoundaryRef(code);
      setMsg({
        type: 'ok',
        text: ar ? `تم حذف حدود البلدية ${code}.` : `Limite communale supprimée pour ${code}.`,
      });
      await onChanged();
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر حذف الحدود.' : 'Suppression impossible.',
      });
    } finally {
      setBusy(false);
    }
  };

  const communesWithBoundary = useMemo(
    () => communes.filter((c) => c.boundary && c.boundary.length > 0).length,
    [communes],
  );
  const wilayasWithBoundary = useMemo(
    () => wilayas.filter((w) => w.boundary && w.boundary.length > 0).length,
    [wilayas],
  );

  return (
    <div className="space-y-6">
      <div className="bg-blue-50/60 border border-blue-200 rounded-lg px-4 py-3 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2">
        <span>
          {ar
            ? `المرجع الإقليمي النشط: ${wilayas.length} ولاية (${wilayasWithBoundary} بحدود) و ${communes.length} بلدية (${communesWithBoundary} بحدود). يمكنك إدارة الحدود البلدية بصيغة GeoJSON هنا وعرضها مباشرة على الخريطة والمحاكاة.`
            : `Référentiel territorial actif : ${wilayas.length} wilaya(s) (${wilayasWithBoundary} avec limite) et ${communes.length} commune(s) (${communesWithBoundary} avec limite). Importez vos limites communales GeoJSON ici pour les afficher sur la carte SIG et les utiliser dans les simulations de catastrophe.`}
        </span>
      </div>

      {/* Administrative boundaries (GeoJSON) import */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#1E40AF]" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {ar ? 'الحدود الإدارية والبلدية (GeoJSON)' : 'Limites communales & wilayas (GeoJSON)'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {ar
                  ? 'يُخزَّن في جدول territorial.administrative_boundaries (MultiPolygon EPSG:4326). المطابقة تتم عبر code أو name / nom / ADM3_FR.'
                  : 'Stockées dans territorial.administrative_boundaries (MultiPolygon EPSG:4326). Appariement automatique par code ONS ou nom (name, name_fr, nom, ADM3_FR, shapeName).'}
              </p>
            </div>
          </div>
          <div className="text-[11px] font-mono-tab text-slate-600">
            {ar
              ? `حدود البلديات: ${communesWithBoundary}/${communes.length} · الولايات: ${wilayasWithBoundary}/${wilayas.length}`
              : `Communes: ${communesWithBoundary}/${communes.length} · Wilayas: ${wilayasWithBoundary}/${wilayas.length}`}
          </div>
        </div>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3 text-xs pt-1">
            <select
              aria-label={ar ? 'المستوى الإداري' : 'Niveau administratif'}
              value={boundaryLevel}
              onChange={(e) => setBoundaryLevel(e.target.value as 'COMMUNE' | 'WILAYA')}
              className="border border-slate-200 rounded px-2.5 py-2 bg-white text-slate-800"
            >
              <option value="COMMUNE">{ar ? 'حدود بلديات (Communes)' : 'Limites de communes'}</option>
              <option value="WILAYA">{ar ? 'حدود ولايات (Wilayas)' : 'Limites de wilayas'}</option>
            </select>
            <label className="flex items-center gap-2 px-3.5 py-2 border border-dashed border-slate-300 bg-slate-50 rounded-md hover:bg-slate-100 cursor-pointer text-slate-700">
              <Upload className="w-3.5 h-3.5 text-[#1E40AF]" />
              {boundaryFileName || (ar ? 'اختر ملف حدود .geojson / .json' : 'Choisir un fichier .geojson / .json')}
              <input type="file" accept=".geojson,.json" onChange={handleBoundaryFileChange} className="hidden" />
            </label>
            {boundaryContent && (
              <button
                type="button"
                disabled={busy}
                onClick={handleImportBoundaries}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 font-medium"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {ar ? 'استيراد الحدود إلى PostgreSQL' : 'Importer les limites dans PostgreSQL'}
              </button>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            {ar
              ? 'تعديل الحدود الإدارية متاح فقط لدور ADMIN_SEC.'
              : 'L’import des limites administratives est réservé au rôle ADMIN_SEC.'}
          </p>
        )}

        {boundarySummary && boundarySummary.unmatched.length > 0 && (
          <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 rounded px-3 py-2">
            <span className="font-medium">
              {ar ? 'كيانات غير مطابقة : ' : 'Entités non appariées : '}
            </span>
            {boundarySummary.unmatched.join(', ')}
          </div>
        )}
      </div>

      {msg && (
        <div className={`text-xs rounded-md px-4 py-2.5 border ${msg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
          {msg.text}
        </div>
      )}

      {/* Wilayas management */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#1E40AF]" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {ar ? `الولايات (${wilayas.length})` : `Wilayas configurées (${wilayas.length})`}
              </h3>
              <p className="text-[11px] text-slate-500">
                {ar
                  ? 'جدول territorial.wilayas في PostgreSQL.'
                  : 'Table territorial.wilayas — coordonnées de centrage, projection UTM et nombre de communes.'}
              </p>
            </div>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                if (showWilayaForm && !editingWilayaCode) {
                  setShowWilayaForm(false);
                } else {
                  setEditingWilayaCode(null);
                  setWCode('');
                  setWNameFr('');
                  setWNameAr('');
                  setWPop('');
                  setWArea('');
                  setWLon('');
                  setWLat('');
                  setShowWilayaForm(true);
                }
              }}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {ar ? 'إضافة / تحديث ولاية' : 'Ajouter / modifier wilaya'}
            </button>
          )}
        </div>

        {showWilayaForm && canEdit && (
          <form onSubmit={handleSaveWilaya} className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="text-slate-700">
              {ar ? 'رمز الولاية' : 'Code wilaya'}
              <input
                required
                disabled={Boolean(editingWilayaCode)}
                maxLength={10}
                pattern="[A-Za-z0-9_-]{1,10}"
                value={wCode}
                onChange={(e) => setWCode(e.target.value)}
                placeholder="ex. 25, 69, 105"
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab disabled:bg-slate-100 disabled:text-slate-500"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'الاسم بالفرنسية' : 'Nom (FR)'}
              <input
                required
                value={wNameFr}
                onChange={(e) => setWNameFr(e.target.value)}
                placeholder="Constantine"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'الاسم بالعربية' : 'Nom (AR)'}
              <input
                value={wNameAr}
                onChange={(e) => setWNameAr(e.target.value)}
                placeholder="قسنطينة"
                dir="rtl"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'الإقليم' : 'Région'}
              <select
                value={wRegion}
                onChange={(e) => setWRegion(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              >
                {REGIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {ar ? r.ar : r.fr}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-slate-700 sm:col-span-2">
              {ar ? 'نظام الإسقاط المتري (EPSG)' : 'SCR métrique (EPSG)'}
              <select
                value={wEpsg}
                onChange={(e) => setWEpsg(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              >
                {EPSG_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="text-slate-700">
              {ar ? 'عدد السكان (اختياري)' : 'Population (opt.)'}
              <input
                type="number"
                min={0}
                value={wPop}
                onChange={(e) => setWPop(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'المساحة كم² (اختياري)' : 'Superficie km² (opt.)'}
              <input
                type="number"
                min={1}
                step="any"
                value={wArea}
                onChange={(e) => setWArea(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'خط الطول (المركز)' : 'Lon centre (opt.)'}
              <input
                type="number"
                step="any"
                value={wLon}
                onChange={(e) => setWLon(e.target.value)}
                placeholder="ex. 6.61"
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'خط العرض (المركز)' : 'Lat centre (opt.)'}
              <input
                type="number"
                step="any"
                value={wLat}
                onChange={(e) => setWLat(e.target.value)}
                placeholder="ex. 36.36"
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <div className="sm:col-span-2 flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingWilayaCode(null);
                  setShowWilayaForm(false);
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded hover:bg-slate-100 text-slate-700"
              >
                {ar ? 'إلغاء' : 'Annuler'}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 bg-[#1E40AF] text-white rounded hover:bg-[#1E3A8A] disabled:opacity-50 font-medium"
              >
                {editingWilayaCode
                  ? ar ? 'تحديث الولاية' : 'Mettre à jour'
                  : ar ? 'حفظ الولاية' : 'Enregistrer'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الرمز' : 'Code'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الولاية (FR)' : 'Nom FR'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الولاية (AR)' : 'Nom AR'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الإقليم' : 'Région'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'السكان' : 'Population'}</th>
                <th className="text-end px-3 py-2.5 font-medium">EPSG</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'البلديات' : 'Communes'}</th>
                {canEdit && <th className="text-end px-4 py-2.5 font-medium">{ar ? 'تعديل' : 'Modifier'}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {wilayas.map((w) => (
                <tr key={w.code} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2 font-mono-tab font-semibold text-[#1E40AF]">{w.code}</td>
                  <td className="px-3 py-2 text-slate-900">{w.nameFr}</td>
                  <td className="px-3 py-2 text-slate-700">{w.nameAr ?? wilayaName(w.code, w.nameFr)}</td>
                  <td className="px-3 py-2 font-mono-tab text-slate-500">{w.regionCode}</td>
                  <td className="px-3 py-2 text-end font-mono-tab text-slate-800">
                    {w.populationEst > 0 ? w.populationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR') : '—'}
                  </td>
                  <td className="px-3 py-2 text-end font-mono-tab text-slate-600">{w.metricCrsEpsg}</td>
                  <td className="px-3 py-2 text-end font-mono-tab font-medium text-slate-900">
                    <button
                      type="button"
                      onClick={() => setFilterWilaya(w.code)}
                      className="text-[#1E40AF] hover:underline"
                    >
                      {communeCountByWilaya.get(w.code) ?? 0}
                    </button>
                  </td>
                  {canEdit && (
                    <td className="px-4 py-2 text-end whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => startEditWilaya(w)}
                        className="p-1 text-slate-500 hover:text-[#1E40AF] hover:bg-blue-50 rounded"
                        title={ar ? 'تعديل الولاية وعدد السكان' : 'Modifier la wilaya et la population'}
                        aria-label={ar ? `تعديل ${w.nameFr}` : `Modifier ${w.nameFr}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Communes management */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {ar ? `البلديات (${filteredCommunes.length} / ${communes.length})` : `Communes (${filteredCommunes.length} / ${communes.length})`}
            </h3>
            <p className="text-[11px] text-slate-500">
              {ar
                ? 'أضف بلديات يدوياً أو استورد قائمة CSV / JSON كاملة (حتى 2000 بلدية في دفعة واحدة).'
                : 'Ajoutez des communes une par une ou importez une liste CSV / JSON complète (jusqu’à 2 000 communes par lot).'}
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowImport((v) => !v)}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 font-medium whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#1E40AF]" />
                {ar ? 'استيراد CSV / JSON' : 'Importer CSV / JSON'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (showCommuneForm && !editingCommuneCode) {
                    setShowCommuneForm(false);
                  } else {
                    setEditingCommuneCode(null);
                    setCCode('');
                    setCWilaya(filterWilaya !== 'ALL' ? filterWilaya : wilayas[0]?.code ?? '31');
                    setCNameFr('');
                    setCNameAr('');
                    setCPop('');
                    setCLon('');
                    setCLat('');
                    setShowCommuneForm(true);
                  }
                }}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {ar ? 'إضافة بلدية' : 'Ajouter commune'}
              </button>
            </div>
          )}
        </div>

        {/* Bulk import panel */}
        {showImport && canEdit && (
          <div className="p-5 bg-slate-50 border-b border-slate-200 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900">
                {ar ? 'استيراد دفعة بلديات إلى PostgreSQL' : 'Import groupé de communes vers PostgreSQL'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadTemplate}
                  className="flex items-center gap-1 px-2.5 py-1 border border-[#1E40AF]/40 bg-blue-50 text-[#1E40AF] rounded hover:bg-blue-100 text-[11px] font-medium"
                >
                  <Download className="w-3 h-3" />
                  {ar ? 'نموذج CSV' : 'Modèle CSV'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                  aria-label={ar ? 'إغلاق' : 'Fermer'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-600 font-mono-tab bg-white border border-slate-200 rounded px-3 py-2" dir="ltr">
              code,wilayaCode,nameFr,nameAr,populationEst,lon,lat
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 px-3.5 py-2 border border-dashed border-slate-300 bg-white rounded-md hover:bg-slate-100 cursor-pointer text-slate-700">
                <Upload className="w-3.5 h-3.5 text-[#1E40AF]" />
                {importFileName || (ar ? 'اختر ملف .csv أو .json' : 'Choisir un fichier .csv ou .json')}
                <input type="file" accept=".csv,.json" onChange={handleFileChange} className="hidden" />
              </label>

              {importContent && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleBulkImport}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 font-medium"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {ar ? 'حفظ الدفعة في PostgreSQL' : 'Intégrer dans PostgreSQL'}
                </button>
              )}
            </div>

            {importSummary && importSummary.errors.length > 0 && (
              <ul className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2 space-y-0.5 max-h-28 overflow-y-auto">
                {importSummary.errors.slice(0, 10).map((er, i) => (
                  <li key={i}>{ar ? `سطر ${er.row}` : `Ligne ${er.row}`} : {er.reason}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Single commune form */}
        {showCommuneForm && canEdit && (
          <form onSubmit={handleSaveCommune} className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="text-slate-700">
              {ar ? 'رمز البلدية' : 'Code commune'}
              <input
                required
                disabled={Boolean(editingCommuneCode)}
                value={cCode}
                onChange={(e) => setCCode(e.target.value)}
                placeholder="ex. 3110"
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab disabled:bg-slate-100 disabled:text-slate-500"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'الولاية' : 'Wilaya'}
              <select
                value={cWilaya}
                onChange={(e) => setCWilaya(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              >
                {wilayas.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.code} — {wilayaName(w.code, w.nameFr, w.nameAr)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-slate-700">
              {ar ? 'الاسم بالفرنسية' : 'Nom (FR)'}
              <input
                required
                value={cNameFr}
                onChange={(e) => setCNameFr(e.target.value)}
                placeholder="Ex. Oued Tlelat"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'الاسم بالعربية' : 'Nom (AR)'}
              <input
                value={cNameAr}
                onChange={(e) => setCNameAr(e.target.value)}
                placeholder="وادي تليلات"
                dir="rtl"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'عدد السكان (اختياري)' : 'Population (opt.)'}
              <input
                type="number"
                min={0}
                value={cPop}
                onChange={(e) => setCPop(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'خط الطول (اختياري)' : 'Longitude (opt.)'}
              <input
                type="number"
                step="any"
                value={cLon}
                onChange={(e) => setCLon(e.target.value)}
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <label className="text-slate-700">
              {ar ? 'خط العرض (اختياري)' : 'Latitude (opt.)'}
              <input
                type="number"
                step="any"
                value={cLat}
                onChange={(e) => setCLat(e.target.value)}
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab"
              />
            </label>
            <div className="flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingCommuneCode(null);
                  setShowCommuneForm(false);
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded hover:bg-slate-100 text-slate-700"
              >
                {ar ? 'إلغاء' : 'Annuler'}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 bg-[#1E40AF] text-white rounded hover:bg-[#1E3A8A] disabled:opacity-50 font-medium"
              >
                {editingCommuneCode
                  ? ar ? 'تحديث' : 'Mettre à jour'
                  : ar ? 'حفظ' : 'Enregistrer'}
              </button>
            </div>
          </form>
        )}

        {/* Filter bar */}
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center gap-3 text-xs">
          <select
            aria-label={ar ? 'تصفية حسب الولاية' : 'Filtrer par wilaya'}
            value={filterWilaya}
            onChange={(e) => setFilterWilaya(e.target.value)}
            className="border border-slate-200 rounded px-2.5 py-1.5 bg-white text-slate-800"
          >
            <option value="ALL">
              {ar ? `جميع الولايات (${communes.length})` : `Toutes les wilayas (${communes.length})`}
            </option>
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {w.code} — {wilayaName(w.code, w.nameFr, w.nameAr)} ({communeCountByWilaya.get(w.code) ?? 0})
              </option>
            ))}
          </select>
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? 'بحث بالرمز أو الاسم…' : 'Rechercher par code ou nom…'}
              className="w-full border border-slate-200 rounded ps-8 pe-3 py-1.5 text-xs bg-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الرمز' : 'Code'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الولاية' : 'Wilaya'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الاسم (FR)' : 'Nom FR'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الاسم (AR)' : 'Nom AR'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'السكان' : 'Population'}</th>
                <th className="text-center px-3 py-2.5 font-medium">{ar ? 'حدود SIG' : 'Limite SIG'}</th>
                {canEdit && <th className="text-end px-4 py-2.5 font-medium">{ar ? 'إجراءات' : 'Actions'}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCommunes.map((c) => {
                const w = wilayaMap.get(c.wilayaCode);
                const hasBoundary = Boolean(c.boundary && c.boundary.length > 0);
                return (
                  <tr key={c.code} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-mono-tab text-slate-900">{c.code}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                      {c.wilayaCode} — {wilayaName(c.wilayaCode, w?.nameFr ?? c.wilayaCode, w?.nameAr)}
                    </td>
                    <td className="px-3 py-2 text-slate-900">{c.nameFr}</td>
                    <td className="px-3 py-2 text-slate-600">{c.nameAr ?? '—'}</td>
                    <td className="px-3 py-2 text-end font-mono-tab text-slate-600">
                      {c.populationEst > 0 ? c.populationEst.toLocaleString(ar ? 'ar-DZ' : 'fr-FR') : '—'}
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {hasBoundary ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          {ar ? 'مضلع' : 'Polygone'}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCommuneBoundary(c.code)}
                              className="p-0.5 text-slate-400 hover:text-red-700"
                              title={ar ? 'حذف حدود البلدية' : 'Supprimer la limite communale'}
                              aria-label={ar ? `حذف حدود ${c.nameFr}` : `Supprimer la limite de ${c.nameFr}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ) : canEdit ? (
                        <label className="inline-flex items-center gap-1 text-[11px] text-[#1E40AF] hover:underline cursor-pointer">
                          <Upload className="w-3 h-3" />
                          <span>GeoJSON</span>
                          <input
                            type="file"
                            accept=".geojson,.json"
                            onChange={(e) => handleSingleCommuneBoundaryUpload(c.code, e)}
                            className="hidden"
                          />
                        </label>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    {canEdit && (
                      <td className="px-4 py-2 text-end whitespace-nowrap">
                        {confirmDeleteCode === c.code ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteCommune(c.code)}
                              className="px-2 py-0.5 text-[11px] font-medium bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
                            >
                              {ar ? 'تأكيد' : 'Confirmer'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCode(null)}
                              className="px-2 py-0.5 text-[11px] border border-slate-200 rounded hover:bg-slate-50 text-slate-700"
                            >
                              {ar ? 'لا' : 'Non'}
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEditCommune(c)}
                              className="p-1 text-slate-500 hover:text-[#1E40AF] hover:bg-blue-50 rounded"
                              title={ar ? 'تعديل البلدية وعدد السكان' : 'Modifier la commune et la population'}
                              aria-label={ar ? `تعديل ${c.nameFr}` : `Modifier ${c.nameFr}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCode(c.code)}
                              className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded"
                              aria-label={ar ? `حذف ${c.nameFr}` : `Supprimer ${c.nameFr}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
