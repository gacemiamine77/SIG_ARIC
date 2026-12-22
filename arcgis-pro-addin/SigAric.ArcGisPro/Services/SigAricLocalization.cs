using System.ComponentModel;
using System.IO;
using System.Windows;

namespace SigAric.ArcGisPro.Services;

/// <summary>
/// Service de localisation bilingue Français (LTR) / Arabe (RTL) pour l’add-in ArcGIS Pro SIG-ARIC.
/// La langue choisie est mémorisée dans %LOCALAPPDATA%\SIG-ARIC\language.txt (aucun secret).
/// </summary>
public sealed class SigAricLocalization : INotifyPropertyChanged
{
    public static SigAricLocalization Instance { get; } = new();

    private static string LanguageFilePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "SIG-ARIC",
        "language.txt");

    private string _languageCode = "fr";

    public event PropertyChangedEventHandler? PropertyChanged;

    private SigAricLocalization()
    {
        try
        {
            if (File.Exists(LanguageFilePath))
            {
                var saved = File.ReadAllText(LanguageFilePath).Trim().ToLowerInvariant();
                if (saved is "fr" or "ar")
                    _languageCode = saved;
            }
        }
        catch
        {
            _languageCode = "fr";
        }
    }

    public string LanguageCode
    {
        get => _languageCode;
        set
        {
            var normalized = string.Equals(value?.Trim(), "ar", StringComparison.OrdinalIgnoreCase) ? "ar" : "fr";
            if (_languageCode == normalized)
                return;

            _languageCode = normalized;
            try
            {
                var dir = Path.GetDirectoryName(LanguageFilePath);
                if (!string.IsNullOrEmpty(dir))
                    Directory.CreateDirectory(dir);
                File.WriteAllText(LanguageFilePath, _languageCode);
            }
            catch
            {
                // Ignorer si le dossier utilisateur n'est pas accessible en écriture.
            }

            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(string.Empty));
        }
    }

    public bool IsArabic => _languageCode == "ar";
    public FlowDirection FlowDirection => IsArabic ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;
    public string LangToggleLabel => IsArabic ? "FR" : "العربية";

    public string T(string fr, string ar) => IsArabic ? ar : fr;

    public void ToggleLanguage() => LanguageCode = IsArabic ? "fr" : "ar";

    // En-tête & onglets
    public string AppTitle => T("SIG-ARIC", "SIG-ARIC");
    public string TabDashboard => T("Tableau", "لوحة القيادة");
    public string TabNetwork => T("Réseau", "الشبكة");
    public string TabDependencies => T("Dépendances", "الترابطات");
    public string TabSimulation => T("Simulation", "المحاكاة");
    public string TabContinuity => T("Continuité", "الاستمرارية");
    public string TabAssets => T("Actifs", "المنشآت");
    public string TabHistory => T("Historique", "السجل");

    // 1. Tableau de bord
    public string DashTitle => T("Tableau de bord territorial", "لوحة القيادة الترابية");
    public string BtnRefresh => T("Actualiser", "تحديث");
    public string KpiInfras => T("Infrastructures", "البنيات التحتية");
    public string KpiServices => T("Services essentiels", "الخدمات الأساسية");
    public string KpiDeps => T("Liens de dépendance", "روابط الترابط");
    public string KpiCycles => T("Services en boucle", "خدمات في حلقة");
    public string KpiQuality => T("Qualité moyenne", "متوسط الجودة");
    public string KpiMeasures => T("Mesures continuité", "إجراءات الاستمرارية");
    public string DashSectorTitle => T("Répartition par secteur", "التوزيع حسب القطاع");
    public string DashWilayaTitle => T("Répartition par wilaya", "التوزيع حسب الولاية");

    // 2. Réseau & WMS
    public string NetContextTitle => T("Contexte DEMO (rôle & wilaya)", "سياق التجربة (الدور والولاية)");
    public string LblRole => T("Rôle :", "الدور:");
    public string LblWilayaScope => T("Périmètre wilaya :", "نطاق الولاية:");
    public string BtnRefreshApi => T("Actualiser les données API", "تحديث بيانات الواجهة (API)");
    public string BtnLoadDbLayers => T("Charger couches PostgreSQL / Enterprise", "تحميل طبقات PostgreSQL / Enterprise");
    public string NetProjectionTitle => T("Projection directe du réseau sur la carte", "إسقاط الشبكة مباشرة على الخريطة");
    public string LblFilterNature => T("Filtrer par nature de lien :", "تصفية حسب طبيعة الرابط:");
    public string BtnDrawNetwork => T("Afficher le réseau sur la carte", "عرض الشبكة على الخريطة");
    public string BtnClearOverlays => T("Effacer les calques graphiques", "مسح الرسوم المؤقتة");
    public string LegendTitle => T("Légende des liens", "مفتاح الروابط");
    public string LegendPhysical => T("• Bleu : Flux physique (électricité, eau)", "• أزرق: تدفق مادي (كهرباء، ماء)");
    public string LegendCyber => T("• Violet : Télécoms / SCADA", "• بنفسجي: اتصالات / SCADA");
    public string LegendGeo => T("• Ambre : Co-localisation géographique", "• كهرماني: تجاور جغرافي");
    public string LegendOrg => T("• Sarcelle : Soutien organisationnel", "• تركوازي: دعم تنظيمي");
    public string LegendDashed => T("• Tirets : lien non encore validé", "• متقطع: رابط قيد التحقق");
    public string ExpWms => T("Couches WMS / GeoServer externes", "طبقات WMS / GeoServer خارجية");
    public string ColName => T("Nom", "الاسم");
    public string ColLayer => T("Couche", "الطبقة");
    public string ColVersion => T("Ver.", "الإصدار");
    public string BtnDeleteSelectedLayer => T("Supprimer la couche sélectionnée", "حذف الطبقة المحددة");
    public string LblAddWms => T("Enregistrer une nouvelle couche WMS :", "تسجيل طبقة WMS جديدة:");
    public string LblLabel => T("Libellé :", "التسمية:");
    public string LblWmsUrl => T("URL de base WMS (https://... ou localhost) :", "رابط WMS الأساسي:");
    public string LblWmsLayerName => T("Nom couche (LAYERS)", "اسم الطبقة (LAYERS)");
    public string LblVersion => T("Version", "الإصدار");
    public string BtnAddWms => T("Ajouter couche WMS", "إضافة طبقة WMS");

    // 3. Dépendances
    public string TraceTitle => T("Traçage interactif amont / aval", "التتبع التفاعلي المنبع / المصب");
    public string BtnTraceUp => T("Tracer Amont", "تتبع المنبع");
    public string BtnTraceDown => T("Tracer Aval", "تتبع المصب");
    public string ColLevel => T("Niv.", "المستوى");
    public string ColCode => T("Code", "الرمز");
    public string ColSector => T("Secteur", "القطاع");
    public string ColWeight => T("Poids", "الوزن");
    public string ColCycle => T("Cycle", "حلقة");
    public string CouplingTitle => T("Matrice de couplage inter-secteurs", "مصفوفة الترابط بين القطاعات");
    public string ColPair => T("Paire", "الثنائي");
    public string ColIntensity => T("Int.", "الشدة");
    public string ColDetail => T("Détail", "التفاصيل");
    public string DepsListTitle => T("Liens de dépendance existants", "روابط الترابط الحالية");
    public string ColUpstream => T("Amont", "المنبع");
    public string ColDownstream => T("Aval", "المصب");
    public string ColNature => T("Nature", "الطبيعة");
    public string ColStatus => T("Statut", "الحالة");
    public string BtnValidateLink => T("Valider lien", "تأكيد الرابط");
    public string BtnRejectLink => T("Rejeter lien", "رفض الرابط");
    public string ExpCreateDep => T("Créer une nouvelle dépendance", "إنشاء ترابط جديد");
    public string LblUpstreamService => T("Service amont :", "خدمة المنبع:");
    public string LblDownstreamService => T("Service aval :", "خدمة المصب:");
    public string LblNature => T("Nature :", "الطبيعة:");
    public string LblIntensity01 => T("Intensité (0-1)", "الشدة (0-1)");
    public string LblThreshold01 => T("Seuil (0-1)", "العتبة (0-1)");
    public string LblAutonomyH => T("Autonomie (h)", "الاستقلالية (سا)");
    public string LblRationale => T("Justification :", "المبرر:");
    public string BtnSaveDep => T("Enregistrer la dépendance", "حفظ الترابط");

    // 4. Simulation
    public string SimTitle => T("Paramètres de simulation déterministe", "إعدادات المحاكاة الحتمية");
    public string LblTargetService => T("Service cible :", "الخدمة المستهدفة:");
    public string LblPerturbationType => T("Type de perturbation :", "نوع الاضطراب:");
    public string LblDurationH => T("Durée (h)", "المدة (سا)");
    public string LblDegradPct => T("Dégrad. (%)", "التدهور (%)");
    public string LblHorizonH => T("Horizon (h)", "الأفق (سا)");
    public string ChkBackups => T("Secours", "بدائل احتياطية");
    public string ChkSubstitutions => T("Substitutions", "الاستبدال");
    public string ChkCompareReinforced => T("Comparer renforcé", "مقارنة معزز");
    public string ExpWeights => T("Pondérations des 8 dimensions", "أوزان الأبعاد الثمانية");
    public string DimRobustness => T("Robustesse", "المتانة");
    public string DimRedundancy => T("Redondance", "الوفرة والاحتياط");
    public string DimAdaptability => T("Adaptabilité", "القدرة على التكيف");
    public string DimSubstitutability => T("Substituabilité", "قابلية الاستبدال");
    public string DimContinuity => T("Continuité", "الاستمرارية");
    public string DimRecovery => T("Récupération", "التعافي");
    public string DimAccessibility => T("Accessibilité", "إمكانية الوصول");
    public string DimTemporal => T("Perf. temporelle", "الأداء الزمني");
    public string BtnReset => T("Réinitialiser", "إعادة ضبط");
    public string BtnRunSim => T("Lancer simulation + tracer cascade", "تشغيل المحاكاة ورسم السلسلة");
    public string BtnShowAll => T("Tout afficher", "عرض الكل");
    public string BtnExportMd => T("Exporter (.md)", "تصدير (.md)");
    public string CurveTitle => T("Courbe de performance territoriale Q(t)", "منحنى الأداء الترابي Q(t)");
    public string DimsTitle => T("8 dimensions de résilience", "أبعاد المرونة الثمانية");
    public string AffectedTitle => T("Services affectés", "الخدمات المتأثرة");
    public string ColService => T("Service", "الخدمة");
    public string ColMinPct => T("Min %", "أدنى %");
    public string ColThreshold => T("Seuil", "العتبة");
    public string ColMitigation => T("Atténuation", "التخفيف");
    public string BtnZoomService => T("Zoomer sur le service sélectionné", "تكبير على الخدمة المحددة");

    // 5. Continuité
    public string ContinuityTitle => T("Plan d’actions & mesures de continuité", "خطة العمل وإجراءات الاستمرارية");
    public string ColTitle => T("Intitulé", "العنوان");
    public string ColGainH => T("Gain (h)", "المكسب (سا)");
    public string LblChangeMeasureStatus => T("Changer le statut de la mesure sélectionnée", "تغيير حالة الإجراء المحدد");
    public string BtnUpdateStatus => T("Mettre à jour le statut", "تحديث الحالة");
    public string MeasureLifecycleHint => T(
        "Cycle de vie : PROPOSED → APPROVED → IN_PROGRESS → DEPLOYED",
        "دورة الحياة: PROPOSED ← APPROVED ← IN_PROGRESS ← DEPLOYED");

    // 6. Actifs & Audit
    public string AssetsTitle => T("Infrastructures critiques", "البنيات التحتية الحساسة");
    public string BtnExportGeoJson => T("Exporter GeoJSON", "تصدير GeoJSON");
    public string SearchTooltip => T("Rechercher par nom, code, secteur ou commune", "البحث بالاسم أو الرمز أو القطاع أو البلدية");
    public string ColQuality => T("Qual.", "الجودة");
    public string BtnZoom => T("Zoomer", "تكبير");
    public string BtnValidate => T("Valider", "تأكيد");
    public string BtnReject => T("Rejeter", "رفض");
    public string ExpCreateInfra => T("Ajouter une infrastructure", "إضافة بنية تحتية");
    public string LblName => T("Nom :", "الاسم:");
    public string LblSector => T("Secteur", "القطاع");
    public string LblWilayaCode => T("Code wilaya (ex. 16, 31)", "رمز الولاية (مثال: 16، 31)");
    public string LblLon => T("Lon (WGS84)", "خط الطول (WGS84)");
    public string LblLat => T("Lat (WGS84)", "خط العرض (WGS84)");
    public string LblClassification => T("Classification :", "التصنيف الأمني:");
    public string BtnCreateInfra => T("Créer l’infrastructure", "إنشاء البنية التحتية");
    public string ExpImport => T("Importer CSV / GeoJSON contrôlé", "استيراد CSV / GeoJSON مراقب");
    public string BtnBrowse => T("Parcourir…", "استعراض…");
    public string LblSourceLabel => T("Libellé source :", "مصدر البيانات:");
    public string ChkMarkAsReal => T("Marquer comme données réelles (non synthétiques)", "وسم كبيانات فعلية (غير اصطناعية)");
    public string BtnDryRun => T("Tester (dry-run)", "فحص تجريبي");
    public string BtnImport => T("Importer", "استيراد");
    public string AuditTitle => T("Journal d’audit récent", "سجل التدقيق الأخير");
    public string ColAction => T("Action", "الإجراء");
    public string ColRole => T("Rôle", "الدور");
    public string ColOutcome => T("Résultat", "النتيجة");
    public string ColSummary => T("Résumé", "الملخص");

    // 7. Historique
    public string HistoryTitle => T("Simulations récentes (serveur)", "عمليات المحاكاة الأخيرة");
    public string ColScenario => T("Scénario", "السيناريو");
    public string ColScore => T("Score", "الدرجة");
    public string ColCrit => T("Crit.", "حرج");
    public string ColCascade => T("Cascade", "التسلسل");
    public string BtnReloadRun => T("Recharger cette simulation sur la carte", "إعادة تحميل المحاكاة على الخريطة");
}
