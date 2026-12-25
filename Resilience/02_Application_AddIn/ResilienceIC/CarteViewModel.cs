using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using ArcGIS.Core.Data;
using ArcGIS.Core.Geometry;
using ArcGIS.Desktop.Core;
using ArcGIS.Desktop.Editing;
using ArcGIS.Desktop.Framework;
using ArcGIS.Desktop.Framework.Contracts;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using ArcGIS.Desktop.Mapping;
using MessageBox = ArcGIS.Desktop.Framework.Dialogs.MessageBox;

namespace ResilienceIC
{
    /// <summary>Option d'une liste (domaine codé).</summary>
    internal class OptionVM
    {
        public string Code { get; set; }
        public string Nom { get; set; }
    }

    /// <summary>Un champ affiché sur la carte d'identité de l'actif.</summary>
    internal class ChampVM : PropertyChangedBase
    {
        public string Nom { get; set; }
        public string Libelle { get; set; }
        public FieldType Type { get; set; }
        public int Longueur { get; set; }
        public bool Nullable { get; set; }
        public bool Modifiable { get; set; }
        public bool LectureSeule => !Modifiable;
        public List<OptionVM> Options { get; set; }
        public bool EstListe => Options != null && Options.Count > 0;
        public bool EstTexte => !EstListe;

        private string _origine = "";
        private string _valeur = "";
        public string Valeur
        {
            get => _valeur;
            set { if (SetProperty(ref _valeur, value ?? "")) NotifyPropertyChanged(nameof(Modifie)); }
        }
        public bool Modifie => Modifiable && _valeur != _origine;

        public void Initialiser(string v) { _origine = v ?? ""; Valeur = v; }
        public void Accepter() { _origine = _valeur; NotifyPropertyChanged(nameof(Modifie)); }
        public void Annuler() => Valeur = _origine;
    }

    internal class GroupeVM
    {
        public string Nom { get; set; }
        public ObservableCollection<ChampVM> Champs { get; } = new();
    }

    /// <summary>
    /// Volet « بطاقة المنشأة » : carte d'identité d'un actif (titre coloré selon la priorité,
    /// scores, dépendances) et saisie directe des données de terrain, enregistrée dans la gdb.
    /// </summary>
    internal class CarteViewModel : DockPane
    {
        private const string IdVolet = "ResilienceIC_CartePane";

        // Données de terrain (saisies) : leur modification exige un nouveau calcul des indicateurs
        internal static readonly string[] ChampsTerrain =
            { "Pop_Desservie", "Etat_Physique", "Secours_Energie", "Delai_Retablissement_j", "Plan_Continuite", "Telesurveillance" };
        // Champs calculés par géotraitement : lecture seule
        internal static readonly string[] ChampsCalcules =
            { "Niveau_Alea_Site", "Nb_Dependants", "Temps_Acces_PC_min", "Nb_Sans_Substitut", "Nb_Voisins_500m",
              "Score_Resilience", "Niveau_Resilience", "Score_Criticite", "Priorite" };
        private static readonly string[] ChampsIdentite = { "ID_Actif", "Nom_AR", "Commune" };
        private static readonly Dictionary<string, string> Secteurs = new(StringComparer.OrdinalIgnoreCase)
        {
            ["FC_Energie"] = "طاقة", ["FC_Eau"] = "مياه", ["FC_Telecom"] = "اتصالات",
            ["FC_Sante"] = "صحة", ["FC_Transport"] = "نقل", ["FC_Sites_Strategiques"] = "موقع استراتيجي",
        };

        public static CarteViewModel Ouvrir()
        {
            var volet = FrameworkApplication.DockPaneManager.Find(IdVolet) as CarteViewModel;
            volet?.Activate();
            return volet;
        }

        protected CarteViewModel()
        {
            Enregistrer = new RelayCommand(async () => await EnregistrerAsync(), () => true);
            AnnulerModifs = new RelayCommand(() => { foreach (var c in TousLesChamps()) c.Annuler(); Statut = ""; }, () => true);
            Centrer = new RelayCommand(async () => await CentrerAsync(), () => true);
        }

        private FeatureLayer _couche;
        private long _oid;
        private string _secteur;

        public ObservableCollection<GroupeVM> Groupes { get; } = new();
        public ICommand Enregistrer { get; }
        public ICommand AnnulerModifs { get; }
        public ICommand Centrer { get; }

        private bool _chargee;
        public bool Chargee { get => _chargee; set { SetProperty(ref _chargee, value); NotifyPropertyChanged(nameof(Vide)); } }
        public bool Vide => !_chargee;

        private string _titre = "";
        public string Titre { get => _titre; set => SetProperty(ref _titre, value); }
        private string _sousTitre = "";
        public string SousTitre { get => _sousTitre; set => SetProperty(ref _sousTitre, value); }
        private string _prioriteTexte = "";
        public string PrioriteTexte { get => _prioriteTexte; set => SetProperty(ref _prioriteTexte, value); }
        private Brush _couleurEntete = Brushes.SlateGray;
        public Brush CouleurEntete { get => _couleurEntete; set => SetProperty(ref _couleurEntete, value); }
        private double _scoreResilience;
        public double ScoreResilience { get => _scoreResilience; set => SetProperty(ref _scoreResilience, value); }
        private double _scoreCriticite;
        public double ScoreCriticite { get => _scoreCriticite; set => SetProperty(ref _scoreCriticite, value); }
        private string _resilienceTexte = "";
        public string ResilienceTexte { get => _resilienceTexte; set => SetProperty(ref _resilienceTexte, value); }
        private string _criticiteTexte = "";
        public string CriticiteTexte { get => _criticiteTexte; set => SetProperty(ref _criticiteTexte, value); }
        private string _dependancesTexte = "";
        public string DependancesTexte { get => _dependancesTexte; set => SetProperty(ref _dependancesTexte, value); }
        private bool _aRecalculer;
        public bool ARecalculer { get => _aRecalculer; set => SetProperty(ref _aRecalculer, value); }
        private string _statut = "";
        public string Statut { get => _statut; set => SetProperty(ref _statut, value); }

        private IEnumerable<ChampVM> TousLesChamps() => Groupes.SelectMany(g => g.Champs);

        // ------------------------------------------------------------------ chargement

        private sealed class Lecture
        {
            public List<ChampVM> Champs = new();
            public string Secteur;
            public string Dependances;
        }

        public async Task Charger(FeatureLayer couche, long oid)
        {
            if (Chargee && TousLesChamps().Any(c => c.Modifie))
            {
                var rep = MessageBox.Show("لم تُحفظ تعديلات البطاقة الحالية. هل تريد حفظها؟", Outils.Titre,
                                          MessageBoxButton.YesNoCancel, MessageBoxImage.Question);
                if (rep == MessageBoxResult.Cancel) return;
                if (rep == MessageBoxResult.Yes && !await EnregistrerAsync()) return;
            }

            Lecture l;
            try { l = await QueuedTask.Run(() => Lire(couche, oid)); }
            catch (Exception ex) { Outils.Erreur(ex); return; }
            if (l == null) return;

            _couche = couche;
            _oid = oid;
            _secteur = l.Secteur;
            Groupes.Clear();
            var identite = new GroupeVM { Nom = "الهوية" };
            var terrain = new GroupeVM { Nom = "بيانات الميدان (قابلة للتعديل)" };
            var calcules = new GroupeVM { Nom = "مؤشرات ونتائج محسوبة (للقراءة فقط)" };
            var autres = new GroupeVM { Nom = "معلومات أخرى" };
            foreach (var c in l.Champs)
            {
                var groupe = Contient(ChampsIdentite, c.Nom) ? identite
                           : Contient(ChampsTerrain, c.Nom) ? terrain
                           : Contient(ChampsCalcules, c.Nom) ? calcules : autres;
                groupe.Champs.Add(c);
            }
            foreach (var g in new[] { identite, terrain, calcules, autres })
                if (g.Champs.Count > 0) Groupes.Add(g);

            DependancesTexte = l.Dependances;
            MettreAJourEntete(l.Secteur);
            ARecalculer = false;
            Statut = "";
            Chargee = true;
        }

        private static bool Contient(IEnumerable<string> liste, string nom) =>
            liste.Any(n => n.Equals(nom, StringComparison.OrdinalIgnoreCase));

        private ChampVM Champ(string nom) =>
            TousLesChamps().FirstOrDefault(c => c.Nom.Equals(nom, StringComparison.OrdinalIgnoreCase));

        private void MettreAJourEntete(string secteur)
        {
            string Val(string nom) => Champ(nom)?.Valeur ?? "";
            string Lib(string nom)
            {
                var c = Champ(nom);
                if (c == null || string.IsNullOrEmpty(c.Valeur)) return "";
                return c.EstListe ? c.Options.FirstOrDefault(o => o.Code == c.Valeur)?.Nom ?? c.Valeur : c.Valeur;
            }

            Titre = string.IsNullOrWhiteSpace(Val("Nom_AR")) ? Val("ID_Actif") : Val("Nom_AR");
            SousTitre = string.Join("  •  ", new[] { secteur, Val("Commune"), Val("ID_Actif") }.Where(s => !string.IsNullOrWhiteSpace(s)));

            var priorite = Val("Priorite");
            PrioriteTexte = string.IsNullOrEmpty(priorite) ? "الأولوية: لم تُحسب بعد" : "الأولوية " + priorite + ": " + Lib("Priorite");
            CouleurEntete = new SolidColorBrush(priorite switch
            {
                "1" => Color.FromRgb(0xC6, 0x28, 0x28),
                "2" => Color.FromRgb(0xEF, 0x6C, 0x00),
                "3" => Color.FromRgb(0xB0, 0x8D, 0x00),
                "4" => Color.FromRgb(0x2E, 0x7D, 0x32),
                _ => Color.FromRgb(0x54, 0x6E, 0x7A),
            });

            ScoreResilience = Nombre(Val("Score_Resilience"));
            ScoreCriticite = Nombre(Val("Score_Criticite"));
            var niveau = Val("Niveau_Resilience") switch { "1" => "ضعيف", "2" => "متوسط", "3" => "مرتفع", _ => "" };
            ResilienceTexte = string.IsNullOrEmpty(Val("Score_Resilience")) ? "الصمود: —" : $"الصمود: {ScoreResilience:0} من 100" + (niveau == "" ? "" : $" ({niveau})");
            CriticiteTexte = string.IsNullOrEmpty(Val("Score_Criticite")) ? "الحرجية: —" : $"الحرجية: {ScoreCriticite:0} من 100";
        }

        private static double Nombre(string s) =>
            double.TryParse((s ?? "").Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : 0;

        private static string Formater(object v)
        {
            if (v == null || v is DBNull) return "";
            if (v is DateTime d) return d.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture).Replace(" 00:00", "");
            if (v is double x) return x.ToString("0.###", CultureInfo.InvariantCulture);
            if (v is float f) return f.ToString("0.###", CultureInfo.InvariantCulture);
            return v.ToString();
        }

        /// <summary>Lit l'entité et ses dépendances (MCT).</summary>
        private static Lecture Lire(FeatureLayer couche, long oid)
        {
            var l = new Lecture();
            using var fc = couche.GetFeatureClass();
            var def = fc.GetDefinition();
            var exclus = new[] { def.GetShapeField(), def.GetLengthField(), def.GetAreaField() }
                .Where(n => !string.IsNullOrEmpty(n)).ToList();
            var nomFc = fc.GetName();
            l.Secteur = Secteurs.FirstOrDefault(kv => nomFc.EndsWith(kv.Key, StringComparison.OrdinalIgnoreCase)).Value ?? couche.Name;

            string id = null;
            using (var curseur = fc.Search(new QueryFilter { ObjectIDs = new List<long> { oid } }, false))
            {
                if (!curseur.MoveNext()) return null;
                using var ligne = curseur.Current;
                foreach (var f in def.GetFields())
                {
                    if (f.FieldType is FieldType.OID or FieldType.Geometry or FieldType.GlobalID or FieldType.Blob
                        or FieldType.Raster or FieldType.XML) continue;
                    if (exclus.Any(n => n.Equals(f.Name, StringComparison.OrdinalIgnoreCase))) continue;

                    var valeur = ligne[f.Name];
                    var domaine = f.GetDomain() as CodedValueDomain;
                    var calcule = Contient(ChampsCalcules, f.Name) || f.Name.Equals("ID_Actif", StringComparison.OrdinalIgnoreCase);
                    var champ = new ChampVM
                    {
                        Nom = f.Name,
                        Libelle = string.IsNullOrWhiteSpace(f.AliasName) ? f.Name : f.AliasName,
                        Type = f.FieldType,
                        Longueur = f.Length,
                        Nullable = f.IsNullable,
                        Modifiable = f.IsEditable && !calcule,
                        Options = domaine?.GetCodedValuePairs()
                            .Select(kv => new OptionVM { Code = kv.Key.ToString(), Nom = kv.Key + " - " + kv.Value }).ToList(),
                    };
                    champ.Initialiser(Formater(valeur));
                    l.Champs.Add(champ);
                    if (f.Name.Equals("ID_Actif", StringComparison.OrdinalIgnoreCase)) id = Formater(valeur);
                }
            }

            // dépendances directes
            l.Dependances = "الاعتمادية: أضف طبقة FC_Liens_Dependance إلى الخريطة لعرضها.";
            var liens = MapView.Active?.Map.GetLayersAsFlattenedList().OfType<FeatureLayer>().FirstOrDefault(c =>
                c.GetFeatureClass()?.GetName()?.EndsWith("FC_Liens_Dependance", StringComparison.OrdinalIgnoreCase) == true);
            if (liens != null && !string.IsNullOrEmpty(id))
            {
                using var tl = liens.GetFeatureClass();
                var idSql = id.Replace("'", "''");
                var aSub = tl.GetDefinition().GetFields().Any(f => f.Name.Equals("Substitut", StringComparison.OrdinalIgnoreCase));
                long Compter(string where) => tl.GetCount(new QueryFilter { WhereClause = where });
                var tributaires = Compter($"ID_Source = '{idSql}'");
                var sources = Compter($"ID_Dependant = '{idSql}'");
                var sansSub = aSub ? Compter($"ID_Dependant = '{idSql}' AND Substitut = 0") : 0;
                l.Dependances = $"تعتمد عليها {tributaires} منشأة مباشرة، وتعتمد هي على {sources} منشأة" +
                                (sansSub > 0 ? $"، منها {sansSub} بلا بديل." : ".");
            }
            return l;
        }

        // ------------------------------------------------------------------ enregistrement

        private static bool Convertir(ChampVM c, out object valeur, out string erreur)
        {
            valeur = null; erreur = null;
            var s = (c.Valeur ?? "").Trim();
            if (s.Length == 0)
            {
                if (c.Nullable) { valeur = DBNull.Value; return true; }
                erreur = $"«{c.Libelle}» لا يقبل قيمة فارغة."; return false;
            }
            var n = s.Replace(',', '.');
            var inv = CultureInfo.InvariantCulture;
            bool ok = true;
            switch (c.Type)
            {
                case FieldType.String:
                    if (c.Longueur > 0 && s.Length > c.Longueur) { erreur = $"«{c.Libelle}»: {c.Longueur} حرفاً على الأكثر."; return false; }
                    valeur = s; break;
                case FieldType.SmallInteger: ok = short.TryParse(n, NumberStyles.Integer, inv, out var sh); valeur = sh; break;
                case FieldType.Integer: ok = int.TryParse(n, NumberStyles.Integer, inv, out var i); valeur = i; break;
                case FieldType.Single: ok = float.TryParse(n, NumberStyles.Float, inv, out var fl); valeur = fl; break;
                case FieldType.Double: ok = double.TryParse(n, NumberStyles.Float, inv, out var d); valeur = d; break;
                case FieldType.Date:
                    ok = DateTime.TryParse(s, inv, DateTimeStyles.None, out var dt) || DateTime.TryParse(s, out dt);
                    valeur = dt; break;
                default:
                    ok = long.TryParse(n, NumberStyles.Integer, inv, out var lg);
                    valeur = ok ? lg : s; ok = true; break;
            }
            if (!ok) erreur = $"قيمة غير صالحة في «{c.Libelle}»: {s}";
            return ok;
        }

        private async Task<bool> EnregistrerAsync()
        {
            if (_couche == null) return false;
            var modifies = TousLesChamps().Where(c => c.Modifie).ToList();
            if (modifies.Count == 0) { Statut = "لا توجد تعديلات."; return true; }

            var valeurs = new Dictionary<string, object>();
            foreach (var c in modifies)
            {
                if (!Convertir(c, out var v, out var err)) { Statut = "⚠ " + err; return false; }
                valeurs[c.Nom] = v;
            }
            if (valeurs.TryGetValue("Pop_Desservie", out var pop) && pop is not DBNull && Convert.ToDouble(pop) < 0)
            { Statut = "⚠ عدد السكان لا يكون سالباً."; return false; }

            string erreur = null;
            var couche = _couche; var oid = _oid; var nom = Titre;
            try
            {
                var ok = await QueuedTask.Run(() =>
                {
                    var op = new EditOperation { Name = "بطاقة المنشأة: " + nom };
                    op.Modify(couche, oid, valeurs);
                    var r = op.Execute();
                    if (!r) erreur = op.ErrorMessage;
                    return r;
                });
                if (!ok) { Statut = "⚠ تعذّر الحفظ: " + erreur; return false; }
                await Project.Current.SaveEditsAsync();
            }
            catch (Exception ex) { Statut = "⚠ " + ex.Message; return false; }

            if (modifies.Any(c => Contient(ChampsTerrain, c.Nom))) ARecalculer = true;
            foreach (var c in modifies) c.Accepter();
            MettreAJourEntete(_secteur);
            Statut = $"✓ حُفظ {modifies.Count} حقل في القاعدة ({DateTime.Now:HH:mm}).";
            return true;
        }

        private async Task CentrerAsync()
        {
            if (_couche == null || MapView.Active == null) return;
            var couche = _couche; var oid = _oid; var vue = MapView.Active;
            await QueuedTask.Run(() =>
            {
                using var curseur = couche.GetFeatureClass().Search(new QueryFilter { ObjectIDs = new List<long> { oid } }, false);
                if (!curseur.MoveNext()) return;
                using var f = (Feature)curseur.Current;
                var forme = f.GetShape();
                if (forme == null || forme.IsEmpty) return;
                vue.PanTo(forme);
                vue.FlashFeature(SelectionSet.FromDictionary(new Dictionary<MapMember, List<long>> { [couche] = new List<long> { oid } }));
            });
        }
    }

    /// <summary>Outil « بطاقة المنشأة » : un clic sur un actif ouvre sa carte.</summary>
    internal class CarteTool : MapTool
    {
        public CarteTool()
        {
            IsSketchTool = true;
            SketchType = SketchGeometryType.Point;
            SketchOutputMode = SketchOutputMode.Screen;
        }

        protected override Task OnToolActivateAsync(bool active)
        {
            CarteViewModel.Ouvrir();
            return base.OnToolActivateAsync(active);
        }

        protected override async Task<bool> OnSketchCompleteAsync(ArcGIS.Core.Geometry.Geometry geometrie)
        {
            var vue = MapView.Active;
            if (vue == null) return true;
            try
            {
                var (couche, oid) = await QueuedTask.Run(() => ActifSousLeClic(vue, geometrie));
                if (couche == null) return true;
                var volet = CarteViewModel.Ouvrir();
                if (volet != null) await volet.Charger(couche, oid);
            }
            catch (Exception ex) { Outils.Erreur(ex); }
            return true;
        }

        /// <summary>Couche d'actifs (avec ID_Actif) la plus haute sous le clic, et l'OID de l'entité (MCT).</summary>
        internal static (FeatureLayer couche, long oid) ActifSousLeClic(MapView vue, ArcGIS.Core.Geometry.Geometry clic)
        {
            var trouves = vue.GetFeatures(clic).ToDictionary();
            foreach (var couche in vue.Map.GetLayersAsFlattenedList().OfType<FeatureLayer>())
            {
                if (!trouves.TryGetValue(couche, out var oids) || oids.Count == 0) continue;
                if (couche.GetFeatureClass()?.GetName()?.EndsWith("FC_Liens_Dependance", StringComparison.OrdinalIgnoreCase) == true) continue;
                if (!couche.GetFieldDescriptions().Any(f => f.Name.Equals("ID_Actif", StringComparison.OrdinalIgnoreCase))) continue;
                return (couche, oids[0]);
            }
            return (null, 0);
        }
    }
}
