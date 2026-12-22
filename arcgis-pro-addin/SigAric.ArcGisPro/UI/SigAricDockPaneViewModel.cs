using System.Collections.ObjectModel;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using Microsoft.Win32;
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

public sealed class StatBarItem
{
    public required string Label { get; init; }
    public required int Count { get; init; }
    public required double Percent { get; init; }
    public string DisplayText => $"{Count} ({Percent:F0} %)";
}

public sealed class CouplingRowViewModel
{
    public required string SectorPair { get; init; }
    public required int Count { get; init; }
    public required double Intensity { get; init; }
    public required string IntensityText { get; init; }
    public required string Summary { get; init; }
}

/// <summary>
/// ViewModel du panneau ancrable complet SIG-ARIC pour ArcGIS Pro 3.x / ArcGIS Enterprise.
/// Assure la parité fonctionnelle avec la plateforme web : tableau de bord KPI, couches WMS/GeoServer,
/// réseau &amp; matrice de couplage, traçage amont/aval, simulation Q(t) &amp; pondérations 8D,
/// mesures de continuité, création/import CSV-GeoJSON, export GeoJSON filigrané, audit et historique.
/// </summary>
internal sealed class SigAricDockPaneViewModel : DockPane
{
    public const string DockPaneId = "SigAric_DockPane";
    private const double ChartWidth = 340.0;
    private const double ChartHeight = 100.0;

    private string _statusMessage = "Prêt — cliquez sur « Actualiser » pour charger les données SIG-ARIC.";
    private string _apiBadge = "Non vérifié";
    private string _selectedRole = "ADMIN_SEC";
    private string _selectedWilaya = "ALL";
    private string _selectedNatureFilter = "ALL";
    private string _infraSearch = string.Empty;
    private bool _isBusy;

    // Tableau de bord
    private int _dashTotalInfras;
    private int _dashTotalServices;
    private int _dashTotalDeps;
    private int _dashCycleCount;
    private int _dashMeasuresCount;
    private string _dashAvgQualityText = "—";
    private string _dashSyntheticBadge = "Données non chargées";
    private string _dashAlertHint = "Synchronisez l’API pour calculer les indicateurs.";

    // Dépendances & traçage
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

    // Simulation, courbe Q(t) & pondérations 8D
    private ServiceSummary? _selectedSimService;
    private string _selectedPerturbationType = "TECHNICAL_FAULT";
    private string _simDurationHours = "24";
    private string _simDegradationPercent = "85";
    private string _simHorizonHours = "48";
    private bool _simEnableBackups = true;
    private bool _simEnableSubstitutions = true;
    private bool _simCompareReinforced = true;

    private ResilienceWeights _defaultWeights = new();
    private string _weightRobustness = "0.16";
    private string _weightRedundancy = "0.12";
    private string _weightAdaptability = "0.12";
    private string _weightSubstitutability = "0.12";
    private string _weightContinuity = "0.16";
    private string _weightRecovery = "0.12";
    private string _weightAccessibility = "0.10";
    private string _weightTemporalPerformance = "0.10";

    private string _simKpiHeadline = "Aucune simulation active.";
    private string _simKpiDetails = string.Empty;
    private string _simReinforcedText = string.Empty;
    private string _simAlertsBanner = string.Empty;
    private PointCollection _timeProfilePoints = new();
    private string _timeProfileSummary = "Courbe Q(t) disponible après exécution d’une simulation.";
    private int _cascadeStepMax;
    private int _cascadeStepCurrent;
    private string _cascadeStepLabel = "Étape : —";
    private AffectedServiceResult? _selectedAffectedService;
    private SimulationRunSummary? _selectedHistoryRun;

    // Mesures de continuité
    private ContinuityMeasure? _selectedMeasure;
    private string _selectedMeasureStatus = "PROPOSED";

    // Actifs, création manuelle & import contrôlé
    private InfrastructureRecord? _selectedInfrastructure;
    private string _newInfraName = string.Empty;
    private string _newInfraSector = "ENE";
    private string _newInfraWilaya = "16";
    private string _newInfraLon = "3.0588";
    private string _newInfraLat = "36.7538";
    private string _newInfraClassification = "N1_RESTRICTED";
    private string _newInfraAutonomyHours = "6";

    private string _importFilePath = string.Empty;
    private string _importSourceLabel = "ARCGIS-PRO";
    private bool _importMarkAsReal;
    private string _importPreviewSummary = "Aucun fichier sélectionné.";

    // Couches WMS / GeoServer externes
    private ExternalWmsLayer? _selectedWmsLayer;
    private string _newWmsName = string.Empty;
    private string _newWmsUrl = string.Empty;
    private string _newWmsLayerName = string.Empty;
    private string _newWmsVersion = "1.1.1";

    private List<InfrastructureRecord> _allInfrastructures = new();
    private HashSet<string> _knownCycleIds = new(StringComparer.OrdinalIgnoreCase);

    public ObservableCollection<NamedOption> RoleOptions { get; } = new();
    public ObservableCollection<NamedOption> WilayaOptions { get; } = new();
    public ObservableCollection<NamedOption> SectorOptions { get; } = new();
    public ObservableCollection<NamedOption> ClassificationOptions { get; } = new();
    public ObservableCollection<NamedOption> MeasureStatusOptions { get; } = new();
    public ObservableCollection<NamedOption> WmsVersionOptions { get; } =
    [
        new("1.1.1", "WMS 1.1.1"),
        new("1.3.0", "WMS 1.3.0")
    ];
    public ObservableCollection<NamedOption> NatureFilterOptions { get; } = new();
    public ObservableCollection<NamedOption> NatureOptions { get; } = new();
    public ObservableCollection<NamedOption> PerturbationOptions { get; } = new();

    private readonly List<WilayaInfo> _knownWilayas = new();
    private readonly List<SectorInfo> _knownSectors = new();

    public SigAricLocalization Loc => SigAricLocalization.Instance;

    public ObservableCollection<StatBarItem> DashboardSectors { get; } = new();
    public ObservableCollection<StatBarItem> DashboardWilayas { get; } = new();
    public ObservableCollection<ServiceSummary> Services { get; } = new();
    public ObservableCollection<DependencyRowViewModel> Dependencies { get; } = new();
    public ObservableCollection<CouplingRowViewModel> CouplingRows { get; } = new();
    public ObservableCollection<TraceNodeItem> TraceNodes { get; } = new();
    public ObservableCollection<DimensionBarViewModel> Dimensions { get; } = new();
    public ObservableCollection<AffectedServiceResult> AffectedServices { get; } = new();
    public ObservableCollection<ContinuityMeasure> ContinuityMeasures { get; } = new();
    public ObservableCollection<InfrastructureRecord> Infrastructures { get; } = new();
    public ObservableCollection<ExternalWmsLayer> WmsLayers { get; } = new();
    public ObservableCollection<AuditLogEntry> AuditLogs { get; } = new();
    public ObservableCollection<SimulationRunSummary> SimulationHistory { get; } = new();

    public ICommand ToggleLanguageCommand { get; }
    public ICommand RefreshAllCommand { get; }
    public ICommand LoadEnterpriseLayersCommand { get; }
    public ICommand DrawNetworkCommand { get; }
    public ICommand ClearOverlaysCommand { get; }
    public ICommand RegisterWmsLayerCommand { get; }
    public ICommand DeleteWmsLayerCommand { get; }
    public ICommand TraceUpstreamCommand { get; }
    public ICommand TraceDownstreamCommand { get; }
    public ICommand CreateDependencyCommand { get; }
    public ICommand ValidateDependencyCommand { get; }
    public ICommand RejectDependencyCommand { get; }
    public ICommand RunSimulationCommand { get; }
    public ICommand ResetWeightsCommand { get; }
    public ICommand DrawFullCascadeCommand { get; }
    public ICommand ZoomAffectedServiceCommand { get; }
    public ICommand ExportReportCommand { get; }
    public ICommand UpdateMeasureStatusCommand { get; }
    public ICommand CreateInfrastructureCommand { get; }
    public ICommand BrowseImportFileCommand { get; }
    public ICommand DryRunImportCommand { get; }
    public ICommand CommitImportCommand { get; }
    public ICommand ExportGeoJsonCommand { get; }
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

        PopulateLocalizedOptions();
        _statusMessage = Loc.T(
            "Prêt — cliquez sur « Actualiser » pour charger les données SIG-ARIC.",
            "جاهز — اضغط على « تحديث » لتحميل بيانات SIG-ARIC.");

        ToggleLanguageCommand = new SimpleRelayCommand(ToggleLanguage);
        RefreshAllCommand = new SimpleRelayCommand(RefreshAllAsync);
        LoadEnterpriseLayersCommand = new SimpleRelayCommand(LoadEnterpriseLayersAsync);
        DrawNetworkCommand = new SimpleRelayCommand(DrawNetworkAsync);
        ClearOverlaysCommand = new SimpleRelayCommand(() =>
        {
            SigAricModule.Current.MapService.ClearOverlays();
            StatusMessage = "Calques graphiques SIG-ARIC effacés.";
        });
        RegisterWmsLayerCommand = new SimpleRelayCommand(RegisterWmsLayerAsync);
        DeleteWmsLayerCommand = new SimpleRelayCommand(DeleteWmsLayerAsync);
        TraceUpstreamCommand = new SimpleRelayCommand(() => TraceAsync(TraceDirection.Upstream));
        TraceDownstreamCommand = new SimpleRelayCommand(() => TraceAsync(TraceDirection.Downstream));
        CreateDependencyCommand = new SimpleRelayCommand(CreateDependencyAsync);
        ValidateDependencyCommand = new SimpleRelayCommand(() => UpdateSelectedDependencyStatusAsync("VALIDATED"));
        RejectDependencyCommand = new SimpleRelayCommand(() => UpdateSelectedDependencyStatusAsync("REJECTED"));
        RunSimulationCommand = new SimpleRelayCommand(RunSimulationAsync);
        ResetWeightsCommand = new SimpleRelayCommand(ApplyDefaultWeightsToFields);
        DrawFullCascadeCommand = new SimpleRelayCommand(DrawFullCascadeAsync);
        ZoomAffectedServiceCommand = new SimpleRelayCommand(ZoomSelectedAffectedServiceAsync);
        ExportReportCommand = new SimpleRelayCommand(ExportLastReportAsync);
        UpdateMeasureStatusCommand = new SimpleRelayCommand(UpdateSelectedMeasureStatusAsync);
        CreateInfrastructureCommand = new SimpleRelayCommand(CreateInfrastructureAsync);
        BrowseImportFileCommand = new SimpleRelayCommand(BrowseImportFile);
        DryRunImportCommand = new SimpleRelayCommand(() => RunImportAsync(dryRun: true));
        CommitImportCommand = new SimpleRelayCommand(() => RunImportAsync(dryRun: false));
        ExportGeoJsonCommand = new SimpleRelayCommand(ExportGeoJsonAsync);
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

    // Dashboard KPIs
    public int DashTotalInfras { get => _dashTotalInfras; set => SetField(ref _dashTotalInfras, value); }
    public int DashTotalServices { get => _dashTotalServices; set => SetField(ref _dashTotalServices, value); }
    public int DashTotalDeps { get => _dashTotalDeps; set => SetField(ref _dashTotalDeps, value); }
    public int DashCycleCount { get => _dashCycleCount; set => SetField(ref _dashCycleCount, value); }
    public int DashMeasuresCount { get => _dashMeasuresCount; set => SetField(ref _dashMeasuresCount, value); }
    public string DashAvgQualityText { get => _dashAvgQualityText; set => SetField(ref _dashAvgQualityText, value); }
    public string DashSyntheticBadge { get => _dashSyntheticBadge; set => SetField(ref _dashSyntheticBadge, value); }
    public string DashAlertHint { get => _dashAlertHint; set => SetField(ref _dashAlertHint, value); }

    // Dépendances & traçage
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

    // Simulation
    public ServiceSummary? SelectedSimService { get => _selectedSimService; set => SetField(ref _selectedSimService, value); }
    public string SelectedPerturbationType { get => _selectedPerturbationType; set => SetField(ref _selectedPerturbationType, value); }
    public string SimDurationHours { get => _simDurationHours; set => SetField(ref _simDurationHours, value); }
    public string SimDegradationPercent { get => _simDegradationPercent; set => SetField(ref _simDegradationPercent, value); }
    public string SimHorizonHours { get => _simHorizonHours; set => SetField(ref _simHorizonHours, value); }
    public bool SimEnableBackups { get => _simEnableBackups; set => SetField(ref _simEnableBackups, value); }
    public bool SimEnableSubstitutions { get => _simEnableSubstitutions; set => SetField(ref _simEnableSubstitutions, value); }
    public bool SimCompareReinforced { get => _simCompareReinforced; set => SetField(ref _simCompareReinforced, value); }

    // Pondérations des 8 dimensions
    public string WeightRobustness { get => _weightRobustness; set { if (SetField(ref _weightRobustness, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightRedundancy { get => _weightRedundancy; set { if (SetField(ref _weightRedundancy, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightAdaptability { get => _weightAdaptability; set { if (SetField(ref _weightAdaptability, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightSubstitutability { get => _weightSubstitutability; set { if (SetField(ref _weightSubstitutability, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightContinuity { get => _weightContinuity; set { if (SetField(ref _weightContinuity, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightRecovery { get => _weightRecovery; set { if (SetField(ref _weightRecovery, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightAccessibility { get => _weightAccessibility; set { if (SetField(ref _weightAccessibility, value)) OnPropertyChanged(nameof(WeightsSumText)); } }
    public string WeightTemporalPerformance { get => _weightTemporalPerformance; set { if (SetField(ref _weightTemporalPerformance, value)) OnPropertyChanged(nameof(WeightsSumText)); } }

    public string WeightsSumText
    {
        get
        {
            var sum = SumParsedWeights();
            return $"Somme brute : {sum:F2} (normalisée automatiquement)";
        }
    }

    public string SimKpiHeadline { get => _simKpiHeadline; set => SetField(ref _simKpiHeadline, value); }
    public string SimKpiDetails { get => _simKpiDetails; set => SetField(ref _simKpiDetails, value); }
    public string SimReinforcedText { get => _simReinforcedText; set => SetField(ref _simReinforcedText, value); }
    public string SimAlertsBanner { get => _simAlertsBanner; set => SetField(ref _simAlertsBanner, value); }
    public PointCollection TimeProfilePoints { get => _timeProfilePoints; set => SetField(ref _timeProfilePoints, value); }
    public string TimeProfileSummary { get => _timeProfileSummary; set => SetField(ref _timeProfileSummary, value); }

    public int CascadeStepMax { get => _cascadeStepMax; set => SetField(ref _cascadeStepMax, value); }

    public int CascadeStepCurrent
    {
        get => _cascadeStepCurrent;
        set
        {
            if (SetField(ref _cascadeStepCurrent, value))
                _ = UpdateCascadeStepOverlayAsync(value);
        }
    }

    public string CascadeStepLabel { get => _cascadeStepLabel; set => SetField(ref _cascadeStepLabel, value); }
    public AffectedServiceResult? SelectedAffectedService { get => _selectedAffectedService; set => SetField(ref _selectedAffectedService, value); }
    public SimulationRunSummary? SelectedHistoryRun { get => _selectedHistoryRun; set => SetField(ref _selectedHistoryRun, value); }

    // Continuité
    public ContinuityMeasure? SelectedMeasure
    {
        get => _selectedMeasure;
        set
        {
            if (SetField(ref _selectedMeasure, value) && value is not null)
                SelectedMeasureStatus = value.Status;
        }
    }

    public string SelectedMeasureStatus { get => _selectedMeasureStatus; set => SetField(ref _selectedMeasureStatus, value); }

    // Actifs, création & import
    public InfrastructureRecord? SelectedInfrastructure { get => _selectedInfrastructure; set => SetField(ref _selectedInfrastructure, value); }
    public string NewInfraName { get => _newInfraName; set => SetField(ref _newInfraName, value); }
    public string NewInfraSector { get => _newInfraSector; set => SetField(ref _newInfraSector, value); }
    public string NewInfraWilaya { get => _newInfraWilaya; set => SetField(ref _newInfraWilaya, value); }
    public string NewInfraLon { get => _newInfraLon; set => SetField(ref _newInfraLon, value); }
    public string NewInfraLat { get => _newInfraLat; set => SetField(ref _newInfraLat, value); }
    public string NewInfraClassification { get => _newInfraClassification; set => SetField(ref _newInfraClassification, value); }
    public string NewInfraAutonomyHours { get => _newInfraAutonomyHours; set => SetField(ref _newInfraAutonomyHours, value); }

    public string ImportFilePath { get => _importFilePath; set => SetField(ref _importFilePath, value); }
    public string ImportSourceLabel { get => _importSourceLabel; set => SetField(ref _importSourceLabel, value); }
    public bool ImportMarkAsReal { get => _importMarkAsReal; set => SetField(ref _importMarkAsReal, value); }
    public string ImportPreviewSummary { get => _importPreviewSummary; set => SetField(ref _importPreviewSummary, value); }

    // WMS / GeoServer
    public ExternalWmsLayer? SelectedWmsLayer { get => _selectedWmsLayer; set => SetField(ref _selectedWmsLayer, value); }
    public string NewWmsName { get => _newWmsName; set => SetField(ref _newWmsName, value); }
    public string NewWmsUrl { get => _newWmsUrl; set => SetField(ref _newWmsUrl, value); }
    public string NewWmsLayerName { get => _newWmsLayerName; set => SetField(ref _newWmsLayerName, value); }
    public string NewWmsVersion { get => _newWmsVersion; set => SetField(ref _newWmsVersion, value); }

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

            // Enrichit les listes déroulantes sans vider les sélections actives.
            foreach (var w in reference.Wilayas)
            {
                if (!_knownWilayas.Any(k => k.Code.Equals(w.Code, StringComparison.OrdinalIgnoreCase)))
                    _knownWilayas.Add(w);
                if (!WilayaOptions.Any(o => o.Code.Equals(w.Code, StringComparison.OrdinalIgnoreCase)))
                    WilayaOptions.Add(new NamedOption(w.Code, $"{w.Code} — {w.NameFr}"));
            }

            foreach (var s in reference.Sectors)
            {
                if (!_knownSectors.Any(k => k.Code.Equals(s.Code, StringComparison.OrdinalIgnoreCase)))
                    _knownSectors.Add(s);
                if (!SectorOptions.Any(o => o.Code.Equals(s.Code, StringComparison.OrdinalIgnoreCase)))
                    SectorOptions.Add(new NamedOption(s.Code, $"{s.Code} — {s.NameFr}"));
            }

            if (reference.DefaultWeights is not null)
                _defaultWeights = reference.DefaultWeights;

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

            BuildCouplingRows(depResp.Matrix);

            SelectedTraceService ??= Services.FirstOrDefault();
            SelectedSimService ??= Services.FirstOrDefault();
            NewDepUpstream ??= Services.FirstOrDefault();
            NewDepDownstream ??= Services.Skip(1).FirstOrDefault() ?? Services.FirstOrDefault();

            ApplyInfrastructureFilter();

            SimulationHistory.Clear();
            foreach (var run in histResp.Items)
                SimulationHistory.Add(run);

            ContinuityMeasures.Clear();
            try
            {
                var measuresResp = await api.GetContinuityMeasuresAsync().ConfigureAwait(true);
                foreach (var m in measuresResp.Items)
                    ContinuityMeasures.Add(m);
            }
            catch
            {
                // Optionnel selon les droits du rôle actif.
            }

            WmsLayers.Clear();
            try
            {
                var wmsResp = await api.GetWmsLayersAsync().ConfigureAwait(true);
                foreach (var layer in wmsResp.Items)
                    WmsLayers.Add(layer);
            }
            catch
            {
                // Optionnel selon les droits du rôle actif.
            }

            AuditLogs.Clear();
            try
            {
                var auditResp = await api.GetAuditLogsAsync().ConfigureAwait(true);
                foreach (var entry in auditResp.Items.Take(50))
                    AuditLogs.Add(entry);
            }
            catch
            {
                // Certains rôles peuvent ne pas avoir la permission audit:read.
            }

            ComputeDashboardStats(health.DataIsSynthetic || infraResp.IsSynthetic || depResp.IsSynthetic);

            StatusMessage = $"Synchronisé : {_allInfrastructures.Count} actif(s), {Services.Count} service(s), {Dependencies.Count} lien(s), {ContinuityMeasures.Count} mesure(s).";
        }).ConfigureAwait(true);
    }

    private void ComputeDashboardStats(bool isSynthetic)
    {
        DashTotalInfras = _allInfrastructures.Count;
        DashTotalServices = Services.Count;
        DashTotalDeps = Dependencies.Count;
        DashCycleCount = _knownCycleIds.Count;
        DashMeasuresCount = ContinuityMeasures.Count;

        var qualitySamples = _allInfrastructures.Where(i => i.Quality is not null).Select(i => i.Quality!.Overall * 100.0).ToList();
        DashAvgQualityText = qualitySamples.Count > 0 ? $"{qualitySamples.Average():F0} %" : "N/A";

        var syntheticCount = _allInfrastructures.Count(i => i.IsSynthetic);
        DashSyntheticBadge = isSynthetic || syntheticCount > 0
            ? $"{syntheticCount}/{_allInfrastructures.Count} synthétiques (pilote)"
            : "Données terrain réelles";

        var pendingDeps = Dependencies.Count(d => d.Status == "PENDING_REVIEW");
        var pendingInfras = _allInfrastructures.Count(i => i.ValidationStatus == "PENDING_REVIEW");
        DashAlertHint = $"{pendingInfras} actif(s) et {pendingDeps} lien(s) en attente de validation · {_knownCycleIds.Count} service(s) en boucle.";

        DashboardSectors.Clear();
        var total = Math.Max(1, _allInfrastructures.Count);
        foreach (var g in _allInfrastructures
                     .GroupBy(i => string.IsNullOrWhiteSpace(i.SectorCode) ? "N/A" : i.SectorCode)
                     .OrderByDescending(g => g.Count()))
        {
            DashboardSectors.Add(new StatBarItem
            {
                Label = g.Key,
                Count = g.Count(),
                Percent = g.Count() * 100.0 / total
            });
        }

        DashboardWilayas.Clear();
        foreach (var g in _allInfrastructures
                     .GroupBy(i => string.IsNullOrWhiteSpace(i.WilayaCode) ? "N/A" : i.WilayaCode)
                     .OrderByDescending(g => g.Count()))
        {
            DashboardWilayas.Add(new StatBarItem
            {
                Label = $"Wilaya {g.Key}",
                Count = g.Count(),
                Percent = g.Count() * 100.0 / total
            });
        }
    }

    private void BuildCouplingRows(CouplingMatrixData? matrix)
    {
        CouplingRows.Clear();
        if (matrix is null || matrix.Sectors.Count == 0)
            return;

        var rows = new List<CouplingRowViewModel>();
        for (var i = 0; i < matrix.Sectors.Count; i++)
        {
            if (i >= matrix.Values.Count || i >= matrix.Counts.Count)
                continue;

            var vRow = matrix.Values[i];
            var cRow = matrix.Counts[i];

            for (var j = 0; j < matrix.Sectors.Count; j++)
            {
                if (j >= vRow.Count || j >= cRow.Count)
                    continue;

                var count = cRow[j];
                var value = vRow[j];
                if (count <= 0 && value <= 0)
                    continue;

                var level = value >= 0.75 ? "Critique" : value >= 0.45 ? "Élevé" : "Modéré";
                rows.Add(new CouplingRowViewModel
                {
                    SectorPair = $"{matrix.Sectors[i]} → {matrix.Sectors[j]}",
                    Count = count,
                    Intensity = value,
                    IntensityText = $"{value * 100:F0} %",
                    Summary = $"{count} lien(s) · {level}"
                });
            }
        }

        foreach (var row in rows.OrderByDescending(r => r.Intensity).ThenByDescending(r => r.Count))
            CouplingRows.Add(row);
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
            StatusMessage = count > 0
                ? Loc.T($"{count} couche(s) PostgreSQL / Enterprise ajoutée(s) à la carte active.", $"تمت إضافة {count} طبقة PostgreSQL / Enterprise إلى الخريطة.")
                : Loc.T("Les couches PostgreSQL / Enterprise sont déjà présentes dans la carte (aucun doublon ajouté).", "الطبقات موجودة مسبقًا في الخريطة (لم تتم إضافة مكررات).");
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

    private async Task RegisterWmsLayerAsync()
    {
        if (string.IsNullOrWhiteSpace(NewWmsName) || string.IsNullOrWhiteSpace(NewWmsUrl) || string.IsNullOrWhiteSpace(NewWmsLayerName))
        {
            StatusMessage = "Renseignez le nom, l’URL WMS et le nom de la couche.";
            return;
        }

        await RunBusyAsync("Enregistrement de la couche WMS / GeoServer…", async () =>
        {
            await SigAricModule.Current.ApiClient.RegisterWmsLayerAsync(new CreateWmsLayerRequest
            {
                Name = NewWmsName.Trim(),
                BaseUrl = NewWmsUrl.Trim(),
                LayerName = NewWmsLayerName.Trim(),
                Version = NewWmsVersion,
                Opacity = 0.75
            }).ConfigureAwait(true);

            NewWmsName = string.Empty;
            NewWmsUrl = string.Empty;
            NewWmsLayerName = string.Empty;

            var wmsResp = await SigAricModule.Current.ApiClient.GetWmsLayersAsync().ConfigureAwait(true);
            WmsLayers.Clear();
            foreach (var layer in wmsResp.Items)
                WmsLayers.Add(layer);

            StatusMessage = "Couche WMS enregistrée dans le référentiel partagé SIG-ARIC.";
        }).ConfigureAwait(true);
    }

    private async Task DeleteWmsLayerAsync()
    {
        if (SelectedWmsLayer is null)
        {
            StatusMessage = "Sélectionnez une couche WMS à supprimer.";
            return;
        }

        var id = SelectedWmsLayer.Id;
        var name = SelectedWmsLayer.Name;
        await RunBusyAsync($"Suppression de la couche « {name} »…", async () =>
        {
            await SigAricModule.Current.ApiClient.DeleteWmsLayerAsync(id).ConfigureAwait(true);
            var wmsResp = await SigAricModule.Current.ApiClient.GetWmsLayersAsync().ConfigureAwait(true);
            WmsLayers.Clear();
            foreach (var layer in wmsResp.Items)
                WmsLayers.Add(layer);
            StatusMessage = $"Couche WMS supprimée : {name}.";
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

        var label = $"{SelectedDependencyRow.UpstreamCode} → {SelectedDependencyRow.DownstreamCode}";
        await RunBusyAsync($"Mise à jour statut dépendance ({status})…", async () =>
        {
            await SigAricModule.Current.ApiClient
                .UpdateDependencyValidationAsync(SelectedDependencyRow.Id, status)
                .ConfigureAwait(true);
            await RefreshAllAsync().ConfigureAwait(true);
            StatusMessage = $"Dépendance {label} passée à {status}.";
        }).ConfigureAwait(true);
    }

    private void ApplyDefaultWeightsToFields()
    {
        WeightRobustness = _defaultWeights.Robustness.ToString("0.00", CultureInfo.InvariantCulture);
        WeightRedundancy = _defaultWeights.Redundancy.ToString("0.00", CultureInfo.InvariantCulture);
        WeightAdaptability = _defaultWeights.Adaptability.ToString("0.00", CultureInfo.InvariantCulture);
        WeightSubstitutability = _defaultWeights.Substitutability.ToString("0.00", CultureInfo.InvariantCulture);
        WeightContinuity = _defaultWeights.Continuity.ToString("0.00", CultureInfo.InvariantCulture);
        WeightRecovery = _defaultWeights.Recovery.ToString("0.00", CultureInfo.InvariantCulture);
        WeightAccessibility = _defaultWeights.Accessibility.ToString("0.00", CultureInfo.InvariantCulture);
        WeightTemporalPerformance = _defaultWeights.TemporalPerformance.ToString("0.00", CultureInfo.InvariantCulture);
        StatusMessage = "Pondérations des 8 dimensions réinitialisées aux valeurs de référence.";
    }

    private double SumParsedWeights()
    {
        return Math.Max(0, ParseDouble(WeightRobustness, _defaultWeights.Robustness))
             + Math.Max(0, ParseDouble(WeightRedundancy, _defaultWeights.Redundancy))
             + Math.Max(0, ParseDouble(WeightAdaptability, _defaultWeights.Adaptability))
             + Math.Max(0, ParseDouble(WeightSubstitutability, _defaultWeights.Substitutability))
             + Math.Max(0, ParseDouble(WeightContinuity, _defaultWeights.Continuity))
             + Math.Max(0, ParseDouble(WeightRecovery, _defaultWeights.Recovery))
             + Math.Max(0, ParseDouble(WeightAccessibility, _defaultWeights.Accessibility))
             + Math.Max(0, ParseDouble(WeightTemporalPerformance, _defaultWeights.TemporalPerformance));
    }

    private ResilienceWeights BuildResilienceWeights()
    {
        var w = new ResilienceWeights
        {
            Robustness = Math.Clamp(ParseDouble(WeightRobustness, _defaultWeights.Robustness), 0, 1),
            Redundancy = Math.Clamp(ParseDouble(WeightRedundancy, _defaultWeights.Redundancy), 0, 1),
            Adaptability = Math.Clamp(ParseDouble(WeightAdaptability, _defaultWeights.Adaptability), 0, 1),
            Substitutability = Math.Clamp(ParseDouble(WeightSubstitutability, _defaultWeights.Substitutability), 0, 1),
            Continuity = Math.Clamp(ParseDouble(WeightContinuity, _defaultWeights.Continuity), 0, 1),
            Recovery = Math.Clamp(ParseDouble(WeightRecovery, _defaultWeights.Recovery), 0, 1),
            Accessibility = Math.Clamp(ParseDouble(WeightAccessibility, _defaultWeights.Accessibility), 0, 1),
            TemporalPerformance = Math.Clamp(ParseDouble(WeightTemporalPerformance, _defaultWeights.TemporalPerformance), 0, 1)
        };

        var sum = w.Robustness + w.Redundancy + w.Adaptability + w.Substitutability
                + w.Continuity + w.Recovery + w.Accessibility + w.TemporalPerformance;
        return sum > 0 ? w : _defaultWeights;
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
                Weights = BuildResilienceWeights(),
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

        UpdateTimeProfileChart(baseline);

        Dimensions.Clear();
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimRobustness, Percent = baseline.Dimensions.Robustness * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimRedundancy, Percent = baseline.Dimensions.Redundancy * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimAdaptability, Percent = baseline.Dimensions.Adaptability * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimSubstitutability, Percent = baseline.Dimensions.Substitutability * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimContinuity, Percent = baseline.Dimensions.Continuity * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimRecovery, Percent = baseline.Dimensions.Recovery * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimAccessibility, Percent = baseline.Dimensions.Accessibility * 100 });
        Dimensions.Add(new DimensionBarViewModel { Label = Loc.DimTemporal, Percent = baseline.Dimensions.TemporalPerformance * 100 });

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

    private void UpdateTimeProfileChart(SimulationRunSummary baseline)
    {
        var pts = new PointCollection();
        var profile = baseline.TimeProfile;
        if (profile is null || profile.Count == 0)
        {
            TimeProfilePoints = pts;
            TimeProfileSummary = "Aucun point temporel Q(t) renvoyé par l’API.";
            return;
        }

        var maxElapsed = Math.Max(1.0, profile.Max(p => p.ElapsedMin));
        var minQ = double.MaxValue;
        var finalQ = profile[^1].TerritoryQ;

        foreach (var p in profile.OrderBy(p => p.ElapsedMin))
        {
            var q = Math.Clamp(p.TerritoryQ, 0.0, 1.0);
            if (q < minQ) minQ = q;

            var x = profile.Count == 1 ? ChartWidth / 2.0 : (p.ElapsedMin / maxElapsed) * ChartWidth;
            var y = ChartHeight - (q * ChartHeight);
            pts.Add(new System.Windows.Point(x, y));
        }

        pts.Freeze();
        TimeProfilePoints = pts;
        TimeProfileSummary = $"Q min : {minQ * 100:F0} % · Q final : {finalQ * 100:F0} % · Horizon : {baseline.HorizonHours} h ({profile.Count} pts)";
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

    private async Task UpdateSelectedMeasureStatusAsync()
    {
        if (SelectedMeasure is null)
        {
            StatusMessage = "Sélectionnez une mesure de continuité dans la liste.";
            return;
        }

        var id = SelectedMeasure.Id;
        var code = SelectedMeasure.Code;
        var targetStatus = SelectedMeasureStatus;

        await RunBusyAsync($"Mise à jour de la mesure {code}…", async () =>
        {
            await SigAricModule.Current.ApiClient
                .UpdateContinuityMeasureStatusAsync(id, targetStatus)
                .ConfigureAwait(true);

            var measuresResp = await SigAricModule.Current.ApiClient.GetContinuityMeasuresAsync().ConfigureAwait(true);
            ContinuityMeasures.Clear();
            foreach (var m in measuresResp.Items)
                ContinuityMeasures.Add(m);
            DashMeasuresCount = ContinuityMeasures.Count;
            StatusMessage = $"Mesure {code} passée au statut {targetStatus}.";
        }).ConfigureAwait(true);
    }

    private async Task CreateInfrastructureAsync()
    {
        if (string.IsNullOrWhiteSpace(NewInfraName))
        {
            StatusMessage = "Renseignez le nom de l’infrastructure.";
            return;
        }

        var lon = ParseDouble(NewInfraLon, double.NaN);
        var lat = ParseDouble(NewInfraLat, double.NaN);
        if (!double.IsFinite(lon) || !double.IsFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90)
        {
            StatusMessage = "Coordonnées Lon/Lat invalides (WGS84 attendu).";
            return;
        }

        var autonomy = Math.Clamp(ParseDouble(NewInfraAutonomyHours, 6), 0, 720);
        var wilaya = string.IsNullOrWhiteSpace(NewInfraWilaya) ? "16" : NewInfraWilaya.Trim();

        await RunBusyAsync("Création de l’infrastructure critique…", async () =>
        {
            var created = await SigAricModule.Current.ApiClient.CreateInfrastructureAsync(new CreateInfrastructureRequest
            {
                Name = NewInfraName.Trim(),
                SectorCode = NewInfraSector,
                WilayaCode = wilaya,
                Lon = lon,
                Lat = lat,
                Classification = NewInfraClassification,
                AutonomyHours = autonomy
            }).ConfigureAwait(true);

            NewInfraName = string.Empty;
            await RefreshAllAsync().ConfigureAwait(true);
            StatusMessage = $"Infrastructure créée : {created.Code} — {created.Name}.";
        }).ConfigureAwait(true);
    }

    private void BrowseImportFile()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Sélectionner un fichier d’infrastructures SIG-ARIC",
            Filter = "GeoJSON / CSV (*.geojson;*.json;*.csv)|*.geojson;*.json;*.csv|Tous les fichiers (*.*)|*.*"
        };

        if (dialog.ShowDialog() == true)
        {
            ImportFilePath = dialog.FileName;
            ImportPreviewSummary = $"Fichier sélectionné : {Path.GetFileName(ImportFilePath)}. Cliquez sur « Tester (dry-run) ».";
        }
    }

    private async Task RunImportAsync(bool dryRun)
    {
        if (string.IsNullOrWhiteSpace(ImportFilePath) || !File.Exists(ImportFilePath))
        {
            StatusMessage = "Sélectionnez d’abord un fichier CSV ou GeoJSON valide.";
            return;
        }

        var ext = Path.GetExtension(ImportFilePath).ToLowerInvariant();
        var format = ext == ".csv" ? "csv" : "geojson";

        await RunBusyAsync(dryRun ? "Validation (dry-run) du fichier…" : "Import contrôlé en cours…", async () =>
        {
            var content = await File.ReadAllTextAsync(ImportFilePath).ConfigureAwait(true);
            var res = await SigAricModule.Current.ApiClient.ImportInfrastructuresAsync(new ImportInfrastructuresRequest
            {
                Format = format,
                Content = content,
                DryRun = dryRun,
                SourceLabel = string.IsNullOrWhiteSpace(ImportSourceLabel) ? "ARCGIS-PRO" : ImportSourceLabel.Trim(),
                MarkAsReal = ImportMarkAsReal
            }).ConfigureAwait(true);

            var errHint = res.Errors.Count > 0
                ? $" Ex. err ligne {res.Errors[0].Row} : {res.Errors[0].Reason}"
                : string.Empty;

            var shaShort = res.ChecksumSha256.Length >= 10 ? res.ChecksumSha256[..10] : res.ChecksumSha256;
            ImportPreviewSummary = dryRun
                ? $"[Test] {res.TotalRows} ligne(s) · {res.ValidCount} valide(s) · {res.RejectedCount} rejetée(s) · SHA-256 : {shaShort}…{errHint}"
                : $"[Importé] {res.InsertedCount} actif(s) ajouté(s) · {res.RejectedCount} rejeté(s) · SHA-256 : {shaShort}…{errHint}";

            if (!dryRun && res.InsertedCount > 0)
                await RefreshAllAsync().ConfigureAwait(true);

            StatusMessage = ImportPreviewSummary;
        }).ConfigureAwait(true);
    }

    private async Task ExportGeoJsonAsync()
    {
        await RunBusyAsync("Export GeoJSON filigrané…", async () =>
        {
            var geojson = await SigAricModule.Current.ApiClient.ExportGeoJsonAsync().ConfigureAwait(true);
            var docsDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "SIG-ARIC");
            Directory.CreateDirectory(docsDir);
            var fileName = $"sig-aric-export-{DateTime.Now:yyyyMMdd-HHmmss}.geojson";
            var path = Path.Combine(docsDir, fileName);
            await File.WriteAllTextAsync(path, geojson).ConfigureAwait(true);
            StatusMessage = $"GeoJSON filigrané exporté : {path}";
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

        var code = SelectedInfrastructure.Code;
        await RunBusyAsync($"Validation d’actif ({status})…", async () =>
        {
            await SigAricModule.Current.ApiClient
                .UpdateInfrastructureValidationAsync(SelectedInfrastructure.Id, status)
                .ConfigureAwait(true);
            await RefreshAllAsync().ConfigureAwait(true);
            StatusMessage = $"Actif {code} passé à {status}.";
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

    private void ToggleLanguage()
    {
        Loc.ToggleLanguage();

        var role = _selectedRole;
        var wilaya = _selectedWilaya;
        var natFilter = _selectedNatureFilter;
        var depNature = _newDepNature;
        var pert = _selectedPerturbationType;
        var sector = _newInfraSector;
        var classif = _newInfraClassification;
        var measureStatus = _selectedMeasureStatus;

        PopulateLocalizedOptions();

        _selectedRole = role;
        _selectedWilaya = wilaya;
        _selectedNatureFilter = natFilter;
        _newDepNature = depNature;
        _selectedPerturbationType = pert;
        _newInfraSector = sector;
        _newInfraClassification = classif;
        _selectedMeasureStatus = measureStatus;

        OnPropertyChanged(nameof(SelectedRole));
        OnPropertyChanged(nameof(SelectedWilaya));
        OnPropertyChanged(nameof(SelectedNatureFilter));
        OnPropertyChanged(nameof(NewDepNature));
        OnPropertyChanged(nameof(SelectedPerturbationType));
        OnPropertyChanged(nameof(NewInfraSector));
        OnPropertyChanged(nameof(NewInfraClassification));
        OnPropertyChanged(nameof(SelectedMeasureStatus));

        if (SigAricModule.Current.LastSimulation is { } sim)
        {
            ApplySimulationResult(sim, null);
        }

        StatusMessage = Loc.T(
            "Langue définie : Français (LTR).",
            "تم تغيير اللغة إلى العربية (RTL).");
    }

    private void PopulateLocalizedOptions()
    {
        RoleOptions.Clear();
        RoleOptions.Add(new("ADMIN_SEC", Loc.T("ADMIN_SEC — Admin Sécurité (N3)", "ADMIN_SEC — مسؤول الأمن (N3)")));
        RoleOptions.Add(new("MODELER", Loc.T("MODELER — Modélisateur (N3)", "MODELER — منمذج (N3)")));
        RoleOptions.Add(new("ANALYST_GIS", Loc.T("ANALYST_GIS — Analyste SIG (N2)", "ANALYST_GIS — محلل GIS (N2)")));
        RoleOptions.Add(new("DECISION", Loc.T("DECISION — Décideur (N2)", "DECISION — صانع قرار (N2)")));
        RoleOptions.Add(new("AUDITOR", Loc.T("AUDITOR — Auditeur (N1)", "AUDITOR — مدقق (N1)")));

        WilayaOptions.Clear();
        WilayaOptions.Add(new("ALL", Loc.T("Toutes les wilayas", "جميع الولايات")));
        WilayaOptions.Add(new("16", Loc.T("16 — Alger", "16 — الجزائر")));
        WilayaOptions.Add(new("09", Loc.T("09 — Blida", "09 — البليدة")));
        WilayaOptions.Add(new("35", Loc.T("35 — Boumerdès", "35 — بومرداس")));
        foreach (var w in _knownWilayas)
        {
            if (!WilayaOptions.Any(o => o.Code.Equals(w.Code, StringComparison.OrdinalIgnoreCase)))
                WilayaOptions.Add(new(w.Code, $"{w.Code} — {w.NameFr}"));
        }

        SectorOptions.Clear();
        SectorOptions.Add(new("ENE", Loc.T("ENE — Énergie", "ENE — الطاقة")));
        SectorOptions.Add(new("HYD", Loc.T("HYD — Hydrocarbures", "HYD — المحروقات")));
        SectorOptions.Add(new("EAU", Loc.T("EAU — Eau & Assainissement", "EAU — المياه والتطهير")));
        SectorOptions.Add(new("SAN", Loc.T("SAN — Santé", "SAN — الصحة")));
        SectorOptions.Add(new("TRA", Loc.T("TRA — Transports", "TRA — النقل")));
        SectorOptions.Add(new("TEL", Loc.T("TEL — Télécoms", "TEL — الاتصالات")));
        SectorOptions.Add(new("IND", Loc.T("IND — Industrie", "IND — الصناعة")));
        SectorOptions.Add(new("AGR", Loc.T("AGR — Agroalimentaire", "AGR — الصناعة الغذائية")));
        SectorOptions.Add(new("ADM", Loc.T("ADM — Administration", "ADM — الإدارة")));
        SectorOptions.Add(new("PRC", Loc.T("PRC — Protection civile", "PRC — الحماية المدنية")));
        SectorOptions.Add(new("LOG", Loc.T("LOG — Logistique", "LOG — اللوجستيك")));
        SectorOptions.Add(new("FIN", Loc.T("FIN — Finance", "FIN — المالية")));
        foreach (var s in _knownSectors)
        {
            if (!SectorOptions.Any(o => o.Code.Equals(s.Code, StringComparison.OrdinalIgnoreCase)))
                SectorOptions.Add(new(s.Code, $"{s.Code} — {s.NameFr}"));
        }

        ClassificationOptions.Clear();
        ClassificationOptions.Add(new("N0_PUBLIC", Loc.T("N0_PUBLIC — Public", "N0_PUBLIC — عام")));
        ClassificationOptions.Add(new("N1_RESTRICTED", Loc.T("N1_RESTRICTED — Restreint", "N1_RESTRICTED — مقيد")));
        ClassificationOptions.Add(new("N2_SENSITIVE", Loc.T("N2_SENSITIVE — Sensible", "N2_SENSITIVE — حساس")));
        ClassificationOptions.Add(new("N3_CRITICAL", Loc.T("N3_CRITICAL — Critique", "N3_CRITICAL — حرج")));

        MeasureStatusOptions.Clear();
        MeasureStatusOptions.Add(new("PROPOSED", Loc.T("PROPOSED — Proposée", "PROPOSED — مقترح")));
        MeasureStatusOptions.Add(new("APPROVED", Loc.T("APPROVED — Approuvée", "APPROVED — موافق عليه")));
        MeasureStatusOptions.Add(new("IN_PROGRESS", Loc.T("IN_PROGRESS — En cours", "IN_PROGRESS — قيد التنفيذ")));
        MeasureStatusOptions.Add(new("DEPLOYED", Loc.T("DEPLOYED — Déployée", "DEPLOYED — منجز")));

        NatureFilterOptions.Clear();
        NatureFilterOptions.Add(new("ALL", Loc.T("Toutes natures", "جميع الأنواع")));
        NatureFilterOptions.Add(new("PHYSICAL", Loc.T("Physique", "مادي")));
        NatureFilterOptions.Add(new("DIGITAL_CYBER", Loc.T("Télécoms / SCADA", "اتصالات / SCADA")));
        NatureFilterOptions.Add(new("GEOGRAPHIC", Loc.T("Géographique", "جغرافي")));
        NatureFilterOptions.Add(new("FUNCTIONAL_ORG", Loc.T("Organisationnel", "تنظيمي")));

        NatureOptions.Clear();
        NatureOptions.Add(new("PHYSICAL", Loc.T("Physique (électricité, eau, carburant)", "مادي (كهرباء، ماء، وقود)")));
        NatureOptions.Add(new("DIGITAL_CYBER", Loc.T("Télécoms / SCADA", "اتصالات / SCADA")));
        NatureOptions.Add(new("GEOGRAPHIC", Loc.T("Co-localisation géographique", "تجاور جغرافي")));
        NatureOptions.Add(new("FUNCTIONAL_ORG", Loc.T("Soutien organisationnel", "دعم تنظيمي")));

        PerturbationOptions.Clear();
        PerturbationOptions.Add(new("TECHNICAL_FAULT", Loc.T("Panne technique", "عطل تقني")));
        PerturbationOptions.Add(new("ACCIDENTAL_FAILURE", Loc.T("Défaillance accidentelle", "عطل عرضي")));
        PerturbationOptions.Add(new("SUPPLY_INTERRUPTION", Loc.T("Rupture d’approvisionnement", "انقطاع التموين")));
        PerturbationOptions.Add(new("EXTREME_WEATHER", Loc.T("Météo extrême", "ظروف جوية قصوى")));
        PerturbationOptions.Add(new("ENVIRONMENTAL_EVENT", Loc.T("Aléa environnemental", "حادث بيئي")));
        PerturbationOptions.Add(new("TELECOM_DISRUPTION", Loc.T("Coupure télécoms", "انقطاع الاتصالات")));
        PerturbationOptions.Add(new("TRANSPORT_DISRUPTION", Loc.T("Coupure transport", "انقطاع النقل")));
        PerturbationOptions.Add(new("SERVICE_UNAVAILABILITY", Loc.T("Indisponibilité de service", "توقف الخدمة")));
        PerturbationOptions.Add(new("MULTIPLE_FAILURE", Loc.T("Pannes multiples", "أعطال متعددة")));
    }

    private bool SetField<T>(ref T field, T value, [CallerMemberName] string? propertyName = null) =>
        SetProperty(ref field, value, propertyName);

    private void OnPropertyChanged([CallerMemberName] string? propertyName = null) =>
        NotifyPropertyChanged(propertyName);
}
