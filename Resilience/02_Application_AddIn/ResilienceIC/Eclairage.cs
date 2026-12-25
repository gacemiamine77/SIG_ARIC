using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ArcGIS.Core.CIM;
using ArcGIS.Core.Data;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using MessageBox = ArcGIS.Desktop.Framework.Dialogs.MessageBox;

namespace ResilienceIC
{
    /// <summary>
    /// « وضع الاستكشاف » : un clic sur un actif parcourt FC_Liens_Dependance
    /// (source → dépendant, tous niveaux), puis anime sur la carte :
    ///  1) une vague qui s'étend niveau par niveau (direction de la dépendance) ;
    ///  2) un clignotement des ACTIFS dépendants touchés par un lien sans substitut
    ///     ou inconnu, jusqu'à un clic dans le vide ou « مسح الإبراز » (5 minutes au plus).
    /// Les liens restent fixes : rouge = sans substitut, orange = inconnu, vert pointillé = substitut.
    /// Rien n'est écrit dans la base : ce sont des graphiques temporaires (overlays).
    /// </summary>
    internal static class Eclairage
    {
        private const string NomLiens = "FC_Liens_Dependance";
        private const int DureeMaxMinutes = 5;

        private sealed class Actif { public string Id; public string Nom; public MapPoint Centre; public double Pop; }
        private sealed class Lien { public string Source; public string Dependant; public int Substitut; public int Niveau; }
        private sealed class Element { public Geometry Forme; public CIMSymbolReference Symbole; public int Niveau; public bool Clignote; }

        private sealed class Resultat
        {
            public string Message;
            public string Resume;
            public Envelope Cadre;
            public List<Element> Elements = new();
        }

        private sealed class Session
        {
            public readonly CancellationTokenSource Arret = new();
            public readonly List<IDisposable> Fixes = new();
            public readonly List<IDisposable> Clignotants = new();
            public readonly object Verrou = new();

            public void ViderClignotants()
            {
                lock (Verrou) { foreach (var o in Clignotants) o.Dispose(); Clignotants.Clear(); }
            }

            public void Vider()
            {
                lock (Verrou)
                {
                    foreach (var o in Fixes.Concat(Clignotants)) o.Dispose();
                    Fixes.Clear(); Clignotants.Clear();
                }
            }
        }

        private static Session _session;

        /// <summary>Arrête l'animation et efface tous les graphiques.</summary>
        public static void Effacer()
        {
            var s = _session;
            _session = null;
            if (s == null) return;
            s.Arret.Cancel();
            s.Vider();
        }

        public static async Task Lancer(MapView vue, List<string> sources)
        {
            Effacer();
            if (vue == null || sources == null || sources.Count == 0) return;

            Resultat r;
            try { r = await QueuedTask.Run(() => Analyser(vue, sources)); }
            catch (Exception ex) { Outils.Erreur(ex); return; }
            if (r.Message != null)
            {
                FrameworkApplication.AddNotification(new Notification { Title = "وضع الاستكشاف", Message = r.Message });
                return;
            }

            var session = new Session();
            _session = session;
            var jeton = session.Arret.Token;

            FrameworkApplication.AddNotification(new Notification { Title = "إبراز الاعتمادية", Message = r.Resume });

            try
            {
                await vue.ZoomToAsync(r.Cadre, TimeSpan.FromSeconds(1));

                // 1) la ou les sources, puis la vague niveau par niveau
                await QueuedTask.Run(() => Afficher(vue, session, r.Elements.Where(e => e.Niveau == 0)));
                var max = r.Elements.Max(e => e.Niveau);
                for (var n = 1; n <= max; n++)
                {
                    await Task.Delay(900, jeton);
                    var niveau = n;
                    await QueuedTask.Run(() => Afficher(vue, session, r.Elements.Where(e => e.Niveau == niveau)));
                }

                // 2) clignotement
                var clignotants = r.Elements.Where(e => e.Clignote).ToList();
                if (clignotants.Count == 0) return;
                var fin = DateTime.Now.AddMinutes(DureeMaxMinutes);
                while (DateTime.Now < fin)
                {
                    await Task.Delay(650, jeton);
                    session.ViderClignotants();
                    await Task.Delay(350, jeton);
                    await QueuedTask.Run(() => Afficher(vue, session, clignotants));
                }
            }
            catch (OperationCanceledException) { /* « مسح الإبراز » ou nouveau lancement */ }
            catch (Exception ex) { Outils.Erreur(ex); }
        }

        /// <summary>Ajoute des graphiques (à appeler sur le MCT).</summary>
        private static void Afficher(MapView vue, Session s, IEnumerable<Element> elements)
        {
            lock (s.Verrou)
            {
                if (s.Arret.IsCancellationRequested) return;
                foreach (var e in elements)
                    (e.Clignote ? s.Clignotants : s.Fixes).Add(vue.AddOverlay(e.Forme, e.Symbole));
            }
        }

        private static bool A(FeatureLayer c, string champ) =>
            c.GetFieldDescriptions().Any(f => f.Name.Equals(champ, StringComparison.OrdinalIgnoreCase));

        private static double Nombre(object v, double defaut)
        {
            if (v == null || v is DBNull) return defaut;
            try { return Convert.ToDouble(v); } catch { return defaut; }
        }

        private static string Texte(object v) => v == null || v is DBNull ? null : v.ToString().Trim();

        private static CIMColor Rgb(int r, int g, int b, int a = 100) => ColorFactory.Instance.CreateRGBColor(r, g, b, a);

        /// <summary>Lit les couches, parcourt les liens et prépare les graphiques (MCT).</summary>
        private static Resultat Analyser(MapView vue, List<string> sources)
        {
            var r = new Resultat();
            var sr = vue.Map.SpatialReference;
            var couches = vue.Map.GetLayersAsFlattenedList().OfType<FeatureLayer>().ToList();
            var coucheLiens = couches.FirstOrDefault(c =>
                c.GetFeatureClass()?.GetName()?.EndsWith(NomLiens, StringComparison.OrdinalIgnoreCase) == true);
            if (coucheLiens == null)
            {
                r.Message = "أضف طبقة FC_Liens_Dependance إلى الخريطة أولاً (زر «إضافة الطبقات»).";
                return r;
            }
            var couchesActifs = couches.Where(c => c != coucheLiens && A(c, "ID_Actif")).ToList();

            // --- actifs (centres) et sélection
            var actifs = new Dictionary<string, Actif>(StringComparer.OrdinalIgnoreCase);
            foreach (var c in couchesActifs)
            {
                var aNom = A(c, "Nom_AR");
                var aPop = A(c, "Pop_Desservie");
                using (var curseur = c.Search())
                {
                    while (curseur.MoveNext())
                    {
                        using var f = (Feature)curseur.Current;
                        var id = Texte(f["ID_Actif"]);
                        var forme = f.GetShape();
                        if (string.IsNullOrEmpty(id) || forme == null || forme.IsEmpty) continue;
                        var centre = forme as MapPoint ?? GeometryEngine.Instance.Centroid(forme);
                        centre = (MapPoint)GeometryEngine.Instance.Project(centre, sr);
                        actifs[id] = new Actif
                        {
                            Id = id,
                            Centre = centre,
                            Nom = aNom ? Texte(f["Nom_AR"]) : null,
                            Pop = aPop ? Nombre(f["Pop_Desservie"], 0) : 0,
                        };
                    }
                }
            }

            // --- graphe source → dépendants
            var aSub = A(coucheLiens, "Substitut");
            var graphe = new Dictionary<string, List<(string dep, int sub)>>(StringComparer.OrdinalIgnoreCase);
            using (var curseur = coucheLiens.GetFeatureClass().Search(null, false))
            {
                while (curseur.MoveNext())
                {
                    using var ligne = curseur.Current;
                    var s = Texte(ligne["ID_Source"]);
                    var d = Texte(ligne["ID_Dependant"]);
                    if (string.IsNullOrEmpty(s) || string.IsNullOrEmpty(d) || s.Equals(d, StringComparison.OrdinalIgnoreCase)) continue;
                    var sub = aSub ? (int)Nombre(ligne["Substitut"], 9) : 9;
                    if (!graphe.TryGetValue(s, out var liste)) graphe[s] = liste = new List<(string, int)>();
                    liste.Add((d, sub));
                }
            }

            // --- parcours en largeur : niveau 1 = dépend directement, 2 = dépend d'un dépendant…
            var niveaux = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            foreach (var s in sources) niveaux[s] = 0;
            var file = new Queue<string>(sources);
            var liens = new List<Lien>();
            while (file.Count > 0)
            {
                var u = file.Dequeue();
                if (!graphe.TryGetValue(u, out var voisins)) continue;
                foreach (var (d, sub) in voisins)
                {
                    if (!niveaux.ContainsKey(d)) { niveaux[d] = niveaux[u] + 1; file.Enqueue(d); }
                    if (niveaux[d] == niveaux[u] + 1)
                        liens.Add(new Lien { Source = u, Dependant = d, Substitut = sub, Niveau = niveaux[d] });
                }
            }
            if (liens.Count == 0)
            {
                r.Message = "لا تعتمد أي منشأة على هذه المنشأة (حسب FC_Liens_Dependance).";
                return r;
            }

            // --- symboles
            var fabrique = SymbolFactory.Instance;
            var symRouge = fabrique.ConstructLineSymbol(Rgb(230, 0, 0), 4.5, SimpleLineStyle.Solid).MakeSymbolReference();
            var symOrange = fabrique.ConstructLineSymbol(Rgb(255, 140, 0), 3.5, SimpleLineStyle.Dash).MakeSymbolReference();
            var symVert = fabrique.ConstructLineSymbol(Rgb(0, 160, 70), 2.0, SimpleLineStyle.Dash).MakeSymbolReference();
            var symHalo = fabrique.ConstructPointSymbol(Rgb(120, 0, 160, 30), 46, SimpleMarkerStyle.Circle).MakeSymbolReference();
            var symSource = fabrique.ConstructPointSymbol(Rgb(120, 0, 160), 26, SimpleMarkerStyle.Star).MakeSymbolReference();
            CIMSymbolReference SymNiveau(int n) => n switch
            {
                1 => fabrique.ConstructPointSymbol(Rgb(230, 0, 0), 17, SimpleMarkerStyle.Circle).MakeSymbolReference(),
                2 => fabrique.ConstructPointSymbol(Rgb(255, 140, 0), 15, SimpleMarkerStyle.Circle).MakeSymbolReference(),
                _ => fabrique.ConstructPointSymbol(Rgb(255, 210, 0), 13, SimpleMarkerStyle.Circle).MakeSymbolReference(),
            };

            // --- graphiques : lignes d'abord, points ensuite (au-dessus)
            var nonDessines = 0;
            var critiques = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var l in liens)
            {
                if (!actifs.TryGetValue(l.Source, out var a) || !actifs.TryGetValue(l.Dependant, out var b)) { nonDessines++; continue; }
                if (l.Substitut != 1) critiques.Add(l.Dependant);
                r.Elements.Add(new Element
                {
                    Forme = PolylineBuilderEx.CreatePolyline(new[] { a.Centre, b.Centre }, sr),
                    Symbole = l.Substitut == 0 ? symRouge : l.Substitut == 1 ? symVert : symOrange,
                    Niveau = l.Niveau,
                    Clignote = false,
                });
            }
            foreach (var s in sources.Where(actifs.ContainsKey))
            {
                r.Elements.Add(new Element { Forme = actifs[s].Centre, Symbole = symHalo, Niveau = 0 });
                r.Elements.Add(new Element { Forme = actifs[s].Centre, Symbole = symSource, Niveau = 0 });
            }
            var dependants = niveaux.Where(kv => kv.Value > 0).ToList();
            foreach (var kv in dependants.Where(kv => actifs.ContainsKey(kv.Key)))
                r.Elements.Add(new Element
                {
                    Forme = actifs[kv.Key].Centre,
                    Symbole = SymNiveau(kv.Value),
                    Niveau = kv.Value,
                    Clignote = critiques.Contains(kv.Key),
                });
            if (!r.Elements.Any(e => e.Niveau > 0))
            {
                r.Message = "المنشآت التابعة غير ظاهرة على الخريطة. أضف كل طبقات الأصول (زر «إضافة الطبقات»).";
                return r;
            }

            // --- cadrage
            var points = r.Elements.Select(e => e.Forme).OfType<MapPoint>().ToList();
            var etendue = MultipointBuilderEx.CreateMultipoint(points, sr).Extent;
            var marge = Math.Max(Math.Max(etendue.Width, etendue.Height) * 0.25, sr.IsGeographic ? 0.005 : 500);
            r.Cadre = EnvelopeBuilderEx.CreateEnvelope(etendue.XMin - marge, etendue.YMin - marge,
                                                       etendue.XMax + marge, etendue.YMax + marge, sr);

            // --- résumé pour le décideur
            string NomDe(string id) => actifs.TryGetValue(id, out var a) && !string.IsNullOrEmpty(a.Nom) ? a.Nom : id;
            var directs = dependants.Count(kv => kv.Value == 1);
            var pop = dependants.Sum(kv => actifs.TryGetValue(kv.Key, out var a) ? a.Pop : 0);
            var resume = string.Join("، ", sources.Select(NomDe)) +
                         $": تعتمد عليها {dependants.Count} منشأة ({directs} مباشرة، {dependants.Count - directs} غير مباشرة).\n" +
                         $"{liens.Count(l => l.Substitut == 0)} رابط بلا بديل (أحمر)، " +
                         $"{liens.Count(l => l.Substitut != 0 && l.Substitut != 1)} غير معروف (برتقالي)، " +
                         $"{liens.Count(l => l.Substitut == 1)} له بديل (أخضر).";
            if (pop > 0) resume += $"\nالسكان المعنيون: {pop:N0}.";
            if (nonDessines > 0) resume += $"\n{nonDessines} رابط لم يُرسم لأن منشأته غير ظاهرة على الخريطة.";
            resume += $"\nالمنشآت الوامضة ({critiques.Count}) تسقط معها لأنه لا بديل لها أو بديلها غير معروف.";
            r.Resume = resume;
            return r;
        }
    }

    /// <summary>
    /// Outil « وضع الاستكشاف » : clic sur un actif = sa dépendance s'anime ;
    /// clic dans le vide = tout s'efface. Aucune donnée n'est modifiée.
    /// La recherche utilise la tolérance de sélection d'ArcGIS Pro (quelques pixels autour du clic).
    /// </summary>
    internal class ExplorerTool : MapTool
    {
        public ExplorerTool()
        {
            IsSketchTool = true;
            SketchType = SketchGeometryType.Point;
            SketchOutputMode = SketchOutputMode.Screen;
        }

        protected override Task OnToolActivateAsync(bool active)
        {
            FrameworkApplication.AddNotification(new Notification
            {
                Title = "وضع الاستكشاف",
                Message = "اضغط على أي منشأة لترى ما يعتمد عليها. اضغط في مكان فارغ للمسح.",
            });
            return base.OnToolActivateAsync(active);
        }

        protected override Task OnToolDeactivateAsync(bool hasMapViewChanged)
        {
            Eclairage.Effacer();
            return base.OnToolDeactivateAsync(hasMapViewChanged);
        }

        protected override async Task<bool> OnSketchCompleteAsync(Geometry geometrie)
        {
            var vue = MapView.Active;
            if (vue == null) return true;
            try
            {
                var id = await QueuedTask.Run(() => ActifSousLeClic(vue, geometrie));
                if (id == null) { Eclairage.Effacer(); return true; }
                await Eclairage.Lancer(vue, new List<string> { id });
            }
            catch (Exception ex) { Outils.Erreur(ex); }
            return true;
        }

        /// <summary>ID_Actif de l'actif le plus haut dans la table des matières sous le clic (MCT).</summary>
        private static string ActifSousLeClic(MapView vue, Geometry clic)
        {
            var trouves = vue.GetFeatures(clic).ToDictionary();
            var ordre = vue.Map.GetLayersAsFlattenedList().OfType<FeatureLayer>().ToList();
            foreach (var couche in ordre)
            {
                if (!trouves.TryGetValue(couche, out var oids) || oids.Count == 0) continue;
                if (couche.GetFeatureClass()?.GetName()?.EndsWith("FC_Liens_Dependance", StringComparison.OrdinalIgnoreCase) == true) continue;
                if (!couche.GetFieldDescriptions().Any(f => f.Name.Equals("ID_Actif", StringComparison.OrdinalIgnoreCase))) continue;
                using var curseur = couche.Search(new QueryFilter { ObjectIDs = oids });
                while (curseur.MoveNext())
                {
                    using var ligne = curseur.Current;
                    var v = ligne["ID_Actif"];
                    if (v != null && !(v is DBNull) && !string.IsNullOrWhiteSpace(v.ToString())) return v.ToString().Trim();
                }
            }
            return null;
        }
    }

    internal class EffacerEclairageButton : Button
    {
        protected override void OnClick() => Eclairage.Effacer();
    }
}
