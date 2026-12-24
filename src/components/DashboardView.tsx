import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight } from 'lucide-react';
import { useUi } from '../i18n/UiContext';
import type {
  ContinuityMeasure,
  ContinuityMeasureStatus,
  InfrastructureRecord,
  Sector,
  ServiceRecord,
  SimulationApiResponse,
  Wilaya,
} from '../shared/types';

export function DashboardView({
  infrastructures,
  services,
  sectors,
  wilayas,
  simulation,
  continuityMeasures,
  onUpdateMeasureStatus,
  onNavigate,
}: {
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  sectors: Sector[];
  wilayas: Wilaya[];
  simulation: SimulationApiResponse | null;
  continuityMeasures: ContinuityMeasure[];
  onUpdateMeasureStatus: (id: string, status: ContinuityMeasureStatus) => Promise<void>;
  onNavigate: (tab: 'map' | 'deps' | 'sim' | 'resilience' | 'inventory' | 'governance') => void;
}) {
  const { t, isRtl, lang, sectorName, wilayaName } = useUi();
  const [statusError, setStatusError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const coveredSectors = new Set(infrastructures.map((i) => i.sectorCode)).size;
    const avgQuality =
      infrastructures.length > 0
        ? infrastructures.reduce((a, b) => a + b.quality.overall, 0) / infrastructures.length
        : 0;
    const deployedCount = continuityMeasures.filter((m) => m.status === 'DEPLOYED').length;
    const totalAutonomyGain = continuityMeasures.reduce((a, b) => a + b.autonomyGainHours, 0);

    const bySector = sectors.map((s) => ({
      sector: s,
      count: infrastructures.filter((i) => i.sectorCode === s.code).length,
      avgCrit: (() => {
        const list = infrastructures.filter((i) => i.sectorCode === s.code);
        return list.length > 0 ? list.reduce((a, b) => a + b.assessment.criticality, 0) / list.length : 0;
      })(),
    }));

    const maxSectorCount = Math.max(1, ...bySector.map((b) => b.count));

    const byWilaya = wilayas.map((w) => {
      const list = infrastructures.filter((i) => i.wilayaCode === w.code);
      const qAvg = list.length > 0 ? list.reduce((a, b) => a + b.quality.overall, 0) / list.length : 0;
      const cAvg = list.length > 0 ? list.reduce((a, b) => a + b.assessment.criticality, 0) / list.length : 0;
      const vAvg = list.length > 0 ? list.reduce((a, b) => a + b.assessment.vulnerability, 0) / list.length : 0;
      const secCount = new Set(list.map((i) => i.sectorCode)).size;
      const svcList = services.filter((s) => s.wilayaCode === w.code);
      const avgAuto = svcList.length > 0 ? svcList.reduce((a, b) => a + b.autonomyHours, 0) / svcList.length : 0;
      return {
        wilaya: w,
        infraCount: list.length,
        sectorCount: secCount,
        avgQuality: qAvg,
        avgCriticality: cAvg,
        avgVulnerability: vAvg,
        avgAutonomyH: avgAuto,
      };
    });

    const classCounts = {
      N0_PUBLIC: infrastructures.filter((i) => i.classification === 'N0_PUBLIC').length,
      N1_RESTRICTED: infrastructures.filter((i) => i.classification === 'N1_RESTRICTED').length,
      N2_SENSITIVE: infrastructures.filter((i) => i.classification === 'N2_SENSITIVE').length,
      N3_CRITICAL: infrastructures.filter((i) => i.classification === 'N3_CRITICAL').length,
    };

    return {
      coveredSectors,
      avgQuality,
      deployedCount,
      totalAutonomyGain,
      bySector,
      maxSectorCount,
      byWilaya,
      classCounts,
    };
  }, [infrastructures, services, sectors, wilayas, continuityMeasures]);

  const handleStatusChange = async (id: string, next: ContinuityMeasureStatus) => {
    setStatusError(null);
    setUpdatingId(id);
    try {
      await onUpdateMeasureStatus(id, next);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : lang === 'ar' ? 'تم رفض التحديث.' : 'Mise à jour refusée.');
    } finally {
      setUpdatingId(null);
    }
  };

  const baseSim = simulation?.baseline ?? null;
  const reinfSim = simulation?.reinforced ?? null;
  const d = t.dashboard;
  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight;

  return (
    <div className="p-6 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">{d.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{d.subtitle}</p>
        </div>
        <button
          onClick={() => onNavigate('map')}
          className="flex items-center gap-1.5 text-xs px-3.5 py-2 border border-slate-200 bg-white rounded-md hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap"
        >
          <span>{d.openMap}</span>
          <ArrowIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Primary KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">{d.kpiInfra}</div>
          <div className="text-2xl font-semibold font-mono-tab text-slate-900 mt-1">
            {infrastructures.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.coveredSectors} / {sectors.length} {d.sectorsCovered}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">{d.kpiQuality}</div>
          <div className="text-2xl font-semibold font-mono-tab text-slate-900 mt-1">
            {(stats.avgQuality * 100).toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 mt-1">{d.qualitySub}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">{d.kpiResilience}</div>
          <div className="text-2xl font-semibold font-mono-tab text-[#1E40AF] mt-1">
            {baseSim ? `${Math.round(baseSim.compositeScore * 100)} / 100` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {baseSim && reinfSim
              ? `${d.reinforcedLabel} : ${Math.round(reinfSim.compositeScore * 100)} / 100`
              : d.awaitingSim}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">{d.kpiMeasures}</div>
          <div className="text-2xl font-semibold font-mono-tab text-slate-900 mt-1">
            {stats.deployedCount} / {continuityMeasures.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            +{stats.totalAutonomyGain} h {d.autonomyGainSub}
          </div>
        </div>
      </div>

      {/* Non-masked alert summary */}
      {baseSim && baseSim.hasCriticalFailure && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              <strong>{baseSim.criticalFlags.length} {d.unmaskedAlerts}</strong> — {baseSim.scenarioName} — {d.estRecovery} : <span className="font-mono-tab">{baseSim.summary.estimatedRecoveryHours} h</span>.
            </span>
          </div>
          <button
            onClick={() => onNavigate('resilience')}
            className="text-xs font-medium text-red-900 underline underline-offset-2 hover:text-red-700 whitespace-nowrap"
          >
            {d.analyzeResilience}
          </button>
        </div>
      )}

      {/* Sector distribution + classification breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">{d.sectorChart}</h3>
          <div className="space-y-2.5">
            {stats.bySector.map(({ sector, count, avgCrit }) => (
              <div key={sector.code} className="grid grid-cols-[180px_1fr_76px] sm:grid-cols-[220px_1fr_92px] items-center gap-3 text-xs">
                <span className="text-slate-700 truncate">
                  <span className="font-mono-tab text-slate-500 me-1.5">{sector.code}</span>
                  {sectorName(sector.code, sector.nameFr)}
                </span>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${(count / stats.maxSectorCount) * 100}%`,
                      backgroundColor: sector.colorHex,
                    }}
                  />
                </div>
                <span className="text-end font-mono-tab text-slate-700 whitespace-nowrap">
                  {count} · C {Math.round(avgCrit * 100)}%
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">{d.sensitivityClass}</h3>
            <div className="space-y-2.5 text-xs">
              {[
                { label: lang === 'ar' ? 'N0 — عام' : 'N0 — Public', count: stats.classCounts.N0_PUBLIC },
                { label: lang === 'ar' ? 'N1 — محدود' : 'N1 — Restreint', count: stats.classCounts.N1_RESTRICTED },
                { label: lang === 'ar' ? 'N2 — حساس' : 'N2 — Sensible', count: stats.classCounts.N2_SENSITIVE },
                { label: lang === 'ar' ? 'N3 — حرج' : 'N3 — Critique', count: stats.classCounts.N3_CRITICAL },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-700">{row.label}</span>
                  <span className="font-mono-tab font-medium text-slate-900">{row.count}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 text-xs text-slate-600 space-y-1.5">
            <div className="font-semibold text-slate-900">{d.registryState}</div>
            <div className="flex justify-between">
              <span>{d.markedSynthetic}</span>
              <span className="font-mono-tab text-slate-900">
                {infrastructures.filter((i) => i.isSynthetic).length} / {infrastructures.length}
              </span>
            </div>
            <div className="flex justify-between">
              <span>{d.realVerified}</span>
              <span className="font-mono-tab text-slate-900">
                {infrastructures.filter((i) => !i.isSynthetic).length}
              </span>
            </div>
            <div className="flex justify-between">
              <span>{d.essentialServices}</span>
              <span className="font-mono-tab text-slate-900">{services.length}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Wilaya territorial comparison */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">{d.wilayaCompare}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{d.colWilaya}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colPop}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colAssets}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colSectors}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colQuality}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colCrit}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colVuln}</th>
                <th className="text-end px-4 py-2.5 font-medium">{d.colAuto}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.byWilaya.map((row) => (
                <tr key={row.wilaya.code} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                    {row.wilaya.code} — {wilayaName(row.wilaya.code, row.wilaya.nameFr)}
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-700">
                    {row.wilaya.populationEst.toLocaleString(lang === 'ar' ? 'ar-DZ' : 'fr-FR')}
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-900">{row.infraCount}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-700">{row.sectorCount} / 12</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-800">{(row.avgQuality * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-[#1E40AF]">{Math.round(row.avgCriticality * 100)}%</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-amber-800">{Math.round(row.avgVulnerability * 100)}%</td>
                  <td className="px-4 py-2.5 text-end font-mono-tab text-slate-700">{row.avgAutonomyH.toFixed(1)} h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Continuity measures tracking */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">{d.continuityTitle}</h3>
          {statusError && <span className="text-xs text-red-700">{statusError}</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-start px-4 py-2.5 font-medium">{d.colMeasure}</th>
                <th className="text-start px-3 py-2.5 font-medium">{d.colType}</th>
                <th className="text-start px-3 py-2.5 font-medium">{d.colSectorWilaya}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colGain}</th>
                <th className="text-end px-3 py-2.5 font-medium">{d.colCost}</th>
                <th className="text-start px-4 py-2.5 font-medium">{d.colStatus}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {continuityMeasures.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900">{m.title}</div>
                    <div className="text-[11px] text-slate-500">{m.code} · {m.notes}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{d.measureType[m.measureType]}</td>
                  <td className="px-3 py-2.5 font-mono-tab text-slate-600 whitespace-nowrap">{m.sectorCode} · {m.wilayaCode}</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-emerald-700 whitespace-nowrap">+{m.autonomyGainHours} h</td>
                  <td className="px-3 py-2.5 text-end font-mono-tab text-slate-700 whitespace-nowrap">{m.estimatedCostMDzd} M DZD</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <select
                      aria-label={`${d.colStatus} ${m.code}`}
                      disabled={updatingId === m.id}
                      value={m.status}
                      onChange={(e) => handleStatusChange(m.id, e.target.value as ContinuityMeasureStatus)}
                      className="text-xs border border-slate-200 rounded px-2 py-1 bg-white text-slate-800 disabled:opacity-60"
                    >
                      {(Object.keys(d.status) as ContinuityMeasureStatus[]).map((st) => (
                        <option key={st} value={st}>{d.status[st]}</option>
                      ))}
                    </select>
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
