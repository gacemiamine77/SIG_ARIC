import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  GitBranch,
  Languages,
  LayoutDashboard,
  Map as MapIcon,
  Moon,
  Play,
  Shield,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { useUi } from './i18n/UiContext';
import {
  type ActorContext,
  type DependenciesPayload,
  type ReferencePayload,
  createDependency,
  createInfrastructure,
  createWmsLayer,
  deleteWmsLayer,
  fetchAuditLogs,
  fetchContinuityMeasures,
  fetchDependencies,
  fetchInfrastructures,
  fetchReference,
  fetchSimulationHistory,
  fetchWmsLayers,
  runSimulation,
  updateContinuityMeasureStatus,
  updateDependencyValidation,
  updateInfrastructureValidation,
} from './api';
import type {
  AuditLogEntry,
  ContinuityMeasure,
  ContinuityMeasureStatus,
  ExternalWmsLayer,
  InfrastructureRecord,
  SimulationApiResponse,
  SimulationRequest,
  SimulationRunOutput,
} from './shared/types';
import { DashboardView } from './components/DashboardView';
import { SigMapView } from './components/SigMapView';
import { DependenciesView } from './components/DependenciesView';
import { SimulationView } from './components/SimulationView';
import { ResilienceView } from './components/ResilienceView';
import { InventoryView } from './components/InventoryView';
import { GovernanceView } from './components/GovernanceView';

type TabId = 'dashboard' | 'map' | 'deps' | 'sim' | 'resilience' | 'inventory' | 'governance';

const NAV_ITEMS: Array<{ id: TabId; moduleTag: string; icon: typeof MapIcon }> = [
  { id: 'dashboard', moduleTag: 'Synth.', icon: LayoutDashboard },
  { id: 'map', moduleTag: 'M3', icon: MapIcon },
  { id: 'deps', moduleTag: 'M4', icon: GitBranch },
  { id: 'sim', moduleTag: 'M6–M7', icon: Play },
  { id: 'resilience', moduleTag: 'M8–M10', icon: Activity },
  { id: 'inventory', moduleTag: 'M2', icon: Database },
  { id: 'governance', moduleTag: 'M1', icon: Shield },
];

export default function App() {
  const { lang, theme, t, toggleLang, toggleTheme } = useUi();
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [actor, setActor] = useState<ActorContext>({ role: 'ADMIN_SEC', wilayaScope: '' });

  const [reference, setReference] = useState<ReferencePayload | null>(null);
  const [infrastructures, setInfrastructures] = useState<InfrastructureRecord[]>([]);
  const [depsData, setDepsData] = useState<DependenciesPayload | null>(null);
  const [simResult, setSimResult] = useState<SimulationApiResponse | null>(null);
  const [simHistory, setSimHistory] = useState<SimulationRunOutput[]>([]);
  const [continuityMeasures, setContinuityMeasures] = useState<ContinuityMeasure[]>([]);
  const [wmsLayers, setWmsLayers] = useState<ExternalWmsLayer[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [wilayaFilter, setWilayaFilter] = useState('ALL');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const loadAudit = useCallback(async (ctx: ActorContext) => {
    try {
      const res = await fetchAuditLogs(ctx);
      setAuditLogs(res.items);
      setAuditError(null);
    } catch (err) {
      setAuditLogs([]);
      setAuditError(err instanceof Error ? err.message : 'Accès refusé.');
    }
  }, []);

  const loadData = useCallback(
    async (ctx: ActorContext) => {
      setLoadError(null);
      try {
        const [ref, inf, deps, measures, hist, wms] = await Promise.all([
          fetchReference(ctx),
          fetchInfrastructures(ctx, { sector: sectorFilter, wilaya: wilayaFilter }),
          fetchDependencies(ctx),
          fetchContinuityMeasures(ctx),
          fetchSimulationHistory(ctx),
          fetchWmsLayers(ctx),
        ]);
        setReference(ref);
        setInfrastructures(inf.items);
        setDepsData(deps);
        setContinuityMeasures(measures.items);
        setSimHistory(hist.items);
        setWmsLayers(wms.items);
        await loadAudit(ctx);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Impossible de charger les données SIG-ARIC.');
      } finally {
        setLoading(false);
      }
    },
    [sectorFilter, wilayaFilter, loadAudit],
  );

  useEffect(() => {
    loadData(actor);
  }, [actor, loadData]);

  // Execute initial baseline simulation on first boot so map, resilience, and simulation views are rich immediately
  useEffect(() => {
    if (!reference || simResult) return;
    const defaultReq: SimulationRequest = {
      scenarioName: 'Panne transformateur Poste Est — 24h',
      events: [
        {
          targetServiceId: 'svc-ene-01',
          perturbationType: 'TECHNICAL_FAULT',
          startOffsetMin: 0,
          durationMin: 1440,
          degradationRatio: 0.85,
          restorationDelayMin: 180,
        },
      ],
      horizonHours: 48,
      timeStepMin: 30,
      enableBackups: true,
      enableSubstitutions: true,
      compareReinforced: true,
    };
    runSimulation(actor, defaultReq)
      .then((res) => {
        setSimResult(res);
        fetchSimulationHistory(actor).then((h) => setSimHistory(h.items)).catch(() => {});
        loadAudit(actor);
      })
      .catch(() => {
        // non-blocking on initial boot
      });
  }, [reference, simResult, actor, loadAudit]);

  const handleRunSimulation = async (req: SimulationRequest) => {
    setSimRunning(true);
    setSimError(null);
    try {
      const res = await runSimulation(actor, req);
      setSimResult(res);
      const hist = await fetchSimulationHistory(actor);
      setSimHistory(hist.items);
      await loadAudit(actor);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Erreur lors de la simulation.');
    } finally {
      setSimRunning(false);
    }
  };

  const handleAddInfrastructure = async (payload: {
    name: string;
    sectorCode: string;
    wilayaCode: string;
    communeCode: string;
    lon: number;
    lat: number;
    classification: string;
    autonomyHours: number;
  }) => {
    await createInfrastructure(actor, payload);
    await loadData(actor);
  };

  const handleAddDependency = async (payload: {
    upstreamServiceId: string;
    downstreamServiceId: string;
    nature: string;
    intensity: number;
    threshold: number;
    autonomyHours: number;
    rationale: string;
  }) => {
    await createDependency(actor, payload);
    await loadData(actor);
  };

  const handleUpdateMeasureStatus = async (id: string, status: ContinuityMeasureStatus) => {
    await updateContinuityMeasureStatus(actor, id, status);
    await loadData(actor);
  };

  const handleAddWmsLayer = async (payload: {
    name: string;
    baseUrl: string;
    layerName: string;
    version: '1.1.1' | '1.3.0';
    opacity: number;
    attribution?: string;
  }) => {
    await createWmsLayer(actor, payload);
    const wms = await fetchWmsLayers(actor);
    setWmsLayers(wms.items);
    await loadAudit(actor);
  };

  const handleDeleteWmsLayer = async (id: string) => {
    await deleteWmsLayer(actor, id);
    const wms = await fetchWmsLayers(actor);
    setWmsLayers(wms.items);
    await loadAudit(actor);
  };

  const handleValidateInfra = async (id: string, status: 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED') => {
    await updateInfrastructureValidation(actor, id, status);
    await loadData(actor);
  };

  const handleValidateDependency = async (id: string, status: 'PENDING_REVIEW' | 'VALIDATED' | 'REJECTED') => {
    await updateDependencyValidation(actor, id, status);
    await loadData(actor);
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab)!;
  const activeNavLabel = t.nav[activeNav.id];

  return (
    <div className="min-h-screen flex bg-[#F4F6F9] text-slate-900">
      {/* Left (or right in RTL) navigation rail */}
      <aside className="hidden md:flex w-[236px] shrink-0 flex-col bg-white border-e border-slate-200">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            {t.brand}
          </span>
          <span className="text-[10px] font-mono-tab text-slate-400">
            {lang.toUpperCase()}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-[#1E40AF]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t.nav[item.id]}</span>
                </span>
                <span className="font-mono-tab text-[10px] text-slate-400">{item.moduleTag}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-[11px] text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">{t.pilotScope}</div>
          <div>{t.pilotWilayas}</div>
          <div>{t.syntheticOnly}</div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar — compact single row */}
        <header className="h-14 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="md:hidden font-bold text-slate-900 whitespace-nowrap">{t.brand}</span>
            <span className="text-xs text-slate-500 truncate">
              {t.corridorLabel} · <span className="text-slate-900 font-medium">{activeNavLabel}</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden lg:inline text-xs font-mono-tab text-slate-500 whitespace-nowrap me-1">
              {actor.role}{actor.wilayaScope ? ` · W${actor.wilayaScope}` : ` · ${t.wilayasCount}`}
            </span>
            <button
              type="button"
              onClick={toggleLang}
              className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 bg-white rounded-md text-xs font-medium text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
              aria-label={lang === 'fr' ? 'Passer en arabe' : 'Passer en français'}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{t.langSwitchLabel}</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 bg-white rounded-md text-xs font-medium text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
              aria-label={theme === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre'}
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{theme === 'dark' ? t.themeLightLabel : t.themeDarkLabel}</span>
            </button>
            <button
              onClick={() => setActiveTab('sim')}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1E40AF] text-white text-xs font-medium rounded-md hover:bg-[#1E3A8A] transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.configureSim}</span>
            </button>
          </div>
        </header>

        {/* Mobile navigation strip */}
        <nav className="md:hidden flex overflow-x-auto gap-1 px-3 py-2 bg-white border-b border-slate-200">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 ${
                activeTab === item.id ? 'bg-blue-50 text-[#1E40AF]' : 'text-slate-600'
              }`}
            >
              {t.nav[item.id]}
            </button>
          ))}
        </nav>

        {/* Active module viewport */}
        <main className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="p-8 text-sm text-slate-500">{t.loadingRef}</div>
          ) : loadError || !reference || !depsData ? (
            <div className="p-8 text-sm text-red-700">{loadError ?? t.dataUnavailable}</div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView
                  infrastructures={infrastructures}
                  services={reference.services}
                  sectors={reference.sectors}
                  wilayas={reference.wilayas}
                  simulation={simResult}
                  continuityMeasures={continuityMeasures}
                  onUpdateMeasureStatus={handleUpdateMeasureStatus}
                  onNavigate={(t) => setActiveTab(t)}
                />
              )}
              {activeTab === 'map' && (
                <SigMapView
                  infrastructures={infrastructures}
                  services={reference.services}
                  dependencies={depsData.dependencies}
                  sectors={reference.sectors}
                  wilayas={reference.wilayas}
                  corridors={reference.transportCorridors}
                  simulation={simResult?.baseline ?? null}
                  wmsLayers={wmsLayers}
                  sectorFilter={sectorFilter}
                  wilayaFilter={wilayaFilter}
                  onSectorFilter={setSectorFilter}
                  onWilayaFilter={setWilayaFilter}
                  onAddWmsLayer={handleAddWmsLayer}
                  onDeleteWmsLayer={handleDeleteWmsLayer}
                />
              )}
              {activeTab === 'deps' && (
                <DependenciesView
                  data={depsData}
                  services={reference.services}
                  onAddDependency={handleAddDependency}
                  onValidateDependency={handleValidateDependency}
                />
              )}
              {activeTab === 'sim' && (
                <SimulationView
                  services={reference.services}
                  result={simResult}
                  running={simRunning}
                  error={simError}
                  onRun={handleRunSimulation}
                />
              )}
              {activeTab === 'resilience' && (
                <ResilienceView
                  result={simResult}
                  defaultWeights={reference.defaultWeights}
                  actor={actor}
                  history={simHistory}
                  continuityMeasures={continuityMeasures}
                  onRefreshAudit={() => loadAudit(actor)}
                />
              )}
              {activeTab === 'inventory' && (
                <InventoryView
                  actor={actor}
                  infrastructures={infrastructures}
                  sectors={reference.sectors}
                  wilayas={reference.wilayas}
                  communes={reference.communes}
                  onCreate={handleAddInfrastructure}
                  onImported={() => loadData(actor)}
                  onValidateInfra={handleValidateInfra}
                />
              )}
              {activeTab === 'governance' && (
                <GovernanceView
                  actor={actor}
                  onActorChange={setActor}
                  roles={reference.roles}
                  wilayas={reference.wilayas}
                  dataVersions={reference.dataVersions}
                  auditLogs={auditLogs}
                  auditError={auditError}
                  onRefreshAudit={() => loadAudit(actor)}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
