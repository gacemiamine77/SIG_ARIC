# -*- coding: utf-8 -*-
"""
Crée le schéma de la géodatabase GDB_Infrastructures_Critiques (structure
fusionnée : structure d'origine + corrections), pour ArcGIS Pro.

Exécution : fenêtre Python d'ArcGIS Pro, un notebook, ou
    "C:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\scripts\\propy.bat" creer_gdb_infrastructures_critiques.py

1. Modifier le bloc CONFIG (dossier, EPSG UTM de la zone d'étude).
2. Lancer une fois : le schéma complet (toutes phases) est créé, vide.
3. Après chargement des données : construire_index_actifs().

Fonctionne avec une licence ArcGIS Pro Basic. Topologie, règles attributaires
et réseaux (Standard/Advanced, Network Analyst) : phases ultérieures.
"""
import os
import arcpy

# ---------------------------------------------------------------- CONFIG
DOSSIER = r"C:\SIG\Resilience"
NOM_GDB = "GDB_Infrastructures_Critiques.gdb"
EPSG = 32631            # WGS 84 / UTM 31N. 32630 = 30N, 32632 = 32N
ECRASER = False         # True supprime une gdb existante du même nom
# -----------------------------------------------------------------------

arcpy.env.overwriteOutput = ECRASER
GDB = os.path.join(DOSSIER, NOM_GDB)
SR = arcpy.SpatialReference(EPSG)

# ------------------------------------------------------------- DOMAINES
# nom: (type, description, {code: libellé})
DOMAINES = {
    "dom_Secteur": ("TEXT", "القطاع", {
        "ENE": "الطاقة", "EAU": "المياه", "SAN": "الصحة", "TEL": "الاتصالات",
        "TRA": "النقل", "PCV": "الحماية المدنية", "ALI": "التغذية"}),
    "dom_Etat": ("SHORT", "حالة التشغيل", {
        1: "في الخدمة", 2: "متدهورة", 3: "خارج الخدمة", 4: "قيد الإنجاز"}),
    "dom_Criticite": ("SHORT", "درجة الحرجية", {
        1: "ضعيفة", 2: "محدودة", 3: "متوسطة", 4: "عالية", 5: "حيوية وطنياً"}),
    "dom_OuiNon": ("SHORT", "نعم/لا", {0: "لا", 1: "نعم", 9: "غير معروف"}),
    "dom_Redondance": ("SHORT", "التكرار", {
        0: "لا يوجد", 1: "جزئي", 2: "N-1", 9: "غير معروف"}),
    "dom_EtatPhysique": ("SHORT", "الحالة المادية", {
        1: "سيئة", 2: "متدهورة", 3: "مقبولة", 4: "جيدة", 5: "ممتازة"}),
    "dom_Norme": ("SHORT", "قواعد البناء", {
        1: "قبل RPA 99", 2: "RPA 99", 3: "RPA 99/2003", 9: "غير معروف"}),
    "dom_QualiteDonnee": ("SHORT", "جودة المعطيات", {
        1: "رسمي من المشغّل", 2: "مسح ميداني", 3: "مصدر مفتوح", 4: "مقدَّر"}),
    "dom_Sensibilite": ("SHORT", "مستوى الحساسية", {
        1: "عام", 2: "استعمال داخلي", 3: "نشر محدود", 4: "سري"}),
    "dom_Phase": ("SHORT", "مرحلة الإدخال", {
        1: "المرحلة التجريبية", 2: "التوسع القطاعي", 3: "التحليل الشبكي"}),
    "dom_UniteCapacite": ("TEXT", "وحدة الطاقة الاسمية", {
        "MW": "ميغاواط", "MVA": "ميغافولط أمبير", "m3_j": "متر مكعب/يوم",
        "LIT": "سرير", "VEH_J": "مركبة/يوم", "T": "طن"}),
    "dom_TypeAlea": ("TEXT", "نوع الخطر", {
        "INO": "فيضان", "SEI": "زلزال", "GLI": "انزلاق", "FEU": "حريق غابات",
        "POL": "تلوث", "SEC": "جفاف", "TEC": "حادث تقني", "CYB": "هجوم سيبراني"}),
    "dom_NiveauAlea": ("SHORT", "مستوى الخطر", {
        1: "ضعيف", 2: "متوسط", 3: "مرتفع", 4: "مرتفع جداً"}),
    "dom_TypeRessource": ("TEXT", "نوع المورد", {
        "ELEC": "كهرباء", "EAU": "ماء", "CARB": "وقود", "TELECOM": "اتصالات",
        "DONNEES": "معطيات", "TRANSP": "نقل", "PERS": "مستخدمون", "PIECES": "قطع غيار"}),
    "dom_TypeInterdep": ("SHORT", "نوع الترابط", {
        1: "مادي", 2: "سيبراني", 3: "جغرافي", 4: "منطقي"}),
    "dom_Degre": ("SHORT", "درجة الاعتماد", {1: "ضعيفة", 2: "متوسطة", 3: "قوية"}),
    "dom_Confiance": ("SHORT", "درجة الثقة", {
        1: "موثقة", 2: "مصرَّح بها من المشغّل", 3: "مقابلة", 4: "مفترضة"}),
    "dom_EtatDommage": ("SHORT", "حالة الضرر", {
        0: "لا ضرر", 1: "طفيف", 2: "متوسط", 3: "شديد", 4: "انهيار كامل"}),
    "dom_Dimension": ("TEXT", "البعد", {
        "ROB": "المتانة", "RED": "التكرار", "RES": "الموارد", "RAP": "سرعة التعافي",
        "DEP": "الاعتمادية", "INT": "الترابط", "ORG": "التنظيم والحوكمة",
        "OBS": "الرصد والمتابعة", "EXP": "التعرض", "VUL": "الهشاشة",
        "CRI": "الحرجية", "GLO": "الصمود الكلي"}),
    "dom_Priorite": ("SHORT", "الأولوية", {
        1: "أولوية قصوى", 2: "مراقبة وصيانة", 3: "تحسين لاحق", 4: "لا تدخل عاجل"}),
    "dom_StatutIndic": ("SHORT", "حالة المؤشر", {1: "متوفر", 2: "من الواجب تكوينه"}),
    "dom_CategorieNS": ("SHORT", "فئة الأصل غير المكاني", {
        1: "نظام SCADA / مراقبة", 2: "نظام معلومات", 3: "فريق تدخل",
        4: "مخزون قطع", 5: "عقد مساعدة متبادلة"}),
}

# ------------------------------------------------- DATASETS / COUCHES
DATASETS = ["DS_Reference", "DS_Energie", "DS_Eau", "DS_Sante", "DS_Telecom",
            "DS_Transport", "DS_ProtectionCivile", "DS_Alimentation",
            "DS_Aleas", "DS_Analyse"]

# (dataset, nom, alias, géométrie, secteur ou None, phase)
COUCHES = [
    ("DS_Reference", "Ref_ZoneEtude", "منطقة الدراسة", "POLYGON", None, 1),
    ("DS_Reference", "Ref_Wilaya", "الولايات", "POLYGON", None, 1),
    ("DS_Reference", "Ref_Commune", "البلديات", "POLYGON", None, 1),
    ("DS_Reference", "Ref_ZonesHumides", "المناطق الرطبة", "POLYGON", None, 2),
    ("DS_Energie", "Energie_Centrales", "محطات توليد الكهرباء", "POINT", "ENE", 1),
    ("DS_Energie", "Energie_Postes", "محطات التحويل", "POINT", "ENE", 1),
    ("DS_Energie", "Energie_Lignes", "خطوط النقل والتوزيع", "POLYLINE", "ENE", 1),
    ("DS_Energie", "Energie_Dispatching", "مراكز التوزيع والتحكم", "POINT", "ENE", 1),
    ("DS_Energie", "Energie_Gaz", "منشآت الغاز", "POINT", "ENE", 2),
    ("DS_Energie", "Energie_Canalisations", "أنابيب الغاز والمحروقات", "POLYLINE", "ENE", 2),
    ("DS_Energie", "Energie_DepotsCarburant", "مستودعات المحروقات", "POINT", "ENE", 2),
    ("DS_Eau", "Eau_Ressources", "مصادر المياه", "POINT", "EAU", 1),
    ("DS_Eau", "Eau_Stations", "محطات المعالجة والتصفية", "POINT", "EAU", 1),
    ("DS_Eau", "Eau_StationsPompage", "محطات الضخ", "POINT", "EAU", 1),
    ("DS_Eau", "Eau_Reservoirs", "الخزانات", "POINT", "EAU", 1),
    ("DS_Eau", "Eau_Conduites", "قنوات الجلب", "POLYLINE", "EAU", 1),
    ("DS_Eau", "Eau_STEP", "محطات التطهير", "POINT", "EAU", 2),
    ("DS_Eau", "Eau_CET", "مراكز الردم التقني", "POLYGON", "EAU", 2),
    ("DS_Sante", "Sante_Hopitaux", "المستشفيات", "POINT", "SAN", 2),
    ("DS_Sante", "Sante_Centres", "المراكز الصحية", "POINT", "SAN", 2),
    ("DS_Telecom", "Telecom_Centraux", "المبادلات ومراكز البيانات", "POINT", "TEL", 2),
    ("DS_Telecom", "Telecom_Relais", "محطات الترحيل", "POINT", "TEL", 2),
    ("DS_Telecom", "Telecom_Fibre", "الألياف البصرية", "POLYLINE", "TEL", 2),
    ("DS_Transport", "Transport_Routes", "الطرق", "POLYLINE", "TRA", 1),
    ("DS_Transport", "Transport_OuvragesArt", "الجسور والمنشآت الفنية", "POINT", "TRA", 1),
    ("DS_Transport", "Transport_VoiesFerrees", "السكك الحديدية", "POLYLINE", "TRA", 2),
    ("DS_Transport", "Transport_Gares", "المحطات", "POINT", "TRA", 2),
    ("DS_Transport", "Transport_Ports", "الموانئ", "POLYGON", "TRA", 2),
    ("DS_Transport", "Transport_Aeroports", "المطارات", "POLYGON", "TRA", 2),
    ("DS_ProtectionCivile", "PC_Unites", "وحدات الحماية المدنية", "POINT", "PCV", 1),
    ("DS_ProtectionCivile", "PC_Abris", "مراكز الإيواء", "POINT", "PCV", 2),
    ("DS_Alimentation", "Alim_Silos", "مخازن الحبوب", "POINT", "ALI", 2),
    ("DS_Alimentation", "Alim_Entrepots", "المستودعات والتبريد", "POINT", "ALI", 2),
    ("DS_Alimentation", "Alim_Cooperatives", "التعاونيات", "POINT", "ALI", 2),
    ("DS_Aleas", "Alea_Inondation", "مناطق الفيضان", "POLYGON", None, 1),
    ("DS_Aleas", "Alea_Seisme", "المناطق الزلزالية", "POLYGON", None, 1),
    ("DS_Aleas", "Alea_Glissement", "مناطق الانزلاق", "POLYGON", None, 2),
    ("DS_Aleas", "Alea_FeuxForet", "مناطق خطر الحرائق", "POLYGON", None, 2),
    ("DS_Aleas", "Alea_Pollution", "مناطق التلوث", "POLYGON", None, 2),
    ("DS_Aleas", "Incidents", "سجل الحوادث والانقطاعات", "POINT", None, 1),
    ("DS_Analyse", "Zones_Desservies", "المناطق المخدومة", "POLYGON", None, 1),
    ("DS_Analyse", "Liens_Dependance", "روابط الاعتمادية", "POLYLINE", None, 1),
    ("DS_Analyse", "Grille_Resilience", "شبكة الصمود المجمّعة", "POLYGON", None, 3),
]

# [nom, type, alias, longueur, défaut, domaine]  (format AddFields)
CHAMPS_ACTIFS = [
    ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
    ["Nom", "TEXT", "الاسم", 150, None, None],
    ["Nom_Fr", "TEXT", "الاسم بالفرنسية", 150, None, None],
    ["Secteur", "TEXT", "القطاع", 3, None, "dom_Secteur"],
    ["Type_Actif", "SHORT", "نوع الأصل", None, None, None],
    ["Code_Wilaya", "TEXT", "رمز الولاية", 2, None, None],
    ["Code_Commune", "TEXT", "رمز البلدية", 4, None, None],
    ["Etat", "SHORT", "الحالة", None, 1, "dom_Etat"],
    ["Etat_Physique", "SHORT", "الحالة المادية", None, None, "dom_EtatPhysique"],
    ["Criticite", "SHORT", "درجة الحرجية", None, None, "dom_Criticite"],
    ["Strategique", "SHORT", "استراتيجي", None, 0, "dom_OuiNon"],
    ["Capacite", "DOUBLE", "الطاقة الاسمية", None, None, None],
    ["Unite_Capacite", "TEXT", "وحدة الطاقة", 10, None, "dom_UniteCapacite"],
    ["Pop_Desservie", "LONG", "السكان المخدومون", None, None, None],
    ["Annee_Service", "SHORT", "سنة دخول الخدمة", None, None, None],
    ["Norme", "SHORT", "قواعد البناء", None, 9, "dom_Norme"],
    ["Redondance", "SHORT", "التكرار", None, 9, "dom_Redondance"],
    ["Nb_Alternatives", "SHORT", "عدد البدائل", None, None, None],
    ["Secours_Energie", "SHORT", "مصدر طاقة احتياطي", None, 9, "dom_OuiNon"],
    ["Autonomie_h", "DOUBLE", "الاستقلالية (ساعات)", None, None, None],
    ["Plan_Continuite", "SHORT", "خطة استمرارية", None, 9, "dom_OuiNon"],
    ["Telesurveillance", "SHORT", "مراقبة عن بعد", None, 9, "dom_OuiNon"],
    ["Delai_Retablissement_j", "DOUBLE", "مهلة الاستعادة (أيام)", None, None, None],
    ["Operateur", "TEXT", "المشغّل", 100, None, None],
    ["Source", "TEXT", "المصدر", 100, None, None],
    ["Date_MAJ", "DATE", "تاريخ صلاحية المعطى", None, None, None],
    ["Qualite_Donnee", "SHORT", "جودة المعطيات", None, None, "dom_QualiteDonnee"],
    ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, 2, "dom_Sensibilite"],
    ["Phase_Saisie", "SHORT", "مرحلة الإدخال", None, 1, "dom_Phase"],
    ["Score_Resilience", "DOUBLE", "مؤشر الصمود (للعرض)", None, None, None],
]

CHAMPS_REF = [
    ["Code", "TEXT", "الرمز", 4, None, None],
    ["Nom", "TEXT", "الاسم", 100, None, None],
    ["Nom_Fr", "TEXT", "الاسم بالفرنسية", 100, None, None],
    ["Population", "LONG", "عدد السكان", None, None, None],
    ["Annee_Pop", "SHORT", "سنة الإحصاء", None, None, None],
]

CHAMPS_ALEA = [
    ["Type_Alea", "TEXT", "نوع الخطر", 3, None, "dom_TypeAlea"],
    ["Niveau_Alea", "SHORT", "مستوى الخطر", None, None, "dom_NiveauAlea"],
    ["Periode_Retour_ans", "SHORT", "فترة الرجوع (سنة)", None, None, None],
    ["Intensite", "DOUBLE", "الشدة", None, None, None],
    ["Unite_Intensite", "TEXT", "وحدة الشدة", 10, None, None],
    ["ID_Scenario", "TEXT", "معرّف السيناريو", 20, None, None],
    ["Source", "TEXT", "المصدر", 100, None, None],
    ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, 1, "dom_Sensibilite"],
    ["Phase_Saisie", "SHORT", "مرحلة الإدخال", None, 1, "dom_Phase"],
]

CHAMPS_SPECIFIQUES = {
    "Ref_ZonesHumides": [
        ["Nom", "TEXT", "الاسم", 100, None, None],
        ["Statut", "TEXT", "الوضع القانوني", 50, None, None],
        ["Source", "TEXT", "المصدر", 100, None, None],
    ],
    "Incidents": [
        ["ID_Incident", "TEXT", "معرّف الحادث", 20, None, None],
        ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
        ["Type_Alea", "TEXT", "نوع الخطر", 3, None, "dom_TypeAlea"],
        ["Date_Debut", "DATE", "بداية الانقطاع", None, None, None],
        ["Date_Fin", "DATE", "نهاية الانقطاع", None, None, None],
        ["Duree_h", "DOUBLE", "المدة (ساعات)", None, None, None],
        ["Etat_Dommage", "SHORT", "حالة الضرر", None, None, "dom_EtatDommage"],
        ["Pop_Affectee", "LONG", "السكان المتأثرون", None, None, None],
        ["Description", "TEXT", "الوصف", 255, None, None],
        ["Source", "TEXT", "المصدر", 100, None, None],
        ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, 3, "dom_Sensibilite"],
    ],
    "Zones_Desservies": [
        ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
        ["Pop_Desservie", "LONG", "السكان المخدومون", None, None, None],
        ["Methode", "TEXT", "طريقة الرسم", 50, None, None],
    ],
    "Liens_Dependance": [
        ["ID_Dependance", "TEXT", "معرّف الاعتمادية", 20, None, None],
        ["ID_Amont", "TEXT", "الأصل المزوِّد", 20, None, None],
        ["ID_Aval", "TEXT", "الأصل المعتمد", 20, None, None],
        ["Type_Ressource", "TEXT", "نوع المورد", 10, None, "dom_TypeRessource"],
        ["Degre", "SHORT", "الدرجة", None, None, "dom_Degre"],
    ],
    "Grille_Resilience": [
        ["ID_Cellule", "TEXT", "معرّف الخلية", 20, None, None],
        ["ID_Scenario", "TEXT", "معرّف السيناريو", 20, None, None],
        ["Nb_Actifs", "SHORT", "عدد الأصول", None, None, None],
        ["Score_Moyen", "DOUBLE", "متوسط الصمود", None, None, None],
        ["Score_Min", "DOUBLE", "أدنى صمود", None, None, None],
    ],
}

# Sous-types sur Type_Actif : {couche: {code: libellé}}
SOUS_TYPES = {
    "Energie_Centrales": {1: "حرارية بالغاز", 2: "دورة مركبة", 3: "شمسية", 4: "رياح", 5: "ديزل"},
    "Energie_Postes": {1: "نقل 400/220 kV", 2: "نقل 220/60 kV", 3: "توزيع 60/30 kV", 4: "توزيع 30/10 kV"},
    "Eau_Ressources": {1: "سد", 2: "بئر", 3: "محطة تحلية", 4: "منبع"},
    "Transport_Routes": {1: "طريق سيارة", 2: "طريق وطني", 3: "طريق ولائي", 4: "طريق بلدي"},
    "Transport_OuvragesArt": {1: "جسر", 2: "ممر علوي", 3: "نفق", 4: "منشأة عبور واد"},
    "Sante_Hopitaux": {1: "مركز استشفائي جامعي", 2: "مؤسسة استشفائية عمومية", 3: "مؤسسة متخصصة", 4: "خاص"},
    "PC_Unites": {1: "مديرية ولائية", 2: "وحدة رئيسية", 3: "وحدة ثانوية", 4: "مركز متقدم"},
}

# --------------------------------------------------------------- TABLES
TABLES = {
    "Dependances": ("الاعتمادية والترابط", [
        ["ID_Dependance", "TEXT", "معرّف الاعتمادية", 20, None, None],
        ["ID_Amont", "TEXT", "الأصل المزوِّد", 20, None, None],
        ["ID_Aval", "TEXT", "الأصل المعتمد", 20, None, None],
        ["Type_Ressource", "TEXT", "نوع المورد", 10, None, "dom_TypeRessource"],
        ["Type_Interdependance", "SHORT", "نوع الترابط", None, 1, "dom_TypeInterdep"],
        ["Degre", "SHORT", "درجة الاعتماد", None, None, "dom_Degre"],
        ["Part_Fonction", "DOUBLE", "جزء الوظيفة المفقود (0-1)", None, None, None],
        ["Delai_Tolerance_h", "DOUBLE", "مهلة التحمل (ساعات)", None, None, None],
        ["Substitut", "SHORT", "يوجد بديل", None, 9, "dom_OuiNon"],
        ["ID_Substitut", "TEXT", "الأصل البديل", 20, None, None],
        ["Delai_Bascule_h", "DOUBLE", "زمن التحول إلى البديل (ساعات)", None, None, None],
        ["Source", "TEXT", "المصدر", 100, None, None],
        ["Confiance", "SHORT", "درجة الثقة", None, None, "dom_Confiance"],
        ["Date_MAJ", "DATE", "تاريخ التحديث", None, None, None],
        ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, 3, "dom_Sensibilite"],
    ]),
    "Scenarios": ("السيناريوهات", [
        ["ID_Scenario", "TEXT", "معرّف السيناريو", 20, None, None],
        ["Type_Alea", "TEXT", "نوع الخطر", 3, None, "dom_TypeAlea"],
        ["Periode_Retour_ans", "SHORT", "فترة الرجوع (سنة)", None, None, None],
        ["Mesure_Intensite", "TEXT", "مقياس الشدة", 30, None, None],
        ["Unite", "TEXT", "الوحدة", 10, None, None],
        ["Duree_Perturbation_h", "DOUBLE", "مدة الاضطراب (ساعات)", None, None, None],
        ["Raster", "TEXT", "الطبقة الشبكية", 100, None, None],
        ["Description", "TEXT", "الوصف", 255, None, None],
    ]),
    "Exposition": ("التعرض", [
        ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
        ["ID_Scenario", "TEXT", "معرّف السيناريو", 20, None, None],
        ["Intensite", "DOUBLE", "الشدة في الموقع", None, None, None],
        ["Niveau_Alea", "SHORT", "مستوى الخطر", None, None, "dom_NiveauAlea"],
        ["Etat_Dommage", "SHORT", "حالة الضرر المتوقعة", None, None, "dom_EtatDommage"],
        ["Prob_Dommage", "DOUBLE", "احتمال الضرر", None, None, None],
    ]),
    "Fragilite": ("منحنيات الهشاشة", [
        ["ID_Courbe", "TEXT", "المعرّف", 20, None, None],
        ["Classe_Actif", "TEXT", "صنف الأصل", 30, None, None],
        ["Type_Alea", "TEXT", "نوع الخطر", 3, None, "dom_TypeAlea"],
        ["Etat_Dommage", "SHORT", "حالة الضرر", None, None, "dom_EtatDommage"],
        ["Mediane", "DOUBLE", "الوسيط", None, None, None],
        ["Beta", "DOUBLE", "الانحراف اللوغاريتمي", None, None, None],
        ["Source", "TEXT", "المرجع", 100, None, None],
    ]),
    "Retablissement": ("دوال الاستعادة", [
        ["Classe_Actif", "TEXT", "صنف الأصل", 30, None, None],
        ["Etat_Dommage", "SHORT", "حالة الضرر", None, None, "dom_EtatDommage"],
        ["Jours_50pct", "DOUBLE", "أيام لاستعادة 50%", None, None, None],
        ["Jours_100pct", "DOUBLE", "أيام لاستعادة 100%", None, None, None],
        ["Source", "TEXT", "المرجع", 100, None, None],
    ]),
    "Indicateurs_Def": ("قاموس المؤشرات", [
        ["Code_Indicateur", "TEXT", "رمز المؤشر", 20, None, None],
        ["Nom", "TEXT", "اسم المؤشر", 150, None, None],
        ["Dimension", "TEXT", "البعد", 3, None, "dom_Dimension"],
        ["Definition", "TEXT", "التعريف", 255, None, None],
        ["Question_Cle", "TEXT", "السؤال المفتاحي", 255, None, None],
        ["Unite", "TEXT", "الوحدة", 20, None, None],
        ["Formule", "TEXT", "الصيغة", 255, None, None],
        ["Sens", "SHORT", "الاتجاه (+1/-1)", None, 1, None],
        ["Poids", "DOUBLE", "الوزن", None, None, None],
        ["Source_Donnees", "TEXT", "مصدر المعطيات", 100, None, None],
        ["Frequence_MAJ", "TEXT", "تواتر التحديث", 30, None, None],
        ["Responsable", "TEXT", "المسؤول", 100, None, None],
        ["Seuil_Alerte", "DOUBLE", "عتبة الإنذار", None, None, None],
        ["Statut", "SHORT", "الحالة", None, 2, "dom_StatutIndic"],
        ["Secteurs", "TEXT", "القطاعات المعنية", 40, "ALL", None],
    ]),
    "Indicateurs": ("قيم المؤشرات", [
        ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
        ["ID_Scenario", "TEXT", "معرّف السيناريو", 20, None, None],
        ["Code_Indicateur", "TEXT", "رمز المؤشر", 20, None, None],
        ["Valeur_Brute", "DOUBLE", "القيمة الخام", None, None, None],
        ["Valeur_Norm", "DOUBLE", "القيمة المعيارية", None, None, None],
        ["Date_Calcul", "DATE", "تاريخ الحساب", None, None, None],
    ]),
    "Scores": ("النتائج", [
        ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
        ["ID_Scenario", "TEXT", "معرّف السيناريو", 20, None, None],
        ["Dimension", "TEXT", "البعد", 3, None, "dom_Dimension"],
        ["Score", "DOUBLE", "النتيجة", None, None, None],
        ["Nb_Indic_Manquants", "SHORT", "مؤشرات ناقصة", None, None, None],
        ["Priorite", "SHORT", "الأولوية (مصفوفة الحرجية × الصمود)", None, None, "dom_Priorite"],
        ["Version_Ponderation", "TEXT", "نسخة الأوزان", 20, None, None],
        ["Date_Calcul", "DATE", "تاريخ الحساب", None, None, None],
    ]),
    "Actifs_NonSpatiaux": ("الأصول غير المكانية", [
        ["ID_Element", "TEXT", "المعرّف", 20, None, None],
        ["ID_Actif", "TEXT", "الموقع المرتبط", 20, None, None],
        ["Categorie", "SHORT", "الفئة", None, None, "dom_CategorieNS"],
        ["Description", "TEXT", "الوصف", 255, None, None],
        ["Capacite", "TEXT", "القدرة / الحجم", 100, None, None],
        ["Criticite", "SHORT", "درجة الحرجية", None, None, "dom_Criticite"],
        ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, 3, "dom_Sensibilite"],
    ]),
}

INDEX = "Index_Actifs"   # racine de la gdb : pivot de toutes les relations
CHAMPS_INDEX = [
    ["ID_Actif", "TEXT", "معرّف الأصل", 20, None, None],
    ["Secteur", "TEXT", "القطاع", 3, None, "dom_Secteur"],
    ["Couche_Source", "TEXT", "الطبقة الأصلية", 50, None, None],
    ["Nom", "TEXT", "الاسم", 150, None, None],
    ["Criticite", "SHORT", "درجة الحرجية", None, None, "dom_Criticite"],
    ["Score_Resilience", "DOUBLE", "مؤشر الصمود", None, None, None],
    ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, None, "dom_Sensibilite"],
]

# (nom, origine, destination, type, clé origine, clé étrangère, libellé aller, libellé retour)
RELATIONS = [
    ("REL_Actif_DepAmont", INDEX, "Dependances", "SIMPLE", "ID_Actif", "ID_Amont", "يزوّد", "يعتمد على"),
    ("REL_Actif_DepAval", INDEX, "Dependances", "SIMPLE", "ID_Actif", "ID_Aval", "يعتمد على", "يزوّد"),
    ("REL_Actif_Exposition", INDEX, "Exposition", "COMPOSITE", "ID_Actif", "ID_Actif", "التعرض", "الأصل"),
    ("REL_Actif_Indicateurs", INDEX, "Indicateurs", "COMPOSITE", "ID_Actif", "ID_Actif", "المؤشرات", "الأصل"),
    ("REL_Actif_Scores", INDEX, "Scores", "COMPOSITE", "ID_Actif", "ID_Actif", "النتائج", "الأصل"),
    ("REL_Actif_NonSpatiaux", INDEX, "Actifs_NonSpatiaux", "SIMPLE", "ID_Actif", "ID_Actif", "المكونات", "الموقع"),
    ("REL_Actif_Incidents", INDEX, r"DS_Aleas\Incidents", "SIMPLE", "ID_Actif", "ID_Actif", "الحوادث", "الأصل"),
    ("REL_Scenario_Exposition", "Scenarios", "Exposition", "SIMPLE", "ID_Scenario", "ID_Scenario", "التعرض", "السيناريو"),
    ("REL_IndicDef_Indicateurs", "Indicateurs_Def", "Indicateurs", "SIMPLE", "Code_Indicateur", "Code_Indicateur", "القيم", "التعريف"),
]


def log(msg):
    arcpy.AddMessage(msg)
    print(msg)


def chemin(dataset, nom):
    return os.path.join(GDB, dataset, nom) if dataset else os.path.join(GDB, nom)


def creer_gdb():
    if arcpy.Exists(GDB):
        if not ECRASER:
            raise RuntimeError(f"{GDB} existe déjà. Mettre ECRASER = True pour la recréer.")
        arcpy.management.Delete(GDB)
    arcpy.management.CreateFileGDB(DOSSIER, NOM_GDB)
    log(f"Géodatabase créée : {GDB}")


def creer_domaines():
    for nom, (ftype, desc, valeurs) in DOMAINES.items():
        arcpy.management.CreateDomain(GDB, nom, desc, ftype, "CODED")
        for code, libelle in valeurs.items():
            arcpy.management.AddCodedValueToDomain(GDB, nom, code, libelle)
    log(f"Domaines : {len(DOMAINES)}")


def ajouter_champs(table, champs):
    arcpy.management.AddFields(table, champs)
    for nom, _t, _a, _l, defaut, _d in champs:
        if defaut is not None:
            arcpy.management.AssignDefaultToField(table, nom, defaut)


def creer_couches():
    for ds in DATASETS:
        arcpy.management.CreateFeatureDataset(GDB, ds, SR)
    for ds, nom, alias, geom, secteur, _phase in COUCHES:
        arcpy.management.CreateFeatureclass(
            os.path.join(GDB, ds), nom, geom, spatial_reference=SR, out_alias=alias)
        p = chemin(ds, nom)
        if secteur:
            ajouter_champs(p, CHAMPS_ACTIFS)
            arcpy.management.AssignDefaultToField(p, "Secteur", secteur)
        elif nom in CHAMPS_SPECIFIQUES:
            ajouter_champs(p, CHAMPS_SPECIFIQUES[nom])
        elif ds == "DS_Reference":
            ajouter_champs(p, CHAMPS_REF)
        else:
            ajouter_champs(p, CHAMPS_ALEA)
        log(f"  {ds}\\{nom}")
    arcpy.management.CreateFeatureclass(
        GDB, INDEX, "POINT", spatial_reference=SR, out_alias="فهرس الأصول")
    ajouter_champs(chemin(None, INDEX), CHAMPS_INDEX)
    log(f"Couches : {len(COUCHES) + 1}")


def creer_sous_types():
    chemins = {nom: chemin(ds, nom) for ds, nom, *_ in COUCHES}
    for nom, codes in SOUS_TYPES.items():
        p = chemins[nom]
        arcpy.management.SetSubtypeField(p, "Type_Actif")
        for code, libelle in codes.items():
            arcpy.management.AddSubtype(p, code, libelle)
        arcpy.management.SetDefaultSubtype(p, min(codes))
    log(f"Sous-types sur {len(SOUS_TYPES)} couches")


def creer_tables():
    for nom, (alias, champs) in TABLES.items():
        arcpy.management.CreateTable(GDB, nom, out_alias=alias)
        ajouter_champs(os.path.join(GDB, nom), champs)
    log(f"Tables : {len(TABLES)}")


def activer_suivi():
    elements = [chemin(ds, n) for ds, n, *_ in COUCHES]
    elements += [chemin(None, INDEX)] + [os.path.join(GDB, t) for t in TABLES]
    arcpy.management.AddGlobalIDs(elements)
    for e in elements:
        arcpy.management.EnableEditorTracking(
            e, "created_user", "created_date", "last_edited_user",
            "last_edited_date", "ADD_FIELDS", "UTC")
    log("GlobalID et suivi des modifications activés")


def creer_relations():
    for nom, orig, dest, rtype, pk, fk, aller, retour in RELATIONS:
        p_orig, p_dest = os.path.join(GDB, orig), os.path.join(GDB, dest)
        # Une couche dans un dataset peut exiger la relation dans ce dataset :
        # essai à la racine, puis dans le dataset.
        cibles = [os.path.join(GDB, nom)]
        for p in (orig, dest):
            if "\\" in p:
                cibles.append(os.path.join(GDB, p.split("\\")[0], nom))
        for sortie in cibles:
            try:
                arcpy.management.CreateRelationshipClass(
                    p_orig, p_dest, sortie, rtype, aller, retour, "NONE",
                    "ONE_TO_MANY", "NONE", pk, fk)
                log(f"  {sortie}")
                break
            except arcpy.ExecuteError:
                if sortie == cibles[-1]:
                    raise
    log(f"Relations : {len(RELATIONS)}")


def construire_index_actifs():
    """(Re)remplit Index_Actifs : un point par actif de toutes les couches sectorielles."""
    index = chemin(None, INDEX)
    arcpy.management.TruncateTable(index)
    n, doublons, vus = 0, [], set()
    champs = ["SHAPE@", "ID_Actif", "Secteur", "Nom", "Criticite",
              "Score_Resilience", "Niveau_Sensibilite"]
    with arcpy.da.InsertCursor(index, champs + ["Couche_Source"]) as ins:
        for ds, nom, _a, geom, secteur, _p in COUCHES:
            if not secteur:
                continue
            with arcpy.da.SearchCursor(chemin(ds, nom), champs) as cur:
                for forme, *attrs in cur:
                    if forme is None:
                        continue
                    if attrs[0] in vus:
                        doublons.append(attrs[0])
                    vus.add(attrs[0])
                    if geom == "POLYLINE":
                        pt = forme.positionAlongLine(0.5, True)
                    elif geom == "POLYGON":
                        pt = arcpy.PointGeometry(forme.labelPoint, SR)
                    else:
                        pt = forme
                    ins.insertRow([pt] + attrs + [nom])
                    n += 1
    log(f"Index_Actifs : {n} actifs")
    if doublons:
        arcpy.AddWarning(f"ID_Actif en double ({len(doublons)}) : {sorted(set(doublons))[:20]}")


def main():
    creer_gdb()
    creer_domaines()
    creer_couches()
    creer_sous_types()
    creer_tables()
    activer_suivi()
    creer_relations()
    log("Terminé. Charger les données, puis lancer construire_index_actifs().")


if __name__ == "__main__":
    main()
