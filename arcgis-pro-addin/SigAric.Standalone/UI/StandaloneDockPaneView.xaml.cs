using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using Microsoft.Win32;
using SigAric.Standalone.Models;
using SigAric.Standalone.Services;

namespace SigAric.Standalone.UI;

public partial class StandaloneDockPaneView : UserControl
{
    private StandaloneDockPaneViewModel? Vm => DataContext as StandaloneDockPaneViewModel;
    private string? _editingDepId;
    private readonly DispatcherTimer _timelineTimer;

    public StandaloneDockPaneView()
    {
        InitializeComponent();

        _timelineTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(900),
        };
        _timelineTimer.Tick += (_, _) =>
        {
            if (Vm is null || SigAricStandaloneModule.Current.LastSimulation is null)
            {
                _timelineTimer.Stop();
                return;
            }
            if (Vm.CascadeCurrentStep >= Vm.CascadeMaxStep)
            {
                _timelineTimer.Stop();
                Vm.StatusMessage = StandaloneLocalization.IsArabic
                    ? "انتهى عرض التسلسل الزمني."
                    : "Animation de la chronologie terminée.";
                return;
            }
            Vm.CascadeCurrentStep++;
        };

        Loaded += (_, _) =>
        {
            LoadSavedSettingsIntoForm();
            if (Vm is not null)
            {
                Vm.ChartsRefreshRequested -= RefreshInlineCharts;
                Vm.ChartsRefreshRequested += RefreshInlineCharts;
                Vm.LanguageVisualRefreshRequested -= ApplyDataGridHeaders;
                Vm.LanguageVisualRefreshRequested += ApplyDataGridHeaders;
            }
            ApplyDataGridHeaders();
            RefreshInlineCharts();
        };

        Unloaded += (_, _) =>
        {
            _timelineTimer.Stop();
        };
    }

    private void OnToggleLanguageClick(object sender, RoutedEventArgs e)
    {
        SigAricStandaloneModule.Current.ToggleLanguage();
        ApplyDataGridHeaders();
        RefreshInlineCharts();
    }

    private void ApplyDataGridHeaders()
    {
        static void SetHeaders(DataGrid? grid, params string[] keys)
        {
            if (grid is null) return;
            for (var i = 0; i < Math.Min(grid.Columns.Count, keys.Length); i++)
            {
                var k = keys[i];
                grid.Columns[i].Header = k.StartsWith("LITERAL:", StringComparison.Ordinal)
                    ? k[8..]
                    : StandaloneLocalization.T(k);
            }
        }

        SetHeaders(GridInfras, "col_code", "col_name", "col_sector", "col_wilaya", "col_state", "col_status");
        SetHeaders(GridWilayas, "col_code", "col_name_fr", "col_name_ar", "col_region", "LITERAL:EPSG");
        SetHeaders(GridCommunes, "col_code", "col_wilaya", "col_name_fr", "col_name_ar", "col_pop");
        SetHeaders(GridDeps, "col_flow", "col_nature", "col_intensity", "col_threshold", "col_autonomy", "col_status");
        SetHeaders(GridAffected, "col_service", "col_min", "col_threshold", "col_status");
        SetHeaders(GridRecs, "col_prio", "col_service", "col_action");
        SetHeaders(GridTimeline, "col_step", "LITERAL:t (m)", "col_depth", "col_up", "col_down", "col_nature", "col_buffer", "col_before", "col_after", "col_explanation");
        SetHeaders(GridPriorities, "col_rank", "col_code", "col_sector", "col_crit", "col_resi", "col_risk", "col_casc", "col_spof");
        SetHeaders(GridSensitivity, "col_rank", "col_code", "col_mean_rank", "col_pct_top", "col_stability");
        SetHeaders(GridClusters, "col_code", "col_sector", "col_risk", "col_casc", "col_cluster");
        SetHeaders(GridReadiness, "col_commune", "col_wilaya", "col_covered", "col_pct");
        SetHeaders(GridUsers, "col_user", "col_role", "col_wilaya");
        SetHeaders(GridAudit, "col_date", "LITERAL:Action", "col_summary");
    }

    private static void SelectComboByText(ComboBox combo, string? value, int fallbackIndex = 0)
    {
        if (!string.IsNullOrWhiteSpace(value))
        {
            var target = value.Trim();
            foreach (var item in combo.Items.OfType<ComboBoxItem>())
            {
                if (string.Equals(item.Content?.ToString(), target, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(item.Tag?.ToString(), target, StringComparison.OrdinalIgnoreCase))
                {
                    combo.SelectedItem = item;
                    return;
                }
            }
        }
        if (combo.Items.Count > fallbackIndex && fallbackIndex >= 0)
            combo.SelectedIndex = fallbackIndex;
    }

    private static string GetComboText(ComboBox combo, string fallback) =>
        (combo.SelectedItem as ComboBoxItem)?.Content?.ToString() ?? fallback;

    private static string GetComboTag(ComboBox combo, string fallback) =>
        (combo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? fallback;

    private void SelectSslMode(string? mode) =>
        SelectComboByText(CmbSslMode, string.IsNullOrWhiteSpace(mode) ? "prefer" : mode.Trim().ToLowerInvariant(), 0);

    private string GetSelectedSslMode() => GetComboTag(CmbSslMode, "prefer");

    private void LoadSavedSettingsIntoForm()
    {
        var s = SigAricStandaloneModule.Current.SettingsStore.Load();
        TxtSdePath.Text = s.SdeFilePath;
        TxtDatabaseUrl.Text = s.DatabaseUrl;
        TxtHost.Text = s.Host;
        TxtPort.Text = s.Port > 0 ? s.Port.ToString() : "5432";
        TxtDatabase.Text = string.IsNullOrWhiteSpace(s.Database) ? "neondb" : s.Database;
        TxtPgUser.Text = s.Username;
        PwdPgPassword.Password = s.Password;
        SelectSslMode(string.IsNullOrWhiteSpace(s.SslMode) ? "prefer" : s.SslMode);
    }

    private async void OnLoadSdeClick(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog
        {
            Title = "Sélectionner un fichier de connexion PostgreSQL (.sde)",
            Filter = "Fichier de connexion Esri (*.sde)|*.sde",
        };
        if (dlg.ShowDialog() != true) return;

        try
        {
            if (Vm is not null) Vm.StatusMessage = "Lecture du fichier .sde en cours…";
            var res = await SdeConnectionReader.ReadPostgreSqlSdeAsync(dlg.FileName);
            TxtSdePath.Text = res.Settings.SdeFilePath;
            TxtDatabaseUrl.Text = "";
            TxtHost.Text = res.Settings.Host;
            TxtPort.Text = res.Settings.Port.ToString();
            TxtDatabase.Text = res.Settings.Database;
            TxtPgUser.Text = res.Settings.Username;
            SelectSslMode(res.Settings.SslMode);
            if (res.HasPassword)
                PwdPgPassword.Password = res.Settings.Password;

            if (Vm is not null)
            {
                Vm.StatusMessage = res.HasPassword
                    ? $"Fichier .sde chargé : {res.SafeSummary}. Cliquez sur « Connecter & Charger »."
                    : $"Fichier .sde chargé : {res.SafeSummary}. Saisissez le mot de passe PostgreSQL puis cliquez sur « Connecter & Charger ».";
            }
        }
        catch (Exception ex)
        {
            if (Vm is not null) Vm.StatusMessage = $"Erreur .sde : {ex.Message}";
            MessageBox.Show(ex.Message, "Chargement fichier .sde — SIG-ARIC Direct");
        }
    }

    private void RefreshInlineCharts()
    {
        var mod = SigAricStandaloneModule.Current;
        HostRadarChart.Content = ResilienceCharts.BuildRadarChart(mod.LastSimulation?.Dimensions, mod.LastReinforcedSimulation?.Dimensions, 330, 225);
        HostQtChart.Content = ResilienceCharts.BuildQtCurveChart(mod.LastSimulation, 330, 180, mod.LastReinforcedSimulation);
        HostDimChart.Content = ResilienceCharts.BuildDimensionsChart(mod.LastSimulation?.Dimensions, 330, 185);
    }

    private void OnFilterChanged(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded || Vm is null) return;
        Vm.RefreshFilters(
            TxtInfFilterSearch?.Text ?? "",
            TxtInfFilterSector?.Text ?? "",
            TxtInfFilterWilaya?.Text ?? "",
            GetComboTag(CmbDepFilterNature, ""),
            TxtDepFilterSearch?.Text ?? "");
    }

    private async void OnConnectClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        try
        {
            var settings = new ConnectionSettings
            {
                SdeFilePath = TxtSdePath.Text.Trim(),
                DatabaseUrl = TxtDatabaseUrl.Text.Trim(),
                Host = TxtHost.Text.Trim(),
                Port = int.TryParse(TxtPort.Text.Trim(), out var p) ? p : 5432,
                Database = TxtDatabase.Text.Trim(),
                Username = TxtPgUser.Text.Trim(),
                Password = PwdPgPassword.Password,
                SslMode = GetSelectedSslMode(),
                RejectUnauthorized = GetSelectedSslMode() == "verify-full" || TxtHost.Text.Trim().EndsWith(".neon.tech", StringComparison.OrdinalIgnoreCase),
            };

            if (Vm is not null) Vm.StatusMessage = "Connexion à PostgreSQL/PostGIS en cours…";
            await mod.Repository.ConnectAsync(settings);
            if (ChkSaveDpapi.IsChecked == true) mod.SettingsStore.Save(settings);
            await mod.RefreshFromDatabaseAsync();
            var tocNote = await TryRefreshTocLayersAsync(mod);
            if (Vm is not null) Vm.StatusMessage = $"Connecté : {mod.Repository.ConnectionSummary}{tocNote}";
        }
        catch (Exception ex)
        {
            if (Vm is not null) Vm.StatusMessage = $"Échec connexion : {ex.Message}";
            MessageBox.Show(ex.Message, "Connexion PostgreSQL — SIG-ARIC Direct");
        }
    }

    private static async Task<string> TryRefreshTocLayersAsync(SigAricStandaloneModule mod)
    {
        if (!mod.MapService.HasActiveMap)
            return " (ouvrez une carte puis cliquez sur « Charger couches (TDM) »).";
        try
        {
            var (b, n, ed) = await mod.MapService.DrawFullNetworkAsync(mod.Snapshot);
            return $" · Couches TDM chargées : {b} limites, {n} infras, {ed} liens.";
        }
        catch
        {
            return " (actualisation carte non effectuée).";
        }
    }

    private void OnClearSettingsClick(object sender, RoutedEventArgs e)
    {
        SigAricStandaloneModule.Current.SettingsStore.Clear();
        TxtSdePath.Text = "";
        TxtDatabaseUrl.Text = "";
        TxtHost.Text = "";
        TxtPgUser.Text = "";
        PwdPgPassword.Password = "";
        SelectSslMode("prefer");
        if (Vm is not null) Vm.StatusMessage = "Paramètres locaux effacés.";
    }

    private async void OnRefreshClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.RefreshFromDatabaseAsync();
            var tocNote = await TryRefreshTocLayersAsync(mod);
            if (Vm is not null) Vm.StatusMessage = $"Base PostgreSQL rechargée{tocNote}";
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "Actualisation");
        }
    }

    // ---- Référentiel Infrastructures (édition complète) ----

    private void OnInfraSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (GridInfras.SelectedItem is not InfrastructureRecord inf) return;
        TxtInfCode.Text = inf.Code;
        TxtInfName.Text = inf.Name;
        TxtInfSector.Text = inf.SectorCode;
        TxtInfWilaya.Text = inf.WilayaCode;
        TxtInfCommuneCode.Text = inf.CommuneCode;
        TxtInfCommuneName.Text = inf.CommuneName;
        TxtInfCategory.Text = inf.CategoryName;
        TxtInfType.Text = inf.TypeName;
        TxtInfOwner.Text = inf.OwnerName;
        TxtInfAutonomy.Text = inf.AutonomyHours.ToString("0.##", CultureInfo.InvariantCulture);
        TxtInfYear.Text = inf.CommissioningYear.ToString(CultureInfo.InvariantCulture);
        SelectComboByText(CmbInfClass, inf.Classification, 1);
        SelectComboByText(CmbInfState, inf.CurrentState, 0);
        TxtInfPerf.Text = inf.PerformanceRatio.ToString("0.##", CultureInfo.InvariantCulture);
        TxtInfLon.Text = inf.Lon.ToString("0.######", CultureInfo.InvariantCulture);
        TxtInfLat.Text = inf.Lat.ToString("0.######", CultureInfo.InvariantCulture);
        ExpInfraForm.IsExpanded = true;
    }

    private void OnNewInfraClick(object sender, RoutedEventArgs e)
    {
        GridInfras.SelectedItem = null;
        TxtInfCode.Text = "";
        TxtInfName.Text = "";
        TxtInfSector.Text = "ENE";
        TxtInfWilaya.Text = "31";
        TxtInfCommuneCode.Text = "3101";
        TxtInfCommuneName.Text = "Oran";
        TxtInfCategory.Text = "Actif critique";
        TxtInfType.Text = "Infrastructure";
        TxtInfOwner.Text = "Opérateur public";
        TxtInfAutonomy.Text = "6";
        TxtInfYear.Text = "2020";
        SelectComboByText(CmbInfClass, "N1_RESTRICTED", 1);
        SelectComboByText(CmbInfState, "OPERATIONAL", 0);
        TxtInfPerf.Text = "1.0";
        TxtInfLon.Text = "-0.6330";
        TxtInfLat.Text = "35.6970";
        ExpInfraForm.IsExpanded = true;
        TxtInfCode.Focus();
        if (Vm is not null) Vm.StatusMessage = "Saisissez la nouvelle infrastructure puis cliquez sur « Enregistrer l’infrastructure ».";
    }

    private async void OnSaveInfraClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        try
        {
            if (!double.TryParse(TxtInfLon.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var lon) ||
                !double.TryParse(TxtInfLat.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var lat))
                throw new InvalidOperationException("Coordonnées Longitude/Latitude invalides (utilisez le point décimal).");

            var wilCode = TxtInfWilaya.Text.Trim();
            var comCode = string.IsNullOrWhiteSpace(TxtInfCommuneCode.Text) ? $"{wilCode}01" : TxtInfCommuneCode.Text.Trim();
            var comName = string.IsNullOrWhiteSpace(TxtInfCommuneName.Text) ? $"Commune {comCode}" : TxtInfCommuneName.Text.Trim();
            var existing = GridInfras.SelectedItem as InfrastructureRecord;

            var inf = new InfrastructureRecord
            {
                Id = existing?.Id ?? "",
                Code = TxtInfCode.Text.Trim(),
                Name = TxtInfName.Text.Trim(),
                SectorCode = TxtInfSector.Text.Trim().ToUpperInvariant(),
                WilayaCode = wilCode,
                CommuneCode = comCode,
                CommuneName = comName,
                CategoryName = string.IsNullOrWhiteSpace(TxtInfCategory.Text) ? "Actif critique" : TxtInfCategory.Text.Trim(),
                TypeName = string.IsNullOrWhiteSpace(TxtInfType.Text) ? "Infrastructure" : TxtInfType.Text.Trim(),
                OwnerName = string.IsNullOrWhiteSpace(TxtInfOwner.Text) ? "Opérateur public" : TxtInfOwner.Text.Trim(),
                Classification = GetComboText(CmbInfClass, "N1_RESTRICTED"),
                CurrentState = GetComboText(CmbInfState, "OPERATIONAL"),
                PerformanceRatio = double.TryParse(TxtInfPerf.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var pr) ? Math.Clamp(pr, 0, 1) : 1.0,
                CommissioningYear = int.TryParse(TxtInfYear.Text.Trim(), out var yr) ? yr : 2020,
                AutonomyHours = double.TryParse(TxtInfAutonomy.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var a) ? a : 6,
                Lon = lon,
                Lat = lat,
                ValidationStatus = existing?.ValidationStatus ?? "VALIDATED",
                IsSynthetic = existing?.IsSynthetic ?? false,
            };
            if (string.IsNullOrWhiteSpace(inf.Code) || string.IsNullOrWhiteSpace(inf.Name))
                throw new InvalidOperationException("Code et Nom obligatoires.");

            await mod.Repository.UpsertInfrastructureAsync(inf);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "UPSERT_INFRA", "M3", "inventory.infrastructures", "SUCCESS", $"Enregistrement/MàJ {inf.Code}");
            await mod.RefreshFromDatabaseAsync();
            var tocNote = await TryRefreshTocLayersAsync(mod);
            if (Vm is not null) Vm.StatusMessage = $"Infrastructure {inf.Code} enregistrée{tocNote}";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Référentiel"); }
    }

    private async void OnValidateInfraClick(object sender, RoutedEventArgs e) => await SetInfraValidationAsync("VALIDATED");
    private async void OnRejectInfraClick(object sender, RoutedEventArgs e) => await SetInfraValidationAsync("REJECTED");

    private async Task SetInfraValidationAsync(string status)
    {
        if (GridInfras.SelectedItem is not InfrastructureRecord sel) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.Repository.UpdateInfraValidationAsync(sel.Code, status);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "VALIDATE_INFRA", "M1", "inventory.infrastructures", "SUCCESS", $"{sel.Code} → {status}");
            await mod.RefreshFromDatabaseAsync();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Validation"); }
    }

    private async void OnDeleteInfraClick(object sender, RoutedEventArgs e)
    {
        if (GridInfras.SelectedItem is not InfrastructureRecord sel) return;
        if (MessageBox.Show($"Supprimer l’infrastructure {sel.Code} ?", "Confirmation", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.Repository.DeleteInfrastructureAsync(sel.Code);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "DELETE_INFRA", "M3", "inventory.infrastructures", "SUCCESS", $"Suppression {sel.Code}");
            await mod.RefreshFromDatabaseAsync();
            await TryRefreshTocLayersAsync(mod);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Suppression"); }
    }

    private async void OnImportGeoJsonClick(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog { Filter = "GeoJSON (*.geojson;*.json)|*.geojson;*.json" };
        if (dlg.ShowDialog() != true) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            var content = await File.ReadAllTextAsync(dlg.FileName);
            var (infCount, depCount) = await mod.Repository.ImportGeoJsonAsync(content, isSynthetic: true);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "IMPORT_GEOJSON", "M3", "spatial", "SUCCESS", $"{infCount} infras, {depCount} liens importés.");
            await mod.RefreshFromDatabaseAsync();
            var tocNote = await TryRefreshTocLayersAsync(mod);
            if (Vm is not null) Vm.StatusMessage = $"Import terminé : {infCount} infrastructure(s), {depCount} dépendance(s){tocNote}";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Import GeoJSON"); }
    }

    // ---- Territoire : Wilayas, Communes & Limites GeoJSON ----

    private void OnWilayaSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (GridWilayas.SelectedItem is not WilayaRecord w) return;
        TxtWilCode.Text = w.Code;
        TxtWilNameFr.Text = w.NameFr;
        TxtWilNameAr.Text = w.NameAr ?? "";
        TxtWilRegion.Text = w.RegionCode;
        TxtWilEpsg.Text = w.MetricCrsEpsg.ToString(CultureInfo.InvariantCulture);
        TxtWilPop.Text = w.PopulationEst.ToString(CultureInfo.InvariantCulture);
        TxtWilArea.Text = w.AreaKm2.ToString("0.##", CultureInfo.InvariantCulture);
    }

    private async void OnSaveWilayaClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        try
        {
            var code = TxtWilCode.Text.Trim().ToUpperInvariant();
            if (string.IsNullOrWhiteSpace(code) || code.Length > 10)
                throw new InvalidOperationException("Code wilaya obligatoire (1 à 10 caractères).");

            var rec = new WilayaRecord(
                code,
                TxtWilNameFr.Text.Trim(),
                string.IsNullOrWhiteSpace(TxtWilNameAr.Text) ? null : TxtWilNameAr.Text.Trim(),
                string.IsNullOrWhiteSpace(TxtWilRegion.Text) ? "DZ-GEN" : TxtWilRegion.Text.Trim(),
                int.TryParse(TxtWilEpsg.Text.Trim(), out var epsg) ? epsg : 32630,
                int.TryParse(TxtWilPop.Text.Trim(), out var pop) ? pop : 0,
                double.TryParse(TxtWilArea.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var area) ? area : 0,
                3.08,
                36.74,
                null);

            await mod.Repository.UpsertWilayaAsync(rec);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "UPSERT_WILAYA", "M2", "territorial.wilayas", "SUCCESS", $"Wilaya {rec.Code}");
            await mod.RefreshFromDatabaseAsync();
            if (Vm is not null) Vm.StatusMessage = $"Wilaya {rec.Code} enregistrée.";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Territoire — Wilaya"); }
    }

    private async void OnDeleteWilayaClick(object sender, RoutedEventArgs e)
    {
        if (GridWilayas.SelectedItem is not WilayaRecord sel) return;
        if (MessageBox.Show($"Supprimer la wilaya {sel.Code} ({sel.NameFr}) ?", "Confirmation", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.Repository.DeleteWilayaAsync(sel.Code);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "DELETE_WILAYA", "M2", "territorial.wilayas", "SUCCESS", $"Suppression wilaya {sel.Code}");
            await mod.RefreshFromDatabaseAsync();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Territoire — Wilaya"); }
    }

    private void OnCommuneSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (GridCommunes.SelectedItem is not CommuneRecord c) return;
        TxtComCode.Text = c.Code;
        TxtComWilaya.Text = c.WilayaCode;
        TxtComNameFr.Text = c.NameFr;
        TxtComNameAr.Text = c.NameAr ?? "";
        TxtComPop.Text = c.PopulationEst.ToString(CultureInfo.InvariantCulture);
    }

    private async void OnSaveCommuneClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        try
        {
            var rec = new CommuneRecord(
                TxtComCode.Text.Trim(),
                TxtComWilaya.Text.Trim().ToUpperInvariant(),
                TxtComNameFr.Text.Trim(),
                string.IsNullOrWhiteSpace(TxtComNameAr.Text) ? null : TxtComNameAr.Text.Trim(),
                int.TryParse(TxtComPop.Text.Trim(), out var pop) ? pop : 0,
                3.08,
                36.74,
                null);

            await mod.Repository.UpsertCommuneAsync(rec);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "UPSERT_COMMUNE", "M2", "territorial.communes", "SUCCESS", $"Commune {rec.Code} (W{rec.WilayaCode})");
            await mod.RefreshFromDatabaseAsync();
            if (Vm is not null) Vm.StatusMessage = $"Commune {rec.Code} enregistrée.";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Territoire — Commune"); }
    }

    private async void OnDeleteCommuneClick(object sender, RoutedEventArgs e)
    {
        if (GridCommunes.SelectedItem is not CommuneRecord sel) return;
        if (MessageBox.Show($"Supprimer la commune {sel.Code} ({sel.NameFr}) ?", "Confirmation", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.Repository.DeleteCommuneAsync(sel.Code);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "DELETE_COMMUNE", "M2", "territorial.communes", "SUCCESS", $"Suppression commune {sel.Code}");
            await mod.RefreshFromDatabaseAsync();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Territoire — Commune"); }
    }

    private async void OnImportWilayaBoundsClick(object sender, RoutedEventArgs e) => await ImportBoundariesAsync("WILAYA");
    private async void OnImportCommuneBoundsClick(object sender, RoutedEventArgs e) => await ImportBoundariesAsync("COMMUNE");

    private async Task ImportBoundariesAsync(string level)
    {
        var dlg = new OpenFileDialog
        {
            Title = $"Importer limites {level} (GeoJSON Polygon / MultiPolygon)",
            Filter = "GeoJSON (*.geojson;*.json)|*.geojson;*.json",
        };
        if (dlg.ShowDialog() != true) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            var content = await File.ReadAllTextAsync(dlg.FileName);
            var count = await mod.Repository.ImportBoundariesGeoJsonAsync(level, content);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, $"IMPORT_BOUNDS_{level}", "M2", "territorial.administrative_boundaries", "SUCCESS", $"{count} limite(s) importée(s).");
            await mod.RefreshFromDatabaseAsync();
            var tocNote = await TryRefreshTocLayersAsync(mod);
            if (Vm is not null) Vm.StatusMessage = $"{count} limite(s) {level} importée(s) dans PostGIS{tocNote}";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, $"Import limites {level}"); }
    }

    // ---- Dépendances (édition complète) ----

    private async void OnDrawAllNetworkClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            var (b, n, ed) = await mod.MapService.DrawFullNetworkAsync(mod.Snapshot);
            if (Vm is not null) Vm.StatusMessage = $"Table des matières mise à jour (groupe « SIG-ARIC Direct ») : {b} limites, {n} infrastructures, {ed} dépendances avec flèches.";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Chargement couches TDM"); }
    }

    private void OnDepSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (GridDeps.SelectedItem is not ServiceDependency dep) return;
        _editingDepId = dep.Id;
        CmbDepUp.SelectedItem = Vm?.Services.FirstOrDefault(s => s.Id == dep.UpstreamServiceId);
        CmbDepDown.SelectedItem = Vm?.Services.FirstOrDefault(s => s.Id == dep.DownstreamServiceId);
        SelectComboByText(CmbDepNature, dep.Nature, 0);
        TxtDepTypeCode.Text = dep.TypeCode;
        TxtDepTypeName.Text = dep.TypeNameFr;
        TxtDepIntensity.Text = dep.Intensity.ToString("0.##", CultureInfo.InvariantCulture);
        TxtDepThreshold.Text = dep.Threshold.ToString("0.##", CultureInfo.InvariantCulture);
        TxtDepLag.Text = dep.TemporalLagMin.ToString(CultureInfo.InvariantCulture);
        TxtDepAutonomy.Text = dep.AutonomyHours.ToString("0.##", CultureInfo.InvariantCulture);
        TxtDepSub.Text = dep.Substitutability.ToString("0.##", CultureInfo.InvariantCulture);
        SelectComboByText(CmbDepTransfer, dep.TransferFunction, 0);
        SelectComboByText(CmbDepConfidence, dep.Confidence, 1);
        SelectComboByText(CmbDepStatus, dep.ValidationStatus, 2);
        TxtDepRationale.Text = dep.Rationale;
        ExpDepForm.IsExpanded = true;
    }

    private void OnNewDepClick(object sender, RoutedEventArgs e)
    {
        _editingDepId = null;
        GridDeps.SelectedItem = null;
        SelectComboByText(CmbDepNature, "PHYSICAL", 0);
        TxtDepTypeCode.Text = "PHYSICAL";
        TxtDepTypeName.Text = "Flux physique";
        TxtDepIntensity.Text = "0.80";
        TxtDepThreshold.Text = "0.50";
        TxtDepLag.Text = "15";
        TxtDepAutonomy.Text = "4";
        TxtDepSub.Text = "0.25";
        SelectComboByText(CmbDepTransfer, "LINEAR", 0);
        SelectComboByText(CmbDepConfidence, "EXPERT_NORMATIVE", 1);
        SelectComboByText(CmbDepStatus, "VALIDATED", 2);
        TxtDepRationale.Text = "";
        ExpDepForm.IsExpanded = true;
        CmbDepUp.Focus();
        if (Vm is not null) Vm.StatusMessage = "Choisissez les services AMONT et AVAL puis cliquez sur « Enregistrer la dépendance ».";
    }

    private async void OnSaveDepClick(object sender, RoutedEventArgs e)
    {
        if (CmbDepUp.SelectedItem is not ServiceRecord up || CmbDepDown.SelectedItem is not ServiceRecord dn)
        {
            MessageBox.Show("Sélectionnez les services AMONT et AVAL.", "Dépendance");
            return;
        }
        if (up.Id == dn.Id) { MessageBox.Show("Amont et aval doivent être distincts.", "Dépendance"); return; }

        try
        {
            var mod = SigAricStandaloneModule.Current;
            var nature = GetComboText(CmbDepNature, "PHYSICAL");
            var dep = new ServiceDependency
            {
                Id = _editingDepId ?? "",
                UpstreamServiceId = up.Id,
                DownstreamServiceId = dn.Id,
                Nature = nature,
                TypeCode = string.IsNullOrWhiteSpace(TxtDepTypeCode.Text) ? nature : TxtDepTypeCode.Text.Trim().ToUpperInvariant(),
                TypeNameFr = string.IsNullOrWhiteSpace(TxtDepTypeName.Text) ? nature : TxtDepTypeName.Text.Trim(),
                Intensity = double.TryParse(TxtDepIntensity.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var i) ? i : 0.75,
                Threshold = double.TryParse(TxtDepThreshold.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var thr) ? thr : 0.50,
                TemporalLagMin = int.TryParse(TxtDepLag.Text.Trim(), out var lag) ? lag : 15,
                AutonomyHours = double.TryParse(TxtDepAutonomy.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var a) ? a : 4,
                Substitutability = double.TryParse(TxtDepSub.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var sub) ? sub : 0.25,
                TransferFunction = GetComboText(CmbDepTransfer, "LINEAR"),
                Confidence = GetComboText(CmbDepConfidence, "EXPERT_NORMATIVE"),
                ValidationStatus = GetComboText(CmbDepStatus, "VALIDATED"),
                Rationale = string.IsNullOrWhiteSpace(TxtDepRationale.Text) ? "Enregistrée depuis SIG-ARIC Direct." : TxtDepRationale.Text.Trim(),
            };

            if (!string.IsNullOrWhiteSpace(_editingDepId))
            {
                await mod.Repository.UpdateDependencyByIdAsync(dep);
                await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "UPDATE_DEP", "M4", "network.service_dependencies", "SUCCESS", $"MàJ {up.Code} → {dn.Code}");
                if (Vm is not null) Vm.StatusMessage = $"Dépendance {up.Code} → {dn.Code} mise à jour.";
            }
            else
            {
                await mod.Repository.UpsertDependencyAsync(dep);
                await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "CREATE_DEP", "M4", "network.service_dependencies", "SUCCESS", $"{up.Code} → {dn.Code}");
                if (Vm is not null) Vm.StatusMessage = $"Dépendance {up.Code} → {dn.Code} créée.";
            }

            _editingDepId = null;
            await mod.RefreshFromDatabaseAsync();
            var tocNote = await TryRefreshTocLayersAsync(mod);
            if (Vm is not null) Vm.StatusMessage += tocNote;
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Dépendance"); }
    }

    private async void OnValidateDepClick(object sender, RoutedEventArgs e)
    {
        if (GridDeps.SelectedItem is not ServiceDependency sel) return;
        try
        {
            await SigAricStandaloneModule.Current.Repository.UpdateDependencyValidationAsync(sel.Id, "VALIDATED");
            await SigAricStandaloneModule.Current.RefreshFromDatabaseAsync();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Validation"); }
    }

    private async void OnDeleteDepClick(object sender, RoutedEventArgs e)
    {
        if (GridDeps.SelectedItem is not ServiceDependency sel) return;
        if (MessageBox.Show($"Supprimer la dépendance {sel.FlowLabel} ?", "Confirmation", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.Repository.DeleteDependencyAsync(sel.Id);
            if (_editingDepId == sel.Id) _editingDepId = null;
            await mod.RefreshFromDatabaseAsync();
            await TryRefreshTocLayersAsync(mod);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Suppression"); }
    }

    private async void OnTraceUpClick(object sender, RoutedEventArgs e) => await RunTraceAsync(TraceDirection.Upstream);
    private async void OnTraceDownClick(object sender, RoutedEventArgs e) => await RunTraceAsync(TraceDirection.Downstream);

    private async Task RunTraceAsync(TraceDirection dir)
    {
        var mod = SigAricStandaloneModule.Current;
        var target = CmbSimTarget.SelectedItem as ServiceRecord ?? mod.Snapshot.Services.FirstOrDefault();
        if (target is null) return;
        var tr = SimulationEngine.Trace(dir, target.Id, mod.Snapshot.Services, mod.Snapshot.Dependencies);
        await mod.MapService.DrawTraceAsync(mod.Snapshot, tr);
        if (Vm is not null) Vm.StatusMessage = $"Traçage {(dir == TraceDirection.Upstream ? "amont" : "aval")} : {tr.Nodes.Count} nœuds, {tr.Edges.Count} liens.";
    }

    // ---- Simulation, Radar, Comparaison renforcée & Chronologie ----

    private async void OnRunSimulationClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        var target = CmbSimTarget.SelectedItem as ServiceRecord ?? mod.Snapshot.Services.FirstOrDefault();
        if (target is null) { MessageBox.Show("Aucun service chargé.", "Simulation"); return; }

        try
        {
            _timelineTimer.Stop();
            var horizon = int.TryParse(TxtSimHorizon.Text.Trim(), out var h) ? h : 48;
            var duration = int.TryParse(TxtSimDuration.Text.Trim(), out var d) ? d : 480;
            var deg = double.TryParse(TxtSimDeg.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var dg) ? dg : 0.90;

            var baseReq = new SimulationRequest
            {
                ScenarioName = $"Panne {target.InfrastructureCode}",
                HorizonHours = horizon,
                TimeStepMin = 30,
                EnableBackups = ChkBackups.IsChecked == true,
                EnableSubstitutions = ChkSubs.IsChecked == true,
                Events =
                [
                    new SimulationEventInput
                    {
                        TargetServiceId = target.Id,
                        StartOffsetMin = 0,
                        DurationMin = duration,
                        RestorationDelayMin = 240,
                        DegradationRatio = deg,
                    }
                ],
            };
            var run = SimulationEngine.RunDeterministic(baseReq, mod.Snapshot.Services, mod.Snapshot.Dependencies, mod.Snapshot.Alternatives);

            SimulationRunOutput? reinforced = null;
            if (ChkCompareReinforced.IsChecked == true)
            {
                var reinfReq = new SimulationRequest
                {
                    ScenarioName = $"Renforcé — Panne {target.InfrastructureCode}",
                    HorizonHours = horizon,
                    TimeStepMin = 30,
                    EnableBackups = true,
                    EnableSubstitutions = true,
                    ReinforcedBackupMultiplier = 2.0,
                    ReinforcedSubstitutionBoost = 0.20,
                    Events = baseReq.Events,
                };
                reinforced = SimulationEngine.RunDeterministic(reinfReq, mod.Snapshot.Services, mod.Snapshot.Dependencies, mod.Snapshot.Alternatives);
            }

            mod.NotifySimulationUpdated(run, reinforced);
            await mod.MapService.DrawSimulationCascadeAsync(mod.Snapshot, run);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "SIMULATION_RUN", "M7", "simulation", "SUCCESS",
                $"{baseReq.ScenarioName} · indice {Math.Round(run.CompositeScore * 100)}/100 · {run.Summary.ServicesCriticalBreach} alerte(s).");
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Simulation"); }
    }

    private void OnPlayTimelineClick(object sender, RoutedEventArgs e)
    {
        if (Vm is null || SigAricStandaloneModule.Current.LastSimulation is null)
        {
            MessageBox.Show("Lancez d’abord une simulation dans l’onglet Simulation.", "Chronologie");
            return;
        }
        if (Vm.CascadeCurrentStep >= Vm.CascadeMaxStep)
            Vm.CascadeCurrentStep = 0;
        _timelineTimer.Start();
        Vm.StatusMessage = StandaloneLocalization.IsArabic
            ? "جاري تشغيل التسلسل الزمني على الخريطة…"
            : "Lecture automatique de la cascade sur la carte ArcGIS Pro…";
    }

    private void OnStopTimelineClick(object sender, RoutedEventArgs e)
    {
        _timelineTimer.Stop();
        if (Vm is not null)
        {
            Vm.StatusMessage = StandaloneLocalization.IsArabic
                ? "تم إيقاف عرض التسلسل الزمني."
                : "Animation de la chronologie arrêtée.";
        }
    }

    private void OnOpenChartsClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        var win = new ChartsWindow(mod.LastSimulation, mod.LastMetrics, mod.LastReinforcedSimulation);
        win.Show();
    }

    // ---- Administration & Gouvernance ----

    private async void OnSaveUserClick(object sender, RoutedEventArgs e)
    {
        var mod = SigAricStandaloneModule.Current;
        try
        {
            var role = GetComboText(CmbUsrRole, "ANALYST_SIG");
            await mod.Repository.UpsertUserAsync(
                TxtUsrName.Text.Trim(), TxtUsrDisplay.Text.Trim(), PwdUsrPassword.Password,
                role, string.IsNullOrWhiteSpace(TxtUsrWilaya.Text) ? null : TxtUsrWilaya.Text.Trim(), true);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "UPSERT_USER", "M1", "governance.users", "SUCCESS", $"Compte {TxtUsrName.Text.Trim()} ({role})");
            PwdUsrPassword.Password = "";
            await mod.RefreshFromDatabaseAsync();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Utilisateur"); }
    }

    private async void OnDeleteUserClick(object sender, RoutedEventArgs e)
    {
        if (GridUsers.SelectedItem is not ManagedUserRecord sel) return;
        if (MessageBox.Show($"Supprimer l’utilisateur {sel.Username} ?", "Confirmation", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        try
        {
            await SigAricStandaloneModule.Current.Repository.DeleteUserAsync(sel.Username);
            await SigAricStandaloneModule.Current.RefreshFromDatabaseAsync();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Utilisateur"); }
    }

    private async void OnResetDbClick(object sender, RoutedEventArgs e)
    {
        if (TxtResetConfirm.Text.Trim() != "RESET")
        {
            MessageBox.Show("Tapez exactement RESET pour confirmer la réinitialisation sélective.", "Approbation requise");
            return;
        }
        var scopes = new List<string>();
        if (ChkResetScenarios.IsChecked == true) scopes.Add("scenarios");
        if (ChkResetDeps.IsChecked == true) scopes.Add("dependencies");
        if (ChkResetInfras.IsChecked == true) scopes.Add("infrastructures");
        if (ChkResetBoundaries.IsChecked == true) scopes.Add("boundaries");
        if (ChkResetCommunes.IsChecked == true) scopes.Add("communes");
        if (ChkResetWilayas.IsChecked == true) scopes.Add("wilayas");
        if (ChkResetAudit.IsChecked == true) scopes.Add("auditLogs");
        if (scopes.Count == 0) { MessageBox.Show("Cochez au moins un périmètre.", "Réinitialisation"); return; }

        try
        {
            var mod = SigAricStandaloneModule.Current;
            var res = await mod.Repository.ResetDatabaseScopesAsync(scopes);
            await mod.Repository.AppendAuditLogAsync(mod.CurrentRole, "DB_RESET", "M1", "system", "SUCCESS",
                $"Réinitialisation sélective : {string.Join(", ", res.Select(kv => $"{kv.Key}={kv.Value}"))}");
            TxtResetConfirm.Text = "";
            await mod.RefreshFromDatabaseAsync();
            if (Vm is not null) Vm.StatusMessage = "Réinitialisation effectuée avec succès.";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Réinitialisation"); }
    }

    // ---- Rapports & Exports ----

    private async void OnExportHtmlClick(object sender, RoutedEventArgs e) { if (Vm is not null) await Vm.ExportHtmlReportAsync(); }
    private async void OnExportMdClick(object sender, RoutedEventArgs e) { if (Vm is not null) await Vm.ExportMarkdownReportAsync(); }
    private async void OnExportGeoJsonClick(object sender, RoutedEventArgs e) { if (Vm is not null) await Vm.ExportGeoJsonAsync(); }
    private async void OnExportInfrasJsonClick(object sender, RoutedEventArgs e) { if (Vm is not null) await Vm.ExportInfrastructuresJsonAsync(); }
    private async void OnExportDepsJsonClick(object sender, RoutedEventArgs e) { if (Vm is not null) await Vm.ExportDependenciesJsonAsync(); }

    // ---- Décision avancée (modules ResilienceIC) ----

    private async void OnSymSectorClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.MapService.ApplySectorSymbologyAsync(mod.Snapshot);
            if (Vm is not null)
                Vm.StatusMessage = StandaloneLocalization.IsArabic ? "تم تطبيق ترميز القطاعات." : "Symbologie par secteur appliquée.";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Symbologie"); }
    }

    private async void OnSymPriorityClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            var list = ResilienceDecisionEngine.ComputeProtectionPriorities(mod.Snapshot, true, GetComboTag(CmbPrioSort, "RISK"));
            if (Vm is not null)
            {
                Vm.Priorities.Clear();
                foreach (var it in list) Vm.Priorities.Add(it);
            }
            await mod.MapService.ApplyPrioritySymbologyAsync(list);
            if (Vm is not null)
                Vm.StatusMessage = StandaloneLocalization.IsArabic ? "تم تطبيق ترميز أولوية الحماية (1 أحمر → 4 أخضر)." : "Symbologie Priorité de protection appliquée (1 Rouge → 4 Vert).";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Symbologie"); }
    }

    private async void OnSymResilienceClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var mod = SigAricStandaloneModule.Current;
            await mod.MapService.ApplyResilienceSymbologyAsync(mod.Snapshot, mod.LastSimulation);
            if (Vm is not null)
                Vm.StatusMessage = StandaloneLocalization.IsArabic ? "تم تطبيق ترميز مستوى الصمود." : "Symbologie du niveau de résilience (الصمود) appliquée.";
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Symbologie"); }
    }

    private void OnRunPrioritiesClick(object sender, RoutedEventArgs e)
    {
        if (Vm is null) return;
        var mod = SigAricStandaloneModule.Current;
        var list = ResilienceDecisionEngine.ComputeProtectionPriorities(mod.Snapshot, true, GetComboTag(CmbPrioSort, "RISK"));
        Vm.Priorities.Clear();
        foreach (var it in list) Vm.Priorities.Add(it);
        var spofs = list.Count(i => i.IsSpof);
        Vm.StatusMessage = StandaloneLocalization.IsArabic
            ? $"الأولويات: {list.Count} منشأة · {spofs} نقطة فشل وحيدة (SPOF)."
            : $"Priorités calculées : {list.Count} actif(s) · {spofs} SPOF détecté(s).";
    }

    private void OnRunSensitivityClick(object sender, RoutedEventArgs e)
    {
        if (Vm is null) return;
        var mod = SigAricStandaloneModule.Current;
        var iter = int.TryParse(TxtSensIter.Text.Trim(), out var n) ? n : 300;
        var ampPct = double.TryParse(TxtSensAmp.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var a) ? a : 20.0;
        var res = ResilienceDecisionEngine.RunWeightSensitivity(mod.Snapshot, iter, ampPct / 100.0, 10);
        Vm.SensitivityItems.Clear();
        foreach (var it in res.Items) Vm.SensitivityItems.Add(it);
        Vm.SensitivitySummaryText = StandaloneLocalization.IsArabic
            ? $"سبيرمان ρ المتوسط: {res.SpearmanMean:F3} · الأدنى: {res.SpearmanMin:F3} ({res.Iterations} تكرار، ±{Math.Round(res.Amplitude * 100)}%)"
            : $"Spearman ρ moyen : {res.SpearmanMean:F3} · min : {res.SpearmanMin:F3} ({res.Iterations} itér., ±{Math.Round(res.Amplitude * 100)} %)";
    }

    private void OnRunClustersClick(object sender, RoutedEventArgs e)
    {
        if (Vm is null) return;
        var mod = SigAricStandaloneModule.Current;
        var minRisk = double.TryParse(TxtClusterRisk.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var r) ? r : 0.45;
        var radius = double.TryParse(TxtClusterRadius.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var m) ? m : 500;
        var list = ResilienceDecisionEngine.ComputeHazardDependencyClusters(mod.Snapshot, minRisk, radius, true);
        Vm.HazardClusters.Clear();
        foreach (var it in list) Vm.HazardClusters.Add(it);
        var multi = list.Count(x => x.IsMultiSectorNode);
        Vm.StatusMessage = StandaloneLocalization.IsArabic
            ? $"تم رصد {list.Count} منشأة معرّضة منها {multi} عقدة متعددة القطاعات."
            : $"{list.Count} actif(s) exposé(s) analysé(s) · {multi} nœud(s) multi-secteurs détecté(s).";
    }

    private async void OnRunRescueClick(object sender, RoutedEventArgs e)
    {
        if (Vm is null) return;
        var mod = SigAricStandaloneModule.Current;
        var thresh = double.TryParse(TxtRescueThresh.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var t) ? t : 15;
        var speed = double.TryParse(TxtRescueSpeed.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var s) ? s : 40;
        var res = ResilienceDecisionEngine.ComputeRescueReadiness(mod.Snapshot, thresh, speed);
        Vm.CommuneReadiness.Clear();
        foreach (var c in res.ByCommune) Vm.CommuneReadiness.Add(c);

        if (res.ProposedLon.HasValue && res.ProposedLat.HasValue)
        {
            Vm.ReadinessSummaryText = StandaloneLocalization.IsArabic
                ? $"التغطية الحالية: {res.GlobalCoveragePct:F1}% ({res.CoveredAssets}/{res.TotalAssets}) · الموقع المقترح: ({res.ProposedLat:F4}, {res.ProposedLon:F4}) يضيف +{res.ProposedNewCoveredCount} منشأة ← {res.ProjectedCoveragePct:F1}%"
                : $"Couverture : {res.GlobalCoveragePct:F1} % ({res.CoveredAssets}/{res.TotalAssets}) · Site optimal : ({res.ProposedLat:F4}, {res.ProposedLon:F4}) +{res.ProposedNewCoveredCount} actif(s) → {res.ProjectedCoveragePct:F1} %";
            try { await mod.MapService.PlotProposedRescueSiteAsync(res.ProposedLon.Value, res.ProposedLat.Value, res.ProposedNewCoveredCount); } catch { }
        }
        else
        {
            Vm.ReadinessSummaryText = StandaloneLocalization.IsArabic
                ? $"التغطية الحالية: {res.GlobalCoveragePct:F1}% ({res.CoveredAssets}/{res.TotalAssets}) — جميع المنشآت مغطاة."
                : $"Couverture : {res.GlobalCoveragePct:F1} % ({res.CoveredAssets}/{res.TotalAssets}) — tous les actifs sont couverts.";
        }
    }

    private void OnAuditLinksClick(object sender, RoutedEventArgs e)
    {
        if (Vm is null) return;
        var rep = ResilienceDecisionEngine.AuditLinks(SigAricStandaloneModule.Current.Snapshot);
        var cycText = rep.CyclesSummary.Count > 0 ? string.Join(", ", rep.CyclesSummary) : (StandaloneLocalization.IsArabic ? "لا توجد" : "Aucun");
        Vm.LinkAuditSummaryText = StandaloneLocalization.IsArabic
            ? $"الروابط: {rep.TotalLinks} · حلقات ذاتية: {rep.SelfLoops} · مكرّرة: {rep.DuplicatePairs} · بديل غير معرّف: {rep.UnknownSubstitutability}\nالدورات (Tarjan): {cycText}"
            : $"Liens : {rep.TotalLinks} · Boucles : {rep.SelfLoops} · Doublons : {rep.DuplicatePairs} · Subst. inconnue : {rep.UnknownSubstitutability}\nCycles (Tarjan) : {cycText}";
    }
}
