import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Database, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { fetchDatabaseResetSummary, resetDatabaseAdmin } from '../api';
import { useUi } from '../i18n/UiContext';
import type { DatabaseResetScope, DatabaseResetSummary } from '../shared/types';

interface ScopeOption {
  id: DatabaseResetScope;
  labelFr: string;
  labelAr: string;
  descFr: string;
  descAr: string;
  group: 'operational' | 'territorial' | 'system';
}

const SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'scenarios',
    labelFr: 'Scénarios & historique de simulations',
    labelAr: 'السيناريوهات وسجلّ المحاكاة',
    descFr: 'Efface les scénarios enregistrés, exécutions, cascades et résultats.',
    descAr: 'حذف السيناريوهات المسجّلة، عمليات التشغيل، التأثيرات المتتالية والنتائج.',
    group: 'operational',
  },
  {
    id: 'dependencies',
    labelFr: 'Dépendances & alternatives',
    labelAr: 'الترابطات والبدائل',
    descFr: 'Efface les liens entre services/infrastructures et les services de secours.',
    descAr: 'حذف الروابط بين الخدمات والمنشآت والخدمات البديلة.',
    group: 'operational',
  },
  {
    id: 'infrastructures',
    labelFr: 'Infrastructures & services',
    labelAr: 'المنشآت والخدمات',
    descFr: 'Efface les actifs, services, géométries et évaluations (inclut les dépendances).',
    descAr: 'حذف المنشآت والخدمات والهندسات والتقييمات (يشمل الترابطات تلقائياً).',
    group: 'operational',
  },
  {
    id: 'continuityMeasures',
    labelFr: 'Mesures de continuité & الصمود',
    labelAr: 'إجراءات الاستمرارية والصمود',
    descFr: 'Efface les mesures de continuité, plans de reprise et indicateurs de résilience.',
    descAr: 'حذف إجراءات الاستمرارية وخطط التعافي ومؤشرات الصمود.',
    group: 'operational',
  },
  {
    id: 'boundaries',
    labelFr: 'Limites administratives (GeoJSON)',
    labelAr: 'الحدود الإدارية (GeoJSON)',
    descFr: 'Efface uniquement les contours SIG des wilayas et communes sans supprimer leurs fiches.',
    descAr: 'حذف حدود الخريطة فقط للولايات والبلديات دون حذف سجلاتها.',
    group: 'territorial',
  },
  {
    id: 'communes',
    labelFr: 'Communes',
    labelAr: 'البلديات',
    descFr: 'Efface toutes les communes et leurs limites (nécessite la suppression des infrastructures).',
    descAr: 'حذف جميع البلديات وحدودها (يتطلب حذف المنشآت أيضاً).',
    group: 'territorial',
  },
  {
    id: 'wilayas',
    labelFr: 'Wilayas',
    labelAr: 'الولايات',
    descFr: 'Efface toutes les wilayas, communes et limites (nécessite la suppression des infrastructures).',
    descAr: 'حذف جميع الولايات والبلديات والحدود (يتطلب حذف المنشآت أيضاً).',
    group: 'territorial',
  },
  {
    id: 'wmsLayers',
    labelFr: 'Couches WMS externes',
    labelAr: 'طبقات WMS الخارجية',
    descFr: 'Efface les connexions aux serveurs cartographiques WMS/GeoServer.',
    descAr: 'حذف اتصالات خوادم الخرائط WMS/GeoServer الخارجية.',
    group: 'system',
  },
  {
    id: 'auditLogs',
    labelFr: 'Journal d’audit',
    labelAr: 'سجلّ التدقيق',
    descFr: 'Vide l’historique d’audit (une nouvelle trace de cette réinitialisation est toujours conservée).',
    descAr: 'تفريغ سجلّ التدقيق (يبقى دائماً أثرٌ جديد لهذه العملية).',
    group: 'system',
  },
];

export function DatabaseResetPanel({
  canExecute,
  onResetCompleted,
}: {
  canExecute: boolean;
  onResetCompleted: () => Promise<void>;
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';

  const [summary, setSummary] = useState<DatabaseResetSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [selected, setSelected] = useState<Set<DatabaseResetScope>>(new Set());
  const [modalOpen, setModalOpen] = useState(false);

  const [approved, setApproved] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    if (!canExecute) return;
    setLoadingSummary(true);
    try {
      const data = await fetchDatabaseResetSummary();
      setSummary(data);
    } catch {
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [canExecute]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const infraCount = summary?.counts.infrastructures ?? 0;

  const toggleScope = (scope: DatabaseResetScope) => {
    setFeedback(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(scope)) {
        next.delete(scope);
        if (scope === 'dependencies') {
          next.delete('infrastructures');
          if (infraCount > 0) {
            next.delete('communes');
            next.delete('wilayas');
          }
        }
        if (scope === 'infrastructures' && infraCount > 0) {
          next.delete('communes');
          next.delete('wilayas');
        }
        if (scope === 'communes') {
          next.delete('wilayas');
        }
      } else {
        next.add(scope);
        if (scope === 'infrastructures') {
          next.add('dependencies');
        }
        if (scope === 'communes' && infraCount > 0) {
          next.add('infrastructures');
          next.add('dependencies');
        }
        if (scope === 'wilayas') {
          next.add('communes');
          if (infraCount > 0) {
            next.add('infrastructures');
            next.add('dependencies');
          }
        }
      }
      return next;
    });
  };

  const selectOperational = () => {
    setFeedback(null);
    setSelected(new Set(['scenarios', 'dependencies', 'infrastructures', 'continuityMeasures']));
  };

  const selectAll = () => {
    setFeedback(null);
    setSelected(new Set(SCOPE_OPTIONS.map((o) => o.id)));
  };

  const clearSelection = () => {
    setSelected(new Set());
    setFeedback(null);
  };

  const selectedOptions = useMemo(
    () => SCOPE_OPTIONS.filter((o) => selected.has(o.id)),
    [selected],
  );

  const expectedKeyword = ar ? 'إعادة التعيين' : 'REINITIALISER';

  const canApproveSubmit =
    approved &&
    password.trim().length > 0 &&
    ['REINITIALISER', 'RÉINITIALISER', 'إعادة التعيين'].includes(confirmText.trim().toUpperCase()) &&
    selected.size > 0 &&
    !busy;

  const openApprovalModal = () => {
    setModalError(null);
    setApproved(false);
    setConfirmText('');
    setPassword('');
    setModalOpen(true);
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canApproveSubmit) return;
    setBusy(true);
    setModalError(null);
    setFeedback(null);

    try {
      const res = await resetDatabaseAdmin({
        scopes: Array.from(selected),
        approved: true,
        confirmationText: confirmText.trim(),
        password,
      });
      setModalOpen(false);
      setPassword('');
      setConfirmText('');
      setApproved(false);
      setSelected(new Set());
      setFeedback({
        type: 'ok',
        text: ar
          ? `تمت إعادة التعيين والموافقة بنجاح (${res.resetScopes.length} فئة${res.postgresApplied ? ' — PostgreSQL والذاكرة' : ''}).`
          : `Réinitialisation approuvée et exécutée (${res.resetScopes.length} catégorie(s)${res.postgresApplied ? ' — PostgreSQL + mémoire' : ' — mémoire'}).`,
      });
      await onResetCompleted();
      await loadSummary();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : ar
            ? 'تعذّرت عملية إعادة التعيين.'
            : 'Échec de la réinitialisation de la base.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-red-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-red-200 bg-red-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-red-700" />
          <div>
            <h3 className="text-sm font-semibold text-red-950">
              {ar
                ? 'إعادة تعيين قاعدة البيانات (انتقائي وبموافقة المدير)'
                : 'Réinitialisation sélective de la base de données (ADMIN_SEC)'}
            </h3>
            <p className="text-[11px] text-red-800/90">
              {ar
                ? 'اختر العناصر المراد حذفها فقط. الحسابات، الأدوار والقطاعات تبقى محفوظة دائماً.'
                : 'Sélectionnez les données à supprimer. Les comptes, rôles RBAC et secteurs sont toujours conservés.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {summary && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-tab px-2.5 py-1 rounded border border-red-200 bg-white text-slate-700">
              <Database className="w-3 h-3 text-slate-500" />
              {summary.postgresConnected
                ? ar ? 'PostgreSQL متصل' : 'PostgreSQL actif'
                : ar ? 'الذاكرة المحلية' : 'Mémoire serveur'}
            </span>
          )}
          <button
            type="button"
            onClick={loadSummary}
            disabled={loadingSummary || !canExecute}
            className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded disabled:opacity-40"
            title={ar ? 'تحديث العدادات' : 'Actualiser les compteurs'}
            aria-label={ar ? 'تحديث العدادات' : 'Actualiser les compteurs'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSummary ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {feedback && (
          <div
            className={`text-xs rounded-md px-4 py-2.5 border ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <button
            type="button"
            disabled={!canExecute}
            onClick={selectOperational}
            className="px-2.5 py-1 rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            {ar ? 'البيانات التشغيلية فقط' : 'Données métier seulement'}
          </button>
          <button
            type="button"
            disabled={!canExecute}
            onClick={selectAll}
            className="px-2.5 py-1 rounded border border-red-200 bg-red-50 text-red-800 hover:bg-red-100 disabled:opacity-40"
          >
            {ar ? 'تحديد الكل' : 'Tout sélectionner'}
          </button>
          <button
            type="button"
            disabled={!canExecute || selected.size === 0}
            onClick={clearSelection}
            className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            {ar ? 'إلغاء التحديد' : 'Tout décocher'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {SCOPE_OPTIONS.map((opt) => {
            const checked = selected.has(opt.id);
            const count = summary?.counts[opt.id];
            return (
              <label
                key={opt.id}
                className={`flex items-start gap-2.5 p-3 rounded-md border cursor-pointer transition-colors ${
                  checked
                    ? 'border-red-400 bg-red-50/50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                } ${!canExecute ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!canExecute}
                  onChange={() => toggleScope(opt.id)}
                  className="mt-0.5 accent-red-600 w-3.5 h-3.5 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-900">
                      {ar ? opt.labelAr : opt.labelFr}
                    </span>
                    <span className="font-mono-tab text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                      {count !== undefined ? count : '—'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    {ar ? opt.descAr : opt.descFr}
                  </p>
                </div>
              </label>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <p className="text-[11px] text-slate-500">
            {canExecute
              ? ar
                ? 'يتطلب هذا الإجراء موافقة صريحة وإدخال كلمة مرور المدير.'
                : 'Cette opération exige une approbation explicite et le mot de passe administrateur.'
              : ar
                ? 'ارجع إلى دور ADMIN_SEC لتنفيذ إعادة التعيين.'
                : 'Revenez en profil actif ADMIN_SEC pour approuver une réinitialisation.'}
          </p>
          <button
            type="button"
            disabled={!canExecute || selected.size === 0}
            onClick={openApprovalModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {ar
              ? `إعادة تعيين المحدّد (${selected.size})…`
              : `Réinitialiser la sélection (${selected.size})…`}
          </button>
        </div>
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-modal-title"
        >
          <form
            onSubmit={handleConfirmReset}
            className="w-full max-w-lg bg-white rounded-lg border border-red-200 shadow-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-700" />
                <h4 id="reset-modal-title" className="text-sm font-semibold text-red-950">
                  {ar ? 'موافقة المدير على إعادة التعيين' : 'Approbation requise — Réinitialisation'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-red-700/70 hover:text-red-900"
                aria-label={ar ? 'إغلاق' : 'Fermer'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-700 leading-relaxed">
                {ar
                  ? 'سيتم حذف البيانات التالية نهائياً من النظام:'
                  : 'Les catégories suivantes seront supprimées définitivement :'}
              </p>

              <ul className="space-y-1 bg-slate-50 border border-slate-200 rounded-md p-3 max-h-40 overflow-y-auto">
                {selectedOptions.map((opt) => (
                  <li key={opt.id} className="flex items-center justify-between gap-2 text-slate-800">
                    <span>• {ar ? opt.labelAr : opt.labelFr}</span>
                    <span className="font-mono-tab text-[11px] text-slate-500">
                      {summary?.counts[opt.id] ?? 0}
                    </span>
                  </li>
                ))}
              </ul>

              {modalError && (
                <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-900">
                  {modalError}
                </div>
              )}

              <label className="flex items-start gap-2 cursor-pointer text-slate-800">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                  className="mt-0.5 accent-red-600 w-3.5 h-3.5 shrink-0"
                />
                <span>
                  {ar
                    ? 'أوافق بصفتي مديراً على الحذف النهائي لهذه البيانات.'
                    : 'J’approuve en tant qu’administrateur la suppression définitive des données sélectionnées.'}
                </span>
              </label>

              <label className="block text-slate-700">
                {ar
                  ? `اكتب « ${expectedKeyword} » للتأكيد :`
                  : `Saisissez « ${expectedKeyword} » pour confirmer :`}
                <input
                  type="text"
                  required
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={expectedKeyword}
                  autoComplete="off"
                  className="mt-1 w-full border border-slate-200 rounded px-3 py-1.5 bg-white font-mono-tab"
                />
              </label>

              <label className="block text-slate-700">
                {ar ? 'كلمة مرور المدير للمصادقة :' : 'Mot de passe administrateur pour valider :'}
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  dir="ltr"
                  className="mt-1 w-full border border-slate-200 rounded px-3 py-1.5 bg-white"
                />
              </label>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-1.5 text-xs border border-slate-200 bg-white text-slate-700 rounded hover:bg-slate-50 disabled:opacity-50"
              >
                {ar ? 'إلغاء' : 'Annuler'}
              </button>
              <button
                type="submit"
                disabled={!canApproveSubmit}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {busy
                  ? ar ? 'جارٍ الحذف…' : 'Réinitialisation…'
                  : ar ? 'موافقة وحذف' : 'Approuver et réinitialiser'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
