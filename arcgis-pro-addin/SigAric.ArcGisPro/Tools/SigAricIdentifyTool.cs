using System.Windows;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using ProMessageBox = ArcGIS.Desktop.Framework.Dialogs.MessageBox;

namespace SigAric.ArcGisPro.Tools;

/// <summary>
/// Outil interactif « Identifier SIG-ARIC » permettant de cliquer sur n’importe quel
/// point ou lien projeté en overlay graphique sur la carte (réseau, traçage ou cascade).
/// </summary>
public sealed class SigAricIdentifyTool : MapTool
{
    public SigAricIdentifyTool()
    {
        IsSketchTool = true;
        SketchType = SketchGeometryType.Point;
        SketchOutputMode = SketchOutputMode.Map;
    }

    protected override async Task<bool> OnSketchCompleteAsync(Geometry geometry)
    {
        if (geometry is not MapPoint clickPoint)
            return false;

        var mapView = MapView.Active;
        if (mapView is null)
            return false;

        var hit = await QueuedTask.Run<(string Title, string Details)?>(() =>
        {
            var wgsClick = GeometryEngine.Instance.Project(clickPoint, SpatialReferences.WGS84) as MapPoint;
            if (wgsClick is null)
                return null;

            double toleranceDeg = 0.01;
            var extent = mapView.Extent;
            if (extent is not null && !extent.IsEmpty)
            {
                if (GeometryEngine.Instance.Project(extent, SpatialReferences.WGS84) is Envelope wgsEnv && wgsEnv.Width > 0)
                {
                    toleranceDeg = Math.Max(0.002, wgsEnv.Width * 0.02);
                }
            }

            return SigAricModule.Current.MapService.IdentifyAt(wgsClick.X, wgsClick.Y, toleranceDeg);
        }).ConfigureAwait(true);

        var loc = Services.SigAricLocalization.Instance;
        if (hit is null)
        {
            ProMessageBox.Show(
                loc.T(
                    "Aucun objet SIG-ARIC projeté n’a été trouvé à cet emplacement.\n\n" +
                    "• Cliquez sur « Afficher réseau », « Tracer » ou « Simuler » pour projeter les objets sur la carte.\n" +
                    "• Pour utiliser l’outil natif Explorer/Sélectionner d’ArcGIS Pro, chargez les vraies couches PostgreSQL / Enterprise.",
                    "لم يتم العثور على أي عنصر مسقط من SIG-ARIC في هذا الموقع.\n\n" +
                    "• اضغط على « عرض الشبكة » أو « تتبع » أو « محاكاة » لإسقاط العناصر على الخريطة.\n" +
                    "• لاستخدام أداة الاستكشاف/التحديد الأصلية في ArcGIS Pro، قم بتحميل طبقات PostgreSQL / Enterprise الفعلية."),
                loc.T("SIG-ARIC — Identification", "SIG-ARIC — التعرف على العنصر"),
                MessageBoxButton.OK,
                MessageBoxImage.Information);
            return true;
        }

        ProMessageBox.Show(
            hit.Value.Details,
            $"SIG-ARIC — {hit.Value.Title}",
            MessageBoxButton.OK,
            MessageBoxImage.Information);

        return true;
    }
}
