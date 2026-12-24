import { useState } from 'react';
import { CheckCircle2, Download, Pencil, Plus, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import {
  type ActorContext,
  type InfrastructureWritePayload,
  type SampleGeoJsonPack,
  exportInfrastructures,
  fetchSampleGeoJson,
  importInfrastructuresBatch,
} from '../api';
import { useUi } from '../i18n/UiContext';
import type { Commune, ImportBatchResponse, InfrastructureRecord, OperationalState, Sector, Wilaya } from '../shared/types';

const CSV_TEMPLATE = [
  'code,name,sectorCode,wilayaCode,communeName,lon,lat,classification,autonomyHours,ownerName',
  'REAL-16-ENE-01,Poste exemple Kouba,ENE,16,Alger Centre,3.086,36.727,N2_SENSITIVE,12,Opérateur terrain',
  'REAL-09-HYD-01,Réservoir exemple Blida,HYD,09,Blida,2.832,36.473,N1_RESTRICTED,18,Opérateur eau',
].join('\n');

const GEOJSON_TEMPLATE = JSON.stringify(
  {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          code: 'REAL-35-SAN-01',
          name: 'Polyclinique exemple Boumerdès',
          sectorCode: 'SAN',
          wilayaCode: '35',
          classification: 'N1_RESTRICTED',
          autonomyHours: 24,
          ownerName: 'Établissement public de santé',
        },
        geometry: {
          type: 'Point',
          coordinates: [3.475, 36.759],
        },
      },
    ],
  },
  null,
  2,
);

function downloadTemplate(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function InventoryView({
  actor,
  infrastructures,
  sectors,
  wilayas,
  communes,
  onCreate,
  onUpdate,
  onDelete,
  onImported,
  onRefresh,
  onValidateInfra,
}: {
  actor: ActorContext;
  infrastructures: InfrastructureRecord[];
  sectors: Sector[];
  wilayas: Wilaya[];
  communes: Commune[];
  onCreate: (payload: InfrastructureWritePayload) => Promise<void | InfrastructureRecord>;
  onUpdate: (id: string, payload: Partial<InfrastructureWritePayload>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onImported: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onValidateInfra: (id: string, status: 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED') => Promise<void>;
}) {
  const { lang, sectorName, wilayaName } = useUi();
  const ar = lang === 'ar';
  const [query, setQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [wilayaFilter, setWilayaFilter] = useState('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [name, setName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [sectorCode, setSectorCode] = useState('ENE');
  const [wilayaCode, setWilayaCode] = useState('16');
  const [communeCode, setCommuneCode] = useState('1601');
  const [lon, setLon] = useState(3.10);
  const [lat, setLat] = useState(36.73);
  const [classification, setClassification] = useState('N1_RESTRICTED');
  const [currentState, setCurrentState] = useState<OperationalState>('OPERATIONAL');
  const [autonomyHours, setAutonomyHours] = useState(12);
  const [formMsg, setFormMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Batch import state (GeoJSON / CSV)
  const [importFileName, setImportFileName] = useState('');
  const [importFormat, setImportFormat] = useState<'geojson' | 'csv'>('geojson');
  const [importContent, setImportContent] = useState('');
  const [markAsReal, setMarkAsReal] = useState(false);
  const [sourceLabel, setSourceLabel] = useState('IMPORT-OPERATEUR');
  const [importBusy, setImportBusy] = useState(false);
  const [importResult, setImportResult] = useState<ImportBatchResponse | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const filtered = infrastructures.filter((i) => {
    if (sectorFilter !== 'ALL' && i.sectorCode !== sectorFilter) return false;
    if (wilayaFilter !== 'ALL' && i.wilayaCode !== wilayaFilter) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      i.name.toLowerCase().includes(q) ||
      i.code.toLowerCase().includes(q) ||
      i.communeName.toLowerCase().includes(q)
    );
  });

  const [exportingFmt, setExportingFmt] = useState<'geojson' | 'json' | null>(null);

  const handleExportInfras = async (format: 'geojson' | 'json') => {
    setExportingFmt(format);
    setFormMsg(null);
    try {
      const data = await exportInfrastructures(actor, format, {
        sector: sectorFilter,
        wilaya: wilayaFilter,
      });
      const dateTag = new Date().toISOString().slice(0, 10);
      const mime = format === 'geojson' ? 'application/geo+json;charset=utf-8' : 'application/json;charset=utf-8';
      const ext = format === 'geojson' ? 'geojson' : 'json';
      downloadTemplate(JSON.stringify(data, null, 2), `sigaric-infrastructures-${dateTag}.${ext}`, mime);
      setFormMsg({
        type: 'ok',
        text: ar
          ? `تم تصدير المنشآت بصيغة ${format.toUpperCase()} بنجاح.`
          : `Export ${format.toUpperCase()} des infrastructures téléchargé.`,
      });
    } catch (err) {
      setFormMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تم رفض التصدير.' : 'Export refusé.',
      });
    } finally {
      setExportingFmt(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setFormMsg(null);
    try {
      await onRefresh();
      setFormMsg({
        type: 'ok',
        text: ar ? 'تم تحديث قائمة المنشآت بنجاح.' : 'Liste du référentiel actualisée.',
      });
    } catch (err) {
      setFormMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر التحديث.' : 'Impossible d’actualiser la liste.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const avgQuality =
    filtered.length > 0
      ? filtered.reduce((acc, i) => acc + i.quality.overall, 0) / filtered.length
      : 0;

  const wilayaCommunes = communes.filter((c) => c.wilayaCode === wilayaCode);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setOwnerName('');
    setSectorCode('ENE');
    setWilayaCode('16');
    setCommuneCode('1601');
    setLon(3.10);
    setLat(36.73);
    setClassification('N1_RESTRICTED');
    setCurrentState('OPERATIONAL');
    setAutonomyHours(12);
  };

  const startEdit = (inf: InfrastructureRecord) => {
    const backup = inf.components.find((c) => c.isBackup) ?? inf.components[0];
    setShowImport(false);
    setConfirmDeleteId(null);
    setEditingId(inf.id);
    setName(inf.name);
    setOwnerName(inf.ownerName);
    setSectorCode(inf.sectorCode);
    setWilayaCode(inf.wilayaCode);
    setCommuneCode(inf.communeCode);
    setLon(Number(inf.lonLat[0].toFixed(5)));
    setLat(Number(inf.lonLat[1].toFixed(5)));
    setClassification(inf.classification);
    setCurrentState(inf.currentState);
    setAutonomyHours(backup?.autonomyHours ?? 12);
    setShowAdd(true);
    setFormMsg(null);
  };

  const handleSubmitInfra = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMsg(null);
    setBusyAction(true);
    try {
      const payload: InfrastructureWritePayload = {
        name,
        ownerName: ownerName.trim() || undefined,
        sectorCode,
        wilayaCode,
        communeCode,
        lon,
        lat,
        classification,
        currentState,
        autonomyHours,
      };
      if (editingId) {
        await onUpdate(editingId, payload);
        setFormMsg({
          type: 'ok',
          text: ar ? 'تم تحديث المنشأة بنجاح.' : 'Infrastructure mise à jour avec succès.',
        });
      } else {
        await onCreate(payload);
        setFormMsg({
          type: 'ok',
          text: ar ? 'تمت إضافة المنشأة (قيد المراجعة).' : 'Infrastructure ajoutée (en attente de validation).',
        });
      }
      resetForm();
      setShowAdd(false);
    } catch (err) {
      setFormMsg({ type: 'err', text: err instanceof Error ? err.message : ar ? 'خطأ.' : 'Erreur.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmDelete = async (inf: InfrastructureRecord) => {
    setFormMsg(null);
    setBusyAction(true);
    try {
      await onDelete(inf.id);
      setConfirmDeleteId(null);
      if (editingId === inf.id) {
        resetForm();
        setShowAdd(false);
      }
      setFormMsg({
        type: 'ok',
        text: ar ? `تم حذف المنشأة ${inf.code}.` : `Infrastructure ${inf.code} supprimée.`,
      });
    } catch (err) {
      setFormMsg({ type: 'err', text: err instanceof Error ? err.message : ar ? 'تعذّر الحذف.' : 'Suppression refusée.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportResult(null);
    const fmt: 'geojson' | 'csv' = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'geojson';
    try {
      const text = await file.text();
      setImportFileName(file.name);
      setImportFormat(fmt);
      setImportContent(text);
      setImportBusy(true);
      const preview = await importInfrastructuresBatch(actor, {
        format: fmt,
        content: text,
        dryRun: true,
        sourceLabel,
        markAsReal,
      });
      setImportResult(preview);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : ar ? 'تعذّر التحقق المسبق من الملف.' : 'Impossible de pré-valider le fichier.',
      );
    } finally {
      setImportBusy(false);
      e.target.value = '';
    }
  };

  const handleRunDryRun = async () => {
    if (!importContent.trim()) return;
    setImportBusy(true);
    setImportError(null);
    try {
      const preview = await importInfrastructuresBatch(actor, {
        format: importFormat,
        content: importContent,
        dryRun: true,
        sourceLabel,
        markAsReal,
      });
      setImportResult(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : ar ? 'خطأ في التحقق المسبق.' : 'Erreur de pré-validation.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleCommitImport = async () => {
    if (!importContent.trim()) return;
    setImportBusy(true);
    setImportError(null);
    try {
      const committed = await importInfrastructuresBatch(actor, {
        format: importFormat,
        content: importContent,
        dryRun: false,
        sourceLabel,
        markAsReal,
      });
      setImportResult(committed);
      await onImported();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : ar ? 'تم رفض الدمج أو حدث خطأ.' : 'Refus ou erreur lors de l’intégration.',
      );
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'المرجع الجغرافي واستيراد البيانات (M2)' : 'Référentiel géospatial & import de données (M2)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar ? (
              <>
                {filtered.length} أصل معروض · متوسط الجودة : <span className="font-mono-tab">{(avgQuality * 100).toFixed(1)}%</span> · استيراد GeoJSON / CSV محكوم.
              </>
            ) : (
              <>
                {filtered.length} actif(s) affiché(s) · Qualité moyenne : <span className="font-mono-tab">{(avgQuality * 100).toFixed(1)}%</span> · Import GeoJSON / CSV contrôlé.
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 disabled:opacity-60 whitespace-nowrap"
            title={ar ? 'تحديث قائمة المنشآت' : 'Actualiser la liste des infrastructures'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {ar ? 'تحديث' : 'Rafraîchir'}
          </button>
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => handleExportInfras('geojson')}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 disabled:opacity-60 whitespace-nowrap"
            title={ar ? 'تصدير المنشآت بصيغة GeoJSON' : 'Exporter les infrastructures en GeoJSON (Point)'}
          >
            <Download className="w-3.5 h-3.5 text-[#1E40AF]" />
            {ar ? 'تصدير GeoJSON' : 'GeoJSON'}
          </button>
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => handleExportInfras('json')}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 disabled:opacity-60 whitespace-nowrap"
            title={ar ? 'تصدير المنشآت بصيغة JSON' : 'Exporter les infrastructures en JSON'}
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            {ar ? 'تصدير JSON' : 'JSON'}
          </button>
          <button
            onClick={() => {
              setShowImport((v) => !v);
              setShowAdd(false);
            }}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            {ar ? 'استيراد GeoJSON / CSV' : 'Importer GeoJSON / CSV'}
          </button>
          <button
            onClick={() => {
              if (showAdd && !editingId) {
                setShowAdd(false);
              } else {
                resetForm();
                setShowAdd(true);
                setShowImport(false);
              }
            }}
            className="flex items-center gap-1.5 text-xs px-3.5 py-2 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {ar ? 'إضافة منشأة' : 'Ajouter un actif'}
          </button>
        </div>
      </div>

      {formMsg && (
        <div className={`text-xs rounded-md px-4 py-2.5 border ${formMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
          {formMsg.text}
        </div>
      )}

      {showImport && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {ar ? 'استيراد محكوم GeoJSON / CSV (تحقق خادم + SHA-256)' : 'Import contrôlé GeoJSON / CSV (pré-validation serveur + SHA-256)'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {ar
                  ? 'حمّل ملف GeoJSON أو CSV (EPSG:4326، نقاط أصول و/أو خطوط ترابط LineString، بحد أقصى 200 صف). بعد التحقق والدمج تُحفظ الأصول والترابطات مباشرة في PostgreSQL.'
                  : 'Chargez un fichier GeoJSON ou CSV (EPSG:4326, Points/Polygones d’actifs et/ou LineString de dépendances, max 200 entités). Une fois validées et intégrées, les données sont enregistrées directement dans PostgreSQL.'}
              </p>
            </div>
            <button
              onClick={() => setShowImport(false)}
              className="p-1 text-slate-400 hover:text-slate-700"
              aria-label={ar ? 'إغلاق لوحة الاستيراد' : "Fermer le panneau d'import"}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <label className="md:col-span-4 text-xs text-slate-600">
              {ar ? 'وسم المصدر' : 'Libellé de source'}
              <input
                dir="ltr"
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
                placeholder="Ex. SRC-SONELGAZ-2026"
                className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab"
              />
            </label>
            <label className="md:col-span-4 flex items-center gap-2 text-xs text-slate-700 pb-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={markAsReal}
                onChange={(e) => setMarkAsReal(e.target.checked)}
                className="accent-[#1E40AF]"
              />
              {ar ? 'تمييز كبيانات حقيقية (الحالة: قيد المراجعة)' : 'Marquer comme données réelles (statut : en revue)'}
            </label>
            <div className="md:col-span-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => downloadTemplate(CSV_TEMPLATE, 'sigaric_modele_actifs.csv', 'text/csv;charset=utf-8')}
                className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-600 whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                {ar ? 'نموذج CSV' : 'Modèle CSV'}
              </button>
              <button
                type="button"
                onClick={() => downloadTemplate(GEOJSON_TEMPLATE, 'sigaric_modele_actifs.geojson', 'application/geo+json;charset=utf-8')}
                className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-600 whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                {ar ? 'نموذج GeoJSON' : 'Modèle GeoJSON'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  setImportError(null);
                  try {
                    const text = await fetchSampleGeoJson('oran-31');
                    downloadTemplate(text, 'sigaric_oran_arzew_scenario.geojson', 'application/geo+json;charset=utf-8');
                  } catch (err) {
                    setImportError(err instanceof Error ? err.message : ar ? 'تعذّر التحميل.' : 'Impossible de télécharger le fichier.');
                  }
                }}
                className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 border border-[#1E40AF]/40 bg-blue-50 rounded hover:bg-blue-100 text-[#1E40AF] font-medium whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                {ar ? 'وهران 31' : 'Oran (31)'}
              </button>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-700 me-1">
              {ar ? 'حزم التجربة GeoJSON :' : 'Jeux de démo GeoJSON :'}
            </span>
            {(
              [
                { pack: 'alger-16', file: 'sigaric_alger_16_demo.geojson', fr: 'Alger (16)', ar: 'الجزائر (16)' },
                { pack: 'blida-09', file: 'sigaric_blida_09_demo.geojson', fr: 'Blida (09)', ar: 'البليدة (09)' },
                { pack: 'boumerdes-35', file: 'sigaric_boumerdes_35_demo.geojson', fr: 'Boumerdès (35)', ar: 'بومرداس (35)' },
                { pack: 'interdependances', file: 'sigaric_interdependances_demo.geojson', fr: 'Interdépendances (LineString)', ar: 'الترابطات (LineString)' },
                { pack: 'centre-complet', file: 'sigaric_centre_complet_demo.geojson', fr: 'Complet (16+09+35 + liens)', ar: 'كامل (16+09+35 + روابط)' },
              ] as Array<{ pack: SampleGeoJsonPack; file: string; fr: string; ar: string }>
            ).map((item) => (
              <button
                key={item.pack}
                type="button"
                onClick={async () => {
                  setImportError(null);
                  try {
                    const text = await fetchSampleGeoJson(item.pack);
                    downloadTemplate(text, item.file, 'application/geo+json;charset=utf-8');
                  } catch (err) {
                    setImportError(err instanceof Error ? err.message : ar ? 'تعذّر التحميل.' : 'Impossible de télécharger le fichier.');
                  }
                }}
                className="flex items-center gap-1 text-[11px] px-2.5 py-1 border border-slate-200 bg-white rounded hover:bg-slate-100 text-slate-700 whitespace-nowrap"
              >
                <Download className="w-3 h-3 text-[#1E40AF]" />
                {ar ? item.ar : item.fr}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs px-3.5 py-2 border border-dashed border-slate-300 bg-slate-50 rounded-md hover:bg-slate-100 cursor-pointer text-slate-700 whitespace-nowrap">
              <Upload className="w-3.5 h-3.5 text-[#1E40AF]" />
              {importFileName
                ? ar ? `الملف : ${importFileName}` : `Fichier : ${importFileName}`
                : ar ? 'اختر ملف .geojson / .json / .csv' : 'Choisir un fichier .geojson / .json / .csv'}
              <input type="file" accept=".geojson,.json,.csv" onChange={handleFileSelected} className="hidden" />
            </label>
            {importContent && (
              <button
                type="button"
                disabled={importBusy}
                onClick={handleRunDryRun}
                className="text-xs px-3 py-2 border border-slate-200 bg-white rounded-md hover:bg-slate-50 text-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                {ar ? 'إعادة التحقق (تجريبي)' : 'Re-valider (dry-run)'}
              </button>
            )}
            {importResult && importResult.dryRun && (importResult.validCount > 0 || (importResult.dependenciesValidCount ?? 0) > 0) && (
              <button
                type="button"
                disabled={importBusy}
                onClick={handleCommitImport}
                className="flex items-center gap-1.5 text-xs px-3.5 py-2 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {ar
                  ? `دمج ${importResult.validCount} منشأة${(importResult.dependenciesValidCount ?? 0) > 0 ? ` و${importResult.dependenciesValidCount} علاقة` : ''} في PostgreSQL`
                  : `Intégrer ${importResult.validCount} actif(s)${(importResult.dependenciesValidCount ?? 0) > 0 ? ` et ${importResult.dependenciesValidCount} dépendance(s)` : ''} dans PostgreSQL`}
              </button>
            )}
          </div>

          {importError && (
            <div className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-md px-3.5 py-2">
              {importError}
            </div>
          )}

          {importResult && (
            <div className="space-y-3 pt-1">
              <div className={`text-xs rounded-md px-3.5 py-2.5 border flex flex-wrap items-center justify-between gap-2 ${
                importResult.insertedCount > 0 || (importResult.dependenciesInsertedCount ?? 0) > 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-blue-50 border-blue-200 text-slate-800'
              }`}>
                <span>
                  {importResult.dryRun
                    ? ar
                      ? `تحقق مسبق ${importResult.format.toUpperCase()} : ${importResult.validCount} منشأة صالحة${(importResult.dependenciesValidCount ?? 0) > 0 ? `، ${importResult.dependenciesValidCount} علاقة صالحة` : ''}، ${importResult.rejectedCount} مرفوض من أصل ${importResult.totalRows}.`
                      : `Pré-validation ${importResult.format.toUpperCase()} : ${importResult.validCount} actif(s) valide(s)${(importResult.dependenciesValidCount ?? 0) > 0 ? `, ${importResult.dependenciesValidCount} dépendance(s) valide(s)` : ''}, ${importResult.rejectedCount} rejeté(s) sur ${importResult.totalRows}.`
                    : ar
                      ? `تم الحفظ في PostgreSQL : ${importResult.insertedCount} منشأة${(importResult.dependenciesInsertedCount ?? 0) > 0 ? ` و${importResult.dependenciesInsertedCount} علاقة` : ''} (${importResult.isSynthetic ? 'اصطناعية' : 'حقيقية قيد المراجعة'}).`
                      : `Import enregistré dans PostgreSQL : ${importResult.insertedCount} actif(s)${(importResult.dependenciesInsertedCount ?? 0) > 0 ? ` et ${importResult.dependenciesInsertedCount} dépendance(s)` : ''} (${importResult.isSynthetic ? 'Synthétique' : 'Réel en revue'}).`}
                </span>
                <span className="font-mono-tab text-[11px] opacity-80" dir="ltr">
                  SHA-256: {importResult.checksumSha256.slice(0, 12)}
                </span>
              </div>

              {importResult.errors.length > 0 && (
                <div className="border border-amber-200 bg-amber-50/70 rounded-md p-3 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">{ar ? 'الصفوف المرفوضة :' : 'Lignes rejetées :'}</div>
                  {importResult.errors.slice(0, 8).map((err, idx) => (
                    <div key={`${err.row}-${idx}`} className="font-mono-tab text-[11px]">
                      {ar ? `الصف ${err.row}` : `Ligne ${err.row}`} : {err.reason}
                    </div>
                  ))}
                </div>
              )}

              {importResult.preview.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-start px-3 py-2 font-medium">{ar ? 'الرمز' : 'Code'}</th>
                        <th className="text-start px-3 py-2 font-medium">{ar ? 'الاسم' : 'Nom'}</th>
                        <th className="text-start px-3 py-2 font-medium">{ar ? 'القطاع · الولاية' : 'Secteur · Wilaya'}</th>
                        <th className="text-start px-3 py-2 font-medium">{ar ? 'الإحداثيات' : 'Coordonnées'}</th>
                        <th className="text-start px-3 py-2 font-medium">{ar ? 'المصدر' : 'Origine'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importResult.preview.slice(0, 6).map((p) => (
                        <tr key={p.code}>
                          <td className="px-3 py-1.5 font-mono-tab text-slate-600">{p.code}</td>
                          <td className="px-3 py-1.5 font-medium text-slate-900">{p.name}</td>
                          <td className="px-3 py-1.5 text-slate-600">{p.sectorCode} · {p.communeName} ({p.wilayaCode})</td>
                          <td className="px-3 py-1.5 font-mono-tab text-slate-600" dir="ltr">
                            {p.lonLat[0].toFixed(4)}, {p.lonLat[1].toFixed(4)}
                          </td>
                          <td className="px-3 py-1.5 text-slate-700">
                            {p.isSynthetic ? (ar ? 'اصطناعية' : 'Synthétique') : ar ? 'حقيقية (قيد المراجعة)' : 'Réel (en revue)'}
                          </td>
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

      {showAdd && (
        <form onSubmit={handleSubmitInfra} className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h3 className="text-sm font-semibold text-slate-900">
              {editingId
                ? ar ? 'تعديل المنشأة' : 'Modifier l’infrastructure'
                : ar ? 'إضافة منشأة جديدة' : 'Nouvelle infrastructure'}
            </h3>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAdd(false);
              }}
              className="p-1 text-slate-400 hover:text-slate-700"
              aria-label={ar ? 'إغلاق النموذج' : 'Fermer le formulaire'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <label className="text-xs text-slate-600 lg:col-span-2">
            {ar ? 'اسم المنشأة' : 'Nom de l’infrastructure'}
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ar ? 'مثال: محطة ثانوية باب الزوار' : 'Ex. Poste secondaire Bab Ezzouar'}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'القطاع' : 'Secteur'}
            <select value={sectorCode} onChange={(e) => setSectorCode(e.target.value)} className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white">
              {sectors.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} — {sectorName(s.code, s.nameFr)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'التصنيف' : 'Classification'}
            <select value={classification} onChange={(e) => setClassification(e.target.value)} className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white">
              <option value="N0_PUBLIC">{ar ? 'N0 عام' : 'N0 Public'}</option>
              <option value="N1_RESTRICTED">{ar ? 'N1 مقيّد' : 'N1 Restreint'}</option>
              <option value="N2_SENSITIVE">{ar ? 'N2 حسّاس' : 'N2 Sensible'}</option>
              <option value="N3_CRITICAL">{ar ? 'N3 حرج' : 'N3 Critique'}</option>
            </select>
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'الولاية' : 'Wilaya'}
            <select
              value={wilayaCode}
              onChange={(e) => {
                setWilayaCode(e.target.value);
                const firstC = communes.find((c) => c.wilayaCode === e.target.value);
                if (firstC) setCommuneCode(firstC.code);
              }}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white"
            >
              {wilayas.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.code} — {wilayaName(w.code, w.nameFr)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'البلدية' : 'Commune'}
            <select value={communeCode} onChange={(e) => setCommuneCode(e.target.value)} className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white">
              {wilayaCommunes.map((c) => <option key={c.code} value={c.code}>{c.nameFr}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'خط الطول (WGS84)' : 'Longitude (WGS84)'}
            <input type="number" step="any" value={lon} onChange={(e) => setLon(Number(e.target.value))} dir="ltr" className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab" />
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'خط العرض (WGS84)' : 'Latitude (WGS84)'}
            <input type="number" step="any" value={lat} onChange={(e) => setLat(Number(e.target.value))} dir="ltr" className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab" />
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'الجهة المسيرة' : 'Gestionnaire'}
            <input
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder={ar ? 'مثال: سونلغاز' : 'Ex. Opérateur énergie'}
              className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'الحالة التشغيلية' : 'État opérationnel'}
            <select value={currentState} onChange={(e) => setCurrentState(e.target.value as OperationalState)} className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white">
              <option value="OPERATIONAL">{ar ? 'قيد الخدمة' : 'Opérationnel'}</option>
              <option value="DEGRADED">{ar ? 'متدهور' : 'Dégradé'}</option>
              <option value="MAINTENANCE">{ar ? 'صيانة' : 'Maintenance'}</option>
              <option value="STANDBY">{ar ? 'احتياطي' : 'En réserve'}</option>
              <option value="OUT_OF_SERVICE">{ar ? 'خارج الخدمة' : 'Hors service'}</option>
            </select>
          </label>
          <label className="text-xs text-slate-600">
            {ar ? 'استقلالية الاحتياطي (س)' : 'Autonomie secours (h)'}
            <input type="number" min={0} max={240} value={autonomyHours} onChange={(e) => setAutonomyHours(Number(e.target.value))} className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono-tab" />
          </label>
          <div className="flex items-end justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAdd(false);
              }}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded hover:bg-slate-50"
            >
              {ar ? 'إلغاء' : 'Annuler'}
            </button>
            <button
              type="submit"
              disabled={busyAction}
              className="px-4 py-1.5 text-xs bg-[#1E40AF] text-white rounded hover:bg-[#1E3A8A] disabled:opacity-50"
            >
              {editingId
                ? ar ? 'حفظ التعديلات' : 'Mettre à jour'
                : ar ? 'حفظ' : 'Enregistrer'}
            </button>
          </div>
        </form>
      )}

      {/* Search & filter bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={ar ? 'البحث بالرمز أو الاسم أو البلدية…' : 'Rechercher par code, nom ou commune…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full ps-9 pe-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1E40AF]"
          />
        </div>
        <select
          value={sectorFilter}
          onChange={(e) => setSectorFilter(e.target.value)}
          className="text-xs bg-white border border-slate-200 rounded-md px-3 py-2 text-slate-700"
        >
          <option value="ALL">{ar ? 'جميع القطاعات' : 'Tous les secteurs'}</option>
          {sectors.map((s) => (
            <option key={s.code} value={s.code}>
              {s.code} — {sectorName(s.code, s.nameFr)}
            </option>
          ))}
        </select>
        <select
          value={wilayaFilter}
          onChange={(e) => setWilayaFilter(e.target.value)}
          className="text-xs bg-white border border-slate-200 rounded-md px-3 py-2 text-slate-700"
        >
          <option value="ALL">{ar ? 'جميع الولايات' : 'Toutes les wilayas'}</option>
          {wilayas.map((w) => (
            <option key={w.code} value={w.code}>
              {w.code} — {wilayaName(w.code, w.nameFr)}
            </option>
          ))}
        </select>
        {(sectorFilter !== 'ALL' || wilayaFilter !== 'ALL' || query.trim() !== '') && (
          <button
            type="button"
            onClick={() => {
              setSectorFilter('ALL');
              setWilayaFilter('ALL');
              setQuery('');
            }}
            className="text-xs px-2.5 py-2 border border-slate-200 bg-white rounded-md text-slate-600 hover:bg-slate-50 whitespace-nowrap"
          >
            {ar ? 'إلغاء التصفية' : 'Réinitialiser filtres'}
          </button>
        )}
      </div>

      {/* Data table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الرمز' : 'Code'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'المنشأة' : 'Infrastructure'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'القطاع · الإقليم' : 'Secteur · Territoire'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'التصنيف' : 'Classification'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'الحرجية' : 'Criticité'}</th>
                <th className="text-end px-3 py-2.5 font-medium">{ar ? 'الجودة' : 'Qualité'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'المصدر' : 'Origine'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'التحقق' : 'Validation'}</th>
                <th className="text-end px-4 py-2.5 font-medium">{ar ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-500">
                    {infrastructures.length === 0
                      ? ar
                        ? 'لا توجد منشآت مسجّلة حالياً.'
                        : 'Aucune infrastructure enregistrée pour le moment.'
                      : ar
                        ? `لا توجد نتائج مطابقة للتصفية الحالية (${infrastructures.length} منشأة متوفرة).`
                        : `Aucun actif ne correspond aux filtres actuels (${infrastructures.length} actif(s) au total).`}
                  </td>
                </tr>
              )}
              {filtered.map((inf) => (
                <tr key={inf.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-mono-tab text-slate-600 whitespace-nowrap">{inf.code}</td>
                  <td className="px-3 py-2.5 font-medium text-slate-900">
                    {inf.name}
                    {inf.redacted && (
                      <span className="text-[11px] font-normal text-amber-700 ms-2">
                        {ar ? '(مخفي)' : '(masqué)'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                    {inf.sectorCode} · {inf.communeName} ({inf.wilayaCode})
                  </td>
                  <td className="px-3 py-2.5 font-mono-tab text-slate-600 whitespace-nowrap">{inf.classification}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-800">{Math.round(inf.assessment.criticality * 100)}%</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-800">{(inf.quality.overall * 100).toFixed(1)}%</td>
                  <td className={`px-3 py-2.5 whitespace-nowrap ${inf.isSynthetic ? 'text-slate-500' : 'text-[#1E40AF] font-medium'}`}>
                    {inf.isSynthetic ? (ar ? 'اصطناعية' : 'Synthétique') : ar ? 'حقيقية ميدانية' : 'Réel terrain'}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <select
                      aria-label={ar ? `حالة التحقق للمنشأة ${inf.code}` : `Statut de validation pour ${inf.code}`}
                      value={
                        inf.validationStatus === 'VALIDATED' || inf.validationStatus === 'REJECTED'
                          ? inf.validationStatus
                          : 'PENDING_REVIEW'
                      }
                      onChange={async (e) => {
                        setFormMsg(null);
                        try {
                          await onValidateInfra(
                            inf.id,
                            e.target.value as 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED',
                          );
                          setFormMsg({
                            type: 'ok',
                            text: ar
                              ? `تم تحديث حالة التحقق للمنشأة ${inf.code}.`
                              : `Statut de validation mis à jour pour ${inf.code}.`,
                          });
                        } catch (err) {
                          setFormMsg({
                            type: 'err',
                            text: err instanceof Error ? err.message : ar ? 'إجراء مرفوض.' : 'Action refusée.',
                          });
                        }
                      }}
                      className={`border border-slate-200 rounded px-2 py-1 text-[11px] bg-white ${
                        inf.validationStatus === 'VALIDATED'
                          ? 'text-emerald-700 font-medium'
                          : inf.validationStatus === 'REJECTED'
                            ? 'text-red-700 font-medium'
                            : 'text-amber-700'
                      }`}
                    >
                      <option value="PENDING_REVIEW">{ar ? 'قيد المراجعة' : 'En revue'}</option>
                      <option value="VALIDATED">{ar ? 'معتمد' : 'Validé'}</option>
                      <option value="REJECTED">{ar ? 'مرفوض' : 'Rejeté'}</option>
                    </select>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-end">
                    {inf.redacted ? (
                      <span className="text-[11px] text-slate-400">—</span>
                    ) : confirmDeleteId === inf.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleConfirmDelete(inf)}
                          className="px-2 py-1 text-[11px] font-medium bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
                        >
                          {ar ? 'تأكيد' : 'Confirmer'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 text-[11px] border border-slate-200 rounded hover:bg-slate-50 text-slate-700"
                        >
                          {ar ? 'إلغاء' : 'Non'}
                        </button>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(inf)}
                          className="p-1.5 text-slate-500 hover:text-[#1E40AF] hover:bg-blue-50 rounded transition-colors"
                          title={ar ? 'تعديل' : 'Modifier'}
                          aria-label={ar ? `تعديل ${inf.code}` : `Modifier ${inf.code}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(inf.id)}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                          title={ar ? 'حذف' : 'Supprimer'}
                          aria-label={ar ? `حذف ${inf.code}` : `Supprimer ${inf.code}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
