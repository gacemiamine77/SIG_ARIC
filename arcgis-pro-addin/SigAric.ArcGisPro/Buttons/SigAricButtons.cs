using System.Diagnostics;
using System.IO;
using System.Windows;
using ArcGIS.Core.Data;
using ArcGIS.Desktop.Framework.Contracts;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.ArcGisPro.Models;
using SigAric.ArcGisPro.Services;
using SigAric.ArcGisPro.UI;
using ProMessageBox = ArcGIS.Desktop.Framework.Dialogs.MessageBox;

namespace SigAric.ArcGisPro.Buttons;

internal static class SelectionHelper
{
    public sealed record SelectedAsset(string? Id, string? Code, string? Name);

    public static async Task<SelectedAsset?> GetFirstSelectedAssetAsync()
    {
        var activeMap = MapView.Active?.Map;
        if (activeMap is null)
            return null;

        return await QueuedTask.Run(() =>
        {
            var selectionSet = activeMap.GetSelection();
            foreach (var entry in selectionSet.ToDictionary())
            {
                if (entry.Key is not BasicFeatureLayer featureLayer || entry.Value.Count == 0)
                    continue;

                using var table = featureLayer.GetTable();
                if (table is null)
                    continue;

                var oidField = table.GetDefinition().GetObjectIDField();
                var targetOid = entry.Value[0];
                var filter = new QueryFilter
                {
                    WhereClause = $"{oidField} = {targetOid}"
                };

                using var cursor = table.Search(filter, false);
                if (!cursor.MoveNext())
                    continue;

                using var row = cursor.Current;
                var id = ReadStringField(row, "id", "infra_id", "infrastructure_id");
                var code = ReadStringField(row, "code", "infra_code");
                var name = ReadStringField(row, "name", "nom");
                if (!string.IsNullOrWhiteSpace(id) || !string.IsNullOrWhiteSpace(code))
                    return new SelectedAsset(id, code, name);
            }

            return null;
        }).ConfigureAwait(false);
    }

    public static ServiceSummary? FindMatchingService(SelectedAsset selected, IReadOnlyList<ServiceSummary> services) =>
        services.FirstOrDefault(s =>
            (!string.IsNullOrWhiteSpace(selected.Id) && s.InfrastructureId.Equals(selected.Id, StringComparison.OrdinalIgnoreCase)) ||
            (!string.IsNullOrWhiteSpace(selected.Code) && s.Code.Equals(selected.Code, StringComparison.OrdinalIgnoreCase)) ||
            (!string.IsNullOrWhiteSpace(selected.Code) && s.InfrastructureCode.Equals(selected.Code, StringComparison.OrdinalIgnoreCase)));

    private static string? ReadStringField(Row row, params string[] candidateNames)
    {
        var fields = row.GetFields();
        foreach (var candidate in candidateNames)
        {
            var index = FindFieldIndex(fields, candidate);
            if (index >= 0)
            {
                var value = row[index];
                if (value is not null && value != DBNull.Value)
                {
                    var text = value.ToString()?.Trim();
                    if (!string.IsNullOrWhiteSpace(text))
                        return text;
                }
            }
        }

        return null;
    }

    private static int FindFieldIndex(IReadOnlyList<Field> fields, string fieldName)
    {
        for (var i = 0; i < fields.Count; i++)
        {
            if (fields[i].Name.Equals(fieldName, StringComparison.OrdinalIgnoreCase))
                return i;
        }

        return -1;
    }
}

public sealed class ShowDockPaneButton : Button
{
    protected override void OnClick()
    {
        SigAricDockPaneViewModel.Show();
    }
}

public sealed class CheckHealthButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            SigAricModule.Current.ReloadConfig();
            var health = await SigAricModule.Current.ApiClient.GetHealthAsync().ConfigureAwait(true);
            var dataLabel = health.DataIsSynthetic ? "Données synthétiques (pilote)" : "Données réelles";

            ProMessageBox.Show(
                $"Connexion API SIG-ARIC réussie.\n\n" +
                $"Statut : {health.Status}\n" +
                $"Environnement : {health.Environment}\n" +
                $"Version : {health.Version}\n" +
                $"Jeu de données : {dataLabel}\n" +
                $"URL : {SigAricModule.Current.Config.ApiBaseUrl}",
                "SIG-ARIC — État de l’API",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Impossible de joindre l’API SIG-ARIC :\n{ex.Message}",
                "SIG-ARIC — Erreur de connexion",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}

public sealed class LoadEnterpriseLayersButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            SigAricModule.Current.ReloadConfig();
            var count = await SigAricModule.Current.LayerService
                .LoadLayersAsync(SigAricModule.Current.Config)
                .ConfigureAwait(true);

            var loc = SigAricLocalization.Instance;
            var msg = count > 0
                ? loc.T($"{count} couche(s) SIG-ARIC ajoutée(s) à la carte active.", $"تمت إضافة {count} طبقة إلى الخريطة النشطة.")
                : loc.T("Les couches SIG-ARIC sont déjà présentes dans la carte (aucun doublon ajouté).", "طبقات SIG-ARIC موجودة مسبقًا في الخريطة (لم تتم إضافة مكررات).");

            ProMessageBox.Show(
                msg,
                loc.T("SIG-ARIC — Couches chargées", "SIG-ARIC — تحميل الطبقات"),
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Chargement des couches impossible :\n{ex.Message}",
                "SIG-ARIC — Couches Enterprise",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
        }
    }
}

public sealed class DrawNetworkOverlayButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var api = SigAricModule.Current.ApiClient;
            var reference = await api.GetReferenceAsync().ConfigureAwait(true);
            var infras = await api.GetInfrastructuresAsync().ConfigureAwait(true);
            var deps = await api.GetDependenciesAsync().ConfigureAwait(true);

            var drawn = await SigAricModule.Current.MapService
                .DrawDependencyNetworkAsync(infras.Items, reference.Services, deps.Dependencies)
                .ConfigureAwait(true);

            ProMessageBox.Show(
                $"{drawn} lien(s) d’interdépendance et {infras.Items.Count} infrastructure(s) projetés sur la carte active.",
                "SIG-ARIC — Réseau affiché",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Impossible d’afficher le réseau sur la carte :\n{ex.Message}",
                "SIG-ARIC — Réseau",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}

public abstract class TraceSelectedButtonBase : Button
{
    protected abstract TraceDirection Direction { get; }
    protected abstract string Title { get; }

    protected override async void OnClick()
    {
        try
        {
            var selected = await SelectionHelper.GetFirstSelectedAssetAsync().ConfigureAwait(true);
            if (selected is null)
            {
                ProMessageBox.Show(
                    "Sélectionnez d’abord une infrastructure SIG-ARIC sur la carte (ou ouvrez le panneau SIG-ARIC pour choisir un service).",
                    $"SIG-ARIC — {Title}",
                    MessageBoxButton.OK,
                    MessageBoxImage.Information);
                return;
            }

            var api = SigAricModule.Current.ApiClient;
            var reference = await api.GetReferenceAsync().ConfigureAwait(true);
            var matchedService = SelectionHelper.FindMatchingService(selected, reference.Services);
            if (matchedService is null)
            {
                ProMessageBox.Show(
                    $"Aucun service critique trouvé pour {selected.Code ?? selected.Id}.",
                    $"SIG-ARIC — {Title}",
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning);
                return;
            }

            var infras = await api.GetInfrastructuresAsync().ConfigureAwait(true);
            var deps = await api.GetDependenciesAsync().ConfigureAwait(true);

            var trace = SigAricModule.Current.TraceService.Trace(
                matchedService.Id,
                Direction,
                reference.Services,
                deps.Dependencies,
                deps.CycleServiceIds);

            SigAricModule.Current.LastTrace = trace;
            var drawnLinks = await SigAricModule.Current.MapService
                .DrawTraceResultAsync(infras.Items, reference.Services, trace)
                .ConfigureAwait(true);

            ProMessageBox.Show(
                $"{Title} depuis {matchedService.Code} ({matchedService.Name}) :\n\n" +
                $"Services atteints : {trace.Nodes.Count}\n" +
                $"Liens tracés sur la carte : {drawnLinks}\n" +
                $"Profondeur maximale : {trace.MaxDepthReached}\n" +
                $"Nœuds impliqués dans un cycle : {trace.Nodes.Count(n => n.IsCycle)}",
                $"SIG-ARIC — {Title}",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Erreur lors du traçage :\n{ex.Message}",
                $"SIG-ARIC — {Title}",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}

public sealed class TraceUpstreamButton : TraceSelectedButtonBase
{
    protected override TraceDirection Direction => TraceDirection.Upstream;
    protected override string Title => "Traçage amont";
}

public sealed class TraceDownstreamButton : TraceSelectedButtonBase
{
    protected override TraceDirection Direction => TraceDirection.Downstream;
    protected override string Title => "Traçage aval";
}

public sealed class ClearOverlaysButton : Button
{
    protected override void OnClick()
    {
        SigAricModule.Current.MapService.ClearOverlays();
    }
}

public sealed class SimulateSelectedButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var selected = await SelectionHelper.GetFirstSelectedAssetAsync().ConfigureAwait(true);
            if (selected is null)
            {
                ProMessageBox.Show(
                    "Sélectionnez d’abord une infrastructure SIG-ARIC (contenant les champs id ou code) sur la carte.",
                    "SIG-ARIC — Aucune sélection",
                    MessageBoxButton.OK,
                    MessageBoxImage.Information);
                return;
            }

            var api = SigAricModule.Current.ApiClient;
            var reference = await api.GetReferenceAsync().ConfigureAwait(true);
            var matchedService = SelectionHelper.FindMatchingService(selected, reference.Services);

            if (matchedService is null)
            {
                ProMessageBox.Show(
                    $"Aucun service critique associé à l’élément sélectionné ({selected.Code ?? selected.Id}).",
                    "SIG-ARIC — Service introuvable",
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning);
                return;
            }

            var request = new SimulationRunRequest
            {
                ScenarioName = $"ArcGIS Pro — Panne 24 h ({matchedService.Code})",
                HorizonHours = 48,
                TimeStepMin = 30,
                EnableBackups = true,
                EnableSubstitutions = true,
                CompareReinforced = true,
                Events =
                [
                    new SimulationEventRequest
                    {
                        TargetServiceId = matchedService.Id,
                        PerturbationType = "TECHNICAL_FAULT",
                        StartOffsetMin = 0,
                        DurationMin = 1440,
                        DegradationRatio = 0.85,
                        RestorationDelayMin = 180
                    }
                ]
            };

            var result = await api.RunSimulationAsync(request).ConfigureAwait(true);
            SigAricModule.Current.LastSimulation = result.Baseline;
            SigAricModule.Current.LastRunId = result.Baseline.RunId;

            // Projette immédiatement la cascade et les seuils vitaux sur la carte active
            var infras = await api.GetInfrastructuresAsync().ConfigureAwait(true);
            var drawnLinks = await SigAricModule.Current.MapService
                .DrawSimulationCascadeAsync(infras.Items, reference.Services, result.Baseline)
                .ConfigureAwait(true);

            var reinforcedBlock = result.Reinforced is null
                ? string.Empty
                : $"\nScénario renforcé : score {result.Reinforced.CompositeScorePercent:F1}/100, " +
                  $"population affectée {result.Reinforced.Summary.AffectedPopulationEst:N0}, " +
                  $"reprise {result.Reinforced.Summary.EstimatedRecoveryHours:F1} h.";

            ProMessageBox.Show(
                $"Simulation exécutée pour {selected.Name ?? matchedService.Name}.\n\n" +
                $"ID exécution : {result.Baseline.RunId}\n" +
                $"Référence : score {result.Baseline.CompositeScorePercent:F1}/100, " +
                $"{result.Baseline.Summary.ServicesDegradedCount} service(s) dégradé(s), " +
                $"population affectée {result.Baseline.Summary.AffectedPopulationEst:N0}, " +
                $"profondeur cascade {result.Baseline.Summary.MaxCascadeDepth}, " +
                $"reprise {result.Baseline.Summary.EstimatedRecoveryHours:F1} h.\n" +
                $"Cascade projetée sur la carte : {drawnLinks} lien(s)." +
                reinforcedBlock,
                "SIG-ARIC — Résultat de simulation",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Échec de la simulation :\n{ex.Message}",
                "SIG-ARIC — Erreur de simulation",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}

public sealed class OpenWebPortalButton : Button
{
    protected override void OnClick()
    {
        try
        {
            var rawUrl = SigAricModule.Current.Config.WebAppUrl;
            if (!EnterpriseLayerService.TryCreateHttpUri(rawUrl, out var uri))
            {
                throw new InvalidOperationException(
                    "URL WebAppUrl invalide dans la configuration locale (seuls http:// et https:// sont autorisés).");
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = uri.AbsoluteUri,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Impossible d’ouvrir la plateforme web :\n{ex.Message}",
                "SIG-ARIC — Portail Web",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}

public abstract class UpdateValidationButtonBase : Button
{
    protected abstract string TargetStatus { get; }
    protected abstract string ActionLabel { get; }

    protected override async void OnClick()
    {
        try
        {
            var selected = await SelectionHelper.GetFirstSelectedAssetAsync().ConfigureAwait(true);
            if (selected is null || string.IsNullOrWhiteSpace(selected.Id))
            {
                ProMessageBox.Show(
                    "Sélectionnez une infrastructure SIG-ARIC disposant du champ id sur la carte.",
                    "SIG-ARIC — Aucune sélection",
                    MessageBoxButton.OK,
                    MessageBoxImage.Information);
                return;
            }

            await SigAricModule.Current.ApiClient
                .UpdateInfrastructureValidationAsync(selected.Id, TargetStatus)
                .ConfigureAwait(true);

            ProMessageBox.Show(
                $"Infrastructure {selected.Code ?? selected.Id} marquée « {TargetStatus} ».\n" +
                "L’opération a été enregistrée dans le journal d’audit SIG-ARIC.",
                $"SIG-ARIC — {ActionLabel}",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Impossible de mettre à jour le statut :\n{ex.Message}",
                $"SIG-ARIC — {ActionLabel}",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}

public sealed class ValidateSelectedButton : UpdateValidationButtonBase
{
    protected override string TargetStatus => "VALIDATED";
    protected override string ActionLabel => "Validation";
}

public sealed class RejectSelectedButton : UpdateValidationButtonBase
{
    protected override string TargetStatus => "REJECTED";
    protected override string ActionLabel => "Rejet";
}

public sealed class ExportLastReportButton : Button
{
    protected override async void OnClick()
    {
        try
        {
            var runId = SigAricModule.Current.LastRunId;
            if (string.IsNullOrWhiteSpace(runId))
            {
                ProMessageBox.Show(
                    "Exécutez d’abord une simulation depuis le ruban ou le panneau SIG-ARIC avant d’exporter son rapport.",
                    "SIG-ARIC — Aucun rapport",
                    MessageBoxButton.OK,
                    MessageBoxImage.Information);
                return;
            }

            var markdown = await SigAricModule.Current.ApiClient
                .ExportDecisionReportMarkdownAsync(runId)
                .ConfigureAwait(true);

            var docsDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                "SIG-ARIC");
            Directory.CreateDirectory(docsDir);

            var safeRunId = string.Concat(runId.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
            var outputPath = Path.Combine(docsDir, $"rapport-sig-aric-{safeRunId}.md");
            await File.WriteAllTextAsync(outputPath, markdown).ConfigureAwait(true);

            ProMessageBox.Show(
                $"Rapport décisionnel exporté :\n{outputPath}",
                "SIG-ARIC — Rapport exporté",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            ProMessageBox.Show(
                $"Impossible d’exporter le rapport :\n{ex.Message}",
                "SIG-ARIC — Export rapport",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }
}
