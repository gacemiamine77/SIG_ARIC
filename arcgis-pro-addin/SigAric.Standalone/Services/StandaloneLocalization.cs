using System.Windows;

namespace SigAric.Standalone.Services;

/// <summary>
/// Localisation complète Français / Arabe (avec support RTL).
/// Respecte la terminologie officielle : résilience = الصمود.
/// </summary>
public static class StandaloneLocalization
{
    public static string CurrentLang { get; set; } = "fr";
    public static bool IsArabic => CurrentLang == "ar";
    public static FlowDirection Direction => IsArabic ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;

    public static string T(string key) => (CurrentLang == "ar" ? Ar : Fr).TryGetValue(key, out var val) ? val : key;

    public static string DimensionLabel(string key) => (CurrentLang == "ar", key) switch
    {
        (true, "robustness") => "المتانة",
        (true, "redundancy") => "الوفرة",
        (true, "adaptability") => "التكيّف",
        (true, "substitutability") => "الاستبدال",
        (true, "continuity") => "الاستمرارية",
        (true, "recovery") => "الاستعادة",
        (true, "accessibility") => "إتاحة الوصول",
        (true, "temporalPerformance") => "الأداء الزمني",
        (false, "robustness") => "Robustesse",
        (false, "redundancy") => "Redondance",
        (false, "adaptability") => "Adaptabilité",
        (false, "substitutability") => "Substituabilité",
        (false, "continuity") => "Continuité",
        (false, "recovery") => "Récupération",
        (false, "accessibility") => "Accessibilité",
        (false, "temporalPerformance") => "Performance temporelle",
        _ => key,
    };

    private static readonly Dictionary<string, string> Fr = new()
    {
        ["app_title"] = "SIG-ARIC Direct — Autonome PostgreSQL / PostGIS",
        ["lang_btn"] = "العربية",
        ["tab_conn"] = "Connexion",
        ["tab_inv"] = "Référentiel",
        ["tab_terr"] = "Territoire",
        ["tab_deps"] = "Dépendances",
        ["tab_sim"] = "Simulation",
        ["tab_timeline"] = "Chronologie",
        ["tab_admin"] = "Admin",
        ["tab_reports"] = "Rapports",
        ["btn_connect"] = "Connecter & Charger",
        ["btn_clear"] = "Effacer profil",
        ["btn_refresh"] = "Actualiser",
        ["btn_load_sde"] = "Charger .sde…",
        ["btn_save_infra"] = "Enregistrer l’infrastructure",
        ["btn_save_dep"] = "Enregistrer la dépendance",
        ["btn_draw_all"] = "Dessiner tout",
        ["btn_run_sim"] = "Lancer & Comparer",
        ["btn_open_charts"] = "Diagrammes & Radar (Grand)",
        ["btn_play"] = "Lecture cascade",
        ["btn_stop"] = "Arrêter",
        ["lbl_radar"] = "Diagramme Radar — 8 dimensions de résilience (الصمود)",
        ["lbl_qt"] = "Courbe Q(t) : scénario actuel (bleu) vs renforcé (vert)",
        ["lbl_sector"] = "Performance minimale par secteur",
        ["lbl_matrix"] = "Matrice de couplage intersectorielle",
        ["lbl_recs"] = "Recommandations déterministes (M9)",
        ["lbl_timeline"] = "Chronologie de propagation en cascade",
        ["lbl_wilayas"] = "Wilayas (code libre 1–10 car.)",
        ["lbl_communes"] = "Communes",
        ["btn_import_bounds"] = "Importer limites GeoJSON",
    };

    private static readonly Dictionary<string, string> Ar = new()
    {
        ["app_title"] = "SIG-ARIC المباشر — مستقل مع PostgreSQL / PostGIS",
        ["lang_btn"] = "Français",
        ["tab_conn"] = "الاتصال",
        ["tab_inv"] = "المرجعيات",
        ["tab_terr"] = "الإقليم",
        ["tab_deps"] = "الاعتماديات",
        ["tab_sim"] = "المحاكاة",
        ["tab_timeline"] = "التسلسل الزمني",
        ["tab_admin"] = "الإدارة",
        ["tab_reports"] = "التقارير",
        ["btn_connect"] = "اتصال وتحميل",
        ["btn_clear"] = "مسح الملف",
        ["btn_refresh"] = "تحديث",
        ["btn_load_sde"] = "تحميل .sde…",
        ["btn_save_infra"] = "حفظ المنشأة",
        ["btn_save_dep"] = "حفظ الاعتمادية",
        ["btn_draw_all"] = "رسم الشبكة كاملة",
        ["btn_run_sim"] = "تشغيل ومقارنة",
        ["btn_open_charts"] = "المخططات والرادار (تكبير)",
        ["btn_play"] = "تشغيل التسلسل",
        ["btn_stop"] = "إيقاف",
        ["lbl_radar"] = "مخطط الرادار — أبعاد الصمود الثمانية",
        ["lbl_qt"] = "منحنى Q(t): السيناريو الحالي (أزرق) مقابل المعزّز (أخضر)",
        ["lbl_sector"] = "الحد الأدنى للأداء حسب القطاع",
        ["lbl_matrix"] = "مصفوفة الترابط بين القطاعات",
        ["lbl_recs"] = "التوصيات الحتمية (M9)",
        ["lbl_timeline"] = "التسلسل الزمني لانتشار الأعطال المتسلسلة",
        ["lbl_wilayas"] = "الولايات (رمز حر 1–10 أحرف)",
        ["lbl_communes"] = "البلديات",
        ["btn_import_bounds"] = "استيراد الحدود GeoJSON",
    };
}
