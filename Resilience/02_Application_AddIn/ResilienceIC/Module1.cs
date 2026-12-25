using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using ArcGIS.Desktop.Catalog;
using ArcGIS.Desktop.Core;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;

namespace ResilienceIC
{
    /// <summary>
    /// Module du complément : garde le chemin de la géodatabase de travail
    /// et l'enregistre dans le projet (.aprx) pour la prochaine ouverture.
    /// Si aucun chemin valide n'est enregistré, la gdb est trouvée automatiquement
    /// (voir <see cref="DetecterGdb"/>) : aucun chemin n'est écrit en dur.
    /// </summary>
    internal class Module1 : ArcGIS.Desktop.Framework.Contracts.Module
    {
        private static Module1 _this;
        private const string CleGdb = "ResilienceIC_Gdb";
        public const string NomGdb = "Resilience_IC_UTM.gdb";

        public static Module1 Current =>
            _this ??= (Module1)FrameworkApplication.FindModule("ResilienceIC_Module");

        private static string _gdb;

        /// <summary>
        /// Géodatabase de travail. Vérifiée à chaque usage : si le chemin enregistré
        /// n'existe plus (projet déplacé, autre poste), elle est recherchée à nouveau.
        /// </summary>
        public static string CurrentGdb
        {
            get
            {
                if (string.IsNullOrEmpty(_gdb) || !Directory.Exists(_gdb))
                {
                    var trouve = DetecterGdb();
                    if (trouve != null) DefinirGdb(trouve);
                }
                return _gdb;
            }
            set => _gdb = value;
        }

        public static void DefinirGdb(string chemin)
        {
            _gdb = chemin;
            Project.Current?.SetDirty(true);   // pour que le chemin soit enregistré dans le projet
        }

        /// <summary>Dossier du projet ArcGIS Pro, son parent, puis dossier du complément.</summary>
        private static IEnumerable<string> DossiersRecherche()
        {
            var projet = Project.Current?.HomeFolderPath;
            if (!string.IsNullOrEmpty(projet))
            {
                yield return projet;
                var parent = Directory.GetParent(projet)?.FullName;
                if (parent != null) yield return parent;
            }
            var dll = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            if (!string.IsNullOrEmpty(dll)) yield return dll;
        }

        /// <summary>
        /// Cherche Resilience_IC_UTM.gdb (sinon une autre *_UTM.gdb) :
        /// 1. parmi les géodatabases du projet (Catalogue > Databases, gdb par défaut) ;
        /// 2. dans le dossier du projet, son parent et le dossier du complément (3 niveaux).
        /// </summary>
        public static string DetecterGdb()
        {
            try
            {
                var candidats = new List<string>();
                var projet = Project.Current;
                if (projet != null)
                {
                    candidats.AddRange(projet.GetItems<GDBProjectItem>().Select(i => i.Path));
                    if (!string.IsNullOrEmpty(projet.DefaultGeodatabasePath))
                        candidats.Add(projet.DefaultGeodatabasePath);
                }
                foreach (var dossier in DossiersRecherche().Distinct(StringComparer.OrdinalIgnoreCase))
                    candidats.AddRange(ChercherGdb(dossier, 3));

                candidats = candidats.Where(c => !string.IsNullOrEmpty(c) && Directory.Exists(c))
                                     .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                return candidats.FirstOrDefault(c => Path.GetFileName(c).Equals(NomGdb, StringComparison.OrdinalIgnoreCase))
                    ?? candidats.FirstOrDefault(c => c.EndsWith("_UTM.gdb", StringComparison.OrdinalIgnoreCase));
            }
            catch { return null; }
        }

        /// <summary>Dossiers *.gdb sous <paramref name="dossier"/>, sans entrer dans les gdb.</summary>
        public static IEnumerable<string> ChercherGdb(string dossier, int profondeur)
        {
            string[] sousDossiers;
            try { sousDossiers = Directory.GetDirectories(dossier); }
            catch { yield break; }   // dossier protégé ou absent
            foreach (var d in sousDossiers)
            {
                if (d.EndsWith(".gdb", StringComparison.OrdinalIgnoreCase)) { yield return d; continue; }
                if (profondeur > 1)
                    foreach (var g in ChercherGdb(d, profondeur - 1)) yield return g;
            }
        }

        protected override Task OnReadSettingsAsync(ModuleSettingsReader settings)
        {
            _gdb = settings?.Get(CleGdb) as string;
            return Task.CompletedTask;
        }

        protected override Task OnWriteSettingsAsync(ModuleSettingsWriter settings)
        {
            if (!string.IsNullOrEmpty(_gdb))
                settings.Add(CleGdb, _gdb);
            return Task.CompletedTask;
        }

        protected override bool CanUnload() => true;
    }
}
