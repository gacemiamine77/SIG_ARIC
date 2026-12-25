using System.IO;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using ArcGIS.Desktop.Framework.Dialogs;
using Microsoft.Win32;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;
using SigAric.Standalone.UI;

namespace SigAric.Standalone.Buttons;

internal static class RibbonHelper
{
    public static StandaloneDockPaneViewModel? OpenDockPaneAtTab(int tabIndex)
    {
        StandaloneDockPaneViewModel.Show();
        if (FrameworkApplication.DockPaneManager.Find(StandaloneDockPaneViewModel.DockPaneId) is StandaloneDockPaneViewModel vm)
        {
            vm.SelectedTabIndex = tabIndex;
            return vm;
        }
        return null;
    }
}

internal sealed class ShowStandaloneDockPaneButton : Button
{
    protected override void OnClick() => StandaloneDockPaneViewModel.Show();
}

internal sealed class ToggleLanguageButton : Button
{
    protected override void OnClick()
    {
        SigAricStandaloneModule.Current.ToggleLanguage();
        StandaloneDockPaneViewModel.Show();
    }
}

internal sealed class NewInfraRibbonButton : Button
{
    protected override void OnClick()
    {
        RibbonHelper.OpenDockPaneAtTab(1); // Onglet Référentiel / المرجعيات
    }
}

internal sealed class RefreshDatabaseButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            await SigAricStandaloneModule.Current.RefreshFromDatabaseAsync();
            MessageBox.Show(
                StandaloneLocalization.IsArabic ? "تم إعادة تحميل البيانات من PostgreSQL/PostGIS." : "Données rechargées depuis PostgreSQL/PostGIS.",
                "SIG-ARIC Direct");
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "SIG-ARIC Direct"); }
    }
}

internal sealed class ClearStandaloneOverlaysButton : Button
{
    protected override void OnClick() => SigAricStandaloneModule.Current.MapService.ClearOverlays();
}

internal sealed class DrawAllNetworkButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            var (b, n, e) = await mod.MapService.DrawFullNetworkAsync(mod.Snapshot);
            MessageBox.Show(
                StandaloneLocalization.IsArabic
                    ? $"تمت إضافة الطبقات في جدول المحتويات (مجموعة «SIG-ARIC Direct»):\n• {b} حدود إدارية\n• {n} منشآت\n• {e} اعتماديات مع الأسهم"
                    : $"Couches ajoutées à la Table des matières (groupe « SIG-ARIC Direct ») :\n• {b} limites administratives\n• {n} infrastructures\n• {e} dépendances avec flèches",
                "SIG-ARIC Direct");
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "SIG-ARIC Direct"); }
    }
}

internal sealed class SymSectorButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.MapService.ApplySectorSymbologyAsync(mod.Snapshot);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "SIG-ARIC Direct"); }
    }
}

internal sealed class SymPriorityButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            var prios = ResilienceDecisionEngine.ComputeProtectionPriorities(mod.Snapshot, true);
            await mod.MapService.ApplyPrioritySymbologyAsync(prios);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "SIG-ARIC Direct"); }
    }
}

internal sealed class SymResilienceButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.MapService.ApplyResilienceSymbologyAsync(mod.Snapshot, mod.LastSimulation);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "SIG-ARIC Direct"); }
    }
}

internal sealed class StandaloneTraceUpButton : Button
{
    protected override async void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        var svc = mod.Snapshot.Services.FirstOrDefault();
        if (svc is null) { MessageBox.Show(StandaloneLocalization.IsArabic ? "حمّل قاعدة البيانات أولاً." : "Chargez d’abord la base PostgreSQL.", "SIG-ARIC Direct"); return; }
        var tr = SimulationEngine.Trace(TraceDirection.Upstream, svc.Id, mod.Snapshot.Services, mod.Snapshot.Dependencies);
        await mod.MapService.DrawTraceAsync(mod.Snapshot, tr);
    }
}

internal sealed class StandaloneTraceDownButton : Button
{
    protected override async void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        var svc = mod.Snapshot.Services.FirstOrDefault();
        if (svc is null) { MessageBox.Show(StandaloneLocalization.IsArabic ? "حمّل قاعدة البيانات أولاً." : "Chargez d’abord la base PostgreSQL.", "SIG-ARIC Direct"); return; }
        var tr = SimulationEngine.Trace(TraceDirection.Downstream, svc.Id, mod.Snapshot.Services, mod.Snapshot.Dependencies);
        await mod.MapService.DrawTraceAsync(mod.Snapshot, tr);
    }
}

internal sealed class StandaloneSimulateButton : Button
{
    protected override async void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        var svc = mod.Snapshot.Services.FirstOrDefault();
        if (svc is null) { MessageBox.Show(StandaloneLocalization.IsArabic ? "حمّل قاعدة البيانات أولاً." : "Chargez d’abord la base PostgreSQL.", "SIG-ARIC Direct"); return; }
        var run = SimulationEngine.RunDeterministic(new SimulationRequest
        {
            ScenarioName = $"Panne {svc.InfrastructureCode}",
            HorizonHours = 48,
            TimeStepMin = 30,
            Events = [new SimulationEventInput { TargetServiceId = svc.Id, StartOffsetMin = 0, DurationMin = 480, RestorationDelayMin = 240, DegradationRatio = 0.90 }],
        }, mod.Snapshot.Services, mod.Snapshot.Dependencies, mod.Snapshot.Alternatives);
        mod.NotifySimulationUpdated(run);
        await mod.MapService.DrawSimulationCascadeAsync(mod.Snapshot, run);
        RibbonHelper.OpenDockPaneAtTab(4); // Simulation
    }
}

internal sealed class OpenChronologyTabButton : Button
{
    protected override void OnClick() => RibbonHelper.OpenDockPaneAtTab(5); // Chronologie
}

internal sealed class OpenPrioritiesButton : Button
{
    protected override void OnClick()
    {
        var vm = RibbonHelper.OpenDockPaneAtTab(6); // Décision
        if (vm is not null)
        {
            var list = ResilienceDecisionEngine.ComputeProtectionPriorities(SigAricStandaloneModule.Current.Snapshot, true);
            vm.Priorities.Clear();
            foreach (var it in list) vm.Priorities.Add(it);
        }
    }
}

internal sealed class OpenSensitivityButton : Button
{
    protected override void OnClick()
    {
        var vm = RibbonHelper.OpenDockPaneAtTab(6);
        if (vm is not null)
        {
            var res = ResilienceDecisionEngine.RunWeightSensitivity(SigAricStandaloneModule.Current.Snapshot, 300, 0.20, 10);
            vm.SensitivityItems.Clear();
            foreach (var it in res.Items) vm.SensitivityItems.Add(it);
            vm.SensitivitySummaryText = StandaloneLocalization.IsArabic
                ? $"سبيرمان ρ المتوسط: {res.SpearmanMean:F3} · الأدنى: {res.SpearmanMin:F3}"
                : $"Spearman ρ moyen : {res.SpearmanMean:F3} · min : {res.SpearmanMin:F3}";
        }
    }
}

internal sealed class OpenClustersButton : Button
{
    protected override void OnClick()
    {
        var vm = RibbonHelper.OpenDockPaneAtTab(6);
        if (vm is not null)
        {
            var list = ResilienceDecisionEngine.ComputeHazardDependencyClusters(SigAricStandaloneModule.Current.Snapshot, 0.45, 500, true);
            vm.HazardClusters.Clear();
            foreach (var it in list) vm.HazardClusters.Add(it);
        }
    }
}

internal sealed class OpenReadinessButton : Button
{
    protected override async void OnClick()
    {
        var vm = RibbonHelper.OpenDockPaneAtTab(6);
        var mod = SigAricStandaloneModule.Current;
        var res = ResilienceDecisionEngine.ComputeRescueReadiness(mod.Snapshot, 15, 40);
        if (vm is not null)
        {
            vm.CommuneReadiness.Clear();
            foreach (var c in res.ByCommune) vm.CommuneReadiness.Add(c);
            vm.ReadinessSummaryText = res.ProposedLon.HasValue && res.ProposedLat.HasValue
                ? (StandaloneLocalization.IsArabic
                    ? $"التغطية: {res.GlobalCoveragePct:F1}% · الموقع المقترح: ({res.ProposedLat:F4}, {res.ProposedLon:F4}) → {res.ProjectedCoveragePct:F1}%"
                    : $"Couverture : {res.GlobalCoveragePct:F1} % · Site optimal : ({res.ProposedLat:F4}, {res.ProposedLon:F4}) → {res.ProjectedCoveragePct:F1} %")
                : (StandaloneLocalization.IsArabic
                    ? $"التغطية: {res.GlobalCoveragePct:F1}%"
                    : $"Couverture : {res.GlobalCoveragePct:F1} %");
        }
        if (res.ProposedLon.HasValue && res.ProposedLat.HasValue)
        {
            try { await mod.MapService.PlotProposedRescueSiteAsync(res.ProposedLon.Value, res.ProposedLat.Value, res.ProposedNewCoveredCount); } catch { }
        }
    }
}

internal sealed class OpenChartsWindowButton : Button
{
    protected override void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        new ChartsWindow(mod.LastSimulation, mod.LastMetrics, mod.LastReinforcedSimulation).Show();
    }
}

internal sealed class ExportHtmlReportButton : Button
{
    protected override async void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "Rapport HTML imprimable (*.html)|*.html", FileName = $"sigaric-rapport-{DateTime.Now:yyyyMMdd-HHmm}.html" };
        if (dlg.ShowDialog() != true) return;
        await File.WriteAllTextAsync(dlg.FileName, ReportExporter.BuildFullHtmlReport(mod.Snapshot, mod.LastSimulation, mod.LastMetrics, mod.CurrentRole));
        MessageBox.Show($"Rapport HTML complet enregistré :\n{dlg.FileName}", "SIG-ARIC Direct");
    }
}

internal sealed class ExportMarkdownReportButton : Button
{
    protected override async void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "Rapport Markdown (*.md)|*.md", FileName = $"sigaric-rapport-{DateTime.Now:yyyyMMdd-HHmm}.md" };
        if (dlg.ShowDialog() != true) return;
        await File.WriteAllTextAsync(dlg.FileName, ReportExporter.BuildMarkdownReport(mod.Snapshot, mod.LastSimulation, mod.CurrentRole));
        MessageBox.Show($"Rapport Markdown enregistré :\n{dlg.FileName}", "SIG-ARIC Direct");
    }
}

internal sealed class ExportGeoJsonButton : Button
{
    protected override async void OnClick()
    {
        var mod = SigAricStandaloneModule.Current;
        var dlg = new SaveFileDialog { Filter = "GeoJSON (*.geojson)|*.geojson", FileName = $"sigaric-export-{DateTime.Now:yyyyMMdd-HHmm}.geojson" };
        if (dlg.ShowDialog() != true) return;
        await File.WriteAllTextAsync(dlg.FileName, ReportExporter.BuildGeoJsonExport(mod.Snapshot));
        MessageBox.Show($"Export GeoJSON complet enregistré :\n{dlg.FileName}", "SIG-ARIC Direct");
    }
}
