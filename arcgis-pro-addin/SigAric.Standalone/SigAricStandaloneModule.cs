using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;

namespace SigAric.Standalone;

internal sealed class SigAricStandaloneModule : Module
{
    private static SigAricStandaloneModule? _current;

    public static SigAricStandaloneModule Current =>
        _current ??= (SigAricStandaloneModule)FrameworkApplication.FindModule("SigAricStandalone_Module");

    public SecureSettingsStore SettingsStore { get; } = new();
    public PgRepository Repository { get; } = new();
    public StandaloneMapService MapService { get; } = new();
    public DatabaseSnapshot Snapshot { get; private set; } = new();
    public SimulationRunOutput? LastSimulation { get; set; }
    public SimulationRunOutput? LastReinforcedSimulation { get; set; }
    public SimulationRunOutput? LastBaselineSimulation { get; set; }
    public NetworkMetricsResult? LastMetrics { get; private set; }

    public string CurrentUser { get; set; } = "ADMIN_SEC";
    public string CurrentRole { get; set; } = "ADMIN_SEC";
    public bool IsConnected => Repository.IsConnected;

    public event Action? StateChanged;
    public event Action? LanguageChanged;

    public void ToggleLanguage()
    {
        StandaloneLocalization.CurrentLang = StandaloneLocalization.IsArabic ? "fr" : "ar";
        LanguageChanged?.Invoke();
    }

    public void UpdateSnapshot(DatabaseSnapshot snapshot)
    {
        Snapshot = snapshot;
        LastMetrics = SimulationEngine.ComputeNetworkMetrics(snapshot.Sectors, snapshot.Services, snapshot.Dependencies);
        StateChanged?.Invoke();
    }

    public async Task RefreshFromDatabaseAsync()
    {
        if (!Repository.IsConnected)
            throw new InvalidOperationException("Connectez-vous d’abord à PostgreSQL/PostGIS dans l’onglet Connexion.");
        var loaded = await Repository.LoadAllAsync().ConfigureAwait(false);
        UpdateSnapshot(loaded);
    }

    public void NotifySimulationUpdated(SimulationRunOutput run, SimulationRunOutput? reinforced = null)
    {
        LastSimulation = run;
        LastReinforcedSimulation = reinforced;
        StateChanged?.Invoke();
    }

    protected override bool CanUnload()
    {
        MapService.Dispose();
        Repository.Dispose();
        return true;
    }
}
