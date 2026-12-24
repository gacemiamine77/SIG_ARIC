using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using SigAric.ArcGisPro.Models;
using SigAric.ArcGisPro.Services;

namespace SigAric.ArcGisPro;

/// <summary>
/// Module principal de l'add-in complet SIG-ARIC pour ArcGIS Pro 3.x / ArcGIS Enterprise.
/// </summary>
internal sealed class SigAricModule : Module
{
    private static SigAricModule? _instance;
    private SigAricApiClient? _apiClient;

    public static SigAricModule Current =>
        _instance ??= (SigAricModule)FrameworkApplication.FindModule("SigAric_Module");

    public AddInConfig Config { get; private set; } = EnterpriseLayerService.LoadConfig();

    public EnterpriseLayerService LayerService { get; } = new();

    public DependencyTraceService TraceService { get; } = new();

    public CascadeMapService MapService { get; } = new();

    public string? LastRunId { get; set; }

    public SimulationRunSummary? LastSimulation { get; set; }

    public TraceResult? LastTrace { get; set; }

    public SigAricApiClient ApiClient => _apiClient ??= new SigAricApiClient(Config);

    public void ReloadConfig()
    {
        _apiClient?.Dispose();
        _apiClient = null;
        Config = EnterpriseLayerService.LoadConfig();
    }

    protected override bool CanUnload()
    {
        MapService.Dispose();
        _apiClient?.Dispose();
        _apiClient = null;
        return true;
    }
}
