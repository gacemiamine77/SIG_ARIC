import { useState } from 'react';
import { useUi } from '../i18n/UiContext';
import type { CouplingMatrixData, ResilienceDimensions, TimeProfilePoint } from '../shared/types';

const DIMENSION_LABELS: Array<{ key: keyof ResilienceDimensions; labelFr: string; labelAr: string }> = [
  { key: 'robustness', labelFr: 'Robustesse', labelAr: 'المتانة' },
  { key: 'redundancy', labelFr: 'Redondance', labelAr: 'الازدواجية' },
  { key: 'adaptability', labelFr: 'Adaptabilité', labelAr: 'القابلية للتكيّف' },
  { key: 'substitutability', labelFr: 'Substituabilité', labelAr: 'القابلية للاستبدال' },
  { key: 'continuity', labelFr: 'Continuité', labelAr: 'الاستمرارية' },
  { key: 'recovery', labelFr: 'Récupération', labelAr: 'التعافي' },
  { key: 'accessibility', labelFr: 'Accessibilité', labelAr: 'سهولة الوصول' },
  { key: 'temporalPerformance', labelFr: 'Perf. temp.', labelAr: 'الأداء الزمني' },
];

export function ResilienceRadarChart({
  baseline,
  reinforced,
}: {
  baseline: ResilienceDimensions;
  reinforced?: ResilienceDimensions;
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const size = 320;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 104;
  const levels = [0.25, 0.5, 0.75, 1];

  const pointAt = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / DIMENSION_LABELS.length - Math.PI / 2;
    const r = radius * Math.max(0, Math.min(1, value));
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const buildPolygon = (dims: ResilienceDimensions) =>
    DIMENSION_LABELS.map((d, i) => {
      const p = pointAt(i, dims[d.key]);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full max-w-[330px] h-auto"
        role="img"
        aria-label={ar ? 'مخطط رادار المرونة ذو 8 أبعاد' : 'Profil de résilience à 8 dimensions'}
      >
        {levels.map((lvl) => {
          const pts = DIMENSION_LABELS.map((_, i) => {
            const p = pointAt(i, lvl);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          }).join(' ');
          return <polygon key={lvl} points={pts} fill="none" stroke="#CBD5E1" strokeWidth="1" strokeDasharray={lvl === 1 ? undefined : '2 3'} />;
        })}

        {DIMENSION_LABELS.map((d, i) => {
          const outer = pointAt(i, 1);
          const labelPos = pointAt(i, 1.24);
          const anchor =
            labelPos.x < cx - 12 ? 'end' : labelPos.x > cx + 12 ? 'start' : 'middle';
          return (
            <g key={d.key}>
              <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={labelPos.x}
                y={labelPos.y + 4}
                textAnchor={anchor}
                className="fill-slate-600 text-[10px] font-medium"
              >
                {ar ? d.labelAr : d.labelFr}
              </text>
            </g>
          );
        })}

        {reinforced && (
          <polygon
            points={buildPolygon(reinforced)}
            fill="rgba(21, 128, 61, 0.14)"
            stroke="#15803D"
            strokeWidth="2"
            strokeDasharray="4 2"
          />
        )}

        <polygon
          points={buildPolygon(baseline)}
          fill="rgba(30, 64, 175, 0.16)"
          stroke="#1E40AF"
          strokeWidth="2"
        />

        {DIMENSION_LABELS.map((d, i) => {
          const p = pointAt(i, baseline[d.key]);
          return <circle key={d.key} cx={p.x} cy={p.y} r="3" fill="#1E40AF" />;
        })}
      </svg>

      <div className="mt-2 flex items-center gap-5 text-xs text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-0.5 bg-[#1E40AF]" />
          {ar ? 'السيناريو المرجعي' : 'Scénario de référence'}
        </span>
        {reinforced && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 border-t-2 border-dashed border-[#15803D]" />
            {ar ? 'السيناريو المعزّز' : 'Scénario renforcé'}
          </span>
        )}
      </div>
    </div>
  );
}

export function PerformanceCurveChart({
  baseline,
  reinforced,
  vitalThreshold = 0.65,
}: {
  baseline: TimeProfilePoint[];
  reinforced?: TimeProfilePoint[];
  vitalThreshold?: number;
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 640;
  const h = 230;
  const pad = { top: 18, right: 20, bottom: 32, left: 42 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const maxMin = Math.max(60, baseline[baseline.length - 1]?.elapsedMin ?? 2880);
  const xOf = (min: number) => pad.left + (min / maxMin) * plotW;
  const yOf = (q: number) => pad.top + (1 - Math.max(0, Math.min(1, q))) * plotH;

  const pathOf = (pts: TimeProfilePoint[]) =>
    pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xOf(p.elapsedMin).toFixed(1)} ${yOf(p.territoryQ).toFixed(1)}`).join(' ');

  const activePoint = hoverIdx !== null ? baseline[hoverIdx] : null;
  const activeReinf = hoverIdx !== null && reinforced ? reinforced[hoverIdx] : null;

  return (
    <div className="w-full" dir="ltr">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label={ar ? 'منحنى الأداء الزمني Q(t)' : 'Courbe de performance temporelle Q(t)'}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * w - pad.left;
          const ratio = Math.max(0, Math.min(1, relX / plotW));
          const idx = Math.round(ratio * (baseline.length - 1));
          setHoverIdx(idx);
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((yVal) => (
          <g key={yVal}>
            <line x1={pad.left} y1={yOf(yVal)} x2={w - pad.right} y2={yOf(yVal)} stroke="#E2E8F0" strokeWidth="1" />
            <text x={pad.left - 8} y={yOf(yVal) + 3.5} textAnchor="end" className="fill-slate-500 text-[10px] font-mono-tab">
              {Math.round(yVal * 100)}%
            </text>
          </g>
        ))}

        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const min = maxMin * frac;
          return (
            <text key={frac} x={xOf(min)} y={h - 10} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono-tab">
              {(min / 60).toFixed(0)}h
            </text>
          );
        })}

        {/* Seuil vital de référence */}
        <line
          x1={pad.left}
          y1={yOf(vitalThreshold)}
          x2={w - pad.right}
          y2={yOf(vitalThreshold)}
          stroke="#B91C1C"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        <text x={w - pad.right} y={yOf(vitalThreshold) - 4} textAnchor="end" className="fill-[#B91C1C] text-[9.5px] font-medium">
          {ar ? `العتبة الحيوية (${Math.round(vitalThreshold * 100)}%)` : `Seuil vital (${Math.round(vitalThreshold * 100)}%)`}
        </text>

        {/* Aire sous courbe */}
        <path
          d={`${pathOf(baseline)} L ${xOf(maxMin).toFixed(1)} ${yOf(0).toFixed(1)} L ${pad.left} ${yOf(0).toFixed(1)} Z`}
          fill="rgba(30, 64, 175, 0.08)"
        />

        {reinforced && (
          <path d={pathOf(reinforced)} fill="none" stroke="#15803D" strokeWidth="2" strokeDasharray="5 3" />
        )}
        <path d={pathOf(baseline)} fill="none" stroke="#1E40AF" strokeWidth="2.2" />

        {activePoint && (
          <g>
            <line
              x1={xOf(activePoint.elapsedMin)}
              y1={pad.top}
              x2={xOf(activePoint.elapsedMin)}
              y2={h - pad.bottom}
              stroke="#64748B"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle cx={xOf(activePoint.elapsedMin)} cy={yOf(activePoint.territoryQ)} r="4" fill="#1E40AF" stroke="#fff" strokeWidth="1.5" />
            {activeReinf && (
              <circle cx={xOf(activeReinf.elapsedMin)} cy={yOf(activeReinf.territoryQ)} r="3.5" fill="#15803D" stroke="#fff" strokeWidth="1.5" />
            )}
          </g>
        )}
      </svg>

      <div dir={ar ? 'rtl' : 'ltr'} className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-[#1E40AF]" />
            {ar ? 'مرجعي' : 'Référence'}
          </span>
          {reinforced && (
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 border-t-2 border-dashed border-[#15803D]" />
              {ar ? 'معزّز (احتياطي ×2)' : 'Renforcé (secours ×2)'}
            </span>
          )}
        </div>
        <div className="font-mono-tab text-slate-700">
          {activePoint ? (
            <span>
              t = {(activePoint.elapsedMin / 60).toFixed(1)} h · Q = {(activePoint.territoryQ * 100).toFixed(1)}%
              {activeReinf
                ? ar
                  ? ` · المعزّز = ${(activeReinf.territoryQ * 100).toFixed(1)}%`
                  : ` · Renforcé = ${(activeReinf.territoryQ * 100).toFixed(1)}%`
                : ''}
            </span>
          ) : (
            <span className="text-slate-400">
              {ar ? 'مرّر المؤشر فوق المنحنى لمعاينة Q(t)' : 'Survoler la courbe pour inspecter Q(t)'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function CouplingMatrixHeatmap({ matrix }: { matrix: CouplingMatrixData }) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const [hovered, setHovered] = useState<{ i: number; j: number } | null>(null);
  const { sectors, values, counts } = matrix;

  const cellColor = (val: number) => {
    if (val <= 0) return '#F8FAFC';
    if (val < 0.25) return '#DBEAFE';
    if (val < 0.5) return '#93C5FD';
    if (val < 0.75) return '#3B82F6';
    return '#1E3A8A';
  };

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-[2px] text-[10px]">
          <thead>
            <tr>
              <th className="text-start font-medium text-slate-500 px-1 py-1 whitespace-nowrap">
                {ar ? 'المصدر \\ الهدف' : 'Amont \\ Aval'}
              </th>
              {sectors.map((s) => (
                <th key={s} className="font-mono-tab font-medium text-slate-600 px-1 py-1 text-center">{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sectors.map((rowSec, i) => (
              <tr key={rowSec}>
                <td className="font-mono-tab font-medium text-slate-700 px-1 py-0.5 whitespace-nowrap">{rowSec}</td>
                {sectors.map((colSec, j) => {
                  const val = values[i]?.[j] ?? 0;
                  const isDark = val >= 0.5;
                  return (
                    <td
                      key={colSec}
                      onMouseEnter={() => setHovered({ i, j })}
                      onMouseLeave={() => setHovered(null)}
                      style={{ backgroundColor: cellColor(val) }}
                      className={`h-7 min-w-[34px] text-center font-mono-tab rounded-[2px] border border-slate-200/70 cursor-default transition-opacity ${
                        isDark ? 'text-white' : val > 0 ? 'text-slate-900' : 'text-slate-300'
                      }`}
                    >
                      {val > 0 ? val.toFixed(2) : '·'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          {hovered
            ? ar
              ? `${sectors[hovered.i]} ← ${sectors[hovered.j]} : ترابط ${values[hovered.i][hovered.j].toFixed(2)} (${counts[hovered.i][hovered.j]} رابط)`
              : `${sectors[hovered.i]} → ${sectors[hovered.j]} : couplage ${values[hovered.i][hovered.j].toFixed(2)} (${counts[hovered.i][hovered.j]} lien${counts[hovered.i][hovered.j] > 1 ? 's' : ''})`
            : ar
              ? 'مرّر المؤشر فوق خلية لعرض شدة الترابط بين القطاعات.'
              : 'Survoler une cellule pour afficher l’intensité de couplage intersectoriel.'}
        </span>
        <div className="flex items-center gap-1.5 text-[10px] font-mono-tab" dir="ltr">
          <span>0.0</span>
          <span className="inline-block w-3 h-3 bg-[#DBEAFE] border border-slate-200" />
          <span className="inline-block w-3 h-3 bg-[#93C5FD] border border-slate-200" />
          <span className="inline-block w-3 h-3 bg-[#3B82F6] border border-slate-200" />
          <span className="inline-block w-3 h-3 bg-[#1E3A8A] border border-slate-200" />
          <span>1.0</span>
        </div>
      </div>
    </div>
  );
}
