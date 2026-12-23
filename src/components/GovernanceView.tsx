import { useCallback, useEffect, useState } from 'react';
import { Download, KeyRound, MapPin, Pencil, Plus, Save, Shield, Trash2, Users, X } from 'lucide-react';
import {
  type ActorContext,
  type AuthUser,
  createUserAccount,
  deleteUserAccount,
  exportGeoJson,
  fetchUsers,
  updateRoleConfig,
  updateUserAccount,
} from '../api';
import { useUi } from '../i18n/UiContext';
import type {
  AuditLogEntry,
  Commune,
  DataVersion,
  ManagedUserAccount,
  RoleCode,
  RoleDefinition,
  SecurityClassification,
  Wilaya,
} from '../shared/types';
import { DatabaseResetPanel } from './DatabaseResetPanel';
import { ReferenceConfigPanel } from './ReferenceConfigPanel';

const ROLE_AR: Record<string, { name: string; desc: string }> = {
  ADMIN_SEC: { name: 'مدير الأمن', desc: 'وصول كامل N0–N3، إدارة المرجع والمحاكاة وسجل التدقيق.' },
  MODELER: { name: 'منمذج الصمود', desc: 'نمذجة الترابطات وتشغيل المحاكاة وتحليل N0–N3.' },
  ANALYST_GIS: { name: 'محلّل SIG والجرد', desc: 'تحديث البيانات الجغرافية وضبط الجودة والروابط الوظيفية (N0–N2).' },
  DECISION: { name: 'صاحب قرار إقليمي', desc: 'الاطلاع على الخرائط والنتائج والتقارير حسب الولاية (N0–N2).' },
  AUDITOR: { name: 'مدقّق قراءة فقط', desc: 'مراجعة السجلات والإصدارات المثبّتة والبيانات غير الحسّاسة (N0–N1).' },
};

const ALL_PERMISSIONS: Array<{ code: string; fr: string; ar: string }> = [
  { code: 'governance:manage', fr: 'Administration', ar: 'الإدارة' },
  { code: 'inventory:write', fr: 'Actifs (écrit.)', ar: 'تعديل المنشآت' },
  { code: 'network:write', fr: 'Liens (écrit.)', ar: 'تعديل الروابط' },
  { code: 'simulation:run', fr: 'Simulation', ar: 'المحاكاة' },
  { code: 'audit:read', fr: 'Audit (lect.)', ar: 'قراءة التدقيق' },
  { code: 'export:n1', fr: 'Export N1', ar: 'تصدير N1' },
  { code: 'export:n2', fr: 'Export N2', ar: 'تصدير N2' },
  { code: 'export:n3', fr: 'Export N3', ar: 'تصدير N3' },
];

const CLASS_OPTIONS: SecurityClassification[] = [
  'N0_PUBLIC',
  'N1_RESTRICTED',
  'N2_SENSITIVE',
  'N3_CRITICAL',
];

export function GovernanceView({
  actor,
  authUser,
  onActorChange,
  roles,
  wilayas,
  communes,
  dataVersions,
  auditLogs,
  auditError,
  onRefreshAudit,
  onRolesChanged,
  onReferenceChanged,
}: {
  actor: ActorContext;
  authUser: AuthUser;
  onActorChange: (next: ActorContext) => void | Promise<void>;
  roles: RoleDefinition[];
  wilayas: Wilaya[];
  communes: Commune[];
  dataVersions: DataVersion[];
  auditLogs: AuditLogEntry[];
  auditError: string | null;
  onRefreshAudit: () => Promise<void>;
  onRolesChanged: () => Promise<void>;
  onReferenceChanged: () => Promise<void>;
}) {
  const { lang, wilayaName } = useUi();
  const ar = lang === 'ar';

  const isBaseAdmin = authUser.baseRole === 'ADMIN_SEC';
  const canMutateRbac = authUser.baseRole === 'ADMIN_SEC' && authUser.role === 'ADMIN_SEC';
  const [subTab, setSubTab] = useState<'rbac' | 'config'>('rbac');

  const [exportMsg, setExportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [adminMsg, setAdminMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // User accounts state
  const [users, setUsers] = useState<ManagedUserAccount[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [showUserForm, setShowUserForm] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [userBusy, setUserBusy] = useState(false);

  const [formUsername, setFormUsername] = useState('');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState<RoleCode>('ANALYST_GIS');
  const [formWilaya, setFormWilaya] = useState('');
  const [formActive, setFormActive] = useState(true);

  // Role permission drafts
  const [roleDrafts, setRoleDrafts] = useState<Record<string, { maxClassification: SecurityClassification; permissions: string[] }>>({});
  const [savingRoleCode, setSavingRoleCode] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, { maxClassification: SecurityClassification; permissions: string[] }> = {};
    for (const r of roles) {
      next[r.code] = {
        maxClassification: r.maxClassification,
        permissions: [...r.permissions],
      };
    }
    setRoleDrafts(next);
  }, [roles]);

  const loadUsers = useCallback(async () => {
    if (!isBaseAdmin) {
      setUsers([]);
      return;
    }
    setUsersLoading(true);
    try {
      const res = await fetchUsers();
      setUsers(res.items);
    } catch {
      setUsers([]);
    } finally {
      setUsersLoading(false);
    }
  }, [isBaseAdmin]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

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

  const resetUserForm = () => {
    setEditingUserId(null);
    setFormUsername('');
    setFormDisplayName('');
    setFormPassword('');
    setFormRole('ANALYST_GIS');
    setFormWilaya('');
    setFormActive(true);
  };

  const startEditUser = (u: ManagedUserAccount) => {
    setConfirmDeleteId(null);
    setEditingUserId(u.id);
    setFormUsername(u.username);
    setFormDisplayName(u.displayName);
    setFormPassword('');
    setFormRole(u.role);
    setFormWilaya(u.wilayaScope);
    setFormActive(u.active);
    setShowUserForm(true);
    setAdminMsg(null);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminMsg(null);
    setUserBusy(true);
    try {
      if (editingUserId) {
        await updateUserAccount(editingUserId, {
          displayName: formDisplayName.trim(),
          role: formRole,
          wilayaScope: formWilaya,
          active: formActive,
          ...(formPassword ? { password: formPassword } : {}),
        });
        setAdminMsg({
          type: 'ok',
          text: ar ? 'تم تحديث الحساب والصلاحيات.' : 'Compte et rôle mis à jour.',
        });
      } else {
        await createUserAccount({
          username: formUsername.trim(),
          displayName: formDisplayName.trim() || formUsername.trim(),
          password: formPassword,
          role: formRole,
          wilayaScope: formWilaya,
          active: formActive,
        });
        setAdminMsg({
          type: 'ok',
          text: ar ? 'تم إنشاء الحساب بنجاح.' : 'Compte utilisateur créé avec succès.',
        });
      }
      resetUserForm();
      setShowUserForm(false);
      await loadUsers();
      await onRefreshAudit();
    } catch (err) {
      setAdminMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر حفظ الحساب.' : 'Impossible d’enregistrer le compte.',
      });
    } finally {
      setUserBusy(false);
    }
  };

  const handleDeleteUser = async (u: ManagedUserAccount) => {
    setAdminMsg(null);
    setUserBusy(true);
    try {
      await deleteUserAccount(u.id);
      setConfirmDeleteId(null);
      if (editingUserId === u.id) {
        resetUserForm();
        setShowUserForm(false);
      }
      setAdminMsg({
        type: 'ok',
        text: ar ? `تم حذف الحساب ${u.username}.` : `Compte ${u.username} supprimé.`,
      });
      await loadUsers();
      await onRefreshAudit();
    } catch (err) {
      setAdminMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر الحذف.' : 'Suppression refusée.',
      });
    } finally {
      setUserBusy(false);
    }
  };

  const toggleRolePermission = (roleCode: RoleCode, permCode: string) => {
    if (roleCode === 'ADMIN_SEC' && permCode === 'governance:manage') return;
    setRoleDrafts((prev) => {
      const current = prev[roleCode];
      if (!current) return prev;
      const has = current.permissions.includes(permCode);
      const nextPerms = has
        ? current.permissions.filter((p) => p !== permCode)
        : [...current.permissions, permCode];
      return {
        ...prev,
        [roleCode]: { ...current, permissions: nextPerms },
      };
    });
  };

  const changeRoleMaxClass = (roleCode: RoleCode, nextClass: SecurityClassification) => {
    if (roleCode === 'ADMIN_SEC') return;
    setRoleDrafts((prev) => {
      const current = prev[roleCode];
      if (!current) return prev;
      return {
        ...prev,
        [roleCode]: { ...current, maxClassification: nextClass },
      };
    });
  };

  const handleSaveRole = async (roleCode: RoleCode) => {
    const draft = roleDrafts[roleCode];
    if (!draft) return;
    setAdminMsg(null);
    setSavingRoleCode(roleCode);
    try {
      await updateRoleConfig(roleCode, draft);
      setAdminMsg({
        type: 'ok',
        text: ar
          ? `تم تحديث صلاحيات الدور ${roleCode}.`
          : `Permissions du rôle ${roleCode} enregistrées.`,
      });
      await onRolesChanged();
    } catch (err) {
      setAdminMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر تحديث الدور.' : 'Échec de mise à jour du rôle.',
      });
    } finally {
      setSavingRoleCode(null);
    }
  };

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {ar ? 'الإدارة، الأدوار والحسابات (M1)' : 'Administration, rôles & comptes (M1)'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {ar
              ? 'إدارة المستخدمين وتخصيص الأدوار (RBAC/ABAC)، الحدود البلدية والولايات، ومصفوفة الصلاحيات (N0–N3) وسجل التدقيق.'
              : 'Attribution des rôles (Admin, Modélisateur, Analyste SIG, Décideur, Auditeur), limites communales & wilayas, permissions N0–N3 et journal d’audit.'}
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

      {/* Sub-navigation: RBAC vs Territorial Configuration */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setSubTab('rbac')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            subTab === 'rbac' ? 'bg-white text-[#1E40AF] shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          {ar ? 'الأدوار والحسابات والتدقيق' : 'Rôles, comptes & audit'}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('config')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            subTab === 'config' ? 'bg-white text-[#1E40AF] shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          {ar
            ? `الولايات والبلديات والحدود (${communes.length})`
            : `Wilayas, communes & limites (${communes.length})`}
        </button>
      </div>

      {subTab === 'config' ? (
        <ReferenceConfigPanel
          wilayas={wilayas}
          communes={communes}
          canEdit={canMutateRbac}
          onChanged={onReferenceChanged}
        />
      ) : (
        <>

      {exportMsg && (
        <div className={`text-xs rounded-md px-4 py-2.5 border ${exportMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
          {exportMsg.text}
        </div>
      )}

      {adminMsg && (
        <div className={`text-xs rounded-md px-4 py-2.5 border ${adminMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
          {adminMsg.text}
        </div>
      )}

      {isBaseAdmin && !canMutateRbac && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs rounded-md px-4 py-3 border border-amber-200 bg-amber-50 text-amber-900">
          <span>
            {ar
              ? `أنت تعاين حالياً بصلاحية ${authUser.role}. للعودة إلى تعديل الحسابات ومصفوفة الأدوار، ارجع إلى ADMIN_SEC.`
              : `Vous prévisualisez actuellement le profil ${authUser.role}. Revenez en ADMIN_SEC pour créer des comptes ou modifier les rôles.`}
          </span>
          <button
            type="button"
            onClick={() => onActorChange({ role: 'ADMIN_SEC', wilayaScope: '' })}
            className="px-3 py-1.5 bg-[#1E40AF] text-white rounded-md text-xs font-medium hover:bg-[#1E3A8A] whitespace-nowrap"
          >
            {ar ? 'العودة إلى ADMIN_SEC' : 'Revenir en ADMIN_SEC'}
          </button>
        </div>
      )}

      {/* Role & territorial scope switcher (simulation for admin, info for other users) */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1E40AF]" />
            <h3 className="text-sm font-semibold text-slate-900">
              {isBaseAdmin
                ? ar ? 'معاينة سريعة لدور ونطاق جغرافي (RBAC + ABAC)' : 'Aperçu rapide d’un rôle & portée territoriale (RBAC + ABAC)'
                : ar ? 'الدور الحالي والنطاق المخصّص لك' : 'Votre rôle actif & portée territoriale'}
            </h3>
          </div>
          <select
            aria-label={ar ? 'نطاق الولاية' : 'Portée wilaya'}
            value={actor.wilayaScope}
            disabled={!isBaseAdmin}
            onChange={(e) => onActorChange({ ...actor, wilayaScope: e.target.value })}
            className="text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-white text-slate-700 disabled:opacity-60"
          >
            <option value="">
              {ar ? `النطاق الوطني (${wilayas.length} ولايات)` : `Portée nationale (${wilayas.length} wilayas)`}
            </option>
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {ar ? `مقيّد بـ ${w.code} — ${wilayaName(w.code, w.nameFr, w.nameAr)}` : `Restreint à ${w.code} — ${w.nameFr}`}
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
                disabled={!isBaseAdmin}
                onClick={() => onActorChange({ ...actor, role: r.code as RoleCode })}
                className={`text-start p-3 rounded-md border transition-colors disabled:cursor-default ${
                  active ? 'border-[#1E40AF] bg-blue-50/50' : 'border-slate-200 hover:border-slate-300 bg-white'
                } ${!isBaseAdmin && !active ? 'opacity-55' : ''}`}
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

      {/* User accounts & role assignment */}
      {isBaseAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#1E40AF]" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {ar ? 'إدارة الحسابات وتعيين الأدوار' : 'Comptes utilisateurs & attribution des rôles'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {ar
                    ? 'أنشئ حسابات مخصّصة لكل دور (محلّل SIG، منمذج، صاحب قرار، مدقّق). تُحفظ مؤقتاً في ذاكرة الخادم.'
                    : 'Créez des comptes dédiés par rôle (Modélisateur, Analyste SIG, Décideur, Auditeur). Stockés en mémoire serveur dans ce prototype.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!canMutateRbac}
              onClick={() => {
                if (showUserForm && !editingUserId) {
                  setShowUserForm(false);
                } else {
                  resetUserForm();
                  setShowUserForm(true);
                  setAdminMsg(null);
                }
              }}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-[#1E40AF] text-white rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {ar ? 'إضافة مستخدم' : 'Nouvel utilisateur'}
            </button>
          </div>

          {showUserForm && canMutateRbac && (
            <form onSubmit={handleSaveUser} className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between pb-2 border-b border-slate-200">
                <span className="font-semibold text-slate-900">
                  {editingUserId
                    ? ar ? 'تعديل حساب المستخدم' : 'Modifier le compte utilisateur'
                    : ar ? 'إنشاء حساب مستخدم جديد' : 'Créer un compte utilisateur'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    resetUserForm();
                    setShowUserForm(false);
                  }}
                  className="p-1 text-slate-400 hover:text-slate-700"
                  aria-label={ar ? 'إغلاق' : 'Fermer'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="text-slate-700">
                {ar ? 'اسم المستخدم (الدخول)' : 'Identifiant de connexion'}
                <input
                  required
                  disabled={Boolean(editingUserId)}
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value)}
                  placeholder="ex. analyste_sig"
                  dir="ltr"
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white font-mono-tab disabled:bg-slate-100 disabled:text-slate-500"
                />
              </label>

              <label className="text-slate-700">
                {ar ? 'الاسم الكامل' : 'Nom complet'}
                <input
                  value={formDisplayName}
                  onChange={(e) => setFormDisplayName(e.target.value)}
                  placeholder={ar ? 'مثال: أمينة ب.' : 'Ex. Nadia Benali'}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
                />
              </label>

              <label className="text-slate-700">
                {editingUserId
                  ? ar ? 'كلمة مرور جديدة (اختياري)' : 'Nouveau mot de passe (optionnel)'
                  : ar ? 'كلمة المرور (8 أحرف على الأقل)' : 'Mot de passe (min. 8 car.)'}
                <input
                  type="password"
                  required={!editingUserId}
                  minLength={editingUserId ? 0 : 8}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  autoComplete="new-password"
                  dir="ltr"
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
                />
              </label>

              <label className="text-slate-700">
                {ar ? 'الدور (RBAC)' : 'Rôle (RBAC)'}
                <select
                  value={formRole}
                  onChange={(e) => setFormRole(e.target.value as RoleCode)}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
                >
                  {roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.code} — {ar ? ROLE_AR[r.code]?.name ?? r.nameFr : r.nameFr}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-slate-700">
                {ar ? 'النطاق الجغرافي (ABAC)' : 'Portée wilaya (ABAC)'}
                <select
                  value={formWilaya}
                  onChange={(e) => setFormWilaya(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="">{ar ? 'النطاق الوطني (الكل)' : 'Portée nationale (toutes)'}</option>
                  {wilayas.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.code} — {wilayaName(w.code, w.nameFr)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-end justify-between gap-2 pb-1">
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    className="accent-[#1E40AF]"
                  />
                  {ar ? 'حساب نشط' : 'Compte actif'}
                </label>

                <button
                  type="submit"
                  disabled={userBusy}
                  className="px-4 py-1.5 bg-[#1E40AF] text-white rounded hover:bg-[#1E3A8A] disabled:opacity-50 font-medium whitespace-nowrap"
                >
                  {editingUserId
                    ? ar ? 'تحديث' : 'Enregistrer'
                    : ar ? 'إنشاء الحساب' : 'Créer'}
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-start px-4 py-2.5 font-medium">{ar ? 'المستخدم' : 'Identifiant'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الاسم' : 'Nom'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الدور' : 'Rôle'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'النطاق' : 'Portée'}</th>
                  <th className="text-start px-3 py-2.5 font-medium">{ar ? 'الحالة' : 'Statut'}</th>
                  <th className="text-end px-4 py-2.5 font-medium">{ar ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usersLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-4 text-slate-500">
                      {ar ? 'جارٍ التحميل…' : 'Chargement…'}
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono-tab text-slate-900 whitespace-nowrap">{u.username}</td>
                      <td className="px-3 py-2.5 text-slate-800">{u.displayName}</td>
                      <td className="px-3 py-2.5 font-mono-tab text-[#1E40AF] font-medium whitespace-nowrap">{u.role}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {u.wilayaScope ? `W${u.wilayaScope} — ${wilayaName(u.wilayaScope, u.wilayaScope)}` : ar ? 'وطني' : 'National'}
                      </td>
                      <td className={`px-3 py-2.5 font-medium whitespace-nowrap ${u.active ? 'text-emerald-700' : 'text-slate-400'}`}>
                        {u.active ? (ar ? 'نشط' : 'Actif') : ar ? 'معطّل' : 'Désactivé'}
                      </td>
                      <td className="px-4 py-2 text-end whitespace-nowrap">
                        {u.isPrimaryAdmin ? (
                          <span className="text-[11px] text-slate-400">
                            {ar ? 'المدير الأساسي' : 'Principal'}
                          </span>
                        ) : confirmDeleteId === u.id ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={userBusy}
                              onClick={() => handleDeleteUser(u)}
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
                              disabled={!canMutateRbac}
                              onClick={() => startEditUser(u)}
                              className="p-1.5 text-slate-500 hover:text-[#1E40AF] hover:bg-blue-50 rounded disabled:opacity-40"
                              title={ar ? 'تعديل' : 'Modifier'}
                              aria-label={ar ? `تعديل ${u.username}` : `Modifier ${u.username}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={!canMutateRbac}
                              onClick={() => setConfirmDeleteId(u.id)}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded disabled:opacity-40"
                              title={ar ? 'حذف' : 'Supprimer'}
                              aria-label={ar ? `حذف ${u.username}` : `Supprimer ${u.username}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Editable RBAC role matrix */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#1E40AF]" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {ar ? 'مصفوفة صلاحيات الأدوار (RBAC)' : 'Matrice des permissions par rôle (RBAC)'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {ar
                ? 'اضبط السقف الأمني (N0–N3) والعمليات المسموحة لكل دور. يحتفظ ADMIN_SEC بصلاحية الحوكمة ومستوى N3.'
                : 'Configurez le plafond de classification (N0–N3) et les droits de chaque rôle. ADMIN_SEC conserve toujours le droit de gouvernance et N3.'}
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{ar ? 'الدور' : 'Rôle'}</th>
                <th className="text-start px-3 py-2.5 font-medium">{ar ? 'التصنيف الأقصى' : 'Max'}</th>
                {ALL_PERMISSIONS.map((perm) => (
                  <th key={perm.code} className="text-center px-2 py-2.5 font-medium whitespace-nowrap">
                    {ar ? perm.ar : perm.fr}
                  </th>
                ))}
                {canMutateRbac && <th className="text-end px-4 py-2.5 font-medium">{ar ? 'حفظ' : 'Action'}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roles.map((r) => {
                const draft = roleDrafts[r.code] ?? { maxClassification: r.maxClassification, permissions: r.permissions };
                const isAdminRow = r.code === 'ADMIN_SEC';
                return (
                  <tr key={r.code} className="hover:bg-slate-50/50">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="font-mono-tab font-semibold text-slate-900">{r.code}</div>
                      <div className="text-[11px] text-slate-500">{ar ? ROLE_AR[r.code]?.name ?? r.nameFr : r.nameFr}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={draft.maxClassification}
                        disabled={!canMutateRbac || isAdminRow}
                        onChange={(e) => changeRoleMaxClass(r.code, e.target.value as SecurityClassification)}
                        className="border border-slate-200 rounded px-2 py-1 text-[11px] font-mono-tab bg-white disabled:opacity-60"
                      >
                        {CLASS_OPTIONS.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </td>
                    {ALL_PERMISSIONS.map((perm) => {
                      const checked = draft.permissions.includes(perm.code);
                      const locked = isAdminRow && perm.code === 'governance:manage';
                      return (
                        <td key={perm.code} className="px-2 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!canMutateRbac || locked}
                            onChange={() => toggleRolePermission(r.code, perm.code)}
                            aria-label={`${r.code} ${perm.code}`}
                            className="accent-[#1E40AF] w-3.5 h-3.5 disabled:opacity-60"
                          />
                        </td>
                      );
                    })}
                    {canMutateRbac && (
                      <td className="px-4 py-2.5 text-end whitespace-nowrap">
                        <button
                          type="button"
                          disabled={savingRoleCode === r.code}
                          onClick={() => handleSaveRole(r.code)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#1E40AF]/40 text-[#1E40AF] bg-blue-50 rounded hover:bg-blue-100 disabled:opacity-50"
                        >
                          <Save className="w-3 h-3" />
                          {savingRoleCode === r.code
                            ? ar ? '…' : '…'
                            : ar ? 'حفظ' : 'Enregistrer'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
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

      {isBaseAdmin && (
        <DatabaseResetPanel
          canExecute={canMutateRbac}
          onResetCompleted={async () => {
            await onReferenceChanged();
            await onRefreshAudit();
          }}
        />
      )}
        </>
      )}
    </div>
  );
}
