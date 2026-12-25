using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Dialogs;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;

namespace SigAric.Standalone.Tools;

internal sealed class StandaloneIdentifyTool : MapTool
{
    public StandaloneIdentifyTool()
    {
        IsSketchTool = true;
        SketchType = SketchGeometryType.Point;
        SketchOutputMode = SketchOutputMode.Map;
    }

    protected override async Task<bool> OnSketchCompleteAsync(Geometry geometry)
    {
        if (geometry is not MapPoint pt) return false;
        var wgs = await QueuedTask.Run(() =>
            GeometryEngine.Instance.Project(pt, SpatialReferences.WGS84) as MapPoint).ConfigureAwait(false);
        if (wgs is null) return false;

        var hit = SigAricStandaloneModule.Current.MapService.IdentifyAt(wgs.X, wgs.Y, 0.045);
        if (hit is null)
        {
            MessageBox.Show("Aucun actif ou lien SIG-ARIC détecté à cet emplacement.", "SIG-ARIC Direct — Identification");
            return true;
        }
        MessageBox.Show(hit.Value.Details, $"SIG-ARIC Direct — {hit.Value.Title}");
        return true;
    }
}
