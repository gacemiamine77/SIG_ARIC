using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using SigAric.Standalone.Services;

namespace SigAric.Standalone.Tools;

/// <summary>
/// Mode Exploration interactive (« وضع الاستكشاف ») inspiré de ResilienceIC :
/// un clic sur une infrastructure propage une onde visuelle animée niveau par niveau
/// vers toutes les infrastructures dépendantes (rouge = sans substitut, orange = limité/inconnu,
/// vert pointillé = substituable) avec résumé immédiat en notification FR/AR.
/// </summary>
internal sealed class ExploreCascadeTool : MapTool
{
    public ExploreCascadeTool()
    {
        IsSketchTool = true;
        SketchType = SketchGeometryType.Point;
        SketchOutputMode = SketchOutputMode.Map;
    }

    protected override Task OnToolActivateAsync(bool active)
    {
        var ar = StandaloneLocalization.IsArabic;
        FrameworkApplication.AddNotification(new Notification
        {
            Title = ar ? "وضع الاستكشاف" : "Mode Exploration",
            Message = ar
                ? "اضغط على أي منشأة لإبراز انتشار الاعتماديات. اضغط في مكان فارغ للمسح."
                : "Cliquez sur une infrastructure pour propager visuellement ses dépendances. Cliquez dans le vide pour effacer.",
        });
        return base.OnToolActivateAsync(active);
    }

    protected override Task OnToolDeactivateAsync(bool hasMapViewChanged)
    {
        SigAricStandaloneModule.Current.MapService.ClearOverlays();
        return base.OnToolDeactivateAsync(hasMapViewChanged);
    }

    protected override async Task<bool> OnSketchCompleteAsync(Geometry geometry)
    {
        if (geometry is not MapPoint pt) return true;
        var mod = SigAricStandaloneModule.Current;
        var wgs = await QueuedTask.Run(() => GeometryEngine.Instance.Project(pt, SpatialReferences.WGS84) as MapPoint);
        if (wgs is null) return true;

        var inf = mod.MapService.FindInfrastructureNear(mod.Snapshot.Infrastructures, wgs.X, wgs.Y, 0.03);
        if (inf is null)
        {
            mod.MapService.ClearOverlays();
            return true;
        }

        var summary = await mod.MapService.RunExploreWaveAsync(mod.Snapshot, inf.Id);
        var ar = StandaloneLocalization.IsArabic;
        FrameworkApplication.AddNotification(new Notification
        {
            Title = ar ? $"استكشاف: {inf.Code}" : $"Exploration : {inf.Code}",
            Message = summary,
        });
        return true;
    }
}
