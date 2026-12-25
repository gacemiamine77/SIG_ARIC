import { Fragment, useState } from 'react';
import { RotateCcw, Shield, ShieldCheck, SlidersHorizontal, Trash2, Users } from 'lucide-react';
import {
  AGENCY_LIST,
  type AgencyOverrideParams,
  INTERVENTION_AGENCIES,
  INTERVENTION_STATUS_META,
  createIntervention,
  resolveInterventionParams,
} from '../shared/interventions';
import type {
  CrisisInterventionInput,
  InfrastructureRecord,
  InterventionAgency,
  InterventionEffectSummary,
  InterventionStatus,
  ServiceRecord,
} from '../shared/types';

function isUnitCustomized(iv: CrisisInterventionInput): boolean {
  const base = INTERVENTION_AGENCIES[iv.agency];
  const cur = resolveInterventionParams(iv);
  return (
    Math.abs(cur.restorationSpeedup - base.restorationSpeedup) > 0.001 ||
    Math.abs(cur.autonomyBonusHours - base.autonomyBonusHours) > 0.01 ||
    Math.abs(cur.sabotageMitigation - base.sabotageMitigation) > 0.001 ||
    Math.abs(cur.secondStrikeMitigation - base.secondStrikeMitigation) > 0.001 ||
    cur.perimeterRadiusM !== base.perimeterRadiusM
  );
}

export function CrisisInterventionsPanel({
  infrastructures,
  services,
  defaultTargetInfraId,
  interventions,
  onChange,
  summary,
  isArabic,
  onDeployFullResponse,
}: {
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  defaultTargetInfraId: string;
  interventions: CrisisInterventionInput[];
  onChange: (next: CrisisInterventionInput[]) => void;
  summary?: InterventionEffectSummary;
  isArabic: boolean;
  onDeployFullResponse?: () => void;
}) {
  const [expandedUnitId, setExpandedUnitId] = useState<string | null>(null);
  const [showAgencyTemplates, setShowAgencyTemplates] = useState(false);
  const [agencyOverrides, setAgencyOverrides] = useState<
    Partial<Record<InterventionAgency, Partial<AgencyOverrideParams>>>
  >({});

  const resolveDefaultInfra = () =>
    defaultTargetInfraId || infrastructures[0]?.id || '';

  const resolveServiceForInfra = (infraId: string) =>
    services.find((s) => s.infrastructureId === infraId)?.id;

  const handleQuickAdd = (agency: InterventionAgency) => {
    const infraId = resolveDefaultInfra();
    if (!infraId) return;
    const item = createIntervention(
      agency,
      infraId,
      resolveServiceForInfra(infraId),
      agencyOverrides,
    );
    onChange([...interventions, item]);
  };

  const handleUpdate = (id: string, patch: Partial<CrisisInterventionInput>) => {
    onChange(
      interventions.map((iv) => (iv.id === id ? { ...iv, ...patch } : iv)),
    );
  };

  const handleResetUnit = (id: string) => {
    onChange(
      interventions.map((iv) => {
        if (iv.id !== id) return iv;
        const base = INTERVENTION_AGENCIES[iv.agency];
        return {
          ...iv,
          arrivalMin: base.defaultArrivalMin,
          restorationSpeedup: base.restorationSpeedup,
          autonomyBonusHours: base.autonomyBonusHours,
          sabotageMitigation: base.sabotageMitigation,
          secondStrikeMitigation: base.secondStrikeMitigation,
          perimeterRadiusM: base.perimeterRadiusM,
        };
      }),
    );
  };

  const handleUpdateAgencyTemplate = (
    agency: InterventionAgency,
    patch: Partial<AgencyOverrideParams>,
  ) => {
    setAgencyOverrides((prev) => ({
      ...prev,
      [agency]: {
        ...(prev[agency] ?? {}),
        ...patch,
      },
    }));
  };

  const handleApplyTemplatesToDeployed = () => {
    onChange(
      interventions.map((iv) => {
        const ov = agencyOverrides[iv.agency];
        if (!ov) return iv;
        return { ...iv, ...ov };
      }),
    );
  };

  const handleResetAllTemplates = () => {
    setAgencyOverrides({});
    onChange(
      interventions.map((iv) => {
        const base = INTERVENTION_AGENCIES[iv.agency];
        return {
          ...iv,
          restorationSpeedup: base.restorationSpeedup,
          autonomyBonusHours: base.autonomyBonusHours,
          sabotageMitigation: base.sabotageMitigation,
          secondStrikeMitigation: base.secondStrikeMitigation,
          perimeterRadiusM: base.perimeterRadiusM,
        };
      }),
    );
  };

  const handleRemove = (id: string) => {
    if (expandedUnitId === id) setExpandedUnitId(null);
    onChange(interventions.filter((iv) => iv.id !== id));
  };

  const handleAutoFullResponse = () => {
    if (onDeployFullResponse) {
      onDeployFullResponse();
      return;
    }
    const primaryId = resolveDefaultInfra();
    if (!primaryId) return;
    const healthId =
      infrastructures.find((i) => i.sectorCode === 'SAN')?.id ?? primaryId;
    const waterId =
      infrastructures.find((i) => i.sectorCode === 'EAU')?.id ?? primaryId;
    const energyId =
      infrastructures.find((i) => i.sectorCode === 'ENE')?.id ?? primaryId;

    onChange([
      createIntervention('ANP', primaryId, resolveServiceForInfra(primaryId), agencyOverrides),
      createIntervention('DGPC', primaryId, resolveServiceForInfra(primaryId), agencyOverrides),
      createIntervention('GENDARMERIE', primaryId, resolveServiceForInfra(primaryId), agencyOverrides),
      createIntervention('POLICE', primaryId, resolveServiceForInfra(primaryId), agencyOverrides),
      createIntervention('SONELGAZ', energyId, resolveServiceForInfra(energyId), agencyOverrides),
      createIntervention('ADE', waterId, resolveServiceForInfra(waterId), agencyOverrides),
      createIntervention('SAMU', healthId, resolveServiceForInfra(healthId), agencyOverrides),
    ]);
  };

  const getTemplateVal = (agency: InterventionAgency): AgencyOverrideParams => {
    const base = INTERVENTION_AGENCIES[agency];
    const ov = agencyOverrides[agency];
    return {
      restorationSpeedup: ov?.restorationSpeedup ?? base.restorationSpeedup,
      autonomyBonusHours: ov?.autonomyBonusHours ?? base.autonomyBonusHours,
      sabotageMitigation: ov?.sabotageMitigation ?? base.sabotageMitigation,
      secondStrikeMitigation: ov?.secondStrikeMitigation ?? base.secondStrikeMitigation,
      perimeterRadiusM: ov?.perimeterRadiusM ?? base.perimeterRadiusM,
    };
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1E40AF]" />
            <span>
              {isArabic
                ? 'التدخلات الميدانية وإدارة تطور السيناريو (7 جهات)'
                : 'Forces d’intervention & évolution du scénario (7 acteurs)'}
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {isArabic
              ? 'اضبط معاملات كل جهة (الاستعادة، الاستقلالية، الحماية، نطاق الخريطة) وزمن الوصول الفعلي في المحاكاة.'
              : 'Personnalisez les paramètres de chaque acteur (rétablissement, autonomie, atténuation, rayon carte) : le délai d’arrivée retarde réellement son entrée en action.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAgencyTemplates((v) => !v)}
            className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border whitespace-nowrap transition-colors ${
              showAgencyTemplates
                ? 'border-[#1E40AF] bg-blue-50 text-[#1E40AF] font-medium'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {isArabic ? 'ضبط معاملات الجهات' : 'Configurer les acteurs'}
          </button>
          <button
            type="button"
            onClick={handleAutoFullResponse}
            className="text-xs px-3 py-1.5 rounded-md bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
          >
            {isArabic ? 'تفعيل استجابة شاملة' : 'Déployer riposte complète'}
          </button>
          {interventions.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setExpandedUnitId(null);
                onChange([]);
              }}
              className="text-xs px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 whitespace-nowrap"
            >
              {isArabic ? 'مسح الكل' : 'Tout retirer'}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible agency template editor */}
      {showAgencyTemplates && (
        <div className="border border-blue-200 bg-blue-50/40 rounded-md p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900">
              {isArabic
                ? 'المعاملات الافتراضية لكل جهة (تُطبق على الوحدات الجديدة)'
                : 'Modèles de capacités par acteur (appliqués aux nouvelles unités)'}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {interventions.length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyTemplatesToDeployed}
                  className="text-[11px] px-2.5 py-1 rounded bg-[#1E40AF] text-white hover:bg-[#1E3A8A] whitespace-nowrap"
                >
                  {isArabic ? 'تطبيق على المنتشرة' : 'Appliquer aux unités déployées'}
                </button>
              )}
              <button
                type="button"
                onClick={handleResetAllTemplates}
                className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                {isArabic ? 'الافتراضي' : 'Valeurs par défaut'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded bg-white">
            <table className="w-full text-start border-collapse text-[11px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-1.5 px-2.5 text-start">{isArabic ? 'الجهة' : 'Acteur'}</th>
                  <th className="py-1.5 px-2 text-end">{isArabic ? 'تعافٍ (%)' : 'Rétabl. (%)'}</th>
                  <th className="py-1.5 px-2 text-end">{isArabic ? 'استقلالية (سا)' : 'Autonomie (h)'}</th>
                  <th className="py-1.5 px-2 text-end">{isArabic ? 'تخريب (%)' : 'Sabotage (%)'}</th>
                  <th className="py-1.5 px-2 text-end">{isArabic ? 'ضربة 2 (%)' : '2e frappe (%)'}</th>
                  <th className="py-1.5 px-2.5 text-end">{isArabic ? 'محيط (م)' : 'Rayon (m)'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {AGENCY_LIST.map((ag) => {
                  const val = getTemplateVal(ag.code);
                  return (
                    <tr key={ag.code} className="hover:bg-slate-50/70">
                      <td className="py-1.5 px-2.5 whitespace-nowrap">
                        <span
                          className="inline-block text-[10px] font-bold text-white px-1.5 py-0.5 rounded font-mono-tab me-1.5"
                          style={{ backgroundColor: ag.colorHex }}
                        >
                          {ag.shortLabel}
                        </span>
                        <span className="font-medium text-slate-900">
                          {isArabic ? ag.nameAr : ag.nameFr}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-end">
                        <input
                          type="number"
                          min={0}
                          max={70}
                          step={1}
                          value={Math.round(val.restorationSpeedup * 100)}
                          onChange={(e) =>
                            handleUpdateAgencyTemplate(ag.code, {
                              restorationSpeedup: Math.max(0, Math.min(70, Number(e.target.value) || 0)) / 100,
                            })
                          }
                          className="w-14 border border-slate-200 rounded px-1.5 py-0.5 text-end font-mono-tab"
                        />
                      </td>
                      <td className="py-1.5 px-2 text-end">
                        <input
                          type="number"
                          min={0}
                          max={48}
                          step={0.5}
                          value={val.autonomyBonusHours}
                          onChange={(e) =>
                            handleUpdateAgencyTemplate(ag.code, {
                              autonomyBonusHours: Math.max(0, Math.min(48, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-14 border border-slate-200 rounded px-1.5 py-0.5 text-end font-mono-tab"
                        />
                      </td>
                      <td className="py-1.5 px-2 text-end">
                        <input
                          type="number"
                          min={0}
                          max={90}
                          step={1}
                          value={Math.round(val.sabotageMitigation * 100)}
                          onChange={(e) =>
                            handleUpdateAgencyTemplate(ag.code, {
                              sabotageMitigation: Math.max(0, Math.min(90, Number(e.target.value) || 0)) / 100,
                            })
                          }
                          className="w-14 border border-slate-200 rounded px-1.5 py-0.5 text-end font-mono-tab"
                        />
                      </td>
                      <td className="py-1.5 px-2 text-end">
                        <input
                          type="number"
                          min={0}
                          max={95}
                          step={1}
                          value={Math.round(val.secondStrikeMitigation * 100)}
                          onChange={(e) =>
                            handleUpdateAgencyTemplate(ag.code, {
                              secondStrikeMitigation: Math.max(0, Math.min(95, Number(e.target.value) || 0)) / 100,
                            })
                          }
                          className="w-14 border border-slate-200 rounded px-1.5 py-0.5 text-end font-mono-tab"
                        />
                      </td>
                      <td className="py-1.5 px-2.5 text-end">
                        <input
                          type="number"
                          min={100}
                          max={25000}
                          step={100}
                          value={val.perimeterRadiusM}
                          onChange={(e) =>
                            handleUpdateAgencyTemplate(ag.code, {
                              perimeterRadiusM: Math.max(100, Math.min(25000, Math.round(Number(e.target.value) || 500))),
                            })
                          }
                          className="w-20 border border-slate-200 rounded px-1.5 py-0.5 text-end font-mono-tab"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Live intervention impact summary */}
      {summary && (
        <div
          className={`rounded-md border px-3.5 py-2.5 text-xs space-y-1 ${
            summary.secondStrikeDetected && !summary.secondStrikeMitigatedByAnp
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            {summary.secondStrikeMitigatedByAnp ? (
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <Shield className="w-4 h-4 shrink-0" />
            )}
            <span>
              {isArabic
                ? `${summary.activeAgencies} جهات نشطة (${summary.deployedCount} منتشرة) · تسريع الاستعادة +${summary.restorationGainPct}% · استقلالية إضافية +${summary.autonomyBonusHours} سا`
                : `${summary.activeAgencies} agence(s) active(s) (${summary.deployedCount} déployée(s)) · gain restauration +${summary.restorationGainPct}% · autonomie +${summary.autonomyBonusHours} h`}
            </span>
          </div>
          {summary.notes.length > 0 && (
            <div className="text-[11px] opacity-90">{summary.notes.join(' · ')}</div>
          )}
        </div>
      )}

      {/* Quick-deploy cards for all 7 agencies */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {AGENCY_LIST.map((ag) => {
          const count = interventions.filter((iv) => iv.agency === ag.code).length;
          const tpl = getTemplateVal(ag.code);
          return (
            <button
              key={ag.code}
              type="button"
              onClick={() => handleQuickAdd(ag.code)}
              className="text-start border border-slate-200 rounded-md p-2.5 hover:border-slate-400 hover:bg-slate-50 transition-colors flex flex-col gap-1"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span
                  className="text-[11px] font-bold text-white px-1.5 py-0.5 rounded font-mono-tab"
                  style={{ backgroundColor: ag.colorHex }}
                >
                  {ag.shortLabel}
                </span>
                {count > 0 && (
                  <span className="text-[11px] font-mono-tab font-semibold text-emerald-700">
                    ×{count}
                  </span>
                )}
              </div>
              <div className="text-xs font-semibold text-slate-900">
                {isArabic ? ag.nameAr : ag.nameFr}
              </div>
              <div className="text-[10.5px] text-slate-600 leading-snug line-clamp-2">
                {isArabic ? ag.roleAr : ag.roleFr}
              </div>
              <div className="text-[10px] font-mono-tab text-slate-400 pt-0.5">
                +{Math.round(tpl.restorationSpeedup * 100)}% · +{tpl.autonomyBonusHours}h · {tpl.perimeterRadiusM}m
              </div>
            </button>
          );
        })}
      </div>

      {/* Active deployed units table */}
      {interventions.length > 0 && (
        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <th className="py-2 px-3 text-start">{isArabic ? 'الجهة' : 'Acteur'}</th>
                <th className="py-2 px-3 text-start">{isArabic ? 'المنشأة المستهدفة' : 'Site assigné'}</th>
                <th className="py-2 px-3 text-start">{isArabic ? 'الحالة' : 'Statut'}</th>
                <th
                  className="py-2 px-3 text-end"
                  title={
                    isArabic
                      ? 'تدخل الوحدة حيز التنفيذ عند بلوغ هذا التوقيت (0 = فوري)'
                      : 'Moment où l’unité entre réellement en action dans la simulation (0 = immédiat)'
                  }
                >
                  {isArabic ? 'الوصول (د)' : 'Arrivée (min)'}
                </th>
                <th className="py-2 px-3 text-start">{isArabic ? 'المعاملات / الحماية' : 'Capacités / Protection'}</th>
                <th className="py-2 px-2 text-end"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {interventions.map((iv) => {
                const ag = INTERVENTION_AGENCIES[iv.agency];
                const isAnp = iv.agency === 'ANP';
                const isExpanded = expandedUnitId === iv.id;
                const params = resolveInterventionParams(iv);
                const customized = isUnitCustomized(iv);
                return (
                  <Fragment key={iv.id}>
                    <tr className="hover:bg-slate-50/70 align-middle">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className="inline-block text-[10.5px] font-bold text-white px-1.5 py-0.5 rounded font-mono-tab me-1.5"
                          style={{ backgroundColor: ag.colorHex }}
                        >
                          {ag.shortLabel}
                        </span>
                        <span className="font-medium text-slate-900">
                          {isArabic ? ag.nameAr : ag.nameFr}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={iv.targetInfraId}
                          onChange={(e) => {
                            const nextInfra = e.target.value;
                            handleUpdate(iv.id, {
                              targetInfraId: nextInfra,
                              targetServiceId: resolveServiceForInfra(nextInfra),
                            });
                          }}
                          className="border border-slate-200 rounded px-2 py-1 text-[11px] bg-white max-w-[200px]"
                        >
                          {infrastructures.map((inf) => (
                            <option key={inf.id} value={inf.id}>
                              {inf.code} — {inf.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={iv.status}
                          onChange={(e) =>
                            handleUpdate(iv.id, { status: e.target.value as InterventionStatus })
                          }
                          className={`border rounded px-2 py-1 text-[11px] font-medium ${INTERVENTION_STATUS_META[iv.status].badgeClass}`}
                        >
                          {(['STANDBY', 'EN_ROUTE', 'DEPLOYED', 'COMPLETED'] as const).map((st) => (
                            <option key={st} value={st}>
                              {isArabic
                                ? INTERVENTION_STATUS_META[st].ar
                                : INTERVENTION_STATUS_META[st].fr}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3 text-end">
                        <input
                          type="number"
                          min={0}
                          max={2880}
                          step={5}
                          value={iv.arrivalMin}
                          onChange={(e) =>
                            handleUpdate(iv.id, {
                              arrivalMin: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-16 border border-slate-200 rounded px-1.5 py-1 text-[11px] text-end font-mono-tab"
                        />
                      </td>
                      <td className="py-2 px-3 text-[11px] text-slate-600">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tab text-[10.5px] text-slate-700">
                            +{Math.round(params.restorationSpeedup * 100)}% · +{params.autonomyBonusHours}h · {params.perimeterRadiusM}m
                          </span>
                          {customized && (
                            <span className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-1">
                              {isArabic ? 'مخصّص' : 'Perso.'}
                            </span>
                          )}
                        </div>
                        {isAnp && (
                          <label className="inline-flex items-center gap-1.5 cursor-pointer text-emerald-800 font-medium mt-0.5">
                            <input
                              type="checkbox"
                              checked={iv.protectsAgainstSecondStrike !== false}
                              onChange={(e) =>
                                handleUpdate(iv.id, {
                                  protectsAgainstSecondStrike: e.target.checked,
                                })
                              }
                              className="accent-emerald-700"
                            />
                            <span>
                              {isArabic
                                ? 'إعادة حماية ضد ضربة ثانية'
                                : 'Re-protection 2e frappe'}
                            </span>
                          </label>
                        )}
                      </td>
                      <td className="py-2 px-2 text-end whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setExpandedUnitId(isExpanded ? null : iv.id)}
                          className={`p-1 rounded me-1 ${
                            isExpanded
                              ? 'text-[#1E40AF] bg-blue-50'
                              : 'text-slate-400 hover:text-[#1E40AF]'
                          }`}
                          title={isArabic ? 'تعديل المعاملات' : 'Configurer cette unité'}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(iv.id)}
                          className="text-slate-400 hover:text-red-600 p-1"
                          title={isArabic ? 'حذف' : 'Retirer'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50/90">
                        <td colSpan={6} className="px-4 py-3">
                          <div className="flex flex-wrap items-end gap-3 text-[11px]">
                            <label className="text-slate-700">
                              <span className="block mb-0.5 font-medium">
                                {isArabic ? 'تسريع الاستعادة (%)' : 'Accél. rétablissement (%)'}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={70}
                                step={1}
                                value={Math.round(params.restorationSpeedup * 100)}
                                onChange={(e) =>
                                  handleUpdate(iv.id, {
                                    restorationSpeedup: Math.max(0, Math.min(70, Number(e.target.value) || 0)) / 100,
                                  })
                                }
                                className="w-24 border border-slate-300 rounded px-2 py-1 bg-white font-mono-tab"
                              />
                            </label>
                            <label className="text-slate-700">
                              <span className="block mb-0.5 font-medium">
                                {isArabic ? 'استقلالية إضافية (سا)' : 'Autonomie ajoutée (h)'}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={48}
                                step={0.5}
                                value={params.autonomyBonusHours}
                                onChange={(e) =>
                                  handleUpdate(iv.id, {
                                    autonomyBonusHours: Math.max(0, Math.min(48, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-24 border border-slate-300 rounded px-2 py-1 bg-white font-mono-tab"
                              />
                            </label>
                            <label className="text-slate-700">
                              <span className="block mb-0.5 font-medium">
                                {isArabic ? 'تخفيض التخريب (%)' : 'Réduction sabotage (%)'}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={90}
                                step={1}
                                value={Math.round(params.sabotageMitigation * 100)}
                                onChange={(e) =>
                                  handleUpdate(iv.id, {
                                    sabotageMitigation: Math.max(0, Math.min(90, Number(e.target.value) || 0)) / 100,
                                  })
                                }
                                className="w-24 border border-slate-300 rounded px-2 py-1 bg-white font-mono-tab"
                              />
                            </label>
                            <label className="text-slate-700">
                              <span className="block mb-0.5 font-medium">
                                {isArabic ? 'تخفيض الضربة 2 (%)' : 'Réduction 2e frappe (%)'}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={95}
                                step={1}
                                value={Math.round(params.secondStrikeMitigation * 100)}
                                onChange={(e) =>
                                  handleUpdate(iv.id, {
                                    secondStrikeMitigation: Math.max(0, Math.min(95, Number(e.target.value) || 0)) / 100,
                                  })
                                }
                                className="w-24 border border-slate-300 rounded px-2 py-1 bg-white font-mono-tab"
                              />
                            </label>
                            <label className="text-slate-700">
                              <span className="block mb-0.5 font-medium">
                                {isArabic ? 'نطاق الخريطة (م)' : 'Rayon périmètre (m)'}
                              </span>
                              <input
                                type="number"
                                min={100}
                                max={25000}
                                step={100}
                                value={params.perimeterRadiusM}
                                onChange={(e) =>
                                  handleUpdate(iv.id, {
                                    perimeterRadiusM: Math.max(100, Math.min(25000, Math.round(Number(e.target.value) || 500))),
                                  })
                                }
                                className="w-28 border border-slate-300 rounded px-2 py-1 bg-white font-mono-tab"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => handleResetUnit(iv.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {isArabic ? 'إعادة ضبط' : 'Réinitialiser'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
