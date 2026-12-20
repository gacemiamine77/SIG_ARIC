using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Windows.Input;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using SigAric.ArcGisPro.Models;
using SigAric.ArcGisPro.Services;

namespace SigAric.ArcGisPro.UI;

public sealed class SimpleRelayCommand : ICommand
{
    private readonly Func<Task>? _asyncAction;
    private readonly Action? _syncAction;
    private readonly Func<bool>? _canExecute;
    private bool _isRunning;

    public SimpleRelayCommand(Action syncAction, Func<bool>? canExecute = null)
    {
        _syncAction = syncAction;
        _canExecute = canExecute;
    }

    public SimpleRelayCommand(Func<Task> asyncAction, Func<bool>? canExecute = null)
    {
        _asyncAction = asyncAction;
        _canExecute = canExecute;
    }

    public event EventHandler? CanExecuteChanged
    {
        add => CommandManager.RequerySuggested += value;
        remove => CommandManager.RequerySuggested -= value;
    }

    public bool CanExecute(object? parameter) => !_isRunning && (_canExecute?.Invoke() ?? true);

    public async void Execute(object? parameter)
    {
        if (!CanExecute(parameter))
            return;

        if (_syncAction is not null)
        {
            _syncAction();
            return;
        }

        if (_asyncAction is null)
            return;

        try
        {
            _isRunning = true;
            CommandManager.InvalidateRequerySuggested();
            await _asyncAction().ConfigureAwait(true);
        }
        finally
        {
            _isRunning = false;
            CommandManager.InvalidateRequerySuggested();
        }
    }
}

public sealed record NamedOption(string Code, string Label);

public sealed class DependencyRowViewModel
{
    public required string Id { get; init; }
    public required string UpstreamCode { get; init; }
    public required string DownstreamCode { get; init; }
    public required string NatureLabel { get; init; }
    public required string IntensityText { get; init; }
    public required string AutonomyText { get; init; }
    public required string Status { get; init; }
    public required string Rationale { get; init; }
    public required ServiceDependency Source { get; init; }
}

public sealed class DimensionBarViewModel
{
    public required string Label { get; init; }
    public required double Percent { get; init; }
    public string PercentText => $"{Percent:F0} %";
}

/// <summary>
/// ViewModel du panneau ancrable complet SIG-ARIC pour ArcGIS Pro 3.x / ArcGIS Enterprise.
/// Fournit la parité complète avec la plateforme web (dépendances, traçage amont/aval,
/// création/validation de liens, simulation déterministe, lecture temporelle de cascade sur carte,
/// audit et historique).
/// </summary>
internal sealed class SigAricDockPaneViewModel : DockPane
{
    public const string DockPaneId = "SigAric_DockPane";

    private string _statusMessage = "Prêt — cliquez sur « Actualiser » pour charger les données SIG-ARIC.";
    private string _apiBadge = "Non vérifié";
    private string _selectedRole = "ADMIN_SEC";
    private string _selectedWilaya = "ALL";
    private string _selectedNatureFilter = "ALL";
    private string _infraSearch = string.Empty;
    private bool _isBusy;

    private ServiceSummary? _selectedTraceService;
    private string _traceSummary = "Aucun traçage exécuté.";

    private ServiceSummary? _newDepUpstream;
    private ServiceSummary? _newDepDownstream;
    private string _newDepNature = "PHYSICAL";
    private string _newDepIntensity = "0.75";
    private string _newDepThreshold = "0.50";
    private string _newDepAutonomyHours = "4";
    private string _newDepRationale = string.Empty;
    private DependencyRowViewModel? _selectedDependencyRow;

    private ServiceSummary? _selectedSimService;
    private string _selectedPerturbationType = "TECHNICAL_FAULT";
    private string _simDurationHours = "24";
    private string _simDegradationPercent = "85";
    private string _simHorizonHours = "48";
    private bool _simEnableBackups = true;
    private bool _simEnableSubstitutions = true;
    private bool _simCompareReinforced = true;

    private string _simKpiHeadline = "Aucune simulation active.";
    private string _simKpiDetails = string.Empty;
    private string _simReinforcedText = string.Empty;
    private string _simAlertsBanner = string.Empty;
    private int _cascadeStepMax;
    private int _cascadeStepCurrent;
    private string _cascadeStepLabel = "Étape : —";
    private AffectedServiceResult? _selectedAffectedService;
    private SimulationRunSummary? _selectedHistoryRun;
    private InfrastructureRecord? _selectedInfrastructure;

    private List<InfrastructureRecord> _allInfrastructures = new();
    private HashSet<string> _knownCycleIds = new(StringComparer.OrdinalIgnoreCase);

    public ObservableCollection<NamedOption> RoleOptions { get; } =
    [
        new("ADMIN_SEC", "ADMIN_SEC — Admin Sécurité (N3)"),
        new("MODELER", "MODELER — Modélisateur (N3)"),
        new("ANALYST_GIS", "ANALYST_GIS — Analyste SIG (N2)"),
        new("DECISION", "DECISION — Décideur (N2)"),
        new("AUDITOR", "AUDITOR — Auditeur (N1)")
    ];

    public ObservableCollection<NamedOption> WilayaOptions { get; } =
    [
        new("ALL", "Toutes les wilayas"),
        new("16", "16 — Alger"),
        new("09", "09 — Blida"),
        new("35", "35 — Boumerdès")
    ];

    public ObservableCollection<NamedOption> NatureFilterOptions { get; } =
    [
        new("ALL", "Toutes natures"),
        new("PHYSICAL", "Physique"),
        new("DIGITAL_CYBER", "Télécoms / SCADA"),
        new("GEOGRAPHIC", "Géographique"),
        new("FUNCTIONAL_ORG", "Organisationnel")
    ];

    public ObservableCollection<NamedOption> NatureOptions { get; } =
    [
        new("PHYSICAL", "Physique (électricité, eau, carburant)"),
        new("DIGITAL_CYBER", "Télécoms / SCADA"),
        new("GEOGRAPHIC", "Co-localisation géographique"),
        new("FUNCTIONAL_ORG", "Soutien organisationnel")
    ];

    public ObservableCollection<NamedOption> PerturbationOptions { get; } =
    [
        new("TECHNICAL_FAULT", "Panne technique"),
        new("ACCIDENTAL_FAILURE", "Défaillance accidentelle"),
        new("SUPPLY_INTERRUPTION", "Rupture d’approvisionnement"),
        new("EXTREME_WEATHER", "Météo extrême"),
        new("ENVIRONMENTAL_EVENT", "Aléa environnemental"),
        new("TELECOM_DISRUPTION", "Coupure télécoms"),
        new("TRANSPORT_DISRUPTION", "Coupure transport"),
        new("SERVICE_UNAVAILABILITY", "Indisponibilité de service"),
        new("MULTIPLE_FAILURE", "Pannes multiples")
    ];

    public ObservableCollection<ServiceSummary> Services { get; } = new();
    public ObservableCollection<DependencyRowViewModel> Dependencies { get; } = new();
    public ObservableCollection<TraceNodeItem> TraceNodes { get; } = new();
    public ObservableCollection<DimensionBarViewModel> Dimensions { get; } = new();
    public ObservableCollection<AffectedServiceResult> AffectedServices { get; } = new();
    public ObservableCollection<InfrastructureRecord> Infrastructures { get; } = new();
    public ObservableCollection<AuditLogEntry> AuditLogs { get; } = new();
    public ObservableCollection<SimulationRunSummary> SimulationHistory { get; } = new();

    public ICommand RefreshAllCommand { get; }
    public ICommand LoadEnterpriseLayersCommand { get; }
    public ICommand DrawNetworkCommand { get; }
    public ICommand ClearOverlaysCommand { get; }
    public ICommand TraceUpstreamCommand { get; }
    public ICommand TraceDownstreamCommand { get; }
    public ICommand CreateDependencyCommand { get; }
    public ICommand ValidateDependencyCommand { get; }
    public ICommand RejectDependencyCommand { get; }
    public ICommand RunSimulationCommand { get; }
    public ICommand DrawFullCascadeCommand { get; }
    public ICommand ZoomAffectedServiceCommand { get; }
    public ICommand ExportReportCommand { get; }
    public ICommand ZoomInfrastructureCommand { get; }
    public ICommand ValidateInfrastructureCommand { get; }
    public ICommand RejectInfrastructureCommand { get; }
    public ICommand LoadHistoryRunCommand { get; }
    public ICommand FilterInfrastructuresCommand { get; }

    public SigAricDockPaneViewModel()
    {
        var cfg = SigAricModule.Current.Config;
        if (!string.IsNullOrWhiteSpace(cfg.DefaultRoleDemoHeader))
            _selectedRole = cfg.DefaultRoleDemoHeader;
        if (!string.IsNullOrWhiteSpace(cfg.DefaultWilayaScope))
            _selectedWilaya = cfg.DefaultWilayaScope;

        RefreshAllCommand = new SimpleRelayCommand(RefreshAllAsync);
        LoadEnterpriseLayersCommand = new SimpleRelayCommand(LoadEnterpriseLayersAsync);
        DrawNetworkCommand = new SimpleRelayCommand(DrawNetworkAsync);
        ClearOverlaysCommand = new SimpleRelayCommand(() =>
        {
            SigAricModule.Current.MapService.ClearOverlays();
            StatusMessage = "Calques graphiques SIG-ARIC effacés.";
        });
        TraceUpstreamCommand = new SimpleRelayCommand(() => TraceAsync(TraceDirection.Upstream));
        TraceDownstreamCommand = new SimpleRelayCommand(() => TraceAsync(TraceDirection.Downstream));
        CreateDependencyCommand = new SimpleRelayCommand(CreateDependencyAsync);
        ValidateDependencyCommand = new SimpleRelayCommand(() => UpdateSelectedDependencyStatusAsync("VALIDATED"));
        RejectDependencyCommand = new SimpleRelayCommand(() => UpdateSelectedDependencyStatusAsync("REJECTED"));
        RunSimulationCommand = new SimpleRelayCommand(RunSimulationAsync);
        DrawFullCascadeCommand = new SimpleRelayCommand(DrawFullCascadeAsync);
        ZoomAffectedServiceCommand = new SimpleRelayCommand(ZoomSelectedAffectedServiceAsync);
        ExportReportCommand = new SimpleRelayCommand(ExportLastReportAsync);
        ZoomInfrastructureCommand = new SimpleRelayCommand(ZoomSelectedInfrastructureAsync);
        ValidateInfrastructureCommand = new SimpleRelayCommand(() => UpdateSelectedInfrastructureStatusAsync("VALIDATED"));
        RejectInfrastructureCommand = new SimpleRelayCommand(() => UpdateSelectedInfrastructureStatusAsync("REJECTED"));
        LoadHistoryRunCommand = new SimpleRelayCommand(LoadSelectedHistoryRunAsync);
        FilterInfrastructuresCommand = new SimpleRelayCommand(ApplyInfrastructureFilter);
    }

    public static void Show()
    {
        var pane = FrameworkApplication.DockPaneManager.Find(DockPaneId);
        pane?.Activate();
    }

    #region Bindable properties

    public string StatusMessage { get => _statusMessage; set => SetField(ref _statusMessage, value); }
    public string ApiBadge { get => _apiBadge; set => SetField(ref _apiBadge, value); }
    public bool IsBusy { get => _isBusy; set => SetField(ref _isBusy, value); }

    public string SelectedRole
    {
        get => _selectedRole;
        set
        {
            if (SetField(ref _selectedRole, value))
                SigAricModule.Current.ApiClient.SetDemoContext(_selectedRole, _selectedWilaya);
        }
    }

    public string SelectedWilaya
    {
        get => _selectedWilaya;
        set
        {
            if (SetField(ref _selectedWilaya, value))
                SigAricModule.Current.ApiClient.SetDemoContext(_selectedRole, _selectedWilaya);
        }
    }

    public string SelectedNatureFilter { get => _selectedNatureFilter; set => SetField(ref _selectedNatureFilter, value); }

    public string InfraSearch
    {
        get => _infraSearch;
        set
        {
            if (SetField(ref _infraSearch, value))
                ApplyInfrastructureFilter();
        }
    }

    public ServiceSummary? SelectedTraceService { get => _selectedTraceService; set => SetField(ref _selectedTraceService, value); }
    public string TraceSummary { get => _traceSummary; set => SetField(ref _traceSummary, value); }

    public ServiceSummary? NewDepUpstream { get => _newDepUpstream; set => SetField(ref _newDepUpstream, value); }
    public ServiceSummary? NewDepDownstream { get => _newDepDownstream; set => SetField(ref _newDepDownstream, value); }
    public string NewDepNature { get => _newDepNature; set => SetField(ref _newDepNature, value); }
    public string NewDepIntensity { get => _newDepIntensity; set => SetField(ref _newDepIntensity, value); }
    public string NewDepThreshold { get => _newDepThreshold; set => SetField(ref _newDepThreshold, value); }
    public string NewDepAutonomyHours { get => _newDepAutonomyHours; set => SetField(ref _newDepAutonomyHours, value); }
    public string NewDepRationale { get => _newDepRationale; set => SetField(ref _newDepRationale, value); }
    public DependencyRowViewModel? SelectedDependencyRow { get => _selectedDependencyRow; set => SetField(ref _selectedDependencyRow, value); }

    public ServiceSummary? SelectedSimService { get => _selectedSimService; set => SetField(ref _selectedSimService, value); }
    public string SelectedPerturbationType { get => _selectedPerturbationType; set => SetField(ref _selectedPerturbationType, value); }
    public string SimDurationHours { get => _simDurationHours; set => SetField(ref _simDurationHours, value); }
    public string SimDegradationPercent { get => _simDegradationPercent; set => SetField(ref _simDegradationPercent, value); }
    public string SimHorizonHours { get => _simHorizonHours; set => SetField(ref _simHorizonHours, value); }
    public bool SimEnableBackups { get => _simEnableBackups; set => SetField(ref _simEnableBackups, value); }
    public bool SimEnableSubstitutions { get => _simEnableSubstitutions; set => SetField(ref _simEnableSubstitutions, value); }
    public bool SimCompareReinforced { get => _simCompareReinforced; set => SetField(ref _simCompareReinforced, value); }

    public string SimKpiHeadline { get => _simKpiHeadline; set => SetField(ref _simKpiHeadline, value); }
    public string SimKpiDetails { get => _simKpiDetails; set => SetField(ref _simKpiDetails, value); }
    public string SimReinforcedText { get => _simReinforcedText; set => SetField(ref _simReinforcedText, value); }
    public string SimAlertsBanner { get => _simAlertsBanner; set => SetField(ref _simAlertsBanner, value); }

    public int CascadeStepMax { get => _cascadeStepMax; set => SetField(ref _cascadeStepMax, value); }

    public int CascadeStepCurrent
    {
        get => _cascadeStepCurrent;
        set
        {
            if (SetField(ref _cascadeStepCurrent, value))
            {
                _ = UpdateCascadeStepOverlayAsync(value);
            }
        }
    }

    public string CascadeStepLabel { get => _cascadeStepLabel; set => SetField(ref _cascadeStepLabel, value); }
    public AffectedServiceResult? SelectedAffectedService { get => _selectedAffectedService; set => SetField(ref _selectedAffectedService, value); }
    public SimulationRunSummary? SelectedHistoryRun { get => _selectedHistoryRun; set => SetField(ref _selectedHistoryRun, value); }
    public InfrastructureRecord? SelectedInfrastructure { get => _selectedInfrastructure; set => SetField(ref _selectedInfrastructure, value); }

    #endregion

    public async Task RefreshAllAsync()
    {
        await RunBusyAsync("Synchronisation avec l’API SIG-ARIC…", async () =>
        {
            var api = SigAricModule.Current.ApiClient;
            api.SetDemoContext(SelectedRole, SelectedWilaya);

            var health = await api.GetHealthAsync().ConfigureAwait(true);
            ApiBadge = $"{health.Environment} · {(health.DataIsSynthetic ? "Synthétique" : "Réel")} · {health.Version}";

            var reference = await api.GetReferenceAsync().ConfigureAwait(true);
            var infraResp = await api.GetInfrastructuresAsync(wilaya: SelectedWilaya).ConfigureAwait(true);
            var depResp = await api.GetDependenciesAsync().ConfigureAwait(true);
            var histResp = await api.GetSimulationHistoryAsync().ConfigureAwait(true);

            _allInfrastructures = infraResp.Items;
            _knownCycleIds = new HashSet<string>(depResp.CycleServiceIds, StringComparer.OrdinalIgnoreCase);

            Services.Clear();
            foreach (var svc in reference.Services)
                Services.Add(svc);

            var codeById = Services.ToDictionary(s => s.Id, s => s.Code, StringComparer.OrdinalIgnoreCase);
            Dependencies.Clear();
            foreach (var dep in depResp.Dependencies)
            {
                Dependencies.Add(new DependencyRowViewModel
                {
                    Id = dep.Id,
                    UpstreamCode = codeById.TryGetValue(dep.UpstreamServiceId, out var u) ? u : dep.UpstreamServiceId,
                    DownstreamCode = codeById.TryGetValue(dep.DownstreamServiceId, out var d) ? d : dep.DownstreamServiceId,
                    NatureLabel = DependencyTraceService.FormatNatureFr(dep.Nature),
                    IntensityText = $"{dep.Intensity * 100:F0} %",
                    AutonomyText = $"{dep.AutonomyHours:F0} h",
                    Status = dep.ValidationStatus,
                    Rationale = dep.Rationale,
                    Source = dep
                });
            }

            SelectedTraceService ??= Services.FirstOrDefault();
            SelectedSimService ??= Services.FirstOrDefault();
            NewDepUpstream ??= Services.FirstOrDefault();
            NewDepDownstream ??= Services.Skip(1).FirstOrDefault() ?? Services.FirstOrDefault();

            ApplyInfrastructureFilter();

            SimulationHistory.Clear();
            foreach (var run in histResp.Items)
                SimulationHistory.Add(run);

            AuditLogs.Clear();
            try
            {
                var auditResp = await api.GetAuditLogsAsync().ConfigureAwait(true);
                foreach (var entry in auditResp.Items.Take(50))
                    AuditLogs.Add(entry);
            }
            catch
            {
                // Certains rôles (ex. AUDITOR limité) peuvent ne pas avoir la permission audit:read.
            }

            StatusMessage = $"Synchronisé : {_allInfrastructures.Count} actif(s), {Services.Count} service(s), {Dependencies.Count} dépendance(s).";
        }).ConfigureAwait(true);
    }

    private async Task LoadEnterpriseLayersAsync()
    {
        await RunBusyAsync("Chargement des couches ArcGIS Enterprise…", async () =>
        {
            SigAricModule.Current.ReloadConfig();
            SigAricModule.Current.ApiClient.SetDemoContext(SelectedRole, SelectedWilaya);
            var count = await SigAricModule.Current.LayerService
                .LoadLayersAsync(SigAricModule.Current.Config)
                .ConfigureAwait(true);
            StatusMessage = $"{count} couche(s) ArcGIS Enterprise ajoutée(s) à la carte active.";
        }).ConfigureAwait(true);
    }

    private async Task DrawNetworkAsync()
    {
        await EnsureDataLoadedAsync().ConfigureAwait(true);
        await RunBusyAsync("Projection du réseau sur la carte ArcGIS Pro…", async () =>
        {
            var depList = Dependencies.Select(d => d.Source).ToList();
            var count = await SigAricModule.Current.MapService.DrawDependencyNetworkAsync(
                _allInfrastructures,
                Services.ToList(),
                depList,
                SelectedTraceService?.Id,
                SelectedNatureFilter).ConfigureAwait(true);
            StatusMessage = $"Réseau projeté sur la carte : {count} lien(s) affichés (filtre : {SelectedNatureFilter}).";
        }).ConfigureAwait(true);
    }

    public async Task TraceAsync(TraceDirection direction)
    {
        await EnsureDataLoadedAsync().ConfigureAwait(true);
        if (SelectedTraceService is null)
        {
            StatusMessage = "Sélectionnez d’abord un service à tracer.";
            return;
        }

        await RunBusyAsync($"Traçage {(direction == TraceDirection.Downstream ? "aval" : "amont")}…", async () =>
        {
            var trace = SigAricModule.Current.TraceService.Trace(
                SelectedTraceService.Id,
                direction,
                Services.ToList(),
                Dependencies.Select(d => d.Source).ToList(),
                _knownCycleIds);

            SigAricModule.Current.LastTrace = trace;
            TraceNodes.Clear();
            foreach (var n in trace.Nodes)
                TraceNodes.Add(n);

            var drawnEdges = await SigAricModule.Current.MapService.DrawTraceResultAsync(
                _allInfrastructures,
                Services.ToList(),
                trace).ConfigureAwait(true);

            var dirLabel = direction == TraceDirection.Downstream ? "aval (impacts)" : "amont (fournisseurs)";
            var cycleNote = trace.CycleServiceIds.Count > 0 ? $" · {trace.Nodes.Count(n => n.IsCycle)} nœud(s) en cycle" : string.Empty;
            TraceSummary = $"{trace.OriginServiceCode} ({dirLabel}) : {trace.Nodes.Count} service(s), {drawnEdges} lien(s), profondeur {trace.MaxDepthReached}{cycleNote}.";
            StatusMessage = TraceSummary;
        }).ConfigureAwait(true);
    }

    private async Task CreateDependencyAsync()
    {
        await EnsureDataLoadedAsync().ConfigureAwait(true);
        if (NewDepUpstream is null || NewDepDownstream is null || NewDepUpstream.Id == NewDepDownstream.Id)
        {
            StatusMessage = "Choisissez deux services distincts (amont et aval).";
            return;
        }

        var intensity = ParseDouble(NewDepIntensity, 0.7);
        var threshold = ParseDouble(NewDepThreshold, 0.5);
        var autonomy = ParseDouble(NewDepAutonomyHours, 4);

        await RunBusyAsync("Création de la dépendance…", async () =>
        {
            var created = await SigAricModule.Current.ApiClient.CreateDependencyAsync(new CreateDependencyRequest
            {
                UpstreamServiceId = NewDepUpstream.Id,
                DownstreamServiceId = NewDepDownstream.Id,
                Nature = NewDepNature,
                Intensity = Math.Clamp(intensity, 0.05, 1.0),
                Threshold = Math.Clamp(threshold, 0.1, 0.95),
                AutonomyHours = Math.Clamp(autonomy, 0, 168),
                Rationale = string.IsNullOrWhiteSpace(NewDepRationale)
                    ? "Ajouté depuis ArcGIS Pro (en attente de revue)."
                    : NewDepRationale.Trim()
            }).ConfigureAwait(true);

            NewDepRationale = string.Empty;
            await RefreshAllAsync().ConfigureAwait(true);
            StatusMessage = $"Dépendance créée ({created.Id}) — statut PENDING_REVIEW.";
        }).ConfigureAwait(true);
    }

    private async Task UpdateSelectedDependencyStatusAsync(string status)
    {
        if (SelectedDependencyRow is null)
        {
            StatusMessage = "Sélectionnez une dépendance dans la liste.";
            return;
        }

        await RunBusyAsync($"Mise à jour statut dépendance ({status})…", async () =>
        {
            await SigAricModule.Current.ApiClient
                .UpdateDependencyValidationAsync(SelectedDependencyRow.Id, status)
                .ConfigureAwait(true);
            await RefreshAllAsync().ConfigureAwait(true);
            StatusMessage = $"Dépendance {SelectedDependencyRow.UpstreamCode} → {SelectedDependencyRow.DownstreamCode} passée à {status}.";
        }).ConfigureAwait(true);
    }

    private async Task RunSimulationAsync()
    {
        await EnsureDataLoadedAsync().ConfigureAwait(true);
        if (SelectedSimService is null)
        {
            StatusMessage = "Sélectionnez un service cible pour la simulation.";
            return;
        }

        var durationHours = Math.Clamp(ParseDouble(SimDurationHours, 24), 1, 168);
        var degradationRatio = Math.Clamp(ParseDouble(SimDegradationPercent, 85) / 100.0, 0.05, 1.0);
        var horizonHours = (int)Math.Clamp(ParseDouble(SimHorizonHours, 48), 6, 168);

        await RunBusyAsync("Exécution de la simulation SIG-ARIC…", async () =>
        {
            var req = new SimulationRunRequest
            {
                ScenarioName = $"ArcGIS Pro — {DependencyTraceService.FormatPerturbationFr(SelectedPerturbationType)} ({SelectedSimService.Code})",
                HorizonHours = horizonHours,
                TimeStepMin = 30,
                EnableBackups = SimEnableBackups,
                EnableSubstitutions = SimEnableSubstitutions,
                CompareReinforced = SimCompareReinforced,
                Events =
                [
                    new SimulationEventRequest
                    {
                        TargetServiceId = SelectedSimService.Id,
                        PerturbationType = SelectedPerturbationType,
                        StartOffsetMin = 0,
                        DurationMin = (int)Math.Round(durationHours * 60),
                        DegradationRatio = degradationRatio,
                        RestorationDelayMin = 180
                    }
                ]
            };

            var response = await SigAricModule.Current.ApiClient.RunSimulationAsync(req).ConfigureAwait(true);
            ApplySimulationResult(response.Baseline, response.Reinforced);

            if (!SimulationHistory.Any(h => h.RunId == response.Baseline.RunId))
                SimulationHistory.Insert(0, response.Baseline);

            var drawnLinks = await SigAricModule.Current.MapService.DrawSimulationCascadeAsync(
                _allInfrastructures,
                Services.ToList(),
                response.Baseline).ConfigureAwait(true);

            StatusMessage = $"Simulation {response.Baseline.RunId} terminée : {drawnLinks} lien(s) de cascade projetés sur la carte.";
        }).ConfigureAwait(true);
    }

    private void ApplySimulationResult(SimulationRunSummary baseline, SimulationRunSummary? reinforced)
    {
        SigAricModule.Current.LastSimulation = baseline;
        SigAricModule.Current.LastRunId = baseline.RunId;

        SimKpiHeadline = $"Score composite : {baseline.CompositeScorePercent:F1} / 100 (±{baseline.SensitivityRange * 100:F0})";
        SimKpiDetails =
            $"Dégradés : {baseline.Summary.ServicesDegradedCount}/{baseline.Summary.TotalServicesEvaluated} · " +
            $"Pop. affectée : {baseline.Summary.AffectedPopulationEst:N0} · " +
            $"Reprise : {baseline.Summary.EstimatedRecoveryHours:F1} h · " +
            $"Cascade max : {baseline.Summary.MaxCascadeDepth}";

        SimAlertsBanner = baseline.HasCriticalFailure
            ? $"ALERTE NON MASQUÉE : {baseline.Summary.ServicesCriticalBreach} seuil(s) vital(aux) franchi(s) — santé : {baseline.Summary.AffectedHealthFacilities} site(s)."
            : "Aucun franchissement de seuil vital sur la fenêtre simulée.";

        SimReinforcedText = reinforced is null
            ? "Comparaison renforcée désactivée."
            : $"Scénario renforcé : {reinforced.CompositeScorePercent:F1}/100 " +
              $"({(reinforced.CompositeScorePercent - baseline.CompositeScorePercent):+0.0;-0.0;0.0} pts), " +
              $"pop. affectée {reinforced.Summary.AffectedPopulationEst:N0}, reprise {reinforced.Summary.EstimatedRecoveryHours:F1} h.";

        Dimensions.Clear();
        Dimensions.Add(new DimensionBarViewModel { Label = "Robustesse", Percent = baseline.Dimensions.Robustness * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Redondance", Percent = baseline.Dimensions.Redundancy * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Adaptabilité", Percent = baseline.Dimensions.Adaptability * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Substituabilité", Percent = baseline.Dimensions.Substitutability * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Continuité", Percent = baseline.Dimensions.Continuity * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Récupération", Percent = baseline.Dimensions.Recovery * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Accessibilité", Percent = baseline.Dimensions.Accessibility * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = "Perf. temporelle", Percent = baseline.Dimensions.TemporalPerformance * 100 });

        AffectedServices.Clear();
        foreach (var svc in baseline.AffectedServices
                     .OrderByDescending(s => s.BreachedVitalThreshold)
                     .ThenBy(s => s.MinPerformance))
        {
            AffectedServices.Add(svc);
        }

        var maxStep = baseline.CascadingEffects.Count > 0 ? baseline.CascadingEffects.Max(c => c.StepIndex) : 0;
        CascadeStepMax = maxStep;
        _cascadeStepCurrent = maxStep;
        OnPropertyChanged(nameof(CascadeStepCurrent));
        CascadeStepLabel = maxStep > 0 ? $"Étape cascade : 0 → {maxStep} / {maxStep}" : "Aucune propagation détectée.";
    }

    private async Task UpdateCascadeStepOverlayAsync(int maxStep)
    {
        var sim = SigAricModule.Current.LastSimulation;
        if (sim is null || sim.CascadingEffects.Count == 0)
            return;

        CascadeStepLabel = $"Étape cascade : 0 → {maxStep} / {CascadeStepMax}";
        try
        {
            await SigAricModule.Current.MapService.DrawSimulationCascadeAsync(
                _allInfrastructures,
                Services.ToList(),
                sim,
                maxStep).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            StatusMessage = ex.Message;
        }
    }

    private async Task DrawFullCascadeAsync()
    {
        var sim = SigAricModule.Current.LastSimulation;
        if (sim is null)
        {
            StatusMessage = "Lancez d’abord une simulation.";
            return;
        }

        await EnsureDataLoadedAsync().ConfigureAwait(true);
        await RunBusyAsync("Projection complète de la cascade…", async () =>
        {
            var links = await SigAricModule.Current.MapService.DrawSimulationCascadeAsync(
                _allInfrastructures,
                Services.ToList(),
                sim).ConfigureAwait(true);
            _cascadeStepCurrent = CascadeStepMax;
            OnPropertyChanged(nameof(CascadeStepCurrent));
            CascadeStepLabel = CascadeStepMax > 0 ? $"Étape cascade : 0 → {CascadeStepMax} / {CascadeStepMax}" : "Aucune propagation.";
            StatusMessage = $"Cascade complète projetée ({links} lien(s)).";
        }).ConfigureAwait(true);
    }

    private async Task ZoomSelectedAffectedServiceAsync()
    {
        if (SelectedAffectedService is null)
            return;

        await SigAricModule.Current.MapService
            .ZoomToServiceAsync(SelectedAffectedService.ServiceId, _allInfrastructures, Services.ToList())
            .ConfigureAwait(true);
    }

    private async Task ExportLastReportAsync()
    {
        var runId = SigAricModule.Current.LastRunId;
        if (string.IsNullOrWhiteSpace(runId))
        {
            StatusMessage = "Exécutez une simulation avant d’exporter son rapport.";
            return;
        }

        await RunBusyAsync("Export du rapport décisionnel (.md)…", async () =>
        {
            var md = await SigAricModule.Current.ApiClient.ExportDecisionReportMarkdownAsync(runId).ConfigureAwait(true);
            var docsDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "SIG-ARIC");
            Directory.CreateDirectory(docsDir);
            var safeId = string.Concat(runId.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
            var path = Path.Combine(docsDir, $"rapport-sig-aric-{safeId}.md");
            await File.WriteAllTextAsync(path, md).ConfigureAwait(true);
            StatusMessage = $"Rapport exporté : {path}";
        }).ConfigureAwait(true);
    }

    private async Task ZoomSelectedInfrastructureAsync()
    {
        if (SelectedInfrastructure is null)
            return;
        await SigAricModule.Current.MapService.ZoomToInfrastructureAsync(SelectedInfrastructure).ConfigureAwait(true);
    }

    private async Task UpdateSelectedInfrastructureStatusAsync(string status)
    {
        if (SelectedInfrastructure is null)
        {
            StatusMessage = "Sélectionnez une infrastructure dans la liste.";
            return;
        }

        await RunBusyAsync($"Validation d’actif ({status})…", async () =>
        {
            await SigAricModule.Current.ApiClient
                .UpdateInfrastructureValidationAsync(SelectedInfrastructure.Id, status)
                .ConfigureAwait(true);
            await RefreshAllAsync().ConfigureAwait(true);
            StatusMessage = $"Actif {SelectedInfrastructure.Code} passé à {status}.";
        }).ConfigureAwait(true);
    }

    private async Task LoadSelectedHistoryRunAsync()
    {
        if (SelectedHistoryRun is null)
        {
            StatusMessage = "Sélectionnez une simulation dans l’historique.";
            return;
        }

        await EnsureDataLoadedAsync().ConfigureAwait(true);
        ApplySimulationResult(SelectedHistoryRun, null);
        await SigAricModule.Current.MapService.DrawSimulationCascadeAsync(
            _allInfrastructures,
            Services.ToList(),
            SelectedHistoryRun).ConfigureAwait(true);
        StatusMessage = $"Simulation rechargée sur la carte : {SelectedHistoryRun.RunId}.";
    }

    private void ApplyInfrastructureFilter()
    {
        var q = InfraSearch?.Trim() ?? string.Empty;
        var filtered = string.IsNullOrEmpty(q)
            ? _allInfrastructures
            : _allInfrastructures.Where(i =>
                i.Name.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                i.Code.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                i.SectorCode.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                i.CommuneName.Contains(q, StringComparison.OrdinalIgnoreCase)).ToList();

        Infrastructures.Clear();
        foreach (var item in filtered)
            Infrastructures.Add(item);
    }

    private async Task EnsureDataLoadedAsync()
    {
        if (Services.Count == 0 || _allInfrastructures.Count == 0)
            await RefreshAllAsync().ConfigureAwait(true);
    }

    private async Task RunBusyAsync(string busyLabel, Func<Task> action)
    {
        try
        {
            IsBusy = true;
            StatusMessage = busyLabel;
            await action().ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            StatusMessage = $"Erreur : {ex.Message}";
        }
        finally
        {
            IsBusy = false;
        }
    }

    private static double ParseDouble(string? raw, double fallback)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return fallback;

        var normalized = raw.Trim().Replace(',', '.');
        return double.TryParse(normalized, NumberStyles.Float, CultureInfo.InvariantCulture, out var val)
            ? val
            : fallback;
    }

    private bool SetField<T>(ref T field, T value, [CallerMemberName] string? propertyName = null) =>
        SetProperty(ref field, value, propertyName);

    private void OnPropertyChanged([CallerMemberName] string? propertyName = null) =>
        NotifyPropertyChanged(propertyName);
}
