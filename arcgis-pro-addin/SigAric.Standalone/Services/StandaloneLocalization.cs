using System.IO;
using System.Windows;

namespace SigAric.Standalone.Services;

/// <summary>
/// Localisation complète Français / Arabe (avec support RTL et persistance locale).
/// Respecte la terminologie officielle : résilience = الصمود.
/// </summary>
public static class StandaloneLocalization
{
    private static readonly string LangFilePath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SigAricDirect",
        "lang.txt");

    private static string _currentLang = LoadPersistedLanguage();

    public static string CurrentLang
    {
        get => _currentLang;
        set
        {
            var normalized = string.Equals(value, "ar", StringComparison.OrdinalIgnoreCase) ? "ar" : "fr";
            _currentLang = normalized;
            SavePersistedLanguage(normalized);
        }
    }

    public static bool IsArabic => _currentLang == "ar";
    public static FlowDirection Direction => IsArabic ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;

    public static string T(string key) => (IsArabic ? Ar : Fr).TryGetValue(key, out var val) ? val : key;

    private static string LoadPersistedLanguage()
    {
        try
        {
            if (File.Exists(LangFilePath))
            {
                var content = File.ReadAllText(LangFilePath).Trim().ToLowerInvariant();
                if (content == "ar" || content == "fr") return content;
            }
        }
        catch { }
        return "fr";
    }

    private static void SavePersistedLanguage(string lang)
    {
        try
        {
            var dir = Path.GetDirectoryName(LangFilePath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(LangFilePath, lang);
        }
        catch { }
    }

    public static string DimensionLabel(string key) => (IsArabic, key) switch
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

        // Onglets
        ["tab_conn"] = "Connexion",
        ["tab_inv"] = "Référentiel",
        ["tab_terr"] = "Territoire",
        ["tab_deps"] = "Dépendances",
        ["tab_sim"] = "Simulation",
        ["tab_timeline"] = "Chronologie",
        ["tab_decision"] = "Décision",
        ["tab_admin"] = "Admin",
        ["tab_reports"] = "Rapports",

        // Boutons généraux & Connexion
        ["btn_connect"] = "Connecter & Charger",
        ["btn_clear"] = "Effacer profil",
        ["btn_refresh"] = "Actualiser",
        ["btn_load_sde"] = "Charger .sde…",
        ["lbl_conn_title"] = "Connexion directe administrateur (Neon.tech ou PostgreSQL local)",
        ["lbl_sde_file"] = "Fichier de connexion ArcGIS (.sde) :",
        ["lbl_db_url"] = "DATABASE_URL (prioritaire si renseignée) :",
        ["lbl_or_params"] = "— ou paramètres séparés —",
        ["lbl_host"] = "Hôte :",
        ["lbl_port"] = "Port :",
        ["lbl_database"] = "Base de données :",
        ["lbl_pg_user"] = "Utilisateur PostgreSQL :",
        ["lbl_pg_pass"] = "Mot de passe PostgreSQL (jamais stocké en clair) :",
        ["lbl_ssl_mode"] = "Mode SSL / TLS :",
        ["chk_save_dpapi"] = "Mémoriser localement (chiffré Windows DPAPI)",

        // Référentiel
        ["btn_new_infra"] = "+ Nouvelle infra",
        ["btn_new_empty"] = "Nouveau / Vider",
        ["btn_load_toc"] = "Charger couches (TDM)",
        ["btn_import_geojson"] = "Importer GeoJSON",
        ["btn_export_geojson"] = "Export GeoJSON",
        ["btn_export_infras_json"] = "JSON Infras",
        ["btn_export_deps_json"] = "JSON Déps.",
        ["btn_validate"] = "Valider",
        ["btn_validate_link"] = "Valider lien",
        ["btn_reject"] = "Rejeter",
        ["btn_delete"] = "Supprimer",
        ["btn_save_infra"] = "Enregistrer l’infrastructure",
        ["exp_infra_form"] = "Ajouter / Modifier une infrastructure (cliquez une ligne pour éditer)",
        ["lbl_search_infra"] = "Recherche (code, nom, commune) :",
        ["lbl_sector"] = "Secteur :",
        ["lbl_wilaya"] = "Wilaya :",
        ["lbl_code"] = "Code :",
        ["lbl_name"] = "Nom :",
        ["lbl_commune_code"] = "Code Commune :",
        ["lbl_commune_name"] = "Nom Commune :",
        ["lbl_category"] = "Catégorie :",
        ["lbl_type"] = "Type :",
        ["lbl_owner"] = "Opérateur :",
        ["lbl_autonomy"] = "Auton. (h) :",
        ["lbl_year"] = "Année m.e.s. :",
        ["lbl_classif"] = "Classification :",
        ["lbl_state"] = "État :",
        ["lbl_perf"] = "Perf. (0–1) :",
        ["lbl_lon"] = "Longitude :",
        ["lbl_lat"] = "Latitude :",

        // Territoire
        ["lbl_wilayas"] = "Wilayas (code libre 1–10 car.)",
        ["lbl_communes"] = "Communes",
        ["lbl_name_fr"] = "Nom FR :",
        ["lbl_name_ar"] = "Nom AR :",
        ["lbl_region"] = "Région :",
        ["lbl_epsg"] = "EPSG :",
        ["lbl_pop"] = "Pop. :",
        ["lbl_area"] = "Surf. km² :",
        ["btn_save_wilaya"] = "Enregistrer Wilaya",
        ["btn_delete_wilaya"] = "Supprimer Wilaya",
        ["btn_import_bounds"] = "Importer limites GeoJSON",
        ["btn_save_commune"] = "Enregistrer Commune",
        ["btn_delete_commune"] = "Supprimer Commune",
        ["btn_import_com_bounds"] = "Importer limites Communes",

        // Dépendances
        ["btn_new_dep"] = "+ Nouvelle dép.",
        ["btn_save_dep"] = "Enregistrer la dépendance",
        ["btn_draw_all"] = "Dessiner tout",
        ["btn_trace_up"] = "Tracer amont",
        ["btn_trace_down"] = "Tracer aval",
        ["exp_dep_form"] = "Créer / Modifier une dépendance (cliquez une ligne pour éditer)",
        ["lbl_search_dep"] = "Recherche (amont, aval, type, justification) :",
        ["lbl_nature"] = "Nature :",
        ["lbl_svc_up"] = "Service AMONT :",
        ["lbl_svc_down"] = "Service AVAL :",
        ["lbl_type_code"] = "Code type :",
        ["lbl_type_name"] = "Nom type :",
        ["lbl_intensity"] = "Intensité :",
        ["lbl_threshold"] = "Seuil :",
        ["lbl_lag"] = "Délai (m) :",
        ["lbl_sub"] = "Subst. (0–1) :",
        ["lbl_transfer"] = "Transfert :",
        ["lbl_confidence"] = "Confiance :",
        ["lbl_status"] = "Statut :",
        ["lbl_rationale"] = "Justification / Rationale :",

        // Simulation & Radar
        ["btn_run_sim"] = "Lancer & Comparer",
        ["btn_open_charts"] = "Diagrammes & Radar (Grand)",
        ["lbl_sim_target"] = "Service cible (défaillance initiale) :",
        ["lbl_horizon"] = "Horizon (h)",
        ["lbl_duration"] = "Durée panne (min)",
        ["lbl_degradation"] = "Dégradation (0-1)",
        ["chk_backups"] = "Secours",
        ["chk_subs"] = "Substitutions",
        ["chk_compare_reinf"] = "Comparer renforcé (×2 secours, +20% subst.)",
        ["lbl_radar"] = "Diagramme Radar — 8 dimensions de résilience (الصمود)",
        ["lbl_qt"] = "Courbe Q(t) : scénario actuel (bleu) vs renforcé (vert)",
        ["lbl_sector_perf"] = "Performance minimale par secteur",
        ["lbl_matrix"] = "Matrice de couplage intersectorielle",
        ["lbl_dim_bars"] = "Scores normalisés — 8 dimensions (الصمود)",
        ["lbl_affected"] = "Services affectés :",
        ["lbl_recs"] = "Recommandations déterministes (M9)",

        // Chronologie & Récit
        ["lbl_timeline"] = "Chronologie de propagation en cascade",
        ["btn_play"] = "Lecture cascade",
        ["btn_stop"] = "Arrêter",
        ["lbl_narrative"] = "Récit chronologique de la cascade",

        // Décision (ResilienceIC)
        ["lbl_dec_prio"] = "Priorités de protection & SPOF",
        ["btn_run_prio"] = "Calculer priorités",
        ["btn_sym_sector"] = "Symb. Secteurs",
        ["btn_sym_prio"] = "Symb. Priorité",
        ["btn_sym_resi"] = "Symb. Résilience",
        ["lbl_dec_sens"] = "Sensibilité des poids (Monte Carlo & Spearman ρ)",
        ["lbl_iterations"] = "Itérations",
        ["lbl_amplitude"] = "Amplitude (%)",
        ["btn_run_sens"] = "Analyser sensibilité",
        ["lbl_dec_clusters"] = "Aléa × Dépendance & Grappes multi-secteurs",
        ["lbl_min_risk"] = "Risque min.",
        ["lbl_radius_m"] = "Rayon (m)",
        ["btn_run_clusters"] = "Détecter grappes",
        ["lbl_dec_rescue"] = "Couverture secours (Protection civile) & site optimal",
        ["lbl_thresh_min"] = "Seuil (min)",
        ["lbl_speed_kmh"] = "Vitesse (km/h)",
        ["btn_run_rescue"] = "Évaluer & placer site",
        ["lbl_dec_audit"] = "Contrôle qualité des liens (boucles, doublons, cycles)",
        ["btn_audit_links"] = "Auditer les liens",

        // Admin
        ["lbl_users_title"] = "Gestion des utilisateurs (hash scrypt compatible Web)",
        ["lbl_username"] = "Identifiant :",
        ["lbl_display_name"] = "Nom complet :",
        ["lbl_password"] = "Mot de passe :",
        ["lbl_role"] = "Rôle :",
        ["btn_save_user"] = "Créer / MàJ utilisateur",
        ["btn_delete_user"] = "Supprimer sélection",
        ["lbl_reset_title"] = "Réinitialisation sélective de la base",
        ["chk_scenarios"] = "Scénarios",
        ["chk_deps"] = "Dépendances",
        ["chk_infras"] = "Infrastructures",
        ["chk_bounds"] = "Limites",
        ["chk_communes"] = "Communes",
        ["chk_wilayas"] = "Wilayas",
        ["chk_audit"] = "Audit",
        ["lbl_reset_confirm"] = "Tapez RESET pour approuver la suppression :",
        ["btn_reset_db"] = "Réinitialiser les éléments cochés",
        ["lbl_audit_log"] = "Journal d’audit (immuable)",

        // Rapports
        ["lbl_reports_title"] = "Rapports autonomes & Exports",
        ["lbl_reports_desc"] = "Générez des rapports complets directement depuis ArcGIS Pro (sans plateforme web) avec diagramme Radar SVG, courbe Q(t), KPIs, inventaire, dépendances et recommandations M9.",
        ["btn_export_html_full"] = "Exporter Rapport Complet HTML / Imprimable PDF (avec Radar)",
        ["btn_export_md_full"] = "Exporter Synthèse Décisionnelle (.md)",
        ["btn_export_geo_full"] = "Exporter GeoJSON Complet (Points + LineStrings)",
        ["btn_export_inf_full"] = "Exporter JSON — Infrastructures uniquement",
        ["btn_export_dep_full"] = "Exporter JSON — Dépendances uniquement",

        // En-têtes colonnes
        ["col_code"] = "Code",
        ["col_name"] = "Nom",
        ["col_sector"] = "Sect.",
        ["col_wilaya"] = "W.",
        ["col_state"] = "État",
        ["col_status"] = "Statut",
        ["col_name_fr"] = "Nom FR",
        ["col_name_ar"] = "Nom AR",
        ["col_region"] = "Région",
        ["col_pop"] = "Pop.",
        ["col_flow"] = "Amont → Aval",
        ["col_nature"] = "Nature",
        ["col_intensity"] = "Int.",
        ["col_threshold"] = "Seuil",
        ["col_autonomy"] = "Aut.",
        ["col_service"] = "Service",
        ["col_min"] = "Min",
        ["col_prio"] = "Prio.",
        ["col_action"] = "Action recommandée",
        ["col_step"] = "Ét.",
        ["col_depth"] = "Prof.",
        ["col_up"] = "Amont",
        ["col_down"] = "Aval",
        ["col_buffer"] = "Tampon ép.",
        ["col_before"] = "Avant",
        ["col_after"] = "Après",
        ["col_explanation"] = "Explication",
        ["col_user"] = "Utilisateur",
        ["col_role"] = "Rôle",
        ["col_date"] = "Date",
        ["col_summary"] = "Résumé",
        ["col_rank"] = "Rang",
        ["col_crit"] = "Crit.%",
        ["col_resi"] = "Résil.%",
        ["col_risk"] = "Risque",
        ["col_casc"] = "Casc.",
        ["col_spof"] = "SPOF",
        ["col_mean_rank"] = "Rg moy.",
        ["col_pct_top"] = "Top N%",
        ["col_stability"] = "Stabilité",
        ["col_cluster"] = "Grappe",
        ["col_commune"] = "Commune",
        ["col_covered"] = "Couv.",
        ["col_pct"] = "%",
    };

    private static readonly Dictionary<string, string> Ar = new()
    {
        ["app_title"] = "SIG-ARIC المباشر — مستقل مع PostgreSQL / PostGIS",
        ["lang_btn"] = "Français",

        // التبويبات
        ["tab_conn"] = "الاتصال",
        ["tab_inv"] = "المرجعيات",
        ["tab_terr"] = "الإقليم",
        ["tab_deps"] = "الاعتماديات",
        ["tab_sim"] = "المحاكاة",
        ["tab_timeline"] = "التسلسل الزمني",
        ["tab_decision"] = "القرار",
        ["tab_admin"] = "الإدارة",
        ["tab_reports"] = "التقارير",

        // أزرار عامة والاتصال
        ["btn_connect"] = "اتصال وتحميل",
        ["btn_clear"] = "مسح الملف",
        ["btn_refresh"] = "تحديث",
        ["btn_load_sde"] = "تحميل .sde…",
        ["lbl_conn_title"] = "اتصال مباشر بصلاحية المدير (Neon.tech أو PostgreSQL محلي)",
        ["lbl_sde_file"] = "ملف اتصال ArcGIS (.sde) :",
        ["lbl_db_url"] = "رابط DATABASE_URL (له الأولوية عند إدخاله) :",
        ["lbl_or_params"] = "— أو إدخال الإعدادات يدوياً —",
        ["lbl_host"] = "المضيف :",
        ["lbl_port"] = "المنفذ :",
        ["lbl_database"] = "قاعدة البيانات :",
        ["lbl_pg_user"] = "مستخدم PostgreSQL :",
        ["lbl_pg_pass"] = "كلمة مرور PostgreSQL (لا تُحفظ نصياً أبداً) :",
        ["lbl_ssl_mode"] = "وضع التشفير SSL / TLS :",
        ["chk_save_dpapi"] = "حفظ الإعدادات محلياً (مشفّر عبر Windows DPAPI)",

        // المرجعيات
        ["btn_new_infra"] = "+ منشأة جديدة",
        ["btn_new_empty"] = "جديد / تفريغ",
        ["btn_load_toc"] = "تحميل الطبقات",
        ["btn_import_geojson"] = "استيراد GeoJSON",
        ["btn_export_geojson"] = "تصدير GeoJSON",
        ["btn_export_infras_json"] = "JSON المنشآت",
        ["btn_export_deps_json"] = "JSON الاعتماديات",
        ["btn_validate"] = "اعتماد",
        ["btn_validate_link"] = "اعتماد الرابط",
        ["btn_reject"] = "رفض",
        ["btn_delete"] = "حذف",
        ["btn_save_infra"] = "حفظ المنشأة",
        ["exp_infra_form"] = "إضافة / تعديل منشأة (اضغط على صف للتعديل)",
        ["lbl_search_infra"] = "بحث (الرمز، الاسم، البلدية) :",
        ["lbl_sector"] = "القطاع :",
        ["lbl_wilaya"] = "الولاية :",
        ["lbl_code"] = "الرمز :",
        ["lbl_name"] = "الاسم :",
        ["lbl_commune_code"] = "رمز البلدية :",
        ["lbl_commune_name"] = "اسم البلدية :",
        ["lbl_category"] = "الفئة :",
        ["lbl_type"] = "النوع :",
        ["lbl_owner"] = "المتعامل :",
        ["lbl_autonomy"] = "الاستقلالية (سا) :",
        ["lbl_year"] = "سنة التشغيل :",
        ["lbl_classif"] = "التصنيف :",
        ["lbl_state"] = "الحالة :",
        ["lbl_perf"] = "الأداء (0–1) :",
        ["lbl_lon"] = "خط الطول :",
        ["lbl_lat"] = "خط العرض :",

        // الإقليم
        ["lbl_wilayas"] = "الولايات (رمز حر 1–10 أحرف)",
        ["lbl_communes"] = "البلديات",
        ["lbl_name_fr"] = "الاسم بالفرنسية :",
        ["lbl_name_ar"] = "الاسم بالعربية :",
        ["lbl_region"] = "المنطقة :",
        ["lbl_epsg"] = "EPSG :",
        ["lbl_pop"] = "السكان :",
        ["lbl_area"] = "المساحة كم² :",
        ["btn_save_wilaya"] = "حفظ الولاية",
        ["btn_delete_wilaya"] = "حذف الولاية",
        ["btn_import_bounds"] = "استيراد الحدود GeoJSON",
        ["btn_save_commune"] = "حفظ البلدية",
        ["btn_delete_commune"] = "حذف البلدية",
        ["btn_import_com_bounds"] = "استيراد حدود البلديات",

        // الاعتماديات
        ["btn_new_dep"] = "+ اعتمادية جديدة",
        ["btn_save_dep"] = "حفظ الاعتمادية",
        ["btn_draw_all"] = "رسم الشبكة كاملة",
        ["btn_trace_up"] = "تتبّع المنبع",
        ["btn_trace_down"] = "تتبّع المصب",
        ["exp_dep_form"] = "إنشاء / تعديل اعتمادية (اضغط على صف للتعديل)",
        ["lbl_search_dep"] = "بحث (المنبع، المصب، النوع، التبرير) :",
        ["lbl_nature"] = "الطبيعة :",
        ["lbl_svc_up"] = "خدمة المنبع :",
        ["lbl_svc_down"] = "خدمة المصب :",
        ["lbl_type_code"] = "رمز النوع :",
        ["lbl_type_name"] = "اسم النوع :",
        ["lbl_intensity"] = "الشدة :",
        ["lbl_threshold"] = "العتبة :",
        ["lbl_lag"] = "التأخير (د) :",
        ["lbl_sub"] = "البديل (0–1) :",
        ["lbl_transfer"] = "التحويل :",
        ["lbl_confidence"] = "الثقة :",
        ["lbl_status"] = "الحالة :",
        ["lbl_rationale"] = "التبرير الفني :",

        // المحاكاة والرادار
        ["btn_run_sim"] = "تشغيل ومقارنة",
        ["btn_open_charts"] = "المخططات والرادار (تكبير)",
        ["lbl_sim_target"] = "الخدمة المستهدفة (العطل الابتدائي) :",
        ["lbl_horizon"] = "الأفق (سا)",
        ["lbl_duration"] = "مدة العطل (د)",
        ["lbl_degradation"] = "نسبة التدهور (0-1)",
        ["chk_backups"] = "الأنظمة الاحتياطية",
        ["chk_subs"] = "الاستبدال",
        ["chk_compare_reinf"] = "مقارنة مع السيناريو المعزّز (×2 احتياطي، +20% بديل)",
        ["lbl_radar"] = "مخطط الرادار — أبعاد الصمود الثمانية",
        ["lbl_qt"] = "منحنى Q(t): السيناريو الحالي (أزرق) مقابل المعزّز (أخضر)",
        ["lbl_sector_perf"] = "الحد الأدنى للأداء حسب القطاع",
        ["lbl_matrix"] = "مصفوفة الترابط بين القطاعات",
        ["lbl_dim_bars"] = "الدرجات المعيارية — أبعاد الصمود الثمانية",
        ["lbl_affected"] = "الخدمات المتأثرة :",
        ["lbl_recs"] = "التوصيات الحتمية (M9)",

        // التسلسل الزمني والقصة
        ["lbl_timeline"] = "التسلسل الزمني لانتشار الأعطال المتسلسلة",
        ["btn_play"] = "تشغيل التسلسل",
        ["btn_stop"] = "إيقاف",
        ["lbl_narrative"] = "قصة الانهيار والتعافي",

        // القرار (ResilienceIC)
        ["lbl_dec_prio"] = "أولويات الحماية ونقاط الفشل الوحيدة (SPOF)",
        ["btn_run_prio"] = "حساب الأولويات",
        ["btn_sym_sector"] = "ترميز القطاعات",
        ["btn_sym_prio"] = "ترميز الأولوية",
        ["btn_sym_resi"] = "ترميز الصمود",
        ["lbl_dec_sens"] = "حساسية الأوزان (مونت كارلو وسبيرمان ρ)",
        ["lbl_iterations"] = "التكرارات",
        ["lbl_amplitude"] = "السعة (%)",
        ["btn_run_sens"] = "تحليل الحساسية",
        ["lbl_dec_clusters"] = "الأخطار × الاعتمادية وعناقيد القطاعات",
        ["lbl_min_risk"] = "أدنى خطر",
        ["lbl_radius_m"] = "نصف القطر (م)",
        ["btn_run_clusters"] = "رصد العناقيد",
        ["lbl_dec_rescue"] = "جاهزية التدخل (الحماية المدنية) والموقع الأمثل",
        ["lbl_thresh_min"] = "العتبة (د)",
        ["lbl_speed_kmh"] = "السرعة (كم/سا)",
        ["btn_run_rescue"] = "تقييم وتحديد الموقع",
        ["lbl_dec_audit"] = "مراقبة جودة الروابط (الحلقات، التكرار، الدورات)",
        ["btn_audit_links"] = "فحص الروابط",

        // الإدارة
        ["lbl_users_title"] = "إدارة المستخدمين (تشفير scrypt متوافق مع المنصة)",
        ["lbl_username"] = "اسم المستخدم :",
        ["lbl_display_name"] = "الاسم الكامل :",
        ["lbl_password"] = "كلمة المرور :",
        ["lbl_role"] = "الدور :",
        ["btn_save_user"] = "إنشاء / تحديث مستخدم",
        ["btn_delete_user"] = "حذف المحدد",
        ["lbl_reset_title"] = "إعادة تعيين انتقائية لقاعدة البيانات",
        ["chk_scenarios"] = "السيناريوهات",
        ["chk_deps"] = "الاعتماديات",
        ["chk_infras"] = "المنشآت",
        ["chk_bounds"] = "الحدود",
        ["chk_communes"] = "البلديات",
        ["chk_wilayas"] = "الولايات",
        ["chk_audit"] = "سجل التدقيق",
        ["lbl_reset_confirm"] = "اكتب RESET لتأكيد الحذف :",
        ["btn_reset_db"] = "إعادة تعيين العناصر المحددة",
        ["lbl_audit_log"] = "سجل التدقيق (غير قابل للتعديل)",

        // التقارير
        ["lbl_reports_title"] = "التقارير المستقلة والتصدير",
        ["lbl_reports_desc"] = "أنشئ تقارير شاملة مباشرة من ArcGIS Pro (دون المنصة) تتضمن مخطط الرادار SVG ومنحنى Q(t) والمؤشرات والمنشآت والاعتماديات والتوصيات.",
        ["btn_export_html_full"] = "تصدير التقرير الكامل HTML / للطباعة PDF (مع الرادار)",
        ["btn_export_md_full"] = "تصدير الملخص القراري (.md)",
        ["btn_export_geo_full"] = "تصدير GeoJSON كامل (نقاط + خطوط)",
        ["btn_export_inf_full"] = "تصدير JSON — المنشآت فقط",
        ["btn_export_dep_full"] = "تصدير JSON — الاعتماديات فقط",

        // رؤوس الأعمدة
        ["col_code"] = "الرمز",
        ["col_name"] = "الاسم",
        ["col_sector"] = "قطاع",
        ["col_wilaya"] = "و.",
        ["col_state"] = "الحالة",
        ["col_status"] = "الاعتماد",
        ["col_name_fr"] = "بالفرنسية",
        ["col_name_ar"] = "بالعربية",
        ["col_region"] = "المنطقة",
        ["col_pop"] = "السكان",
        ["col_flow"] = "المنبع ← المصب",
        ["col_nature"] = "الطبيعة",
        ["col_intensity"] = "الشدة",
        ["col_threshold"] = "العتبة",
        ["col_autonomy"] = "الاستقل.",
        ["col_service"] = "الخدمة",
        ["col_min"] = "الأدنى",
        ["col_prio"] = "أولوية",
        ["col_action"] = "الإجراء الموصى به",
        ["col_step"] = "خطوة",
        ["col_depth"] = "العمق",
        ["col_up"] = "المنبع",
        ["col_down"] = "المصب",
        ["col_buffer"] = "نفاد المخزون",
        ["col_before"] = "قبل",
        ["col_after"] = "بعد",
        ["col_explanation"] = "الشرح",
        ["col_user"] = "المستخدم",
        ["col_role"] = "الدور",
        ["col_date"] = "التاريخ",
        ["col_summary"] = "الملخص",
        ["col_rank"] = "ترتيب",
        ["col_crit"] = "الأهمية%",
        ["col_resi"] = "الصمود%",
        ["col_risk"] = "الخطر",
        ["col_casc"] = "تسلسل",
        ["col_spof"] = "وحيدة",
        ["col_mean_rank"] = "م. ترتيب",
        ["col_pct_top"] = "أعلى N%",
        ["col_stability"] = "الاستقرار",
        ["col_cluster"] = "عنقود",
        ["col_commune"] = "البلدية",
        ["col_covered"] = "مغطاة",
        ["col_pct"] = "%",
    };
}
