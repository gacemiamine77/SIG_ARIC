import { useState } from 'react';
import { Download, Shield } from 'lucide-react';
import type { ActorContext } from '../api';
import { exportGeoJson } from '../api';
import { useUi } from '../i18n/UiContext';
import type { AuditLogEntry, DataVersion, RoleCode, RoleDefinition, Wilaya } from '../shared/types';

const ROLE_AR: Record<string, { name: string; desc: string }> = {
  ADMIN_SEC: { name: 'مدير الأمن', desc: 'وصول كامل N0–N3، إدارة المرجع والمحاكاة وسجل التدقيق.' },
  MODELER: { name: 'منمذج المرونة', desc: 'نمذجة الترابطات وتشغيل المحاكاة وتحليل N0–N3.' },
  ANALYST_GIS: { name: 'محلّل SIG والجرد', desc: 'تحديث البيانات الجغرافية وضبط الجودة والروابط الوظيفية (N0–N2).' },
  DECISION: { name: 'صاحب قرار إقليمي', desc: 'الاطلاع على الخرائط والنتائج والتقارير حسب الولاية (N0–N2).' },
  AUDITOR: { name: 'مدقّق قراءة فقط', desc: 'مراجعة السجلات والإصدارات المثبّتة والبيانات غير الحسّاسة (N0–N1).' },
};

export function GovernanceView({
  actor,
  onActorChange,
  roles,
  wilayas,
  dataVersions,
  auditLogs,
  auditError,
  onRefreshAudit,
}: {
  actor: ActorContext;
  onActorChange: (next: ActorContext) => void;
  roles: RoleDefinition[];
  wilayas: Wilaya[];
  dataVersions: DataVersion[];
  auditLogs: AuditLogEntry[];
  auditError: string | null;
  onRefreshAudit: () => Promise<void>;
}) {
  const { lang, wilayaName } = useUi();
  const ar = lang === 'ar';
  const [exportMsg, setExportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleExport = async () => {
    setExportMsg(null);
    try {
      const geojson = (await exportGeoJson(actor)) as { metadata?: { isSynthetic?: boolean } };
      const allSynthetic = geojson?.metadata?.isSynthetic !== false;
      const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/geo+json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = allSynthetic ? 'sigaric-pilot-synthetic.geojson' : 'sigaric-export-mixte.geojson';
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg({
        type: 'ok',
        text: ar
          ? `تم إنشاء تصدير GeoJSON (${allSynthetic ? 'اصطناعي' : 'مختلط حقيقي/اصطناعي'}) مع علامة مائية وتوثيقه في سجل التدقيق.`
          : `Export GeoJSON (${allSynthetic ? 'synthétique' : 'mixte réel/synthétique'}) généré avec filigrane et tracé dans le journal d’audit.`,
      });
      await onRefreshAudit();
    } catch (err) {
      setExportMsg({ type: 'err', text: err instanceof Error ? err.message : ar ? 'تم رفض التصدير.' : 'Export refusé.' });
      await onRefreshAudit();
    }
  };

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'الحوكمة والأمن وقابلية التتبّع (M1)' : 'Gouvernance, sécurité & traçabilité (M1)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar
              ? 'محاكاة تفاعلية للتحكم في الوصول RBAC + ABAC (الدور × الولاية × التصنيف N0–N3) وسجل التدقيق غير القابل للتعديل.'
              : 'Simulation interactive du contrôle d’accès RBAC + ABAC (rôle × wilaya × classification N0–N3) et journal d’audit immuable.'}
          </p>
        </div>
        <button
          onClick={handleExport}
          className="flex items-center gap-1.5 text-xs px-3.5 py-2 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          {ar ? 'تصدير GeoJSON محكوم' : 'Exporter GeoJSON contrôlé'}
        </button>
      </div>

      {exportMsg && (
        <div className={`text-xs rounded-md px-4 py-2.5 border ${exportMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
          {exportMsg.text}
        </div>
      )}

      {/* Role & territorial scope switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1E40AF]" />
            <h3 className="text-sm font-semibold text-slate-900">
              {ar ? 'الملف النشط والنطاق الجغرافي (ABAC)' : 'Profil actif & portée territoriale (ABAC)'}
            </h3>
          </div>
          <select
            aria-label={ar ? 'نطاق الولاية' : 'Portée wilaya'}
            value={actor.wilayaScope}
            onChange={(e) => onActorChange({ ...actor, wilayaScope: e.target.value })}
            className="text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-white text-slate-700"
          >
            <option value="">{ar ? 'النطاق الوطني (3 ولايات تجريبية)' : 'Portée nationale (3 wilayas pilotes)'}</option>
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {ar ? `مقيّد بـ ${w.code} — ${wilayaName(w.code, w.nameFr)}` : `Restreint à ${w.code} — ${w.nameFr}`}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
          {roles.map((r) => {
            const active = actor.role === r.code;
            const localized = ar ? ROLE_AR[r.code] : null;
            return (
              <button
                key={r.code}
                type="button"
                onClick={() => onActorChange({ ...actor, role: r.code as RoleCode })}
                className={`text-start p-3 rounded-md border transition-colors ${
                  active ? 'border-[#1E40AF] bg-blue-50/50' : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="font-mono-tab text-[11px] font-semibold text-[#1E40AF]">{r.code}</div>
                <div className="text-xs font-medium text-slate-900 mt-0.5">{localized?.name ?? r.nameFr}</div>
                <div className="text-[11px] text-slate-500 mt-1 leading-snug">{localized?.desc ?? r.description}</div>
                <div className="text-[10px] font-mono-tab text-slate-500 mt-2">
                  {ar ? `الأقصى : ${r.maxClassification}` : `Max : ${r.maxClassification}`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Data versions */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'إصدارات البيانات وفصل DEMO / PROD' : 'Versions de données & séparation DEMO / PROD'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'وسم الإصدار' : 'Tag de version'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'البيئة' : 'Environnement'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الحالة' : 'Statut'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الطبيعة' : 'Nature'}</th>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الوصف' : 'Description'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dataVersions.map((v) => (
                <tr key={v.versionTag}>
                  <td className="px-4 py-2.5 font-mono-tab text-slate-900">{v.versionTag}</td>
                  <td className="px-3 py-2.5 font-mono-tab text-slate-600">{v.environment}</td>
                  <td className="px-3 py-2.5 text-slate-700">
                    {v.isFrozen ? (ar ? 'مثبّت (غير قابل للتعديل)' : 'Figée (immuable)') : ar ? 'مفتوح' : 'Ouverte'}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">
                    {v.isSynthetic ? (ar ? 'اصطناعية' : 'Synthétique') : ar ? 'تشغيلية' : 'Opérationnelle'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{v.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable audit log */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'سجل التدقيق غير القابل للتعديل (إضافة فقط)' : 'Journal d’audit immuable (append-only)'}
          </h3>
          <span className="text-[11px] text-slate-500">
            {ar ? 'الاستشارات والمحاكاة والتصدير وعمليات الرفض' : 'Consultations, simulations, exports et refus d’accès'}
          </span>
        </div>
        {auditError ? (
          <div className="p-5 text-xs text-amber-900 bg-amber-50">
            {ar ? `تم رفض الوصول من الخادم : ${auditError}` : `Accès refusé par le serveur : ${auditError}`}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[340px]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="text-start px-4 py-2.5 font-medium">{ar ? 'التاريخ والوقت' : 'Horodatage'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الدور' : 'Rôle'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'العملية' : 'Action'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الوحدة' : 'Module'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'النتيجة' : 'Résultat'}</th>
                  <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الملخص' : 'Résumé'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2 font-mono-tab text-slate-500 whitespace-nowrap">
                      {new Date(entry.occurredAt).toLocaleString(ar ? 'ar-DZ' : 'fr-FR')}
                    </td>
                    <td className="px-3 py-2 font-mono-tab text-slate-800 whitespace-nowrap">{entry.actorRole}</td>
                    <td className="px-3 py-2 font-mono-tab text-slate-700 whitespace-nowrap">{entry.action}</td>
                    <td className="px-3 py-2 font-mono-tab text-slate-500 whitespace-nowrap">{entry.moduleCode}</td>
                    <td className={`px-3 py-2 font-medium whitespace-nowrap ${entry.outcome === 'SUCCESS' ? 'text-emerald-700' : 'text-red-700'}`}>
                      {entry.outcome === 'SUCCESS' ? (ar ? 'مسموح' : 'Autorisé') : ar ? 'مرفوض' : 'Refusé'}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{entry.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
