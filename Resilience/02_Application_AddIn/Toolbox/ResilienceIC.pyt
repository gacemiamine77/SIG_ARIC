# -*- coding: utf-8 -*-
"""
Boîte à outils « صمود البنية التحتية » (Resilience_IC) pour ArcGIS Pro.

Elle enveloppe les scripts existants, qui doivent rester dans le même dossier :
    mettre_a_niveau_gdb.py   -> outil PreparerGdb et ControleQualite
    calculer_indicateurs.py  -> outil CalculerIndicateurs
et ajoute les outils d'analyse (cascade, chronologie, priorités, scénario d'aléa,
sensibilité des poids...).

Utilisable seule (Catalogue > Boîtes d'outils > Ajouter) ou depuis l'onglet
du complément ResilienceIC. Licence ArcGIS Pro Basic suffisante.
"""
import importlib
import os
import sys
from collections import defaultdict, deque

import arcpy

ICI = os.path.dirname(os.path.abspath(__file__))
if ICI not in sys.path:
    sys.path.insert(0, ICI)


def _module(nom):
    """Importe (ou recharge) un script voisin pour repartir d'un état propre."""
    if nom in sys.modules:
        return importlib.reload(sys.modules[nom])
    return importlib.import_module(nom)


def _param(libelle, nom, type_, requis=True, sens="Input", defaut=None, multi=False):
    p = arcpy.Parameter(displayName=libelle, name=nom, datatype=type_,
                        parameterType="Required" if requis else "Optional",
                        direction=sens, multiValue=multi)
    if defaut is not None:
        p.value = defaut
    return p


class Toolbox(object):
    def __init__(self):
        self.label = "صمود البنية التحتية"
        self.alias = "resilienceic"
        self.tools = [PreparerGdb, ControleQualite, CalculerIndicateurs, ScenarioCascade,
                      ChronologiePanne, PrioritesProtection, AleaDependance, JahiziyaTadakhol,
                      TracerLiens, ScenarioAlea, SensibilitePoids]


# ---------------------------------------------------------------- 1
class PreparerGdb(object):
    def __init__(self):
        self.label = "1. تهيئة القاعدة (UTM 31N + حقول المؤشرات)"
        self.description = ("ينشئ قاعدة جديدة مُسقطة في UTM 31N من قاعدتك الأصلية "
                            "(التي لا تُعدَّل)، ويضيف المجالات وحقول المؤشرات، ثم يفحص الجودة.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [
            _param("القاعدة الأصلية (لا تُعدَّل)", "gdb_source", "DEWorkspace"),
            _param("القاعدة الجديدة المُسقطة", "gdb_sortie", "DEWorkspace", sens="Output"),
            _param("رمز EPSG", "epsg", "GPLong", defaut=32631),
            _param("تفعيل GlobalID وتتبع التعديلات", "suivi", "GPBoolean", defaut=True),
        ]

    def execute(self, params, messages):
        m = _module("mettre_a_niveau_gdb")
        m.GDB_SOURCE = params[0].valueAsText
        m.GDB_SORTIE = params[1].valueAsText
        m.GDB = m.GDB_SORTIE
        m.EPSG = int(params[2].value)
        m.ACTIVER_SUIVI = bool(params[3].value)
        m.rapport = []
        m.main()


# ---------------------------------------------------------------- 2
class ControleQualite(object):
    def __init__(self):
        self.label = "2. فحص جودة المعطيات"
        self.description = ("عدد الكيانات، المعرّفات الفارغة أو المكررة، نظام الإحداثيات، "
                            "والمجالات الناقصة. لا يُعدّل شيئاً.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [_param("القاعدة", "gdb", "DEWorkspace")]

    def execute(self, params, messages):
        m = _module("mettre_a_niveau_gdb")
        m.GDB = params[0].valueAsText
        m.rapport = []
        m.controles()


# ---------------------------------------------------------------- 3
class CalculerIndicateurs(object):
    def __init__(self):
        self.label = "3. حساب المؤشرات والدرجات والأولوية"
        self.description = ("يحسب EXP_01 وRES_01 وINT_02 وCRI_03 وDEP_02، ثم Score_Resilience "
                            "وScore_Criticite وNiveau_Resilience وPriorite. لا يلمس الحقول المُدخلة يدوياً.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [
            _param("القاعدة (مُسقطة)", "gdb", "DEWorkspace"),
            _param("نصف قطر الجوار INT_02 (م)", "rayon", "GPDouble", defaut=500),
            _param("سرعة التدخل RES_01 (كم/سا)", "vitesse", "GPDouble", defaut=40),
            _param("معامل التعرج RES_01", "detour", "GPDouble", defaut=1.3),
            _param("فاصل الحرجية للأولوية", "seuil_crit", "GPDouble", defaut=50),
            _param("فاصل الصمود للأولوية", "seuil_resi", "GPDouble", defaut=50),
            _param("حد الصمود الضعيف", "classe_basse", "GPDouble", defaut=40),
            _param("حد الصمود المرتفع", "classe_haute", "GPDouble", defaut=70),
        ]

    def updateMessages(self, params):
        if params[6].value is not None and params[7].value is not None \
                and params[6].value >= params[7].value:
            params[7].setErrorMessage("حد الصمود المرتفع يجب أن يكون أكبر من الحد الضعيف.")

    def execute(self, params, messages):
        m = _module("calculer_indicateurs")
        m.GDB = params[0].valueAsText
        m.RAYON_VOISINAGE_M = float(params[1].value)
        m.VITESSE_KMH = float(params[2].value)
        m.FACTEUR_DETOUR = float(params[3].value)
        m.SEUIL_CRITICITE = float(params[4].value)
        m.SEUIL_RESILIENCE = float(params[5].value)
        m.CLASSES_RESILIENCE = (float(params[6].value), float(params[7].value))
        m.main()


# ---------------------------------------------------------------- 4
class ScenarioCascade(object):
    """Propage une panne le long de FC_Liens_Dependance (ID_Source -> ID_Dependant)."""

    def __init__(self):
        self.label = "4. سيناريو انقطاع وانقطاع متسلسل"
        self.description = ("انطلاقاً من منشآت متعطلة (معرّفات أو منطقة حدث)، يتتبع المنشآت "
                            "التابعة التي تتعطل بدورها لأنها بلا بديل، ويكتب النتيجة في جدول.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        zone = _param("منطقة الحدث (مضلعات)", "zone", "GPFeatureLayer", requis=False)
        zone.filter.list = ["Polygon"]
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("اسم السيناريو", "nom", "GPString", defaut="Scenario_01"),
            _param("معرّفات المنشآت المتعطلة (ID_Actif)", "ids", "GPString",
                   requis=False, multi=True),
            zone,
            _param("البديل غير المعروف يُعدّ غير موجود", "prudence", "GPBoolean", defaut=True),
            _param("جدول النتيجة", "sortie", "DETable", requis=False, sens="Output"),
        ]

    def updateMessages(self, params):
        if not params[2].value and not params[3].value:
            params[2].setWarningMessage("أدخل معرّفاً واحداً على الأقل أو منطقة حدث.")

    def execute(self, params, messages):
        m = _module("calculer_indicateurs")
        gdb = params[0].valueAsText
        nom = arcpy.ValidateTableName(params[1].valueAsText, gdb)
        ids = set(params[2].values or []) if params[2].value else set()
        zone = params[3].valueAsText
        prudence = bool(params[4].value)
        couches = m.ACTIFS_PONCTUELS + m.RESEAUX

        # Inventaire des actifs : ID -> (couche, nom, population, forme)
        actifs = {}
        for rel in couches:
            chemin = os.path.join(gdb, rel)
            if not arcpy.Exists(chemin):
                continue
            noms = {f.name for f in arcpy.ListFields(chemin)}
            champ_nom = "Nom_AR" if "Nom_AR" in noms else "ID_Actif"
            champ_pop = "Pop_Desservie" if "Pop_Desservie" in noms else None
            champs = ["ID_Actif", champ_nom, "SHAPE@"] + ([champ_pop] if champ_pop else [])
            with arcpy.da.SearchCursor(chemin, champs) as cur:
                for row in cur:
                    if row[0]:
                        pop = row[3] if champ_pop else None
                        actifs[row[0]] = (os.path.basename(rel), row[1], pop, row[2])

        # Pannes directes : identifiants saisis + actifs touchés par la zone
        directs = {i for i in ids if i in actifs}
        inconnus = ids - directs
        if inconnus:
            arcpy.AddWarning(f"معرّفات غير موجودة في القاعدة: {sorted(inconnus)[:20]}")
        if zone:
            polygones = [g for (g,) in arcpy.da.SearchCursor(zone, ["SHAPE@"]) if g]
            sr = arcpy.Describe(os.path.join(gdb, "DS_Actifs")).spatialReference
            polygones = [g.projectAs(sr) for g in polygones]
            for ida, (_c, _n, _p, forme) in actifs.items():
                if forme and any(not forme.disjoint(z) for z in polygones):
                    directs.add(ida)
        if not directs:
            raise arcpy.ExecuteError("لا توجد منشأة متعطلة مباشرة: تحقق من المعرّفات أو المنطقة.")

        # Propagation : un dépendant tombe si le lien n'a pas de substitut
        aval = defaultdict(list)
        liens = os.path.join(gdb, m.LIENS)
        if arcpy.Exists(liens):
            with arcpy.da.SearchCursor(liens, ["ID_Source", "ID_Dependant", "Substitut"]) as cur:
                for src, dep, subst in cur:
                    if src and dep:
                        aval[src].append((dep, subst))
        niveau = {i: 0 for i in directs}
        file = deque(directs)
        while file:
            cur_id = file.popleft()
            for dep, subst in aval.get(cur_id, ()):
                sans_substitut = subst == 0 or (prudence and subst != 1)
                if dep not in niveau and sans_substitut:
                    niveau[dep] = niveau[cur_id] + 1
                    file.append(dep)

        # Table de sortie
        table = os.path.join(gdb, nom)
        if arcpy.Exists(table):
            arcpy.management.Delete(table)
        arcpy.management.CreateTable(gdb, nom)
        for champ, type_, alias, lg in [("ID_Actif", "TEXT", "المنشأة", 30),
                                        ("Couche", "TEXT", "الطبقة", 50),
                                        ("Nom", "TEXT", "الاسم", 150),
                                        ("Niveau", "SHORT", "المستوى (0 = مباشر)", None),
                                        ("Pop_Desservie", "LONG", "السكان المخدومون", None)]:
            arcpy.management.AddField(table, champ, type_, field_alias=alias, field_length=lg)
        total_pop = 0
        with arcpy.da.InsertCursor(table, ["ID_Actif", "Couche", "Nom", "Niveau", "Pop_Desservie"]) as cur:
            for ida, niv in sorted(niveau.items(), key=lambda kv: (kv[1], kv[0])):
                couche, nom_actif, pop, _f = actifs.get(ida, ("?", ida, None, None))
                cur.insertRow([ida, couche, nom_actif, niv, pop])
                total_pop += pop or 0

        n_dir = len(directs)
        n_cas = len(niveau) - n_dir
        arcpy.AddMessage(f"منشآت متعطلة مباشرة: {n_dir} | متعطلة بالتتالي: {n_cas}")
        arcpy.AddMessage(f"مجموع السكان المخدومين بالمنشآت المتعطلة: {total_pop:,} "
                         "(قد يتكرر نفس السكان بين منشأتين، فهو حد أعلى)")
        arcpy.AddMessage(f"الجدول: {table}")
        params[5].value = table


# =====================================================================
# Outils d'aide à la décision (lectures communes)
# =====================================================================
import datetime as _dt

SECTEURS = {"FC_Energie": "الطاقة", "FC_Eau": "المياه", "FC_Telecom": "الاتصالات",
            "FC_Sante": "الصحة", "FC_Transport": "النقل", "FC_Sites_Strategiques": "مواقع استراتيجية",
            "FC_Lignes_Electriques": "شبكة الكهرباء", "FC_Conduites_Eau": "شبكة المياه",
            "FC_Fibre_Optique": "الألياف البصرية", "FC_Axes_Routiers": "الطرق"}


def _an():
    return _module("analyses_resilience")


def _inventaire(gdb):
    """ID_Actif -> dict(couche, secteur, nom, pop, forme, x, y, crit, resi, alea, temps, commune, rep_j, ponctuel)."""
    m = _module("calculer_indicateurs")
    voulus = ["Nom_AR", "Pop_Desservie", "Score_Criticite", "Score_Resilience",
              "Niveau_Alea_Site", "Temps_Acces_PC_min", "Commune", "Delai_Retablissement_j"]
    actifs = {}
    for rel in m.ACTIFS_PONCTUELS + m.RESEAUX:
        chemin = os.path.join(gdb, rel)
        if not arcpy.Exists(chemin):
            continue
        presents = {f.name for f in arcpy.ListFields(chemin)}
        champs = ["ID_Actif", "SHAPE@"] + [c for c in voulus if c in presents]
        with arcpy.da.SearchCursor(chemin, champs) as cur:
            for row in cur:
                if not row[0]:
                    continue
                d = dict(zip(champs, row))
                forme = d["SHAPE@"]
                c = forme.centroid if forme else None
                couche = os.path.basename(rel)
                actifs[row[0]] = dict(
                    couche=couche, secteur=SECTEURS.get(couche, couche),
                    nom=d.get("Nom_AR") or row[0], pop=d.get("Pop_Desservie"), forme=forme,
                    x=c.X if c else None, y=c.Y if c else None,
                    crit=d.get("Score_Criticite"), resi=d.get("Score_Resilience"),
                    alea=d.get("Niveau_Alea_Site"), temps=d.get("Temps_Acces_PC_min"),
                    commune=d.get("Commune"), rep_j=d.get("Delai_Retablissement_j"),
                    ponctuel=rel in m.ACTIFS_PONCTUELS)
    return actifs


def _liens(gdb, champ_delai=None):
    """aval[src] = [(dep, substitut, delai_h)] ; le champ délai est détecté s'il n'est pas donné."""
    m = _module("calculer_indicateurs")
    chemin = os.path.join(gdb, m.LIENS)
    aval = defaultdict(list)
    if not arcpy.Exists(chemin):
        arcpy.AddWarning("طبقة الاعتمادية FC_Liens_Dependance غير موجودة.")
        return aval, None
    champs_num = [f.name for f in arcpy.ListFields(chemin)
                  if f.type in ("Double", "Single", "Integer", "SmallInteger")]
    if not champ_delai:
        champ_delai = next((c for c in champs_num if "delai" in c.lower()), None)
    elif champ_delai not in champs_num:
        arcpy.AddWarning(f"الحقل {champ_delai} غير موجود في روابط الاعتمادية: تُستعمل المهلة الافتراضية.")
        champ_delai = None
    champs = ["ID_Source", "ID_Dependant", "Substitut"] + ([champ_delai] if champ_delai else [])
    with arcpy.da.SearchCursor(chemin, champs) as cur:
        for row in cur:
            if row[0] and row[1]:
                aval[row[0]].append((row[1], row[2], row[3] if champ_delai else None))
    return aval, champ_delai


def _sr(gdb):
    return arcpy.Describe(os.path.join(gdb, "DS_Actifs")).spatialReference


def _creer_points(gdb, nom, champs, lignes):
    """Crée une couche de points (x, y, valeurs...) ; champs = [(nom, type, alias, longueur)]."""
    nom = arcpy.ValidateTableName(nom, gdb)
    sortie = os.path.join(gdb, nom)
    if arcpy.Exists(sortie):
        arcpy.management.Delete(sortie)
    arcpy.management.CreateFeatureclass(gdb, nom, "POINT", spatial_reference=_sr(gdb))
    for c, t, alias, lg in champs:
        arcpy.management.AddField(sortie, c, t, field_alias=alias, field_length=lg)
    with arcpy.da.InsertCursor(sortie, ["SHAPE@XY"] + [c[0] for c in champs]) as cur:
        for x, y, *vals in lignes:
            if x is not None and y is not None:
                cur.insertRow([(x, y)] + list(vals))
    return sortie


def _creer_table(gdb, nom, champs, lignes):
    nom = arcpy.ValidateTableName(nom, gdb)
    sortie = os.path.join(gdb, nom)
    if arcpy.Exists(sortie):
        arcpy.management.Delete(sortie)
    arcpy.management.CreateTable(gdb, nom)
    for c, t, alias, lg in champs:
        arcpy.management.AddField(sortie, c, t, field_alias=alias, field_length=lg)
    with arcpy.da.InsertCursor(sortie, [c[0] for c in champs]) as cur:
        for ligne in lignes:
            cur.insertRow(list(ligne))
    return sortie


def _directs(actifs, ids, zone, gdb):
    directs = {i for i in (ids or []) if i in actifs}
    inconnus = set(ids or []) - directs
    if inconnus:
        arcpy.AddWarning(f"معرّفات غير موجودة في القاعدة: {sorted(inconnus)[:20]}")
    if zone:
        sr = _sr(gdb)
        polygones = [g.projectAs(sr) for (g,) in arcpy.da.SearchCursor(zone, ["SHAPE@"]) if g]
        for i, a in actifs.items():
            if a["forme"] and any(not a["forme"].disjoint(z) for z in polygones):
                directs.add(i)
    if not directs:
        raise arcpy.ExecuteError("لا توجد منشأة متعطلة مباشرة: تحقق من المعرّفات أو المنطقة.")
    return directs


# ---------------------------------------------------------------- 5
class ChronologiePanne(object):
    def __init__(self):
        self.label = "5. الجدول الزمني للعطل وقصة الانهيار"
        self.description = ("يتتبع ساعة بساعة كيف ينتشر العطل عبر روابط الاعتمادية ثم كيف تعود الخدمة. "
                            "النتائج: طبقة نقاط بتاريخ العطل والعودة (للتحريك الزمني)، منحنى الصمود، "
                            "ونص يروي الانهيار.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        zone = _param("منطقة الحدث (مضلعات)", "zone", "GPFeatureLayer", requis=False)
        zone.filter.list = ["Polygon"]
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("اسم السيناريو", "nom", "GPString", defaut="Chrono_01"),
            _param("معرّفات المنشآت المتعطلة (ID_Actif)", "ids", "GPString", requis=False, multi=True),
            zone,
            _param("البديل غير المعروف يُعدّ غير موجود", "prudence", "GPBoolean", defaut=True),
            _param("حقل مهلة انتقال العطل في الروابط (يُكتشف آلياً إن تُرك فارغاً)", "champ_delai",
                   "GPString", requis=False),
            _param("المهلة الافتراضية لانتقال العطل (ساعة)", "delai_defaut", "GPDouble", defaut=2),
            _param("مدة الإصلاح الافتراضية (يوم) إن غاب Delai_Retablissement_j", "rep_defaut",
                   "GPDouble", defaut=3),
            _param("أفق المحاكاة (ساعة)", "horizon", "GPDouble", defaut=168),
            _param("الخطوة الزمنية (ساعة)", "pas", "GPDouble", defaut=1),
            _param("طبقة الجدول الزمني", "sortie_fc", "DEFeatureClass", requis=False, sens="Output"),
            _param("جدول منحنى الصمود", "sortie_courbe", "DETable", requis=False, sens="Output"),
        ]

    def execute(self, params, messages):
        an = _an()
        gdb, nom = params[0].valueAsText, params[1].valueAsText
        ids = list(params[2].values or []) if params[2].value else []
        prudence = bool(params[4].value)
        rep_defaut_h = float(params[7].value) * 24
        horizon, pas = float(params[8].value), float(params[9].value)

        actifs = _inventaire(gdb)
        aval, champ = _liens(gdb, params[5].valueAsText)
        arcpy.AddMessage(f"حقل المهلة المستعمل: {champ or 'لا يوجد (المهلة الافتراضية)'}")
        directs = _directs(actifs, ids, params[3].valueAsText, gdb)

        heure, parent = an.propager({i: 0.0 for i in directs}, aval, prudence, float(params[6].value))

        def reparation(i):
            j = actifs.get(i, {}).get("rep_j")
            return j * 24 if j is not None and j >= 0 else rep_defaut_h

        retour = an.retablir(heure, directs, aval, reparation, prudence)
        pop = {i: a["pop"] for i, a in actifs.items()}
        noms = {i: a["nom"] for i, a in actifs.items()}
        pop_totale = sum(v or 0 for v in pop.values())
        points, perte = an.courbe(heure, retour, pop, pop_totale, horizon, pas)

        # Couche de points datée (animation temporelle dans Pro)
        t0 = _dt.datetime.now().replace(minute=0, second=0, microsecond=0)
        lignes = []
        for i in sorted(heure, key=lambda k: heure[k]):
            a = actifs.get(i, {})
            cause = "مباشر" if parent[i] is None else noms.get(parent[i], parent[i])
            lignes.append((a.get("x"), a.get("y"), i, a.get("secteur"), a.get("nom", i), cause,
                           heure[i], retour[i], t0 + _dt.timedelta(hours=heure[i]),
                           t0 + _dt.timedelta(hours=retour[i]), a.get("pop")))
        fc = _creer_points(gdb, nom, [
            ("ID_Actif", "TEXT", "المنشأة", 30), ("Secteur", "TEXT", "القطاع", 50),
            ("Nom", "TEXT", "الاسم", 150), ("Cause", "TEXT", "سبب العطل", 150),
            ("H_Panne", "DOUBLE", "ساعة العطل", None), ("H_Retour", "DOUBLE", "ساعة العودة", None),
            ("Date_Panne", "DATE", "تاريخ العطل", None), ("Date_Retour", "DATE", "تاريخ العودة", None),
            ("Pop_Desservie", "LONG", "السكان المخدومون", None)], lignes)
        tab = _creer_table(gdb, nom + "_Courbe", [
            ("Heure", "DOUBLE", "الساعة", None), ("Nb_HS", "LONG", "منشآت متعطلة", None),
            ("Pop_Privee", "LONG", "سكان دون خدمة", None),
            ("Fonctionnalite", "DOUBLE", "نسبة الخدمة %", None)], points)

        # Récit
        texte = an.recit(heure, parent, retour, noms, pop)
        chemin_recit = os.path.join(os.path.dirname(gdb), f"{nom}_recit.txt")
        with open(chemin_recit, "w", encoding="utf-8") as f:
            f.write("\n".join(texte))

        arcpy.AddMessage(f"منشآت متعطلة مباشرة: {len(directs)} | بالتتالي: {len(heure) - len(directs)}")
        for h in (6, 24, 72):
            p = next((pt for pt in points if pt[0] >= h), None)
            if p:
                arcpy.AddMessage(f"بعد {h} ساعة: {p[1]} منشأة متعطلة، {p[2]:,} نسمة دون خدمة، "
                                 f"نسبة الخدمة {p[3]}%")
        q_min = min(points, key=lambda pt: pt[3])
        arcpy.AddMessage(f"أدنى نسبة خدمة: {q_min[3]}% عند الساعة {q_min[0]:g}")
        arcpy.AddMessage(f"عودة الخدمة كاملة عند الساعة {max(retour.values()):g}")
        arcpy.AddMessage(f"خسارة الصمود (المساحة فوق المنحنى): {perte:,} %·ساعة")
        arcpy.AddMessage("أول أحداث القصة:\n" + "\n".join(texte[:10]))
        arcpy.AddMessage(f"القصة كاملة: {chemin_recit}")
        arcpy.AddMessage("للتحريك: خصائص الطبقة > Time > Date_Panne إلى Date_Retour.")
        params[10].value, params[11].value = fc, tab


# ---------------------------------------------------------------- 6
class PrioritesProtection(object):
    CRITERES = ["مؤشر الخطر (حرجية × ضعف الصمود)", "أثر السقوط: السكان", "أثر السقوط: عدد المنشآت"]

    def __init__(self):
        self.label = "6. ترتيب أولويات الحماية ونقاط الفشل الوحيدة"
        self.description = ("يحاكي سقوط كل منشأة على حدة ويرتّب المنشآت حسب الخطر أو حسب أثر سقوطها، "
                            "ويحدد نقاط الفشل الوحيدة (منشأة يُسقط تعطلها منشآت أخرى بلا بديل).")
        self.canRunInBackground = False

    def getParameterInfo(self):
        crit = _param("معيار الترتيب", "critere", "GPString", defaut=self.CRITERES[0])
        crit.filter.type = "ValueList"
        crit.filter.list = self.CRITERES
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("اسم النتيجة", "nom", "GPString", defaut="Priorites_Protection"),
            crit,
            _param("البديل غير المعروف يُعدّ غير موجود", "prudence", "GPBoolean", defaut=True),
            _param("عدد المنشآت في القائمة المعروضة", "top", "GPLong", defaut=10),
            _param("طبقة الترتيب", "sortie", "DEFeatureClass", requis=False, sens="Output"),
        ]

    def execute(self, params, messages):
        an = _an()
        gdb, nom, critere = params[0].valueAsText, params[1].valueAsText, params[2].valueAsText
        prudence, top = bool(params[3].value), int(params[4].value)
        actifs = _inventaire(gdb)
        aval, _c = _liens(gdb)
        res = []
        for i, a in actifs.items():
            chute = an.cascade(i, aval, prudence)
            pop_c = sum(actifs[j]["pop"] or 0 for j in chute if j in actifs)
            res.append(dict(id=i, a=a, n=len(chute), pop=pop_c,
                            ir=an.indice_risque(a["crit"], a["resi"])))
        cle = {self.CRITERES[0]: lambda r: (r["ir"] is not None, r["ir"] or 0, r["pop"]),
               self.CRITERES[1]: lambda r: ((r["a"]["pop"] or 0) + r["pop"], r["n"]),
               self.CRITERES[2]: lambda r: (r["n"], r["pop"])}[critere]
        res.sort(key=cle, reverse=True)
        lignes = [(r["a"]["x"], r["a"]["y"], k + 1, r["id"], r["a"]["secteur"], r["a"]["nom"],
                   r["a"]["crit"], r["a"]["resi"], r["ir"], r["n"], r["pop"], 1 if r["n"] > 0 else 0)
                  for k, r in enumerate(res)]
        fc = _creer_points(gdb, nom, [
            ("Rang", "LONG", "الترتيب", None), ("ID_Actif", "TEXT", "المنشأة", 30),
            ("Secteur", "TEXT", "القطاع", 50), ("Nom", "TEXT", "الاسم", 150),
            ("Score_Criticite", "DOUBLE", "درجة الحرجية", None),
            ("Score_Resilience", "DOUBLE", "درجة الصمود", None),
            ("Indice_Risque", "DOUBLE", "مؤشر الخطر", None),
            ("Nb_Cascade", "LONG", "منشآت تسقط بعدها", None),
            ("Pop_Cascade", "LONG", "سكان يتأثرون بالتتالي", None),
            ("Point_Unique", "SHORT", "نقطة فشل وحيدة", None)], lignes)
        n_spof = sum(1 for r in res if r["n"] > 0)
        arcpy.AddMessage(f"المعيار: {critere} | نقاط الفشل الوحيدة: {n_spof} من {len(res)}")
        arcpy.AddMessage(f"أهم {top} منشآت:")
        for k, r in enumerate(res[:top], 1):
            arcpy.AddMessage(f"{k}. {r['a']['nom']} ({r['a']['secteur']}): مؤشر الخطر {r['ir']}، "
                             f"يُسقط {r['n']} منشأة، {r['pop']:,} نسمة بالتتالي")
        params[5].value = fc


# ---------------------------------------------------------------- 7
class AleaDependance(object):
    def __init__(self):
        self.label = "7. تقاطع الخطر مع الاعتمادية والعُقد الساخنة"
        self.description = ("المنشآت الواقعة في مناطق الخطر مرتبة حسب ما يسقط بعدها، والعُقد التي "
                            "تتجمع فيها منشآت من قطاعات مختلفة في منطقة خطر فيسقطها حادث واحد.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("اسم النتيجة", "nom", "GPString", defaut="Alea_Dependance"),
            _param("أدنى مستوى خطر (Niveau_Alea_Site)", "seuil", "GPLong", defaut=3),
            _param("مسافة التجمع (م)", "rayon", "GPDouble", defaut=500),
            _param("البديل غير المعروف يُعدّ غير موجود", "prudence", "GPBoolean", defaut=True),
            _param("طبقة النتيجة", "sortie", "DEFeatureClass", requis=False, sens="Output"),
        ]

    def execute(self, params, messages):
        an = _an()
        gdb, nom = params[0].valueAsText, params[1].valueAsText
        seuil, rayon, prudence = int(params[2].value), float(params[3].value), bool(params[4].value)
        actifs = _inventaire(gdb)
        aval, _c = _liens(gdb)
        exposes = {i: a for i, a in actifs.items() if (a["alea"] or 0) >= seuil and a["x"] is not None}
        if not exposes:
            raise arcpy.ExecuteError(f"لا توجد منشأة بمستوى خطر {seuil} أو أكثر. شغّل أداة الحساب أولاً.")
        groupe, nb_sect = an.grappes([(i, a["secteur"], a["x"], a["y"]) for i, a in exposes.items()], rayon)
        res = []
        for i, a in exposes.items():
            chute = an.cascade(i, aval, prudence)
            pop_c = sum(actifs[j]["pop"] or 0 for j in chute if j in actifs)
            res.append((i, a, len(chute), pop_c, (a["pop"] or 0) + pop_c))
        res.sort(key=lambda r: r[4], reverse=True)
        lignes = [(a["x"], a["y"], i, a["secteur"], a["nom"], a["alea"], n, pc, pt,
                   groupe[i], nb_sect[groupe[i]]) for i, a, n, pc, pt in res]
        fc = _creer_points(gdb, nom, [
            ("ID_Actif", "TEXT", "المنشأة", 30), ("Secteur", "TEXT", "القطاع", 50),
            ("Nom", "TEXT", "الاسم", 150), ("Niveau_Alea", "SHORT", "مستوى الخطر", None),
            ("Nb_Cascade", "LONG", "منشآت تسقط بعدها", None),
            ("Pop_Cascade", "LONG", "سكان بالتتالي", None),
            ("Pop_Risque", "LONG", "مجموع السكان المهددين", None),
            ("Grappe", "LONG", "رقم العقدة", None),
            ("Nb_Secteurs_Grappe", "SHORT", "قطاعات في العقدة", None)], lignes)
        noeuds = sorted({g for g, n in nb_sect.items() if n >= 2})
        arcpy.AddMessage(f"منشآت في مناطق خطر ≥ {seuil}: {len(exposes)} | عُقد متعددة القطاعات: {len(noeuds)}")
        for i, a, n, pc, pt in res[:5]:
            arcpy.AddMessage(f"- {a['nom']} ({a['secteur']}، خطر {a['alea']}): يُسقط {n} منشأة، "
                             f"{pt:,} نسمة مهددة")
        for g in noeuds[:5]:
            membres = [exposes[i]["nom"] for i in exposes if groupe[i] == g]
            arcpy.AddMessage(f"عقدة {g} ({nb_sect[g]} قطاعات): " + "، ".join(membres[:6]))
        params[5].value = fc


# ---------------------------------------------------------------- 8
class JahiziyaTadakhol(object):
    def __init__(self):
        self.label = "8. جاهزية التدخل وأفضل موقع لوحدة حماية مدنية"
        self.description = ("نسبة المنشآت التي تصلها الحماية المدنية في الزمن المحدد، لكل بلدية، "
                            "والموقع الذي تغطي منه وحدة جديدة أكبر عدد من المنشآت غير المغطاة.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("اسم النتيجة", "nom", "GPString", defaut="Jahiziya"),
            _param("الزمن المقبول للوصول (دقيقة)", "seuil", "GPDouble", defaut=15),
            _param("سرعة التدخل (كم/سا)", "vitesse", "GPDouble", defaut=40),
            _param("معامل التعرج", "detour", "GPDouble", defaut=1.3),
            _param("المنشآت الحرجة فقط (Score_Criticite ≥ 50)", "critiques", "GPBoolean", defaut=False),
            _param("دقة شبكة المواقع المرشحة (عدد الخلايا في الضلع)", "n", "GPLong", defaut=60),
            _param("طبقة الجاهزية", "sortie", "DEFeatureClass", requis=False, sens="Output"),
            _param("الموقع المقترح", "sortie_site", "DEFeatureClass", requis=False, sens="Output"),
        ]

    def execute(self, params, messages):
        an = _an()
        m = _module("calculer_indicateurs")
        gdb, nom = params[0].valueAsText, params[1].valueAsText
        seuil, v, det = float(params[2].value), float(params[3].value), float(params[4].value)
        critiques, n = bool(params[5].value), int(params[6].value)
        actifs = _inventaire(gdb)
        secours = []
        chemin = os.path.join(gdb, m.SECOURS)
        if arcpy.Exists(chemin):
            secours = [(g.centroid.X, g.centroid.Y) for (g,) in arcpy.da.SearchCursor(chemin, ["SHAPE@"]) if g]
        if not secours:
            arcpy.AddWarning("لا توجد وسائل نجدة في FC_Moyens_Secours: كل المنشآت تُعدّ غير مغطاة.")
        cibles = {i: a for i, a in actifs.items() if a["ponctuel"] and a["x"] is not None
                  and (not critiques or (a["crit"] or 0) >= 50)}
        if not cibles:
            raise arcpy.ExecuteError("لا توجد منشآت مطابقة.")

        def temps(a):
            if not secours:
                return None
            return min(an.temps_min(((a["x"] - sx) ** 2 + (a["y"] - sy) ** 2) ** 0.5, v, det)
                       for sx, sy in secours)

        lignes, par_commune = [], defaultdict(lambda: [0, 0])
        for i, a in cibles.items():
            t = temps(a)
            ok = 1 if t is not None and t <= seuil else 0
            lignes.append((a["x"], a["y"], i, a["secteur"], a["nom"], a["commune"] or "؟",
                           round(t, 1) if t is not None else None, ok))
            par_commune[a["commune"] or "؟"][0] += 1
            par_commune[a["commune"] or "؟"][1] += ok
        fc = _creer_points(gdb, nom, [
            ("ID_Actif", "TEXT", "المنشأة", 30), ("Secteur", "TEXT", "القطاع", 50),
            ("Nom", "TEXT", "الاسم", 150), ("Commune", "TEXT", "البلدية", 100),
            ("Temps_Acces_min", "DOUBLE", "زمن الوصول (د)", None),
            ("Couvert", "SHORT", "مغطاة", None)], lignes)
        communes = sorted(((c, nb, ok, round(100 * ok / nb, 1)) for c, (nb, ok) in par_commune.items()),
                          key=lambda r: r[3])
        _creer_table(gdb, nom + "_Communes", [
            ("Commune", "TEXT", "البلدية", 100), ("Nb_Actifs", "LONG", "المنشآت", None),
            ("Nb_Couverts", "LONG", "المغطاة", None), ("Pct_Couverts", "DOUBLE", "نسبة التغطية %", None)],
            communes)

        total, couverts = len(cibles), sum(l[-1] for l in lignes)
        arcpy.AddMessage(f"منشآت تصلها الحماية المدنية في {seuil:g} دقيقة: {couverts} من {total} "
                         f"({100 * couverts / total:.0f}%)")
        for c, nb, ok, pct in communes[:5]:
            arcpy.AddMessage(f"- {c}: {pct}% ({ok} من {nb})")

        xs = [a["x"] for a in cibles.values()]
        ys = [a["y"] for a in cibles.values()]
        poids = [(i, a["x"], a["y"], 1 + (a["crit"] or 0) / 100) for i, a in cibles.items()]
        site = an.meilleur_site(an.grille(min(xs), min(ys), max(xs), max(ys), n),
                                poids, secours, v, det, seuil)
        if site:
            sx, sy, gain, gagnes = site
            fs = _creer_points(gdb, nom + "_Site_Propose", [
                ("Nb_Actifs_Gagnes", "LONG", "منشآت تصبح مغطاة", None),
                ("Gain_Pondere", "DOUBLE", "المكسب المرجح بالحرجية", None)],
                [(sx, sy, len(gagnes), round(gain, 2))])
            arcpy.AddMessage(f"الموقع المقترح لوحدة جديدة يغطي {len(gagnes)} منشأة إضافية، "
                             f"فترتفع التغطية إلى {100 * (couverts + len(gagnes)) / total:.0f}%.")
            params[8].value = fs
        else:
            arcpy.AddMessage("كل المنشآت مغطاة، أو لا يوجد موقع يضيف تغطية.")
        params[7].value = fc



# ---------------------------------------------------------------- 9
class TracerLiens(object):
    def __init__(self):
        self.label = "9. رسم روابط الاعتمادية وفحصها"
        self.description = ("يرسم كل خط في FC_Liens_Dependance من المنشأة المصدر إلى المنشأة التابعة "
                            "انطلاقاً من المعرّفين، ويمكنه استيراد روابط من جدول (Excel أو CSV) فيه "
                            "ID_Source وID_Dependant وSubstitut، ثم يفحص الروابط.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("جدول روابط للاستيراد (اختياري: ID_Source, ID_Dependant, Substitut)", "table",
                   "DETable", requis=False),
            _param("إعادة رسم كل الخطوط من المعرّفين", "redessiner", "GPBoolean", defaut=True),
        ]

    def execute(self, params, messages):
        an = _an()
        m = _module("calculer_indicateurs")
        gdb, table, redessiner = params[0].valueAsText, params[1].valueAsText, bool(params[2].value)
        chemin = os.path.join(gdb, m.LIENS)
        if not arcpy.Exists(chemin):
            raise arcpy.ExecuteError("طبقة FC_Liens_Dependance غير موجودة.")
        actifs = _inventaire(gdb)
        sr = arcpy.Describe(chemin).spatialReference

        def ligne(src, dep):
            a, b = actifs.get(src), actifs.get(dep)
            if not a or not b or a["x"] is None or b["x"] is None:
                return None
            return arcpy.Polyline(arcpy.Array([arcpy.Point(a["x"], a["y"]),
                                               arcpy.Point(b["x"], b["y"])]), sr)

        # 1. Import éventuel (les paires déjà présentes sont ignorées)
        if table:
            existants = {(s_, d_) for s_, d_ in arcpy.da.SearchCursor(chemin, ["ID_Source", "ID_Dependant"])}
            noms = {f.name for f in arcpy.ListFields(table)}
            if not {"ID_Source", "ID_Dependant"} <= noms:
                raise arcpy.ExecuteError("الجدول يجب أن يحتوي العمودين ID_Source وID_Dependant.")
            champs = ["ID_Source", "ID_Dependant"] + (["Substitut"] if "Substitut" in noms else [])
            ajout = 0
            with arcpy.da.InsertCursor(chemin, ["SHAPE@", "ID_Source", "ID_Dependant", "Substitut"]) as ins:
                for row in arcpy.da.SearchCursor(table, champs):
                    src, dep = (str(row[0]).strip() if row[0] else None), (str(row[1]).strip() if row[1] else None)
                    if not src or not dep or (src, dep) in existants:
                        continue
                    subst = row[2] if len(row) > 2 and row[2] in (0, 1, 9) else 9
                    ins.insertRow([ligne(src, dep), src, dep, subst])
                    existants.add((src, dep))
                    ajout += 1
            arcpy.AddMessage(f"روابط مستوردة: {ajout}")

        # 2. Redessin des lignes depuis les centres des actifs
        liens, redessines, sans_geo = [], 0, 0
        champs = ["ID_Source", "ID_Dependant", "Substitut", "SHAPE@"]
        with arcpy.da.UpdateCursor(chemin, champs) as cur:
            for src, dep, subst, forme in cur:
                liens.append((src, dep, subst))
                if redessiner:
                    geo = ligne(src, dep)
                    if geo is not None:
                        cur.updateRow([src, dep, subst, geo])
                        redessines += 1
                    else:
                        sans_geo += 1

        # 3. Contrôles
        c = an.controler_liens(liens, set(actifs))
        aval = defaultdict(list)
        for src, dep, subst in liens:
            if src and dep:
                aval[src].append((dep, subst, None))
        cycles = an.composantes_cycliques(aval)
        arcpy.AddMessage(f"عدد الروابط: {len(liens)} | أعيد رسمها: {redessines}")
        if sans_geo:
            arcpy.AddWarning(f"{sans_geo} رابط لم يُرسم لأن أحد معرّفيه غير موجود في طبقات المنشآت.")
        if c["inconnus"]:
            arcpy.AddWarning("معرّفات في الروابط غير موجودة في المنشآت (تحقق من الكتابة): "
                             + "، ".join(c["inconnus"][:30]))
        if c["boucles"]:
            arcpy.AddWarning("روابط من منشأة إلى نفسها: " + "، ".join(c["boucles"][:20]))
        if c["doublons"]:
            arcpy.AddWarning(f"روابط مكررة: {len(c['doublons'])}، مثلاً {c['doublons'][:5]}")
        if c["sans_substitut_connu"]:
            arcpy.AddMessage(f"روابط بلا معلومة عن البديل (Substitut فارغ أو 9): {c['sans_substitut_connu']}. "
                             "تُعامل كأنها بلا بديل.")
        for comp in cycles[:10]:
            arcpy.AddMessage("حلقة اعتماد متبادل: " + " ⇄ ".join(actifs.get(i, {}).get("nom", i) for i in comp))
        if not (c["inconnus"] or c["boucles"] or c["doublons"] or sans_geo):
            arcpy.AddMessage("الروابط سليمة.")


# ---------------------------------------------------------------- 10
def _gabarit_zone():
    """Classe d'entités polygones vide (scratch) servant de modèle pour dessiner la zone."""
    try:
        gdb = arcpy.env.scratchGDB
        fc = os.path.join(gdb, "Gabarit_Zone_Alea")
        if not arcpy.Exists(fc):
            arcpy.management.CreateFeatureclass(gdb, "Gabarit_Zone_Alea", "POLYGON",
                                                spatial_reference=arcpy.SpatialReference(32631))
        return fc
    except Exception:
        return None


class ScenarioAlea(object):
    """Scénario d'aléa : zone (dessinée ou couche) -> actifs touchés -> cascade -> population privée."""

    def __init__(self):
        self.label = "10. سيناريو خطر محدد (منطقة متأثرة ← انقطاع متسلسل ← السكان المحرومون)"
        self.description = ("ترسم المنطقة المتأثرة على الخريطة أو تختار طبقة جاهزة (منطقة فيضان، "
                            "مسار زوبعة رملية مع نطاق عرض). تحدد الأداة المنشآت الواقعة داخلها، ثم "
                            "تطلق الانقطاع المتسلسل منها كلها معاً، وتحسب السكان المحرومين من كل خدمة.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        dessin = _param("المنطقة المتأثرة: ارسمها على الخريطة", "dessin",
                        "GPFeatureRecordSetLayer", requis=False)
        gabarit = _gabarit_zone()
        if gabarit:
            dessin.value = gabarit
        couche = _param("أو طبقة جاهزة (مضلعات أو خطوط)", "couche", "GPFeatureLayer", requis=False)
        couche.filter.list = ["Polygon", "Polyline"]
        sql = _param("تصفية الطبقة (مثلاً Niveau_Alea >= 3)", "sql", "GPSQLExpression", requis=False)
        sql.parameterDependencies = [couche.name]
        tampon = _param("نطاق حول المنطقة أو المسار", "tampon", "GPLinearUnit", requis=False)
        return [
            _param("القاعدة", "gdb", "DEWorkspace"),
            _param("اسم السيناريو", "nom", "GPString", defaut="Alea_01"),
            dessin, couche, sql, tampon,
            _param("البديل غير المعروف يُعدّ غير موجود", "prudence", "GPBoolean", defaut=True),
            _param("طبقة المنشآت المتأثرة", "sortie", "DEFeatureClass", requis=False, sens="Output"),
            _param("جدول الحصيلة حسب القطاع", "bilan", "DETable", requis=False, sens="Output"),
            _param("طبقة المنطقة", "zone_sortie", "DEFeatureClass", requis=False, sens="Output"),
        ]

    def updateMessages(self, params):
        if not params[2].value and not params[3].value:
            params[3].setWarningMessage("ارسم منطقة أو اختر طبقة.")

    @staticmethod
    def _formes(param, where=None):
        """Géométries d'un paramètre (jeu d'entités dessiné ou couche), [] si vide."""
        if not param.value:
            return []
        for source in (param.value, param.valueAsText):
            try:
                with arcpy.da.SearchCursor(source, ["SHAPE@"], where) as cur:
                    return [g for (g,) in cur if g is not None and g.area + g.length > 0]
            except Exception:
                continue
        return []

    def execute(self, params, messages):
        an = _an()
        gdb, nom = params[0].valueAsText, params[1].valueAsText
        prudence = bool(params[6].value)
        sr = _sr(gdb)
        formes = self._formes(params[2]) + self._formes(params[3], params[4].valueAsText)
        if not formes:
            raise arcpy.ExecuteError("المنطقة فارغة: ارسم مضلعاً أو اختر طبقة فيها كيانات.")
        formes = [g.projectAs(sr) for g in formes]
        tampon_m = 0.0
        if params[5].value:
            val, unite = params[5].valueAsText.split(" ", 1)
            facteur = {"Meters": 1, "Kilometers": 1000, "Feet": 0.3048, "Miles": 1609.344}
            tampon_m = float(val.replace(",", ".")) * facteur.get(unite.strip(), 1)
        lignes = [g for g in formes if g.type == "polyline"]
        if lignes and tampon_m <= 0:
            tampon_m = 1000.0
            arcpy.AddWarning("الطبقة خطوط دون نطاق: يُستعمل نطاق 1000 م حول المسار.")
        polys = [g.buffer(tampon_m) if (tampon_m > 0) else g for g in formes]
        zone = polys[0]
        for g in polys[1:]:
            zone = zone.union(g)

        actifs = _inventaire(gdb)
        directs = {i for i, a in actifs.items() if a["forme"] and not a["forme"].disjoint(zone)}
        if not directs:
            raise arcpy.ExecuteError("لا توجد أي منشأة داخل المنطقة المتأثرة.")
        aval, _c = _liens(gdb)
        niveau, source = an.niveaux_cascade(directs, aval, prudence)
        secteur = {i: actifs[i]["secteur"] for i in niveau if i in actifs}
        pop = {i: actifs[i]["pop"] for i in niveau if i in actifs}
        bilan = an.bilan_secteurs(niveau, secteur, pop)

        # zone
        nz = arcpy.ValidateTableName(nom + "_Zone", gdb)
        fz = os.path.join(gdb, nz)
        if arcpy.Exists(fz):
            arcpy.management.Delete(fz)
        arcpy.management.CreateFeatureclass(gdb, nz, "POLYGON", spatial_reference=sr)
        arcpy.management.AddField(fz, "Scenario", "TEXT", field_alias="السيناريو", field_length=50)
        arcpy.management.AddField(fz, "Surface_km2", "DOUBLE", field_alias="المساحة (كم²)")
        with arcpy.da.InsertCursor(fz, ["SHAPE@", "Scenario", "Surface_km2"]) as cur:
            cur.insertRow([zone, nom, round(zone.area / 1e6, 2)])

        # actifs touchés
        statut = lambda n: "مباشر" if n == 0 else "بالتتالي"
        lignes_pts = []
        for i, n in sorted(niveau.items(), key=lambda kv: (kv[1], kv[0])):
            a = actifs.get(i)
            if not a:
                continue
            src = source.get(i)
            lignes_pts.append((a["x"], a["y"], i, a["secteur"], a["nom"], statut(n), n,
                               actifs.get(src, {}).get("nom", src) if src else None, a["pop"]))
        fc = _creer_points(gdb, nom + "_Actifs", [
            ("ID_Actif", "TEXT", "المنشأة", 30), ("Secteur", "TEXT", "القطاع", 50),
            ("Nom", "TEXT", "الاسم", 150), ("Statut", "TEXT", "نوع التأثر", 20),
            ("Niveau", "SHORT", "المستوى (0 = مباشر)", None),
            ("Cause", "TEXT", "سقطت بسبب", 150),
            ("Pop_Desservie", "LONG", "السكان المخدومون", None)], lignes_pts)

        # bilan par secteur
        lignes_b = [(s, b[0], b[1], b[0] + b[1], b[2]) for s, b in
                    sorted(bilan.items(), key=lambda kv: -kv[1][2])]
        tb = _creer_table(gdb, nom + "_Bilan", [
            ("Secteur", "TEXT", "القطاع", 50), ("Nb_Directs", "LONG", "متأثرة مباشرة", None),
            ("Nb_Cascade", "LONG", "متأثرة بالتتالي", None), ("Nb_Total", "LONG", "المجموع", None),
            ("Pop_Privee", "LONG", "السكان المحرومون (حد أعلى)", None)], lignes_b)

        n_dir = len(directs)
        arcpy.AddMessage(f"مساحة المنطقة: {zone.area / 1e6:,.1f} كم²")
        arcpy.AddMessage(f"منشآت داخل المنطقة (متأثرة مباشرة): {n_dir} | بالتتالي خارجها أو داخلها: "
                         f"{len(niveau) - n_dir}")
        for s, nd, nc, nt, pp in lignes_b:
            arcpy.AddMessage(f"- {s}: {nd} مباشرة + {nc} بالتتالي، {pp:,} نسمة محرومة")
        arcpy.AddMessage("السكان المحرومون حد أعلى: قد تخدم منشأتان نفس السكان.")
        params[7].value, params[8].value, params[9].value = fc, tb, fz


# ---------------------------------------------------------------- 11
class SensibilitePoids(object):
    """Analyse de sensibilité Monte Carlo des poids des 11 indicateurs."""

    def __init__(self):
        self.label = "11. تحليل حساسية الأوزان (مونت كارلو)"
        self.description = ("يغيّر أوزان المؤشرات الـ11 عشوائياً بنسبة محددة (مثلاً ±20%) ويعيد "
                            "ترتيب المنشآت مئات المرات. يبيّن لكل منشأة مجال رتبتها ونسبة بقائها "
                            "في رأس القائمة وفي نفس فئة الأولوية، وأثر كل مؤشر على الترتيب.")
        self.canRunInBackground = False

    def getParameterInfo(self):
        return [
            _param("القاعدة (بعد حساب المؤشرات)", "gdb", "DEWorkspace"),
            _param("اسم النتيجة", "nom", "GPString", defaut="Sensibilite"),
            _param("عدد التكرارات", "n_iter", "GPLong", defaut=500),
            _param("مدى تغيير الأوزان (± %)", "amplitude", "GPDouble", defaut=20),
            _param("حجم رأس القائمة (أول N منشأة)", "top_n", "GPLong", defaut=10),
            _param("فاصل الحرجية للأولوية", "seuil_crit", "GPDouble", defaut=50),
            _param("فاصل الصمود للأولوية", "seuil_resi", "GPDouble", defaut=50),
            _param("طبقة النتيجة", "sortie", "DEFeatureClass", requis=False, sens="Output"),
            _param("جدول أثر المؤشرات", "influence", "DETable", requis=False, sens="Output"),
        ]

    def updateMessages(self, params):
        if params[3].value is not None and not 0 < params[3].value < 100:
            params[3].setErrorMessage("المدى بين 0 و100%.")
        if params[2].value is not None and params[2].value < 50:
            params[2].setWarningMessage("يُنصح بـ 200 تكرار على الأقل.")

    def execute(self, params, messages):
        an, m = _an(), _module("calculer_indicateurs")
        gdb, nom = params[0].valueAsText, params[1].valueAsText
        n_iter, ampl, top_n = int(params[2].value), float(params[3].value) / 100, int(params[4].value)
        seuils = (float(params[5].value), float(params[6].value))
        champs_r = [c for c, _s, _r in m.RESILIENCE]
        champs_c = [c for c, _s, _r in m.CRITICITE]
        ids, infos, lignes_r, lignes_c = [], [], [], []
        for rel in m.ACTIFS_PONCTUELS + m.RESEAUX:
            chemin = os.path.join(gdb, rel)
            if not arcpy.Exists(chemin):
                continue
            presents = {f.name for f in arcpy.ListFields(chemin)}
            if not set(champs_r + champs_c) <= presents:
                arcpy.AddWarning(f"{rel}: حقول المؤشرات ناقصة، شغّل تهيئة القاعدة.")
                continue
            nom_c = "Nom_AR" if "Nom_AR" in presents else "ID_Actif"
            with arcpy.da.SearchCursor(chemin, ["ID_Actif", nom_c, "SHAPE@"] + champs_r + champs_c) as cur:
                rows = [list(r) for r in cur if r[0]]
            if not rows:
                continue
            k = 3
            for r in rows:   # « inconnu » (9) des champs oui/non -> None, comme le calcul
                for j, (_c, _s, regle) in enumerate(m.RESILIENCE):
                    if regle == (0, 1) and r[k + j] == m.INCONNU:
                        r[k + j] = None
            cols_r = [m.echelle([r[k + j] for r in rows], s, rg) for j, (_c, s, rg) in enumerate(m.RESILIENCE)]
            k2 = k + len(champs_r)
            cols_c = [m.echelle([r[k2 + j] for r in rows], s, rg) for j, (_c, s, rg) in enumerate(m.CRITICITE)]
            couche = os.path.basename(rel)
            for i, r in enumerate(rows):
                c = r[2].centroid if r[2] else None
                ids.append(r[0])
                infos.append((c.X if c else None, c.Y if c else None, SECTEURS.get(couche, couche), r[1]))
                lignes_r.append([col[i] for col in cols_r])
                lignes_c.append([col[i] for col in cols_c])
        if not ids:
            raise arcpy.ExecuteError("لا توجد منشآت. أدخل المعطيات وشغّل أداة الحساب أولاً.")
        res, influence, rho = an.sensibilite_poids(lignes_r, lignes_c, n_iter, ampl, top_n, seuils)
        classes = sum(1 for r in res if r["rang"] is not None)
        if not classes:
            raise arcpy.ExecuteError("لا توجد منشأة تتوفر لها نصف المؤشرات على الأقل.")

        lignes = []
        for i, r in enumerate(res):
            if r["rang"] is None:
                continue
            x, y, sect, nom_a = infos[i]
            lignes.append((x, y, ids[i], sect, nom_a, r["indice"], r["rang"], r["rang_moy"],
                           r["rang_p05"], r["rang_p95"], r["pct_top"], r["pct_prio"],
                           an.stabilite(r["rang_p05"], r["rang_p95"], classes)))
        lignes.sort(key=lambda l: l[6])
        fc = _creer_points(gdb, nom, [
            ("ID_Actif", "TEXT", "المنشأة", 30), ("Secteur", "TEXT", "القطاع", 50),
            ("Nom", "TEXT", "الاسم", 150), ("Indice_Risque", "DOUBLE", "مؤشر الخطر (أوزان متساوية)", None),
            ("Rang", "LONG", "الرتبة الأصلية", None), ("Rang_Moyen", "DOUBLE", "متوسط الرتبة", None),
            ("Rang_P05", "DOUBLE", "أفضل رتبة (5%)", None), ("Rang_P95", "DOUBLE", "أسوأ رتبة (95%)", None),
            ("Pct_Top", "DOUBLE", f"% البقاء في أول {top_n}", None),
            ("Pct_Meme_Priorite", "DOUBLE", "% البقاء في نفس فئة الأولوية", None),
            ("Stabilite", "TEXT", "الاستقرار", 30)], lignes)
        noms_ind = champs_r + champs_c
        lignes_inf = [(noms_ind[j if g == "R" else len(champs_r) + j],
                       "الصمود" if g == "R" else "الحرجية", d) for g, j, d in influence]
        lignes_inf.sort(key=lambda l: -(l[2] or 0))
        tb = _creer_table(gdb, nom + "_Indicateurs", [
            ("Indicateur", "TEXT", "المؤشر", 40), ("Groupe", "TEXT", "الدرجة", 20),
            ("Decalage_Rang", "DOUBLE", "متوسط تغيّر الرتبة عند حذفه", None)], lignes_inf)

        stables = sum(1 for l in lignes if l[12] == "مستقر")
        arcpy.AddMessage(f"{n_iter} تكرار، أوزان ±{ampl:.0%}، {classes} منشأة مرتبة.")
        arcpy.AddMessage(f"ترتيب مستقر: {stables} منشأة ({100 * stables / classes:.0f}%).")
        if rho["moyen"] is not None:
            arcpy.AddMessage(f"معامل سبيرمان مع الترتيب الأصلي: المتوسط {rho['moyen']}، الأدنى {rho['minimum']} "
                             "(1 = الترتيب نفسه؛ فوق 0.9 = ترتيب مستقر).")
        for l in lignes[:top_n]:
            arcpy.AddMessage(f"- {l[6]}. {l[4]} ({l[3]}): الرتبة بين {l[8]:.0f} و{l[9]:.0f}، "
                             f"في أول {top_n} بنسبة {l[10]:.0f}% — {l[12]}")
        arcpy.AddMessage("أكثر المؤشرات تأثيراً في الترتيب: " +
                         "، ".join(f"{n} ({d})" for n, _g, d in lignes_inf[:3]))
        params[7].value, params[8].value = fc, tb
