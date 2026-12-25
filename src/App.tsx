import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Database,
  GitBranch,
  Languages,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Palette,
  Play,
  Shield,
  SlidersHorizontal,
} from 'lucide-react';
import { APP_THEMES, useUi } from './i18n/UiContext';
import {
  type ActorContext,
  type AuthStatusPayload,
  type AuthUser,
  type DependenciesPayload,
  type InfrastructureWritePayload,
  type ReferencePayload,
  createDependency,
  createInfrastructure,
  createWmsLayer,
  deleteInfrastructure,
  deleteWmsLayer,
  fetchAuditLogs,
  fetchAuthStatus,
  fetchContinuityMeasures,
  fetchDependencies,
  fetchInfrastructures,
  fetchReference,
  fetchSimulationHistory,
  fetchWmsLayers,
  logoutAdmin,
  runSimulation,
  setUnauthorizedHandler,
  updateContinuityMeasureStatus,
  updateDependencyValidation,
  updateInfrastructure,
  updateInfrastructureValidation,
  updateSessionScope,
} from './api';
import type {
  AuditLogEntry,
  ContinuityMeasure,
  ContinuityMeasureStatus,
  CrisisInterventionInput,
  ExternalWmsLayer,
  HazardZone,
  InfrastructureRecord,
  PerturbationType,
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
import { AuthGate } from './components/AuthGate';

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
  const { lang, theme, t, toggleLang, setTheme } = useUi();
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [actor, setActor] = useState<ActorContext>({ role: 'ADMIN_SEC', wilayaScope: '' });

  const [authStatus, setAuthStatus] = useState<AuthStatusPayload | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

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
  const [hazardZone, setHazardZone] = useState<HazardZone | null>(null);
  const [drawZoneRequestId, setDrawZoneRequestId] = useState(0);
  const [interventions, setInterventions] = useState<CrisisInterventionInput[]>([]);
  const [perturbationTargets, setPerturbationTargets] = useState<
    Array<{ infraId: string; type: PerturbationType; isSecondStrike?: boolean }>
  >([]);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const st = await fetchAuthStatus();
      setAuthStatus(st);
      if (!st.authenticated) {
        setAuthUser(null);
      }
    } catch {
      setAuthStatus({
        configured: true,
        needsSetup: false,
        envPasswordActive: false,
        authenticated: false,
        user: null,
      });
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthUser(null);
      setSimResult(null);
      refreshAuthStatus();
    });
    refreshAuthStatus();
    return () => setUnauthorizedHandler(null);
  }, [refreshAuthStatus]);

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
      if (!authUser) return;
      setLoadError(null);
      try {
        const [ref, inf, deps, measures, hist, wms] = await Promise.all([
          fetchReference(ctx),
          fetchInfrastructures(ctx, { sector: 'ALL', wilaya: 'ALL' }),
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
    [authUser, loadAudit],
  );

  const mapInfrastructures = useMemo(
    () =>
      infrastructures.filter((inf) => {
        if (sectorFilter !== 'ALL' && inf.sectorCode !== sectorFilter) return false;
        if (wilayaFilter !== 'ALL' && inf.wilayaCode !== wilayaFilter) return false;
        return true;
      }),
    [infrastructures, sectorFilter, wilayaFilter],
  );

  useEffect(() => {
    if (!authUser) return;
    loadData(actor);
  }, [authUser, actor, loadData]);

  // Execute initial baseline simulation once services exist in PostgreSQL
  useEffect(() => {
    if (!authUser || !reference || simResult || reference.services.length === 0) return;
    const defaultTarget = reference.services[0];
    const defaultReq: SimulationRequest = {
      scenarioName: `Simulation initiale — ${defaultTarget.name}`,
      events: [
        {
          targetServiceId: defaultTarget.id,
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
  }, [authUser, reference, simResult, actor, loadAudit]);

  const handleRunSimulation = async (req: SimulationRequest) => {
    setSimRunning(true);
    setSimError(null);
    try {
      const svcToInfra = new Map(
        (reference?.services ?? []).map((s) => [s.id, s.infrastructureId]),
      );
      const targets: Array<{ infraId: string; type: PerturbationType; isSecondStrike?: boolean }> = [];
      for (const ev of req.events) {
        const infraId = svcToInfra.get(ev.targetServiceId);
        if (!infraId) continue;
        targets.push({
          infraId,
          type: ev.perturbationType,
          isSecondStrike: ev.isSecondStrike || ev.perturbationType === 'SECOND_STRIKE',
        });
      }
      if (req.secondStrikeEnabled && req.events.length > 0) {
        const primaryInfraId = svcToInfra.get(req.events[0].targetServiceId);
        if (primaryInfraId) {
          targets.push({
            infraId: primaryInfraId,
            type: 'SECOND_STRIKE',
            isSecondStrike: true,
          });
        }
      }
      setPerturbationTargets(targets);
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

  const handleAddInfrastructure = async (payload: InfrastructureWritePayload): Promise<InfrastructureRecord> => {
    const created = await createInfrastructure(actor, payload);
    setInfrastructures((prev) => (prev.some((i) => i.id === created.id) ? prev : [...prev, created]));
    await loadData(actor);
    return created;
  };

  const handleUpdateInfrastructure = async (id: string, payload: Partial<InfrastructureWritePayload>) => {
    await updateInfrastructure(actor, id, payload);
    await loadData(actor);
  };

  const handleDeleteInfrastructure = async (id: string) => {
    await deleteInfrastructure(actor, id);
    await loadData(actor);
  };

  const handleActorScopeChange = async (next: ActorContext) => {
    const res = await updateSessionScope(next);
    setAuthUser(res.user);
    setActor({ role: res.user.role, wilayaScope: res.user.wilayaScope });
  };

  const handleLogout = async () => {
    await logoutAdmin();
    setAuthUser(null);
    setReference(null);
    setInfrastructures([]);
    setDepsData(null);
    setSimResult(null);
    setAuditLogs([]);
    setLoading(true);
    await refreshAuthStatus();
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

  if (authChecking || !authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] text-sm text-slate-500">
        {t.loadingRef}
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthGate
        status={authStatus}
        onAuthenticated={(user) => {
          setLoading(true);
          setAuthUser(user);
          setActor({ role: user.role, wilayaScope: user.wilayaScope });
        }}
      />
    );
  }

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
            <button
              type="button"
              onClick={() => setActiveTab('governance')}
              className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 text-xs font-mono-tab text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap me-1"
              title={lang === 'ar' ? 'إدارة التطبيق والأدوار والحدود (M1)' : 'Ouvrir l’administration (M1)'}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{actor.role}{actor.wilayaScope ? ` · W${actor.wilayaScope}` : ` · ${t.wilayasCount}`}</span>
            </button>
            <button
              type="button"
              onClick={toggleLang}
              className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 bg-white rounded-md text-xs font-medium text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
              aria-label={lang === 'fr' ? 'Passer en arabe' : 'Passer en français'}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{t.langSwitchLabel}</span>
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowThemeMenu((v) => !v)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 bg-white rounded-md text-xs font-medium text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
                aria-label={lang === 'ar' ? 'تغيير نمط العرض' : 'Changer le thème d’affichage'}
              >
                <Palette className="w-3.5 h-3.5" />
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full border border-slate-300"
                  style={{ backgroundColor: APP_THEMES.find((th) => th.id === theme)?.swatchPrimary ?? '#1E40AF' }}
                />
                <span className="hidden sm:inline">
                  {lang === 'ar'
                    ? APP_THEMES.find((th) => th.id === theme)?.labelAr
                    : APP_THEMES.find((th) => th.id === theme)?.labelFr}
                </span>
              </button>
              {showThemeMenu && (
                <div className="absolute end-0 mt-1.5 w-44 bg-white border border-slate-200 rounded-lg shadow-lg p-1.5 z-50 space-y-0.5">
                  {APP_THEMES.map((th) => {
                    const active = theme === th.id;
                    return (
                      <button
                        key={th.id}
                        type="button"
                        onClick={() => {
                          setTheme(th.id);
                          setShowThemeMenu(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs transition-colors ${
                          active ? 'bg-blue-50 text-[#1E40AF] font-medium' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className="inline-flex items-center justify-center w-4 h-4 rounded-full border border-slate-300"
                            style={{ backgroundColor: th.swatchBg }}
                          >
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: th.swatchPrimary }} />
                          </span>
                          <span>{lang === 'ar' ? th.labelAr : th.labelFr}</span>
                        </span>
                        {active && <Check className="w-3.5 h-3.5" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <button
              onClick={() => setActiveTab('sim')}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1E40AF] text-white text-xs font-medium rounded-md hover:bg-[#1E3A8A] transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.configureSim}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 bg-white rounded-md text-xs font-medium text-slate-700 hover:border-red-300 hover:text-red-700 transition-colors whitespace-nowrap shrink-0"
              title={lang === 'ar' ? 'تسجيل الخروج' : 'Se déconnecter'}
              aria-label={lang === 'ar' ? 'تسجيل الخروج' : 'Se déconnecter'}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{lang === 'ar' ? 'خروج' : 'Sortir'}</span>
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
                  infrastructures={mapInfrastructures}
                  services={reference.services}
                  dependencies={depsData.dependencies}
                  sectors={reference.sectors}
                  wilayas={reference.wilayas}
                  communes={reference.communes}
                  corridors={reference.transportCorridors}
                  simulation={simResult?.baseline ?? null}
                  wmsLayers={wmsLayers}
                  sectorFilter={sectorFilter}
                  wilayaFilter={wilayaFilter}
                  onSectorFilter={setSectorFilter}
                  onWilayaFilter={setWilayaFilter}
                  onAddWmsLayer={handleAddWmsLayer}
                  onDeleteWmsLayer={handleDeleteWmsLayer}
                  onCreateInfra={handleAddInfrastructure}
                  onUpdateInfra={handleUpdateInfrastructure}
                  onDeleteInfra={handleDeleteInfrastructure}
                  onCreateDependency={handleAddDependency}
                  hazardZone={hazardZone}
                  onHazardZoneChange={setHazardZone}
                  drawZoneRequestId={drawZoneRequestId}
                  onSimulateHazardZone={() => setActiveTab('sim')}
                  interventions={interventions}
                  perturbationTargets={perturbationTargets}
                />
              )}
              {activeTab === 'deps' && (
                <DependenciesView
                  actor={actor}
                  data={depsData}
                  services={reference.services}
                  wilayas={reference.wilayas}
                  onAddDependency={handleAddDependency}
                  onValidateDependency={handleValidateDependency}
                  onRefreshData={() => loadData(actor)}
                />
              )}
              {activeTab === 'sim' && (
                <SimulationView
                  services={reference.services}
                  infrastructures={infrastructures}
                  wilayas={reference.wilayas}
                  communes={reference.communes}
                  result={simResult}
                  running={simRunning}
                  error={simError}
                  onRun={handleRunSimulation}
                  hazardZone={hazardZone}
                  onHazardZoneChange={setHazardZone}
                  onViewOnMap={() => setActiveTab('map')}
                  onDrawZoneOnMap={() => {
                    setDrawZoneRequestId((n) => n + 1);
                    setActiveTab('map');
                  }}
                  interventions={interventions}
                  onInterventionsChange={setInterventions}
                />
              )}
              {activeTab === 'resilience' && (
                <ResilienceView
                  result={simResult}
                  defaultWeights={reference.defaultWeights}
                  actor={actor}
                  history={simHistory}
                  continuityMeasures={continuityMeasures}
                  infrastructures={infrastructures}
                  services={reference.services}
                  dependencies={depsData?.dependencies ?? []}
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
                  onUpdate={handleUpdateInfrastructure}
                  onDelete={handleDeleteInfrastructure}
                  onImported={() => loadData(actor)}
                  onRefresh={() => loadData(actor)}
                  onValidateInfra={handleValidateInfra}
                />
              )}
              {activeTab === 'governance' && (
                <GovernanceView
                  actor={actor}
                  authUser={authUser}
                  onActorChange={handleActorScopeChange}
                  roles={reference.roles}
                  wilayas={reference.wilayas}
                  communes={reference.communes}
                  dataVersions={reference.dataVersions}
                  auditLogs={auditLogs}
                  auditError={auditError}
                  onRefreshAudit={() => loadAudit(actor)}
                  onRolesChanged={() => loadData(actor)}
                  onReferenceChanged={() => loadData(actor)}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
