import { useMemo, useState } from 'react';
import { useUi } from '../i18n/UiContext';
import type { DependencyNature, ServiceDependency, ServiceRecord } from '../shared/types';

const NATURE_COLORS: Record<DependencyNature, string> = {
  PHYSICAL: '#1E40AF',
  DIGITAL_CYBER: '#6D28D9',
  GEOGRAPHIC: '#0F766E',
  FUNCTIONAL_ORG: '#B45309',
};

const NATURE_LABELS: Record<DependencyNature, { fr: string; ar: string }> = {
  PHYSICAL: { fr: 'Physique', ar: 'فيزيائي' },
  DIGITAL_CYBER: { fr: 'Numérique / Cyber', ar: 'رقمي / سيبراني' },
  GEOGRAPHIC: { fr: 'Géographique', ar: 'جغرافي' },
  FUNCTIONAL_ORG: { fr: 'Fonctionnelle / Org.', ar: 'وظيفي / تنظيمي' },
};

// Layered architectural columns reflecting functional supply hierarchy
const LAYER_GROUPS: Array<{ titleFr: string; titleAr: string; sectors: string[] }> = [
  { titleFr: 'Énergie & Hydrocarbures', titleAr: 'الطاقة والمحروقات', sectors: ['HYD', 'ENE'] },
  { titleFr: 'Eau & Télécoms', titleAr: 'المياه والاتصالات', sectors: ['EAU', 'TEL'] },
  { titleFr: 'Transport, Logistique & Finance', titleAr: 'النقل واللوجستيك والمالية', sectors: ['TRA', 'LOG', 'FIN'] },
  { titleFr: 'Santé, Urgences & Société', titleAr: 'الصحة والطوارئ والمجتمع', sectors: ['SAN', 'PRC', 'ADM', 'IND', 'AGR'] },
];

export function MultilayerGraph({
  services,
  dependencies,
  cycleServiceIds,
}: {
  services: ServiceRecord[];
  dependencies: ServiceDependency[];
  cycleServiceIds: string[];
}) {
  const { lang } = useUi();
  const ar = lang === 'ar';
  const [selectedId, setSelectedId] = useState<string | null>('svc-ene-01');
  const [natureFilter, setNatureFilter] = useState<'ALL' | DependencyNature>('ALL');

  const cycleSet = useMemo(() => new Set(cycleServiceIds), [cycleServiceIds]);
  const filteredDeps = useMemo(
    () => (natureFilter === 'ALL' ? dependencies : dependencies.filter((d) => d.nature === natureFilter)),
    [dependencies, natureFilter],
  );

  // Compute deterministic coordinates per node across 4 functional layers
  const layout = useMemo(() => {
    const width = 960;
    const height = 430;
    const padX = 110;
    const colGap = (width - padX * 2) / (LAYER_GROUPS.length - 1);
    const positions = new Map<string, { x: number; y: number }>();

    LAYER_GROUPS.forEach((group, colIdx) => {
      const nodes = services.filter((s) => group.sectors.includes(s.sectorCode));
      const usableH = height - 92;
      const stepY = nodes.length > 1 ? usableH / (nodes.length - 1) : 0;
      nodes.forEach((n, rowIdx) => {
        positions.set(n.id, {
          x: padX + colIdx * colGap,
          y: nodes.length === 1 ? height / 2 : 60 + rowIdx * stepY,
        });
      });
    });

    // Any newly added sector outside predefined groups lands in last column
    services.forEach((s, idx) => {
      if (!positions.has(s.id)) {
        positions.set(s.id, { x: width - padX, y: 60 + (idx % 6) * 58 });
      }
    });

    return { width, height, padX, colGap, positions };
  }, [services]);

  // Compute direct & indirect reachability (up to depth 3) from selected node
  const reach = useMemo(() => {
    const upstream = new Set<string>();
    const downstream = new Set<string>();
    const highlightedEdges = new Set<string>();

    if (!selectedId) return { upstream, downstream, highlightedEdges };

    const walk = (start: string, dir: 'up' | 'down', target: Set<string>) => {
      let frontier = [start];
      for (let depth = 0; depth < 3; depth++) {
        const next: string[] = [];
        for (const curr of frontier) {
          for (const d of filteredDeps) {
            if (dir === 'down' && d.upstreamServiceId === curr) {
              highlightedEdges.add(d.id);
              if (!target.has(d.downstreamServiceId) && d.downstreamServiceId !== selectedId) {
                target.add(d.downstreamServiceId);
                next.push(d.downstreamServiceId);
              }
            }
            if (dir === 'up' && d.downstreamServiceId === curr) {
              highlightedEdges.add(d.id);
              if (!target.has(d.upstreamServiceId) && d.upstreamServiceId !== selectedId) {
                target.add(d.upstreamServiceId);
                next.push(d.upstreamServiceId);
              }
            }
          }
        }
        frontier = next;
      }
    };

    walk(selectedId, 'up', upstream);
    walk(selectedId, 'down', downstream);

    return { upstream, downstream, highlightedEdges };
  }, [selectedId, filteredDeps]);

  const serviceMap = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);
  const selectedService = selectedId ? serviceMap.get(selectedId) ?? null : null;

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {ar ? 'مخطط الشبكة متعددة الطبقات التفاعلي (السلاسل المباشرة وغير المباشرة)' : 'Graphe multicouche interactif (chaînes directes et indirectes)'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {ar
              ? 'انقر على خدمة لتتبّع متطلباتها المسبقة (المنبع) وانتشار آثارها (المصب حتى المستوى 3).'
              : 'Cliquez sur un service pour tracer ses dépendances amont (prérequis) et aval (propagation jusqu’au rang 3).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 rounded-md">
          {(['ALL', 'PHYSICAL', 'DIGITAL_CYBER', 'GEOGRAPHIC', 'FUNCTIONAL_ORG'] as const).map((nat) => (
            <button
              key={nat}
              type="button"
              onClick={() => setNatureFilter(nat)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                natureFilter === nat ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {nat === 'ALL' ? (ar ? 'الكل' : 'Toutes') : ar ? NATURE_LABELS[nat].ar : NATURE_LABELS[nat].fr}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-9 overflow-x-auto border border-slate-100 rounded-md bg-[#FAFBFD]" dir="ltr">
          <svg
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="w-full min-w-[720px] h-auto"
            role="img"
            aria-label={ar ? 'مخطط متعدد الطبقات للترابطات' : 'Graphe multicouche des interdépendances'}
          >
            <defs>
              {(['PHYSICAL', 'DIGITAL_CYBER', 'GEOGRAPHIC', 'FUNCTIONAL_ORG'] as DependencyNature[]).map((nat) => (
                <marker
                  key={nat}
                  id={`arrow-${nat}`}
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <path d="M0,0 L7,3.5 L0,7 z" fill={NATURE_COLORS[nat]} />
                </marker>
              ))}
              <marker id="arrow-muted" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 z" fill="#CBD5E1" />
              </marker>
            </defs>

            {/* Layer titles */}
            {LAYER_GROUPS.map((g, idx) => (
              <text
                key={g.titleFr}
                x={layout.padX + idx * layout.colGap}
                y={22}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] font-medium"
              >
                {ar ? g.titleAr : g.titleFr}
              </text>
            ))}

            {/* Edges */}
            {filteredDeps.map((d) => {
              const p1 = layout.positions.get(d.upstreamServiceId);
              const p2 = layout.positions.get(d.downstreamServiceId);
              if (!p1 || !p2) return null;

              const isSameCol = Math.abs(p1.x - p2.x) < 10;
              const isHighlighted = !selectedId || reach.highlightedEdges.has(d.id);
              const strokeColor = isHighlighted ? NATURE_COLORS[d.nature] : '#CBD5E1';

              // Curved bezier for readable separation
              const dx = p2.x - p1.x;
              const path = isSameCol
                ? `M ${p1.x + 68} ${p1.y} C ${p1.x + 128} ${p1.y}, ${p2.x + 128} ${p2.y}, ${p2.x + 68} ${p2.y}`
                : `M ${p1.x + (dx > 0 ? 68 : -68)} ${p1.y} C ${p1.x + dx * 0.45} ${p1.y}, ${p2.x - dx * 0.45} ${p2.y}, ${p2.x + (dx > 0 ? -68 : 68)} ${p2.y}`;

              return (
                <path
                  key={d.id}
                  d={path}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isHighlighted ? 1.4 + d.intensity * 1.1 : 1}
                  strokeOpacity={isHighlighted ? 0.9 : 0.45}
                  strokeDasharray={d.validationStatus !== 'VALIDATED' ? '4 3' : undefined}
                  markerEnd={`url(#${isHighlighted ? `arrow-${d.nature}` : 'arrow-muted'})`}
                />
              );
            })}

            {/* Nodes */}
            {services.map((s) => {
              const pos = layout.positions.get(s.id);
              if (!pos) return null;
              const isSelected = s.id === selectedId;
              const isUp = reach.upstream.has(s.id);
              const isDown = reach.downstream.has(s.id);
              const inCycle = cycleSet.has(s.id);
              const dimmed = Boolean(selectedId) && !isSelected && !isUp && !isDown;

              const border = isSelected
                ? '#1E40AF'
                : isDown
                  ? '#B91C1C'
                  : isUp
                    ? '#0F766E'
                    : inCycle
                      ? '#B45309'
                      : '#CBD5E1';
              const bg = isSelected
                ? '#EFF6FF'
                : isDown
                  ? '#FEF2F2'
                  : isUp
                    ? '#F0FDFA'
                    : '#FFFFFF';

              return (
                <g
                  key={s.id}
                  transform={`translate(${pos.x - 68}, ${pos.y - 19})`}
                  onClick={() => setSelectedId(isSelected ? null : s.id)}
                  className="cursor-pointer"
                  style={{ opacity: dimmed ? 0.35 : 1 }}
                >
                  <rect width="136" height="38" rx="6" fill={bg} stroke={border} strokeWidth={isSelected ? 2.2 : 1.2} />
                  <text x="8" y="15" className="fill-slate-500 text-[9px] font-mono-tab font-semibold">
                    {s.sectorCode} · W{s.wilayaCode}{inCycle ? (ar ? ' · حلقة' : ' · boucle') : ''}
                  </text>
                  <text x="8" y="28.5" className="fill-slate-900 text-[10px] font-medium">
                    {s.name.length > 20 ? `${s.name.slice(0, 19)}…` : s.name}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Side trace panel */}
        <div className="xl:col-span-3 border border-slate-200 rounded-md p-4 bg-slate-50/50 space-y-3 text-xs">
          {!selectedService ? (
            <p className="text-slate-500">
              {ar ? 'اختر عقدة من المخطط لفحص سلاسل الاعتماد في المنبع والمصب.' : 'Sélectionnez un nœud du graphe pour inspecter ses chaînes de dépendance amont et aval.'}
            </p>
          ) : (
            <>
              <div className="border-b border-slate-200 pb-2">
                <div className="font-mono-tab text-[11px] text-[#1E40AF]">
                  {selectedService.code} · {selectedService.sectorCode}
                </div>
                <div className="font-semibold text-slate-900 mt-0.5">{selectedService.name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {ar
                    ? `الاستقلالية : ${selectedService.autonomyHours} س · العتبة الحيوية : ${Math.round(selectedService.vitalThreshold * 100)}%`
                    : `Autonomie : ${selectedService.autonomyHours} h · Seuil vital : ${Math.round(selectedService.vitalThreshold * 100)}%`}
                </div>
              </div>

              <div>
                <div className="font-medium text-teal-800 mb-1">
                  {ar ? `متطلبات المنبع (${reach.upstream.size})` : `Prérequis amont (${reach.upstream.size})`}
                </div>
                {reach.upstream.size === 0 ? (
                  <div className="text-slate-500">{ar ? 'لا توجد متطلبات مباشرة أو غير مباشرة.' : 'Aucun prérequis direct ou indirect.'}</div>
                ) : (
                  <ul className="space-y-1 text-slate-700">
                    {Array.from(reach.upstream).map((id) => (
                      <li key={id} className="truncate">
                        {serviceMap.get(id)?.name ?? id}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <div className="font-medium text-red-800 mb-1">
                  {ar ? `انتشار المصب حتى المستوى 3 (${reach.downstream.size})` : `Propagation aval jusqu’au rang 3 (${reach.downstream.size})`}
                </div>
                {reach.downstream.size === 0 ? (
                  <div className="text-slate-500">{ar ? 'لا توجد خدمة تابعة ضمن هذا المرشّح.' : 'Aucun service dépendant sur ce filtre.'}</div>
                ) : (
                  <ul className="space-y-1 text-slate-700">
                    {Array.from(reach.downstream).map((id) => (
                      <li key={id} className="truncate">
                        {serviceMap.get(id)?.name ?? id}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="text-[11px] text-slate-600 underline underline-offset-2 hover:text-slate-900"
              >
                {ar ? 'إعادة ضبط الاختيار' : 'Réinitialiser la sélection'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Compact legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 pt-1">
        {(Object.keys(NATURE_COLORS) as DependencyNature[]).map((nat) => (
          <span key={nat} className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5" style={{ backgroundColor: NATURE_COLORS[nat] }} />
            {ar ? NATURE_LABELS[nat].ar : NATURE_LABELS[nat].fr}
          </span>
        ))}
        <span className="text-slate-400">
          {ar ? '· خط متقطع : رابط قيد التحقق' : '· Trait pointillé : lien en attente de validation'}
        </span>
      </div>
    </div>
  );
}
