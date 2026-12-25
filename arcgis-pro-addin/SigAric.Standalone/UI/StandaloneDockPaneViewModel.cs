using System.Collections.ObjectModel;
using System.IO;
using System.Windows;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using Microsoft.Win32;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;

namespace SigAric.Standalone.UI;

internal sealed class StandaloneDockPaneViewModel : DockPane
{
    public const string DockPaneId = "SigAricStandalone_DockPane";

    public ObservableCollection<InfrastructureRecord> Infrastructures { get; } = new();
    public ObservableCollection<InfrastructureRecord> FilteredInfrastructures { get; } = new();
    public ObservableCollection<ServiceRecord> Services { get; } = new();
    public ObservableCollection<ServiceDependency> Dependencies { get; } = new();
    public ObservableCollection<ServiceDependency> FilteredDependencies { get; } = new();
    public ObservableCollection<WilayaRecord> Wilayas { get; } = new();
    public ObservableCollection<CommuneRecord> Communes { get; } = new();
    public ObservableCollection<ManagedUserRecord> Users { get; } = new();
    public ObservableCollection<AuditLogRecord> AuditLogs { get; } = new();
    public ObservableCollection<AffectedServiceResult> AffectedServices { get; } = new();
    public ObservableCollection<CascadingEffectStep> CascadingEffects { get; } = new();
    public ObservableCollection<DecisionRecommendation> Recommendations { get; } = new();

    private string _infraSearch = "";
    private string _infraSector = "";
    private string _infraWilaya = "";
    private string _depNature = "";
    private string _depSearch = "";

    private string _statusMessage = "Non connecté. Renseignez un fichier .sde, DATABASE_URL ou les paramètres PG* puis cliquez sur Connecter.";
    public string StatusMessage
    {
        get => _statusMessage;
        set => SetProperty(ref _statusMessage, value);
    }

    private string _kpiSummary = "Infrastructures : 0 · Services : 0 · Dépendances : 0 · Wilayas : 0 · Communes : 0";
    public string KpiSummary
    {
        get => _kpiSummary;
        set => SetProperty(ref _kpiSummary, value);
    }

    private string _simSummaryText = "Aucune simulation exécutée.";
    public string SimSummaryText
    {
        get => _simSummaryText;
        set => SetProperty(ref _simSummaryText, value);
    }

    private int _cascadeMaxStep = 10;
    public int CascadeMaxStep
    {
        get => _cascadeMaxStep;
        set => SetProperty(ref _cascadeMaxStep, value);
    }

    private int _cascadeCurrentStep = 10;
    public int CascadeCurrentStep
    {
        get => _cascadeCurrentStep;
        set
        {
            if (SetProperty(ref _cascadeCurrentStep, value) && SigAricStandaloneModule.Current.LastSimulation is not null)
            {
                _ = SigAricStandaloneModule.Current.MapService.DrawSimulationCascadeAsync(
                    SigAricStandaloneModule.Current.Snapshot,
                    SigAricStandaloneModule.Current.LastSimulation,
                    value);
            }
        }
    }

    // ---- Propriétés localisées FR / AR + RTL ----
    public FlowDirection FlowDir => StandaloneLocalization.Direction;
    public string HeaderTitle => StandaloneLocalization.T("app_title");
    public string LangButtonText => StandaloneLocalization.T("lang_btn");
    public string TabConn => StandaloneLocalization.T("tab_conn");
    public string TabInv => StandaloneLocalization.T("tab_inv");
    public string TabTerr => StandaloneLocalization.T("tab_terr");
    public string TabDeps => StandaloneLocalization.T("tab_deps");
    public string TabSim => StandaloneLocalization.T("tab_sim");
    public string TabTimeline => StandaloneLocalization.T("tab_timeline");
    public string TabAdmin => StandaloneLocalization.T("tab_admin");
    public string TabReports => StandaloneLocalization.T("tab_reports");

    public string BtnConnect => StandaloneLocalization.T("btn_connect");
    public string BtnClear => StandaloneLocalization.T("btn_clear");
    public string BtnRefresh => StandaloneLocalization.T("btn_refresh");
    public string BtnLoadSde => StandaloneLocalization.T("btn_load_sde");
    public string BtnSaveInfra => StandaloneLocalization.T("btn_save_infra");
    public string BtnSaveDep => StandaloneLocalization.T("btn_save_dep");
    public string BtnDrawAll => StandaloneLocalization.T("btn_draw_all");
    public string BtnRunSim => StandaloneLocalization.T("btn_run_sim");
    public string BtnOpenCharts => StandaloneLocalization.T("btn_open_charts");
    public string BtnPlay => StandaloneLocalization.T("btn_play");
    public string BtnStop => StandaloneLocalization.T("btn_stop");
    public string BtnImportBounds => StandaloneLocalization.T("btn_import_bounds");

    public string LblRadar => StandaloneLocalization.T("lbl_radar");
    public string LblQt => StandaloneLocalization.T("lbl_qt");
    public string LblRecs => StandaloneLocalization.T("lbl_recs");
    public string LblTimeline => StandaloneLocalization.T("lbl_timeline");
    public string LblWilayas => StandaloneLocalization.T("lbl_wilayas");
    public string LblCommunes => StandaloneLocalization.T("lbl_communes");

    public event Action? ChartsRefreshRequested;

    protected override void OnShow(bool isVisible)
    {
        base.OnShow(isVisible);
        if (isVisible) SyncFromModule();
    }

    public StandaloneDockPaneViewModel()
    {
        SigAricStandaloneModule.Current.StateChanged += () =>
        {
            Application.Current?.Dispatcher?.Invoke(SyncFromModule);
        };
        SigAricStandaloneModule.Current.LanguageChanged += () =>
        {
            Application.Current?.Dispatcher?.Invoke(NotifyLocalizationChanged);
        };
    }

    public void NotifyLocalizationChanged()
    {
        NotifyPropertyChanged(nameof(FlowDir));
        NotifyPropertyChanged(nameof(HeaderTitle));
        NotifyPropertyChanged(nameof(LangButtonText));
        NotifyPropertyChanged(nameof(TabConn));
        NotifyPropertyChanged(nameof(TabInv));
        NotifyPropertyChanged(nameof(TabTerr));
        NotifyPropertyChanged(nameof(TabDeps));
        NotifyPropertyChanged(nameof(TabSim));
        NotifyPropertyChanged(nameof(TabTimeline));
        NotifyPropertyChanged(nameof(TabAdmin));
        NotifyPropertyChanged(nameof(TabReports));
        NotifyPropertyChanged(nameof(BtnConnect));
        NotifyPropertyChanged(nameof(BtnClear));
        NotifyPropertyChanged(nameof(BtnRefresh));
        NotifyPropertyChanged(nameof(BtnLoadSde));
        NotifyPropertyChanged(nameof(BtnSaveInfra));
        NotifyPropertyChanged(nameof(BtnSaveDep));
        NotifyPropertyChanged(nameof(BtnDrawAll));
        NotifyPropertyChanged(nameof(BtnRunSim));
        NotifyPropertyChanged(nameof(BtnOpenCharts));
        NotifyPropertyChanged(nameof(BtnPlay));
        NotifyPropertyChanged(nameof(BtnStop));
        NotifyPropertyChanged(nameof(BtnImportBounds));
        NotifyPropertyChanged(nameof(LblRadar));
        NotifyPropertyChanged(nameof(LblQt));
        NotifyPropertyChanged(nameof(LblRecs));
        NotifyPropertyChanged(nameof(LblTimeline));
        NotifyPropertyChanged(nameof(LblWilayas));
        NotifyPropertyChanged(nameof(LblCommunes));
        UpdateSummaryTexts();
        ChartsRefreshRequested?.Invoke();
    }

    public void SyncFromModule()
    {
        var mod = SigAricStandaloneModule.Current;
        var snap = mod.Snapshot;

        Infrastructures.Clear();
        foreach (var i in snap.Infrastructures) Infrastructures.Add(i);

        Services.Clear();
        foreach (var s in snap.Services) Services.Add(s);

        Dependencies.Clear();
        foreach (var d in snap.Dependencies) Dependencies.Add(d);

        Wilayas.Clear();
        foreach (var w in snap.Wilayas) Wilayas.Add(w);

        Communes.Clear();
        foreach (var c in snap.Communes) Communes.Add(c);

        Users.Clear();
        foreach (var u in snap.Users) Users.Add(u);

        AuditLogs.Clear();
        foreach (var a in snap.AuditLogs) AuditLogs.Add(a);

        ApplyFilters();

        if (mod.LastSimulation is { } run)
        {
            AffectedServices.Clear();
            foreach (var af in run.AffectedServices) AffectedServices.Add(af);

            CascadingEffects.Clear();
            foreach (var step in run.CascadingEffects.OrderBy(c => c.StepIndex).ThenBy(c => c.ElapsedMin))
                CascadingEffects.Add(step);

            Recommendations.Clear();
            foreach (var rec in SimulationEngine.BuildRecommendations(run, snap.ContinuityMeasures))
                Recommendations.Add(rec);

            var maxSt = run.CascadingEffects.Count > 0 ? run.CascadingEffects.Max(c => c.StepIndex) : 1;
            CascadeMaxStep = Math.Max(1, maxSt);
            _cascadeCurrentStep = CascadeMaxStep;
            NotifyPropertyChanged(nameof(CascadeCurrentStep));
        }

        UpdateSummaryTexts();
        ChartsRefreshRequested?.Invoke();
    }

    private void UpdateSummaryTexts()
    {
        var mod = SigAricStandaloneModule.Current;
        var snap = mod.Snapshot;
        var ar = StandaloneLocalization.IsArabic;

        KpiSummary = ar
            ? $"المنشآت: {snap.Infrastructures.Count} · الخدمات: {snap.Services.Count} · الاعتماديات: {snap.Dependencies.Count} · الولايات: {snap.Wilayas.Count} · البلديات: {snap.Communes.Count}"
            : $"Infras : {snap.Infrastructures.Count} · Services : {snap.Services.Count} · Dépendances : {snap.Dependencies.Count} · Wilayas : {snap.Wilayas.Count} · Communes : {snap.Communes.Count}";

        if (mod.LastSimulation is { } run)
        {
            var baseScore = Math.Round(run.CompositeScore * 100);
            var deltaText = "";
            if (mod.LastReinforcedSimulation is { } reinf)
            {
                var reinfScore = Math.Round(reinf.CompositeScore * 100);
                var diff = reinfScore - baseScore;
                deltaText = ar
                    ? $" · المعزّز: {reinfScore}/100 ({(diff >= 0 ? "+" : "")}{diff})"
                    : $" · Renforcé : {reinfScore}/100 ({(diff >= 0 ? "+" : "")}{diff})";
            }

            SimSummaryText = ar
                ? $"مؤشر الصمود: {baseScore}/100 (±{Math.Round(run.SensitivityRange * 100)}){deltaText} · تنبيهات حرجة: {run.Summary.ServicesCriticalBreach} · السكان المتأثرون: {run.Summary.AffectedPopulationEst:N0} · الاستعادة: {run.Summary.EstimatedRecoveryHours:F1} سا"
                : $"Indice : {baseScore}/100 (±{Math.Round(run.SensitivityRange * 100)}){deltaText} · Alertes vitales : {run.Summary.ServicesCriticalBreach} · Pop. affectée : {run.Summary.AffectedPopulationEst:N0} · Récup. : {run.Summary.EstimatedRecoveryHours:F1} h";
        }
        else
        {
            SimSummaryText = ar ? "لم تُنفّذ أي محاكاة بعد." : "Aucune simulation exécutée.";
        }
    }

    public void RefreshFilters(string infraSearch, string infraSector, string infraWilaya, string depNature, string depSearch)
    {
        _infraSearch = infraSearch.Trim();
        _infraSector = infraSector.Trim();
        _infraWilaya = infraWilaya.Trim();
        _depNature = depNature.Trim();
        _depSearch = depSearch.Trim();
        ApplyFilters();
    }

    private void ApplyFilters()
    {
        FilteredInfrastructures.Clear();
        foreach (var inf in Infrastructures)
        {
            if (!string.IsNullOrEmpty(_infraSector) &&
                !string.Equals(inf.SectorCode, _infraSector, StringComparison.OrdinalIgnoreCase))
                continue;

            if (!string.IsNullOrEmpty(_infraWilaya) &&
                !string.Equals(inf.WilayaCode, _infraWilaya, StringComparison.OrdinalIgnoreCase))
                continue;

            if (!string.IsNullOrEmpty(_infraSearch))
            {
                var hit = inf.Code.Contains(_infraSearch, StringComparison.OrdinalIgnoreCase)
                          || inf.Name.Contains(_infraSearch, StringComparison.OrdinalIgnoreCase)
                          || inf.CommuneName.Contains(_infraSearch, StringComparison.OrdinalIgnoreCase)
                          || inf.OwnerName.Contains(_infraSearch, StringComparison.OrdinalIgnoreCase)
                          || inf.SectorCode.Contains(_infraSearch, StringComparison.OrdinalIgnoreCase);
                if (!hit) continue;
            }

            FilteredInfrastructures.Add(inf);
        }

        FilteredDependencies.Clear();
        foreach (var dep in Dependencies)
        {
            if (!string.IsNullOrEmpty(_depNature) &&
                !string.Equals(dep.Nature, _depNature, StringComparison.OrdinalIgnoreCase))
                continue;

            if (!string.IsNullOrEmpty(_depSearch))
            {
                var hit = dep.UpstreamCode.Contains(_depSearch, StringComparison.OrdinalIgnoreCase)
                          || dep.DownstreamCode.Contains(_depSearch, StringComparison.OrdinalIgnoreCase)
                          || dep.TypeCode.Contains(_depSearch, StringComparison.OrdinalIgnoreCase)
                          || dep.TypeNameFr.Contains(_depSearch, StringComparison.OrdinalIgnoreCase)
                          || dep.Rationale.Contains(_depSearch, StringComparison.OrdinalIgnoreCase);
                if (!hit) continue;
            }

            FilteredDependencies.Add(dep);
        }
    }

    public async Task ExportHtmlReportAsync()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "Rapport HTML imprimable (*.html)|*.html", FileName = $"sigaric-rapport-{DateTime.Now:yyyyMMdd-HHmm}.html" };
        if (dlg.ShowDialog() != true) return;
        var html = ReportExporter.BuildFullHtmlReport(mod.Snapshot, mod.LastSimulation, mod.LastMetrics, mod.CurrentRole);
        await File.WriteAllTextAsync(dlg.FileName, html);
        await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "EXPORT_HTML_REPORT", "M9", "reports", "SUCCESS", Path.GetFileName(dlg.FileName));
        StatusMessage = $"Rapport HTML complet enregistré : {dlg.FileName}";
    }

    public async Task ExportMarkdownReportAsync()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "Rapport Markdown (*.md)|*.md", FileName = $"sigaric-rapport-{DateTime.Now:yyyyMMdd-HHmm}.md" };
        if (dlg.ShowDialog() != true) return;
        var md = ReportExporter.BuildMarkdownReport(mod.Snapshot, mod.LastSimulation, mod.CurrentRole);
        await File.WriteAllTextAsync(dlg.FileName, md);
        await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "EXPORT_MD_REPORT", "M9", "reports", "SUCCESS", Path.GetFileName(dlg.FileName));
        StatusMessage = $"Rapport Markdown enregistré : {dlg.FileName}";
    }

    public async Task ExportGeoJsonAsync()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "GeoJSON (*.geojson)|*.geojson", FileName = $"sigaric-export-{DateTime.Now:yyyyMMdd-HHmm}.geojson" };
        if (dlg.ShowDialog() != true) return;
        var geo = ReportExporter.BuildGeoJsonExport(mod.Snapshot);
        await File.WriteAllTextAsync(dlg.FileName, geo);
        await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "EXPORT_GEOJSON", "M4", "spatial", "SUCCESS", Path.GetFileName(dlg.FileName));
        StatusMessage = $"Export GeoJSON complet enregistré : {dlg.FileName}";
    }

    public async Task ExportInfrastructuresJsonAsync()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "JSON (*.json)|*.json", FileName = $"sigaric-infrastructures-{DateTime.Now:yyyyMMdd-HHmm}.json" };
        if (dlg.ShowDialog() != true) return;
        var json = ReportExporter.BuildInfrastructuresJsonExport(mod.Snapshot);
        await File.WriteAllTextAsync(dlg.FileName, json);
        await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "EXPORT_INFRA_JSON", "M3", "inventory.infrastructures", "SUCCESS", Path.GetFileName(dlg.FileName));
        StatusMessage = $"Export JSON Infrastructures enregistré : {dlg.FileName}";
    }

    public async Task ExportDependenciesJsonAsync()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "JSON (*.json)|*.json", FileName = $"sigaric-dependances-{DateTime.Now:yyyyMMdd-HHmm}.json" };
        if (dlg.ShowDialog() != true) return;
        var json = ReportExporter.BuildDependenciesJsonExport(mod.Snapshot);
        await File.WriteAllTextAsync(dlg.FileName, json);
        await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "EXPORT_DEP_JSON", "M4", "network.service_dependencies", "SUCCESS", Path.GetFileName(dlg.FileName));
        StatusMessage = $"Export JSON Dépendances enregistré : {dlg.FileName}";
    }

    public static void Show()
    {
        var pane = FrameworkApplication.DockPaneManager.Find(DockPaneId);
        pane?.Activate();
    }
}
