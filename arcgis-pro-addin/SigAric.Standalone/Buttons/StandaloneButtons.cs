using System.IO;
using ArcGIS.Desktop.Framework.Contracts;
using ArcGIS.Desktop.Framework.Dialogs;
using Microsoft.Win32;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;
using SigAric.Standalone.UI;

namespace SigAric.Standalone.Buttons;

internal sealed class ShowStandaloneDockPaneButton : Button
{
    protected override void OnClick() => StandaloneDockPaneViewModel.Show();
}

internal sealed class RefreshDatabaseButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            await SigAricStandaloneModule.Current.RefreshFromDatabaseAsync();
            MessageBox.Show("Données rechargées depuis PostgreSQL/PostGIS.", "SIG-ARIC Direct");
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
            MessageBox.Show($"Projection terminée :\n• {b} limites administratives\n• {n} infrastructures\n• {e} dépendances (avec flèches directionnelles)", "SIG-ARIC Direct");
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
        if (svc is null) { MessageBox.Show("Chargez d’abord la base PostgreSQL.", "SIG-ARIC Direct"); return; }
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
        if (svc is null) { MessageBox.Show("Chargez d’abord la base PostgreSQL.", "SIG-ARIC Direct"); return; }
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
        if (svc is null) { MessageBox.Show("Chargez d’abord la base PostgreSQL.", "SIG-ARIC Direct"); return; }
        var run = SimulationEngine.RunDeterministic(new SimulationRequest
        {
            ScenarioName = $"Panne {svc.InfrastructureCode}",
            HorizonHours = 48,
            TimeStepMin = 30,
            Events = [new SimulationEventInput { TargetServiceId = svc.Id, StartOffsetMin = 0, DurationMin = 480, RestorationDelayMin = 240, DegradationRatio = 0.90 }],
        }, mod.Snapshot.Services, mod.Snapshot.Dependencies, mod.Snapshot.Alternatives);
        mod.NotifySimulationUpdated(run);
        await mod.MapService.DrawSimulationCascadeAsync(mod.Snapshot, run);
        StandaloneDockPaneViewModel.Show();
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
