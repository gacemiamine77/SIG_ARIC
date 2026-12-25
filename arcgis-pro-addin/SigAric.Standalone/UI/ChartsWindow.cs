using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;

namespace SigAric.Standalone.UI;

/// <summary>
/// Fenêtre grand format affichant le diagramme Radar (8 dimensions), la courbe Q(t) comparée,
/// l'impact sectoriel, les barres des 8 dimensions et la matrice de couplage intersectorielle.
/// </summary>
public sealed class ChartsWindow : Window
{
    public ChartsWindow(SimulationRunOutput? run, NetworkMetricsResult? metrics, SimulationRunOutput? reinforcedRun = null)
    {
        Title = StandaloneLocalization.IsArabic
            ? "SIG-ARIC المباشر — مخططات الصمود والرادار"
            : "SIG-ARIC Direct — Diagrammes & Radar de Résilience (الصمود)";
        Width = 1140;
        Height = 760;
        FlowDirection = StandaloneLocalization.Direction;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = System.Windows.Media.Brushes.White;

        var scroll = new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
        var stack = new StackPanel { Margin = new Thickness(16) };

        var header = run is not null
            ? (reinforcedRun is not null
                ? $"{run.ScenarioName} — Actuel : {Math.Round(run.CompositeScore * 100)}/100  |  Renforcé (secours ×2) : {Math.Round(reinforcedRun.CompositeScore * 100)}/100  |  Alertes vitales : {run.Summary.ServicesCriticalBreach}"
                : $"{run.ScenarioName} — Indice : {Math.Round(run.CompositeScore * 100)}/100  |  Alertes vitales : {run.Summary.ServicesCriticalBreach}")
            : "Tableau de bord réseau & couplage intersectoriel";

        stack.Children.Add(new TextBlock
        {
            Text = header,
            FontSize = 15,
            FontWeight = FontWeights.Bold,
            Margin = new Thickness(0, 0, 0, 12),
        });

        var row1 = new UniformGrid { Columns = 2 };
        row1.Children.Add(WrapCard(StandaloneLocalization.T("lbl_radar"), ResilienceCharts.BuildRadarChart(run?.Dimensions, reinforcedRun?.Dimensions, 510, 290)));
        row1.Children.Add(WrapCard(StandaloneLocalization.T("lbl_qt"), ResilienceCharts.BuildQtCurveChart(run, 510, 290, reinforcedRun)));
        stack.Children.Add(row1);

        var row2 = new UniformGrid { Columns = 2 };
        row2.Children.Add(WrapCard(StandaloneLocalization.T("lbl_sector_perf"), ResilienceCharts.BuildSectorImpactChart(run, 510, 230)));
        row2.Children.Add(WrapCard(StandaloneLocalization.T("lbl_matrix"), ResilienceCharts.BuildCouplingMatrixChart(metrics?.Matrix)));
        stack.Children.Add(row2);

        if (run is not null)
            stack.Children.Add(WrapCard(StandaloneLocalization.DimensionLabel("robustness") + " … (" + StandaloneLocalization.T("lbl_radar") + ")", ResilienceCharts.BuildDimensionsChart(run.Dimensions, 1020, 210)));

        scroll.Content = stack;
        Content = scroll;
    }

    private static Border WrapCard(string title, FrameworkElement content) => new()
    {
        BorderBrush = System.Windows.Media.Brushes.LightGray,
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(6),
        Padding = new Thickness(10),
        Margin = new Thickness(6),
        Child = new StackPanel
        {
            Children =
            {
                new TextBlock { Text = title, FontWeight = FontWeights.SemiBold, FontSize = 12.5, Margin = new Thickness(0, 0, 0, 8) },
                content,
            }
        }
    };
}
