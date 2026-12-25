using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Dialogs;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.Standalone.Models;

namespace SigAric.Standalone.Tools;

/// <summary>
/// Outil interactif sur carte : 1er clic = infrastructure AMONT, 2e clic = infrastructure AVAL.
/// Crée la dépendance directement dans PostgreSQL puis redessine tout le réseau.
/// </summary>
internal sealed class DrawDependencyMapTool : MapTool
{
    private InfrastructureRecord? _pendingUpstream;

    public DrawDependencyMapTool()
    {
        IsSketchTool = true;
        SketchType = SketchGeometryType.Point;
        SketchOutputMode = SketchOutputMode.Map;
    }

    protected override Task OnToolDeactivateAsync(bool hasMapViewChanged)
    {
        _pendingUpstream = null;
        return base.OnToolDeactivateAsync(hasMapViewChanged);
    }

    protected override async Task<bool> OnSketchCompleteAsync(Geometry geometry)
    {
        var mod = SigAricStandaloneModule.Current;
        if (!mod.IsConnected)
        {
            MessageBox.Show("Connectez-vous d’abord à PostgreSQL dans le panneau SIG-ARIC Direct.", "SIG-ARIC Direct");
            return false;
        }
        if (geometry is not MapPoint pt) return false;
        var wgs = await QueuedTask.Run(() =>
            GeometryEngine.Instance.Project(pt, SpatialReferences.WGS84) as MapPoint).ConfigureAwait(false);
        if (wgs is null) return false;

        var hit = mod.MapService.FindInfrastructureNear(mod.Snapshot.Infrastructures, wgs.X, wgs.Y, 0.06);
        if (hit is null)
        {
            MessageBox.Show("Aucune infrastructure trouvée près du clic. Cliquez directement sur un point du réseau.", "Créer une dépendance");
            return true;
        }

        if (_pendingUpstream is null)
        {
            _pendingUpstream = hit;
            await mod.MapService.HighlightSelectionPointAsync(hit.Lon, hit.Lat).ConfigureAwait(false);
            MessageBox.Show($"Amont sélectionné : {hit.Code} — {hit.Name}\n\nCliquez maintenant sur l’infrastructure AVAL pour créer le lien.", "Créer une dépendance (1/2)");
            return true;
        }

        if (hit.Id == _pendingUpstream.Id)
        {
            MessageBox.Show("Une infrastructure ne peut pas dépendre d’elle-même.", "Créer une dépendance");
            _pendingUpstream = null;
            return true;
        }

        var upSvc = mod.Snapshot.Services.FirstOrDefault(s => s.InfrastructureId == _pendingUpstream.Id);
        var dnSvc = mod.Snapshot.Services.FirstOrDefault(s => s.InfrastructureId == hit.Id);
        if (upSvc is null || dnSvc is null)
        {
            MessageBox.Show("Service primaire manquant pour l’un des deux actifs sélectionnés.", "Créer une dépendance");
            _pendingUpstream = null;
            return true;
        }

        var dep = new ServiceDependency
        {
            UpstreamServiceId = upSvc.Id,
            DownstreamServiceId = dnSvc.Id,
            UpstreamCode = _pendingUpstream.Code,
            DownstreamCode = hit.Code,
            Nature = "PHYSICAL",
            TypeCode = "FLUX_CARTE",
            TypeNameFr = "Flux tracé sur carte ArcGIS Pro",
            Intensity = 0.75,
            Threshold = 0.50,
            TemporalLagMin = 15,
            AutonomyHours = 4,
            Substitutability = 0.25,
            TransferFunction = "LINEAR",
            Confidence = "EXPERT_NORMATIVE",
            ValidationStatus = "VALIDATED",
            IsSynthetic = _pendingUpstream.IsSynthetic || hit.IsSynthetic,
            Rationale = $"Lien dessiné directement sur carte ArcGIS Pro ({_pendingUpstream.Code} → {hit.Code}).",
        };

        try
        {
            await mod.Repository.UpsertDependencyAsync(dep).ConfigureAwait(false);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "CREATE_DEPENDENCY_MAP", "M4", "network.service_dependencies", "SUCCESS",
                $"Création carte : {_pendingUpstream.Code} → {hit.Code}").ConfigureAwait(false);
            await mod.RefreshFromDatabaseAsync().ConfigureAwait(false);
            await mod.MapService.DrawFullNetworkAsync(mod.Snapshot).ConfigureAwait(false);
            MessageBox.Show($"Dépendance créée et enregistrée dans PostgreSQL :\n{_pendingUpstream.Code} → {hit.Code}", "Créer une dépendance (2/2)");
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Erreur PostgreSQL : {ex.Message}", "Créer une dépendance");
        }
        finally
        {
            _pendingUpstream = null;
        }
        return true;
    }
}
