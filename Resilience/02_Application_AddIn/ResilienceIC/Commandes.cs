using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using ArcGIS.Core.CIM;
using ArcGIS.Core.Data;
using ArcGIS.Desktop.Catalog;
using ArcGIS.Desktop.Core;
using ArcGIS.Desktop.Core.Geoprocessing;
using ArcGIS.Desktop.Framework.Contracts;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using MessageBox = ArcGIS.Desktop.Framework.Dialogs.MessageBox;

namespace ResilienceIC
{
    // =====================================================================
    // Outils communs
    // =====================================================================
    internal static class Outils
    {
        public const string Titre = "نظام معلومات جغرافي لتقييم صمود البنية التحتية الحيوية والاستراتيجية";
        public const string UrlMethodologie = "https://claude.ai/artifact/ScKFyGYZcF5yTgtkTf27uP";

        /// <summary>Couches d'actifs, dans l'ordre d'ajout à la carte (le dernier est au-dessus).</summary>
        public static readonly string[] Couches =
        {
            @"DS_Limites\FC_Commune",
            @"DS_Alea_Risques\FC_Zones_Alea",
            @"DS_Reseaux\FC_Axes_Routiers", @"DS_Reseaux\FC_Conduites_Eau",
            @"DS_Reseaux\FC_Lignes_Electriques", @"DS_Reseaux\FC_Fibre_Optique",
            @"DS_Actifs\FC_Sites_Strategiques", @"DS_Actifs\FC_Transport", @"DS_Actifs\FC_Sante",
            @"DS_Actifs\FC_Telecom", @"DS_Actifs\FC_Eau", @"DS_Actifs\FC_Energie",
            @"DS_Intervention\FC_Moyens_Secours",
        };

        private static string _toolbox;

        /// <summary>
        /// Chemin de ResilienceIC.pyt, trouvé automatiquement (aucun chemin en dur) :
        /// 1. à côté du complément (dossier Toolbox inclus comme « Content ») ;
        /// 2. dans le dossier du projet ArcGIS Pro, son parent, ou le dossier de la gdb (3 niveaux).
        /// </summary>
        public static string CheminToolbox()
        {
            if (_toolbox != null && File.Exists(_toolbox)) return _toolbox;
            var dll = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location) ?? "";
            var direct = Path.Combine(dll, "Toolbox", "ResilienceIC.pyt");
            if (File.Exists(direct)) return _toolbox = direct;

            var dossiers = new List<string>();
            var projet = Project.Current?.HomeFolderPath;
            if (!string.IsNullOrEmpty(projet))
            {
                dossiers.Add(projet);
                var parent = Directory.GetParent(projet)?.FullName;
                if (parent != null) dossiers.Add(parent);
            }
            var gdb = Module1.CurrentGdb;
            var dossierGdb = string.IsNullOrEmpty(gdb) ? null : Directory.GetParent(gdb)?.Parent?.FullName;
            if (dossierGdb != null) dossiers.Add(dossierGdb);   // ex. paquet livré : 01_Geodatabase\..\

            foreach (var d in dossiers.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                var trouve = ChercherFichier(d, "ResilienceIC.pyt", 3);
                if (trouve != null) return _toolbox = trouve;
            }
            MessageBox.Show("لم أجد صندوق الأدوات ResilienceIC.pyt بجانب الإضافة ولا في مجلد المشروع:\n"
                            + string.Join("\n", new[] { dll }.Concat(dossiers))
                            + "\n\nضع المجلد Toolbox في مجلد مشروع ArcGIS Pro.", Titre);
            return null;
        }

        private static string ChercherFichier(string dossier, string nom, int profondeur)
        {
            try
            {
                var f = Path.Combine(dossier, nom);
                if (File.Exists(f)) return f;
                if (profondeur <= 1) return null;
                foreach (var d in Directory.GetDirectories(dossier))
                {
                    if (d.EndsWith(".gdb", StringComparison.OrdinalIgnoreCase)) continue;
                    var r = ChercherFichier(d, nom, profondeur - 1);
                    if (r != null) return r;
                }
            }
            catch { /* dossier protégé */ }
            return null;
        }

        /// <summary>Ouvre la fenêtre d'un outil de ResilienceIC.pyt, paramètres pré-remplis.</summary>
        public static void OuvrirOutil(string outil, params object[] valeurs)
        {
            var tbx = CheminToolbox();
            if (tbx == null) return;
            Geoprocessing.OpenToolDialog(Path.Combine(tbx, outil), Geoprocessing.MakeValueArray(valeurs));
        }

        public static bool GdbChoisie(bool avertir = true)
        {
            var ok = !string.IsNullOrEmpty(Module1.CurrentGdb) && Directory.Exists(Module1.CurrentGdb);
            if (!ok && avertir)
                MessageBox.Show("لم أجد Resilience_IC_UTM.gdb في المشروع ولا في مجلده.\n"
                                + "ضعها في مجلد المشروع، أو اخترها بالزر «اختيار القاعدة».", Titre);
            return ok;
        }

        /// <summary>ID_Actif des entités sélectionnées sur la carte active, séparés par « ; » (null si aucune).</summary>
        public static async Task<string> IdsSelectionnes()
        {
            var ids = await QueuedTask.Run(() =>
            {
                var liste = new List<string>();
                var carte = MapView.Active?.Map;
                if (carte == null) return liste;
                foreach (var kv in carte.GetSelection().ToDictionary())
                {
                    if (kv.Key is not FeatureLayer couche) continue;
                    var aId = couche.GetFieldDescriptions()
                        .Any(f => f.Name.Equals("ID_Actif", StringComparison.OrdinalIgnoreCase));
                    if (!aId) continue;
                    var filtre = new QueryFilter { ObjectIDs = kv.Value };
                    using var curseur = couche.GetFeatureClass().Search(filtre, false);
                    while (curseur.MoveNext())
                    {
                        using var ligne = curseur.Current;
                        var v = ligne["ID_Actif"]?.ToString();
                        if (!string.IsNullOrWhiteSpace(v)) liste.Add(v);
                    }
                }
                return liste.Distinct().ToList();
            });
            return ids.Count > 0 ? string.Join(";", ids) : null;
        }

        public static void Erreur(Exception ex) =>
            MessageBox.Show("حدث خطأ:\n" + ex.Message, Titre);
    }

    // =====================================================================
    // Groupe « البيانات »
    // =====================================================================
    internal class ChoisirGdbButton : Button
    {
        protected override void OnClick()
        {
            try
            {
                var dlg = new OpenItemDialog
                {
                    Title = "اختر قاعدة البيانات (Resilience_IC_UTM.gdb)",
                    MultiSelect = false,
                    BrowseFilter = BrowseProjectFilter.GetFilter("esri_browseDialogFilters_geodatabases"),
                };
                if (dlg.ShowDialog() != true || !dlg.Items.Any()) return;
                Module1.DefinirGdb(dlg.Items.First().Path);
                MessageBox.Show("القاعدة المختارة:\n" + Module1.CurrentGdb, Outils.Titre);
            }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    internal class PreparerButton : Button
    {
        protected override void OnClick()
        {
            var source = Module1.CurrentGdb;
            if (string.IsNullOrEmpty(source) || source.EndsWith("_UTM.gdb", StringComparison.OrdinalIgnoreCase))
            {
                Outils.OuvrirOutil("PreparerGdb");                 // l'utilisateur choisit la source
                return;
            }
            var sortie = source.Substring(0, source.Length - 4) + "_UTM.gdb";
            Outils.OuvrirOutil("PreparerGdb", source, sortie, 32631, true);
        }
    }

    internal class ControleButton : Button
    {
        protected override void OnClick() => Outils.OuvrirOutil("ControleQualite", Module1.CurrentGdb);
    }

    internal class AjouterCouchesButton : Button
    {
        protected override async void OnClick()
        {
            if (!Outils.GdbChoisie()) return;
            var carte = MapView.Active?.Map;
            if (carte == null) { MessageBox.Show("افتح خريطة أولاً.", Outils.Titre); return; }
            try
            {
                var absentes = await QueuedTask.Run(() =>
                {
                    var manquantes = new List<string>();
                    foreach (var rel in Outils.Couches)
                    {
                        try { LayerFactory.Instance.CreateLayer(new Uri(Path.Combine(Module1.CurrentGdb, rel)), carte); }
                        catch { manquantes.Add(rel); }
                    }
                    return manquantes;
                });
                if (absentes.Count > 0)
                    MessageBox.Show("طبقات غير موجودة:\n" + string.Join("\n", absentes), Outils.Titre);
            }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    // =====================================================================
    // Groupe « الحساب »
    // =====================================================================
    internal class CalculerButton : Button
    {
        protected override void OnClick() => Outils.OuvrirOutil("CalculerIndicateurs", Module1.CurrentGdb);
    }

    // =====================================================================
    // Groupe « التحليل »
    // =====================================================================
    internal class ScenarioButton : Button
    {
        /// <summary>Pré-remplit le scénario avec les ID_Actif des entités sélectionnées sur la carte.</summary>
        protected override async void OnClick()
        {
            try
            {
                var ids = await Outils.IdsSelectionnes();
                Outils.OuvrirOutil("ScenarioCascade", Module1.CurrentGdb,
                                   "Scenario_" + DateTime.Now.ToString("yyyyMMdd_HHmm"), ids);
            }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    internal class ScenarioAleaButton : Button
    {
        /// <summary>
        /// Ouvre « سيناريو خطر محدد » : la zone se dessine dans la fenêtre de l'outil,
        /// ou se choisit dans une couche (FC_Zones_Alea, tracé de vent de sable...).
        /// </summary>
        protected override void OnClick()
        {
            if (!Outils.GdbChoisie()) return;
            Outils.OuvrirOutil("ScenarioAlea", Module1.CurrentGdb,
                               "Alea_" + DateTime.Now.ToString("yyyyMMdd_HHmm"));
        }
    }

    internal class SensibiliteButton : Button
    {
        protected override void OnClick()
        {
            if (!Outils.GdbChoisie()) return;
            Outils.OuvrirOutil("SensibilitePoids", Module1.CurrentGdb);
        }
    }

    internal class HotSpotButton : Button
    {
        protected override void OnClick() =>
            Geoprocessing.OpenToolDialog("stats.HotSpots", Geoprocessing.MakeValueArray(null, "Score_Resilience"));
    }

    // =====================================================================
    // Groupe « القرار » : outils d'aide à la décision
    // =====================================================================
    internal class ChronoButton : Button
    {
        protected override async void OnClick()
        {
            try
            {
                var ids = await Outils.IdsSelectionnes();
                Outils.OuvrirOutil("ChronologiePanne", Module1.CurrentGdb,
                                   "Chrono_" + DateTime.Now.ToString("yyyyMMdd_HHmm"), ids);
            }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    internal class PrioritesButton : Button
    {
        protected override void OnClick() => Outils.OuvrirOutil("PrioritesProtection", Module1.CurrentGdb);
    }

    internal class AleaDepButton : Button
    {
        protected override void OnClick() => Outils.OuvrirOutil("AleaDependance", Module1.CurrentGdb);
    }

    internal class JahiziyaButton : Button
    {
        protected override void OnClick() => Outils.OuvrirOutil("JahiziyaTadakhol", Module1.CurrentGdb);
    }

    // =====================================================================
    // Groupe « العرض » : symbologie par valeurs uniques
    // =====================================================================
    internal static class Symbologie
    {
        private static CIMSymbolReference Symbole(FeatureLayer couche, CIMColor couleur) =>
            couche.ShapeType switch
            {
                esriGeometryType.esriGeometryPoint or esriGeometryType.esriGeometryMultipoint =>
                    SymbolFactory.Instance.ConstructPointSymbol(couleur, 9, SimpleMarkerStyle.Circle).MakeSymbolReference(),
                esriGeometryType.esriGeometryPolyline =>
                    SymbolFactory.Instance.ConstructLineSymbol(couleur, 2.5, SimpleLineStyle.Solid).MakeSymbolReference(),
                _ => SymbolFactory.Instance.ConstructPolygonSymbol(couleur, SimpleFillStyle.Solid,
                        SymbolFactory.Instance.ConstructStroke(ColorFactory.Instance.BlackRGB, 0.5, SimpleLineStyle.Solid))
                        .MakeSymbolReference(),
            };

        /// <summary>Applique les classes (code, libellé, couleur) à toutes les couches qui ont le champ.</summary>
        public static async Task Appliquer(string champ, string titre, (string code, string libelle, CIMColor couleur)[] classes)
        {
            var carte = MapView.Active?.Map;
            if (carte == null) { MessageBox.Show("افتح خريطة أولاً.", Outils.Titre); return; }
            var n = await QueuedTask.Run(() =>
            {
                var compte = 0;
                foreach (var couche in carte.GetLayersAsFlattenedList().OfType<FeatureLayer>())
                {
                    if (!couche.GetFieldDescriptions().Any(f => f.Name.Equals(champ, StringComparison.OrdinalIgnoreCase)))
                        continue;
                    var valeurs = classes.Select(c => new CIMUniqueValueClass
                    {
                        Label = c.libelle,
                        Values = new[] { new CIMUniqueValue { FieldValues = new[] { c.code } } },
                        Symbol = Symbole(couche, c.couleur),
                        Visible = true,
                    }).ToArray();
                    couche.SetRenderer(new CIMUniqueValueRenderer
                    {
                        Fields = new[] { champ },
                        Groups = new[] { new CIMUniqueValueGroup { Heading = titre, Classes = valeurs } },
                        UseDefaultSymbol = true,
                        DefaultLabel = "غير محسوب",
                        DefaultSymbol = Symbole(couche, ColorFactory.Instance.GreyRGB),
                    });
                    compte++;
                }
                return compte;
            });
            if (n == 0)
                MessageBox.Show($"لا توجد في الخريطة طبقة تحتوي الحقل {champ}.", Outils.Titre);
        }

        public static CIMColor Rvb(int r, int g, int b) => ColorFactory.Instance.CreateRGBColor(r, g, b);
    }

    internal class SymPrioriteButton : Button
    {
        protected override async void OnClick()
        {
            try
            {
                await Symbologie.Appliquer("Priorite", "الأولوية", new[]
                {
                    ("1", "1 أولوية قصوى", Symbologie.Rvb(215, 25, 28)),
                    ("2", "2 مراقبة وصيانة", Symbologie.Rvb(253, 174, 97)),
                    ("3", "3 تحسين لاحق", Symbologie.Rvb(255, 255, 140)),
                    ("4", "4 لا تدخل عاجل", Symbologie.Rvb(26, 150, 65)),
                });
            }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    internal class SymResilienceButton : Button
    {
        protected override async void OnClick()
        {
            try
            {
                await Symbologie.Appliquer("Niveau_Resilience", "مستوى الصمود", new[]
                {
                    ("1", "ضعيف (أقل من 40)", Symbologie.Rvb(215, 25, 28)),
                    ("2", "متوسط (40 إلى 70)", Symbologie.Rvb(255, 255, 140)),
                    ("3", "مرتفع (70 فأكثر)", Symbologie.Rvb(26, 150, 65)),
                });
            }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    // =====================================================================
    // Groupe « مساعدة »
    // =====================================================================
    internal class MethodologieButton : Button
    {
        protected override void OnClick()
        {
            try { Process.Start(new ProcessStartInfo(Outils.UrlMethodologie) { UseShellExecute = true }); }
            catch (Exception ex) { Outils.Erreur(ex); }
        }
    }

    /// <summary>Bouton qui ouvre l'outil 9 : dessiner et contrôler tous les liens à partir d'une table.</summary>
    internal class TracerLiensButton : Button
    {
        protected override void OnClick() => Outils.OuvrirOutil("TracerLiens", Module1.CurrentGdb);
    }
}
