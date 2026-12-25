using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;

namespace SigAric.Standalone.UI;

/// <summary>
/// Graphiques vectoriels WPF natifs reproduisant tous les diagrammes de la plateforme web :
/// 1) Diagramme Radar 8 dimensions (الصمود) avec comparatif base vs renforcé,
/// 2) Courbe temporelle Q(t) territoire + secteurs + comparatif renforcé + seuil vital,
/// 3) Barres horizontales des 8 dimensions,
/// 4) Performance minimale par secteur,
/// 5) Matrice de couplage intersectorielle.
/// </summary>
public static class ResilienceCharts
{
    private static readonly SolidColorBrush BorderBrushCol = Freeze(new SolidColorBrush(Color.FromRgb(203, 213, 225)));
    private static readonly SolidColorBrush GridBrushCol = Freeze(new SolidColorBrush(Color.FromRgb(226, 232, 240)));
    private static readonly SolidColorBrush TextDark = Freeze(new SolidColorBrush(Color.FromRgb(15, 23, 42)));
    private static readonly SolidColorBrush TextMuted = Freeze(new SolidColorBrush(Color.FromRgb(71, 85, 105)));
    private static readonly SolidColorBrush SkyCol = Freeze(new SolidColorBrush(Color.FromRgb(2, 132, 199)));
    private static readonly SolidColorBrush SkyFill = Freeze(new SolidColorBrush(Color.FromArgb(65, 2, 132, 199)));
    private static readonly SolidColorBrush GreenCol = Freeze(new SolidColorBrush(Color.FromRgb(22, 163, 74)));
    private static readonly SolidColorBrush GreenFill = Freeze(new SolidColorBrush(Color.FromArgb(45, 22, 163, 74)));
    private static readonly SolidColorBrush RedCol = Freeze(new SolidColorBrush(Color.FromRgb(220, 38, 38)));
    private static readonly SolidColorBrush AmberCol = Freeze(new SolidColorBrush(Color.FromRgb(217, 119, 6)));
    private static readonly SolidColorBrush BgLight = Freeze(new SolidColorBrush(Color.FromRgb(248, 250, 252)));

    private static SolidColorBrush Freeze(SolidColorBrush b) { b.Freeze(); return b; }

    public static FrameworkElement BuildRadarChart(
        ResilienceDimensions? baseDims,
        ResilienceDimensions? reinforcedDims = null,
        double width = 340,
        double height = 260)
    {
        var canvas = new Canvas { Width = width, Height = height, Background = BgLight };
        canvas.Children.Add(new Rectangle { Width = width, Height = height, Stroke = BorderBrushCol, StrokeThickness = 1 });

        if (baseDims is null)
        {
            var msg = new TextBlock { Text = StandaloneLocalization.IsArabic ? "شغّل محاكاة لعرض رادار الصمود." : "Exécutez une simulation pour afficher le radar.", Foreground = TextMuted, FontSize = 11 };
            Canvas.SetLeft(msg, 18); Canvas.SetTop(msg, height / 2 - 8);
            canvas.Children.Add(msg);
            return canvas;
        }

        double cx = width / 2.0;
        double cy = height / 2.0 + 4;
        double radius = Math.Min(width, height) * 0.34;
        var items = baseDims.AsList();
        var n = items.Count;

        // Grilles polygonales concentriques 25 / 50 / 75 / 100 %
        foreach (var ring in new[] { 0.25, 0.50, 0.75, 1.0 })
        {
            var poly = new Polygon { Stroke = GridBrushCol, StrokeThickness = 1, Fill = Brushes.Transparent };
            for (var i = 0; i < n; i++)
            {
                var angle = -Math.PI / 2.0 + i * 2.0 * Math.PI / n;
                poly.Points.Add(new Point(cx + Math.Cos(angle) * radius * ring, cy + Math.Sin(angle) * radius * ring));
            }
            canvas.Children.Add(poly);
        }

        // Axes & étiquettes bilingues
        for (var i = 0; i < n; i++)
        {
            var angle = -Math.PI / 2.0 + i * 2.0 * Math.PI / n;
            var xEnd = cx + Math.Cos(angle) * radius;
            var yEnd = cy + Math.Sin(angle) * radius;
            canvas.Children.Add(new Line { X1 = cx, Y1 = cy, X2 = xEnd, Y2 = yEnd, Stroke = GridBrushCol, StrokeThickness = 1 });

            var labelText = $"{StandaloneLocalization.DimensionLabel(items[i].Key)}\n{items[i].Value * 100:F0}%";
            var lx = cx + Math.Cos(angle) * (radius + 26) - 38;
            var ly = cy + Math.Sin(angle) * (radius + 22) - 12;
            var tb = new TextBlock
            {
                Text = labelText, FontSize = 8.8, Foreground = TextDark,
                Width = 76, TextAlignment = TextAlignment.Center, LineHeight = 10.5,
            };
            Canvas.SetLeft(tb, Math.Clamp(lx, 2, width - 78));
            Canvas.SetTop(tb, Math.Clamp(ly, 2, height - 26));
            canvas.Children.Add(tb);
        }

        // Polygone scénario renforcé (optionnel)
        if (reinforcedDims is not null)
        {
            var rItems = reinforcedDims.AsList();
            var rPoly = new Polygon { Stroke = GreenCol, StrokeThickness = 1.8, Fill = GreenFill };
            for (var i = 0; i < n; i++)
            {
                var angle = -Math.PI / 2.0 + i * 2.0 * Math.PI / n;
                var val = Math.Clamp(rItems[i].Value, 0.03, 1.0);
                rPoly.Points.Add(new Point(cx + Math.Cos(angle) * radius * val, cy + Math.Sin(angle) * radius * val));
            }
            canvas.Children.Add(rPoly);
        }

        // Polygone principal (scénario actuel)
        var mainPoly = new Polygon { Stroke = SkyCol, StrokeThickness = 2.2, Fill = SkyFill };
        for (var i = 0; i < n; i++)
        {
            var angle = -Math.PI / 2.0 + i * 2.0 * Math.PI / n;
            var val = Math.Clamp(items[i].Value, 0.03, 1.0);
            var px = cx + Math.Cos(angle) * radius * val;
            var py = cy + Math.Sin(angle) * radius * val;
            mainPoly.Points.Add(new Point(px, py));

            var dot = new Ellipse { Width = 6, Height = 6, Fill = SkyCol, Stroke = Brushes.White, StrokeThickness = 1 };
            Canvas.SetLeft(dot, px - 3); Canvas.SetTop(dot, py - 3);
            canvas.Children.Add(dot);
        }
        canvas.Children.Insert(1, mainPoly);
        return canvas;
    }

    public static FrameworkElement BuildQtCurveChart(
        SimulationRunOutput? run,
        double width = 520,
        double height = 240,
        SimulationRunOutput? reinforcedRun = null)
    {
        var canvas = new Canvas { Width = width, Height = height, Background = BgLight };
        canvas.Children.Add(new Rectangle { Width = width, Height = height, Stroke = BorderBrushCol, StrokeThickness = 1 });

        if (run is null || run.TimeProfile.Count < 2)
        {
            var msg = new TextBlock { Text = StandaloneLocalization.IsArabic ? "شغّل محاكاة لعرض المنحنى Q(t)." : "Exécutez une simulation pour afficher la courbe Q(t).", Foreground = TextMuted, FontSize = 11.5 };
            Canvas.SetLeft(msg, 18); Canvas.SetTop(msg, height / 2 - 10);
            canvas.Children.Add(msg);
            return canvas;
        }

        double padL = 40, padR = 14, padT = 16, padB = 28;
        double plotW = width - padL - padR;
        double plotH = height - padT - padB;
        double maxMin = Math.Max(1, run.TimeProfile.Max(p => p.ElapsedMin));

        foreach (var pct in new[] { 0.0, 0.25, 0.50, 0.75, 1.0 })
        {
            var y = padT + plotH * (1.0 - pct);
            canvas.Children.Add(new Line { X1 = padL, Y1 = y, X2 = width - padR, Y2 = y, Stroke = GridBrushCol, StrokeThickness = 1 });
            var lbl = new TextBlock { Text = $"{pct * 100:F0}%", FontSize = 9.5, Foreground = TextMuted };
            Canvas.SetLeft(lbl, 4); Canvas.SetTop(lbl, y - 7);
            canvas.Children.Add(lbl);
        }

        var vitalY = padT + plotH * (1.0 - 0.55);
        canvas.Children.Add(new Line
        {
            X1 = padL, Y1 = vitalY, X2 = width - padR, Y2 = vitalY,
            Stroke = RedCol, StrokeThickness = 1.1,
            StrokeDashArray = new DoubleCollection { 4, 3 },
        });

        var sectorPalette = new[]
        {
            Color.FromRgb(245, 158, 11), Color.FromRgb(16, 185, 129),
            Color.FromRgb(139, 92, 246), Color.FromRgb(234, 88, 12), Color.FromRgb(100, 116, 139)
        };
        var sectors = run.TimeProfile[0].BySector.Keys.Take(5).ToList();
        for (var si = 0; si < sectors.Count; si++)
        {
            var sec = sectors[si];
            var secLine = new Polyline
            {
                Stroke = new SolidColorBrush(sectorPalette[si % sectorPalette.Length]) { Opacity = 0.45 },
                StrokeThickness = 1.1,
            };
            foreach (var p in run.TimeProfile)
            {
                if (!p.BySector.TryGetValue(sec, out var q)) continue;
                secLine.Points.Add(new Point(padL + plotW * (p.ElapsedMin / maxMin), padT + plotH * (1.0 - Math.Clamp(q, 0, 1))));
            }
            canvas.Children.Add(secLine);
        }

        if (reinforcedRun is not null && reinforcedRun.TimeProfile.Count >= 2)
        {
            var rLine = new Polyline { Stroke = GreenCol, StrokeThickness = 2.0, StrokeDashArray = new DoubleCollection { 5, 2 } };
            foreach (var p in reinforcedRun.TimeProfile)
                rLine.Points.Add(new Point(padL + plotW * (p.ElapsedMin / maxMin), padT + plotH * (1.0 - Math.Clamp(p.TerritoryQ, 0, 1))));
            canvas.Children.Add(rLine);
        }

        var mainLine = new Polyline { Stroke = SkyCol, StrokeThickness = 2.5 };
        foreach (var p in run.TimeProfile)
            mainLine.Points.Add(new Point(padL + plotW * (p.ElapsedMin / maxMin), padT + plotH * (1.0 - Math.Clamp(p.TerritoryQ, 0, 1))));
        canvas.Children.Add(mainLine);

        var xTitle = new TextBlock
        {
            Text = StandaloneLocalization.IsArabic
                ? $"الزمن (0 → {run.HorizonHours} س) · أزرق: حالي · أخضر: معزّز · أحمر: عتبة 55%"
                : $"0 → {run.HorizonHours} h · Bleu: actuel · Vert: renforcé · Rouge: 55%",
            FontSize = 9.2, Foreground = TextMuted,
        };
        Canvas.SetLeft(xTitle, padL); Canvas.SetTop(xTitle, height - 19);
        canvas.Children.Add(xTitle);
        return canvas;
    }

    public static FrameworkElement BuildDimensionsChart(ResilienceDimensions? dims, double width = 520, double height = 220)
    {
        var canvas = new Canvas { Width = width, Height = height, Background = BgLight };
        canvas.Children.Add(new Rectangle { Width = width, Height = height, Stroke = BorderBrushCol, StrokeThickness = 1 });

        if (dims is null)
        {
            var msg = new TextBlock { Text = StandaloneLocalization.IsArabic ? "لا توجد أبعاد محسوبة." : "Aucune dimension calculée.", Foreground = TextMuted, FontSize = 11.5 };
            Canvas.SetLeft(msg, 18); Canvas.SetTop(msg, height / 2 - 10);
            canvas.Children.Add(msg);
            return canvas;
        }

        var items = dims.AsList();
        double labelW = 140, valW = 42;
        double barMaxW = Math.Max(70, width - labelW - valW - 22);
        double rowH = (height - 20) / items.Count;

        for (var i = 0; i < items.Count; i++)
        {
            var y = 10 + i * rowH;
            var lbl = new TextBlock
            {
                Text = StandaloneLocalization.DimensionLabel(items[i].Key),
                FontSize = 10.5, Foreground = TextDark,
                Width = labelW - 8, TextAlignment = TextAlignment.Right,
            };
            Canvas.SetLeft(lbl, 4); Canvas.SetTop(lbl, y + (rowH - 15) / 2);
            canvas.Children.Add(lbl);

            var bg = new Rectangle { Width = barMaxW, Height = Math.Max(9, rowH - 9), Fill = GridBrushCol, RadiusX = 3, RadiusY = 3 };
            Canvas.SetLeft(bg, labelW); Canvas.SetTop(bg, y + 4);
            canvas.Children.Add(bg);

            var v = Math.Clamp(items[i].Value, 0, 1);
            var bar = new Rectangle { Width = Math.Max(3, barMaxW * v), Height = Math.Max(9, rowH - 9), Fill = v < 0.50 ? RedCol : v < 0.72 ? AmberCol : SkyCol, RadiusX = 3, RadiusY = 3 };
            Canvas.SetLeft(bar, labelW); Canvas.SetTop(bar, y + 4);
            canvas.Children.Add(bar);

            var vt = new TextBlock { Text = $"{v * 100:F0}%", FontSize = 10.2, FontWeight = FontWeights.SemiBold, Foreground = TextDark };
            Canvas.SetLeft(vt, labelW + barMaxW + 6); Canvas.SetTop(vt, y + (rowH - 15) / 2);
            canvas.Children.Add(vt);
        }
        return canvas;
    }

    public static FrameworkElement BuildSectorImpactChart(SimulationRunOutput? run, double width = 520, double height = 220)
    {
        var canvas = new Canvas { Width = width, Height = height, Background = BgLight };
        canvas.Children.Add(new Rectangle { Width = width, Height = height, Stroke = BorderBrushCol, StrokeThickness = 1 });

        if (run is null || run.AffectedServices.Count == 0)
        {
            var msg = new TextBlock { Text = StandaloneLocalization.IsArabic ? "لا يوجد أثر قطاعي بعد." : "Aucun impact sectoriel disponible.", Foreground = TextMuted, FontSize = 11.5 };
            Canvas.SetLeft(msg, 18); Canvas.SetTop(msg, height / 2 - 10);
            canvas.Children.Add(msg);
            return canvas;
        }

        var groups = run.AffectedServices
            .GroupBy(s => s.SectorCode)
            .Select(g => (Sector: g.Key, MinPerf: g.Min(x => x.MinPerformance)))
            .OrderBy(x => x.MinPerf)
            .ToList();

        double padL = 34, padR = 12, padT = 18, padB = 30;
        double plotW = width - padL - padR;
        double plotH = height - padT - padB;
        double colSlot = plotW / Math.Max(1, groups.Count);
        double barW = Math.Max(12, colSlot * 0.62);

        for (var i = 0; i < groups.Count; i++)
        {
            var g = groups[i];
            var x = padL + i * colSlot + (colSlot - barW) / 2;
            var bh = plotH * Math.Clamp(g.MinPerf, 0, 1);
            var y = padT + plotH - bh;
            var rect = new Rectangle { Width = barW, Height = Math.Max(4, bh), Fill = g.MinPerf < 0.55 ? RedCol : g.MinPerf < 0.80 ? AmberCol : GreenCol, RadiusX = 2, RadiusY = 2 };
            Canvas.SetLeft(rect, x); Canvas.SetTop(rect, y);
            canvas.Children.Add(rect);

            var vt = new TextBlock { Text = $"{g.MinPerf * 100:F0}%", FontSize = 9.2, Foreground = TextDark, FontWeight = FontWeights.SemiBold };
            Canvas.SetLeft(vt, x); Canvas.SetTop(vt, Math.Max(2, y - 14));
            canvas.Children.Add(vt);

            var sl = new TextBlock { Text = g.Sector, FontSize = 9.5, Foreground = TextMuted, Width = colSlot, TextAlignment = TextAlignment.Center };
            Canvas.SetLeft(sl, padL + i * colSlot); Canvas.SetTop(sl, height - 20);
            canvas.Children.Add(sl);
        }
        return canvas;
    }

    public static FrameworkElement BuildCouplingMatrixChart(CouplingMatrixData? matrix)
    {
        if (matrix is null || matrix.Sectors.Count == 0)
            return new TextBlock { Text = StandaloneLocalization.IsArabic ? "لا توجد مصفوفة ترابط." : "Aucune matrice de couplage disponible.", Foreground = TextMuted, Margin = new Thickness(8) };

        var grid = new Grid { Background = BgLight, Margin = new Thickness(4) };
        var n = matrix.Sectors.Count;
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(46) });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(24) });
        for (var i = 0; i < n; i++)
        {
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(26) });
        }

        for (var i = 0; i < n; i++)
        {
            var colH = new TextBlock { Text = matrix.Sectors[i], FontSize = 9.2, FontWeight = FontWeights.Bold, Foreground = TextDark, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetRow(colH, 0); Grid.SetColumn(colH, i + 1); grid.Children.Add(colH);

            var rowH = new TextBlock { Text = matrix.Sectors[i], FontSize = 9.2, FontWeight = FontWeights.Bold, Foreground = TextDark, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 4, 0) };
            Grid.SetRow(rowH, i + 1); Grid.SetColumn(rowH, 0); grid.Children.Add(rowH);

            for (var j = 0; j < n; j++)
            {
                var v = matrix.Values[i, j];
                var cnt = matrix.Counts[i, j];
                var bg = v <= 0 ? Color.FromRgb(241, 245, 249)
                    : Color.FromRgb((byte)(254 - Math.Min(1, v) * 20), (byte)(243 - Math.Min(1, v) * 180), (byte)(199 - Math.Min(1, v) * 165));
                var border = new Border
                {
                    Background = new SolidColorBrush(bg),
                    BorderBrush = GridBrushCol, BorderThickness = new Thickness(0.5),
                    ToolTip = $"{matrix.Sectors[i]} → {matrix.Sectors[j]} : {cnt} lien(s), intensité {v.ToString("F2", CultureInfo.InvariantCulture)}",
                    Child = new TextBlock
                    {
                        Text = cnt > 0 ? cnt.ToString() : "", FontSize = 9.2,
                        HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
                        Foreground = v > 0.55 ? Brushes.White : TextDark,
                    },
                };
                Grid.SetRow(border, i + 1); Grid.SetColumn(border, j + 1); grid.Children.Add(border);
            }
        }
        return grid;
    }
}
