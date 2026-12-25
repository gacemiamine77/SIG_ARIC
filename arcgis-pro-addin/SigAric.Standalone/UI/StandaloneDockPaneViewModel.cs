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
    public ObservableCollection<ProtectionPriorityItem> Priorities { get; } = new();
    public ObservableCollection<WeightSensitivityItem> SensitivityItems { get; } = new();
    public ObservableCollection<HazardClusterItem> HazardClusters { get; } = new();
    public ObservableCollection<CommuneReadinessItem> CommuneReadiness { get; } = new();

    private string _infraSearch = "";
    private string _infraSector = "";
    private string _infraWilaya = "";
    private string _depNature = "";
    private string _depSearch = "";

    private int _selectedTabIndex;
    public int SelectedTabIndex
    {
        get => _selectedTabIndex;
        set => SetProperty(ref _selectedTabIndex, value);
    }

    private string _statusMessage = StandaloneLocalization.IsArabic
        ? "غير متصل. اختر ملف .sde أو رابط DATABASE_URL أو إعدادات PG* ثم اضغط اتصال."
        : "Non connecté. Renseignez un fichier .sde, DATABASE_URL ou les paramètres PG* puis cliquez sur Connecter.";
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

    private string _cascadeNarrativeText = "";
    public string CascadeNarrativeText
    {
        get => _cascadeNarrativeText;
        set => SetProperty(ref _cascadeNarrativeText, value);
    }

    private string _sensitivitySummaryText = "";
    public string SensitivitySummaryText
    {
        get => _sensitivitySummaryText;
        set => SetProperty(ref _sensitivitySummaryText, value);
    }

    private string _readinessSummaryText = "";
    public string ReadinessSummaryText
    {
        get => _readinessSummaryText;
        set => SetProperty(ref _readinessSummaryText, value);
    }

    private string _linkAuditSummaryText = "";
    public string LinkAuditSummaryText
    {
        get => _linkAuditSummaryText;
        set => SetProperty(ref _linkAuditSummaryText, value);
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

    // ---- Propriétés localisées FR / AR + RTL (100 % des boutons, onglets et libellés) ----
    public FlowDirection FlowDir => StandaloneLocalization.Direction;
    public string HeaderTitle => StandaloneLocalization.T("app_title");
    public string LangButtonText => StandaloneLocalization.T("lang_btn");

    public string TabConn => StandaloneLocalization.T("tab_conn");
    public string TabInv => StandaloneLocalization.T("tab_inv");
    public string TabTerr => StandaloneLocalization.T("tab_terr");
    public string TabDeps => StandaloneLocalization.T("tab_deps");
    public string TabSim => StandaloneLocalization.T("tab_sim");
    public string TabTimeline => StandaloneLocalization.T("tab_timeline");
    public string TabDecision => StandaloneLocalization.T("tab_decision");
    public string TabAdmin => StandaloneLocalization.T("tab_admin");
    public string TabReports => StandaloneLocalization.T("tab_reports");

    public string BtnConnect => StandaloneLocalization.T("btn_connect");
    public string BtnClear => StandaloneLocalization.T("btn_clear");
    public string BtnRefresh => StandaloneLocalization.T("btn_refresh");
    public string BtnLoadSde => StandaloneLocalization.T("btn_load_sde");
    public string LblConnTitle => StandaloneLocalization.T("lbl_conn_title");
    public string LblSdeFile => StandaloneLocalization.T("lbl_sde_file");
    public string LblDbUrl => StandaloneLocalization.T("lbl_db_url");
    public string LblOrParams => StandaloneLocalization.T("lbl_or_params");
    public string LblHost => StandaloneLocalization.T("lbl_host");
    public string LblPort => StandaloneLocalization.T("lbl_port");
    public string LblDatabase => StandaloneLocalization.T("lbl_database");
    public string LblPgUser => StandaloneLocalization.T("lbl_pg_user");
    public string LblPgPass => StandaloneLocalization.T("lbl_pg_pass");
    public string LblSslMode => StandaloneLocalization.T("lbl_ssl_mode");
    public string ChkSaveDpapi => StandaloneLocalization.T("chk_save_dpapi");

    public string BtnNewInfra => StandaloneLocalization.T("btn_new_infra");
    public string BtnNewEmpty => StandaloneLocalization.T("btn_new_empty");
    public string BtnLoadToc => StandaloneLocalization.T("btn_load_toc");
    public string BtnImportGeoJson => StandaloneLocalization.T("btn_import_geojson");
    public string BtnExportGeoJson => StandaloneLocalization.T("btn_export_geojson");
    public string BtnExportInfrasJson => StandaloneLocalization.T("btn_export_infras_json");
    public string BtnExportDepsJson => StandaloneLocalization.T("btn_export_deps_json");
    public string BtnValidate => StandaloneLocalization.T("btn_validate");
    public string BtnValidateLink => StandaloneLocalization.T("btn_validate_link");
    public string BtnReject => StandaloneLocalization.T("btn_reject");
    public string BtnDelete => StandaloneLocalization.T("btn_delete");
    public string BtnSaveInfra => StandaloneLocalization.T("btn_save_infra");
    public string ExpInfraForm => StandaloneLocalization.T("exp_infra_form");
    public string LblSearchInfra => StandaloneLocalization.T("lbl_search_infra");
    public string LblSector => StandaloneLocalization.T("lbl_sector");
    public string LblWilaya => StandaloneLocalization.T("lbl_wilaya");
    public string LblCode => StandaloneLocalization.T("lbl_code");
    public string LblName => StandaloneLocalization.T("lbl_name");
    public string LblCommuneCode => StandaloneLocalization.T("lbl_commune_code");
    public string LblCommuneName => StandaloneLocalization.T("lbl_commune_name");
    public string LblCategory => StandaloneLocalization.T("lbl_category");
    public string LblType => StandaloneLocalization.T("lbl_type");
    public string LblOwner => StandaloneLocalization.T("lbl_owner");
    public string LblAutonomy => StandaloneLocalization.T("lbl_autonomy");
    public string LblYear => StandaloneLocalization.T("lbl_year");
    public string LblClassif => StandaloneLocalization.T("lbl_classif");
    public string LblState => StandaloneLocalization.T("lbl_state");
    public string LblPerf => StandaloneLocalization.T("lbl_perf");
    public string LblLon => StandaloneLocalization.T("lbl_lon");
    public string LblLat => StandaloneLocalization.T("lbl_lat");

    public string LblWilayas => StandaloneLocalization.T("lbl_wilayas");
    public string LblCommunes => StandaloneLocalization.T("lbl_communes");
    public string LblNameFr => StandaloneLocalization.T("lbl_name_fr");
    public string LblNameAr => StandaloneLocalization.T("lbl_name_ar");
    public string LblRegion => StandaloneLocalization.T("lbl_region");
    public string LblEpsg => StandaloneLocalization.T("lbl_epsg");
    public string LblPop => StandaloneLocalization.T("lbl_pop");
    public string LblArea => StandaloneLocalization.T("lbl_area");
    public string BtnSaveWilaya => StandaloneLocalization.T("btn_save_wilaya");
    public string BtnDeleteWilaya => StandaloneLocalization.T("btn_delete_wilaya");
    public string BtnImportBounds => StandaloneLocalization.T("btn_import_bounds");
    public string BtnSaveCommune => StandaloneLocalization.T("btn_save_commune");
    public string BtnDeleteCommune => StandaloneLocalization.T("btn_delete_commune");
    public string BtnImportComBounds => StandaloneLocalization.T("btn_import_com_bounds");

    public string BtnNewDep => StandaloneLocalization.T("btn_new_dep");
    public string BtnSaveDep => StandaloneLocalization.T("btn_save_dep");
    public string BtnDrawAll => StandaloneLocalization.T("btn_draw_all");
    public string BtnTraceUp => StandaloneLocalization.T("btn_trace_up");
    public string BtnTraceDown => StandaloneLocalization.T("btn_trace_down");
    public string ExpDepForm => StandaloneLocalization.T("exp_dep_form");
    public string LblSearchDep => StandaloneLocalization.T("lbl_search_dep");
    public string LblNature => StandaloneLocalization.T("lbl_nature");
    public string LblSvcUp => StandaloneLocalization.T("lbl_svc_up");
    public string LblSvcDown => StandaloneLocalization.T("lbl_svc_down");
    public string LblTypeCode => StandaloneLocalization.T("lbl_type_code");
    public string LblTypeName => StandaloneLocalization.T("lbl_type_name");
    public string LblIntensity => StandaloneLocalization.T("lbl_intensity");
    public string LblThreshold => StandaloneLocalization.T("lbl_threshold");
    public string LblLag => StandaloneLocalization.T("lbl_lag");
    public string LblSub => StandaloneLocalization.T("lbl_sub");
    public string LblTransfer => StandaloneLocalization.T("lbl_transfer");
    public string LblConfidence => StandaloneLocalization.T("lbl_confidence");
    public string LblStatus => StandaloneLocalization.T("lbl_status");
    public string LblRationale => StandaloneLocalization.T("lbl_rationale");

    public string BtnRunSim => StandaloneLocalization.T("btn_run_sim");
    public string BtnOpenCharts => StandaloneLocalization.T("btn_open_charts");
    public string LblSimTarget => StandaloneLocalization.T("lbl_sim_target");
    public string LblHorizon => StandaloneLocalization.T("lbl_horizon");
    public string LblDuration => StandaloneLocalization.T("lbl_duration");
    public string LblDegradation => StandaloneLocalization.T("lbl_degradation");
    public string ChkBackups => StandaloneLocalization.T("chk_backups");
    public string ChkSubs => StandaloneLocalization.T("chk_subs");
    public string ChkCompareReinf => StandaloneLocalization.T("chk_compare_reinf");
    public string LblRadar => StandaloneLocalization.T("lbl_radar");
    public string LblQt => StandaloneLocalization.T("lbl_qt");
    public string LblDimBars => StandaloneLocalization.T("lbl_dim_bars");
    public string LblAffected => StandaloneLocalization.T("lbl_affected");
    public string LblRecs => StandaloneLocalization.T("lbl_recs");

    public string LblTimeline => StandaloneLocalization.T("lbl_timeline");
    public string BtnPlay => StandaloneLocalization.T("btn_play");
    public string BtnStop => StandaloneLocalization.T("btn_stop");
    public string LblNarrative => StandaloneLocalization.T("lbl_narrative");

    public string LblDecPrio => StandaloneLocalization.T("lbl_dec_prio");
    public string BtnRunPrio => StandaloneLocalization.T("btn_run_prio");
    public string BtnSymSector => StandaloneLocalization.T("btn_sym_sector");
    public string BtnSymPrio => StandaloneLocalization.T("btn_sym_prio");
    public string BtnSymResi => StandaloneLocalization.T("btn_sym_resi");
    public string LblDecSens => StandaloneLocalization.T("lbl_dec_sens");
    public string LblIterations => StandaloneLocalization.T("lbl_iterations");
    public string LblAmplitude => StandaloneLocalization.T("lbl_amplitude");
    public string BtnRunSens => StandaloneLocalization.T("btn_run_sens");
    public string LblDecClusters => StandaloneLocalization.T("lbl_dec_clusters");
    public string LblMinRisk => StandaloneLocalization.T("lbl_min_risk");
    public string LblRadiusM => StandaloneLocalization.T("lbl_radius_m");
    public string BtnRunClusters => StandaloneLocalization.T("btn_run_clusters");
    public string LblDecRescue => StandaloneLocalization.T("lbl_dec_rescue");
    public string LblThreshMin => StandaloneLocalization.T("lbl_thresh_min");
    public string LblSpeedKmh => StandaloneLocalization.T("lbl_speed_kmh");
    public string BtnRunRescue => StandaloneLocalization.T("btn_run_rescue");
    public string LblDecAudit => StandaloneLocalization.T("lbl_dec_audit");
    public string BtnAuditLinks => StandaloneLocalization.T("btn_audit_links");

    public string LblUsersTitle => StandaloneLocalization.T("lbl_users_title");
    public string LblUsername => StandaloneLocalization.T("lbl_username");
    public string LblDisplayName => StandaloneLocalization.T("lbl_display_name");
    public string LblPassword => StandaloneLocalization.T("lbl_password");
    public string LblRole => StandaloneLocalization.T("lbl_role");
    public string BtnSaveUser => StandaloneLocalization.T("btn_save_user");
    public string BtnDeleteUser => StandaloneLocalization.T("btn_delete_user");
    public string LblResetTitle => StandaloneLocalization.T("lbl_reset_title");
    public string ChkScenarios => StandaloneLocalization.T("chk_scenarios");
    public string ChkDeps => StandaloneLocalization.T("chk_deps");
    public string ChkInfras => StandaloneLocalization.T("chk_infras");
    public string ChkBounds => StandaloneLocalization.T("chk_bounds");
    public string ChkCommunes => StandaloneLocalization.T("chk_communes");
    public string ChkWilayas => StandaloneLocalization.T("chk_wilayas");
    public string ChkAudit => StandaloneLocalization.T("chk_audit");
    public string LblResetConfirm => StandaloneLocalization.T("lbl_reset_confirm");
    public string BtnResetDb => StandaloneLocalization.T("btn_reset_db");
    public string LblAuditLog => StandaloneLocalization.T("lbl_audit_log");

    public string LblReportsTitle => StandaloneLocalization.T("lbl_reports_title");
    public string LblReportsDesc => StandaloneLocalization.T("lbl_reports_desc");
    public string BtnExportHtmlFull => StandaloneLocalization.T("btn_export_html_full");
    public string BtnExportMdFull => StandaloneLocalization.T("btn_export_md_full");
    public string BtnExportGeoFull => StandaloneLocalization.T("btn_export_geo_full");
    public string BtnExportInfFull => StandaloneLocalization.T("btn_export_inf_full");
    public string BtnExportDepFull => StandaloneLocalization.T("btn_export_dep_full");

    public event Action? ChartsRefreshRequested;
    public event Action? LanguageVisualRefreshRequested;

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
        // Notifie toutes les propriétés liées pour basculer 100 % des boutons et libellés instantanément
        NotifyPropertyChanged(string.Empty);
        UpdateSummaryTexts();
        ChartsRefreshRequested?.Invoke();
        LanguageVisualRefreshRequested?.Invoke();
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

        CascadeNarrativeText = ResilienceDecisionEngine.BuildCascadeNarrative(mod.LastSimulation, ar);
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
