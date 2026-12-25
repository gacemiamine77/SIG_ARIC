# -*- coding: utf-8 -*-
"""
Prépare la géodatabase de la wilaya de Ouargla pour les 11 indicateurs pilotes.

1. Crée une NOUVELLE gdb (GDB_SORTIE) projetée en WGS 84 / UTM 31N, à partir
   de votre gdb (GDB_SOURCE), qui n'est pas modifiée et sert de sauvegarde.
   Les données éventuelles sont copiées et projetées ; les 30 domaines aussi.
2. Supprime les 4 champs Ind_* (seulement s'ils sont vides).
3. Ajoute 4 domaines et les champs des indicateurs (13 par couche d'actifs,
   Substitut dans FC_Liens_Dependance), GlobalID et suivi des modifications.
4. Contrôle : nombre d'entités, ID_Actif vides ou en double, domaines manquants.

Exécution : fenêtre Python d'ArcGIS Pro, ou
    "C:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\scripts\\propy.bat" mettre_a_niveau_gdb.py
Fermer d'abord les cartes qui utilisent la gdb. Licence Basic suffisante.
"""
import os
import datetime

import arcpy


def _trouver_gdb(nom):
    """Cherche la gdb près du script (dossier, parents, sous-dossiers) : aucun chemin en dur."""
    import glob
    ici = os.path.dirname(os.path.abspath(__file__))
    for base in (ici, os.path.dirname(ici), os.path.dirname(os.path.dirname(ici))):
        for motif in (nom, os.path.join("*", nom), os.path.join("*", "*", nom)):
            trouves = sorted(glob.glob(os.path.join(base, motif)))
            if trouves:
                return trouves[0]
    return os.path.join(ici, nom)


# ---------------------------------------------------------------- CONFIG
GDB_SOURCE = _trouver_gdb("Resilience_IC.gdb")        # votre gdb actuelle (jamais modifiée)
GDB_SORTIE = os.path.join(os.path.dirname(GDB_SOURCE), "Resilience_IC_UTM.gdb")    # nouvelle gdb créée par le script
EPSG = 32631            # WGS 84 / UTM 31N : wilaya de Ouargla
ACTIVER_SUIVI = True    # GlobalID + suivi des modifications
# -----------------------------------------------------------------------

GDB = GDB_SORTIE        # toutes les modifications portent sur la nouvelle gdb

# Champs supprimés de la nouvelle gdb : résultats remplacés par le nouveau calcul.
# Un champ qui contient au moins une valeur n'est PAS supprimé.
CHAMPS_A_SUPPRIMER = ["Ind_Robustesse", "Ind_Redondance", "Ind_Reactivite", "Ind_Recuperation"]

# Couches d'actifs (structure commune ID_Actif, Secteur, Type_Actif, ...)
COUCHES_ACTIFS = [
    r"DS_Actifs\FC_Energie", r"DS_Actifs\FC_Eau", r"DS_Actifs\FC_Telecom",
    r"DS_Actifs\FC_Sante", r"DS_Actifs\FC_Transport",
    r"DS_Actifs\FC_Sites_Strategiques",
    r"DS_Reseaux\FC_Lignes_Electriques", r"DS_Reseaux\FC_Conduites_Eau",
    r"DS_Reseaux\FC_Fibre_Optique", r"DS_Reseaux\FC_Axes_Routiers",
]
AUTRES_COUCHES = [
    r"DS_Dependances\FC_Liens_Dependance", r"DS_Alea_Risques\FC_Zones_Alea",
    r"DS_Alea_Risques\FC_Incidents", r"DS_Intervention\FC_Moyens_Secours",
    r"DS_Limites\FC_Wilaya", r"DS_Limites\FC_Commune",
]

# Nouveaux domaines : nom -> (type, description, {code: libellé})
DOMAINES = {
    "D_OuiNon": ("SHORT", "نعم / لا", {0: "لا", 1: "نعم", 9: "غير معروف"}),
    "D_Etat_Physique": ("SHORT", "الحالة المادية", {
        1: "سيئة جداً", 2: "سيئة", 3: "متوسطة", 4: "جيدة", 5: "ممتازة"}),
    "D_Priorite": ("SHORT", "الأولوية (الحرجية × الصمود)", {
        1: "أولوية قصوى", 2: "مراقبة وصيانة", 3: "تحسين لاحق", 4: "لا تدخل عاجل"}),
    "D_Sensibilite": ("SHORT", "مستوى حساسية المعطى", {
        1: "عام", 2: "داخلي", 3: "مقيد", 4: "سري"}),
}

# Champs ajoutés aux 10 couches d'actifs :
# [nom, type, alias, longueur, défaut, domaine]   (code indicateur en commentaire)
CHAMPS_ACTIFS = [
    # --- à saisir (données de l'opérateur ou du terrain)
    ["Pop_Desservie", "LONG", "السكان المخدومون", None, None, None],             # CRI_01
    ["Etat_Physique", "SHORT", "الحالة المادية", None, None, "D_Etat_Physique"],  # ROB_02
    ["Secours_Energie", "SHORT", "مصدر طاقة احتياطي", None, 9, "D_OuiNon"],       # RED_03
    ["Delai_Retablissement_j", "DOUBLE", "زمن الاستعادة المقدَّر (يوم)", None, None, None],  # RAP_02
    ["Plan_Continuite", "SHORT", "خطة طوارئ واستمرارية", None, 9, "D_OuiNon"],    # ORG_01
    ["Telesurveillance", "SHORT", "مراقبة عن بعد", None, 9, "D_OuiNon"],          # OBS_01
    # --- calculés par géotraitement (ne pas saisir)
    ["Niveau_Alea_Site", "SHORT", "مستوى الخطر في الموقع 0-5 (محسوب)", None, None, None],  # EXP_01 (0 = hors zone)
    ["Temps_Acces_PC_min", "DOUBLE", "زمن وصول الحماية المدنية د (محسوب)", None, None, None],  # RES_01
    ["Nb_Sans_Substitut", "SHORT", "مصادر تغذية بلا بديل (محسوب)", None, None, None],          # DEP_02
    ["Nb_Voisins_500m", "SHORT", "منشآت حيوية في حدود 500 م (محسوب)", None, None, None],       # INT_02
    # CRI_03 utilise le champ existant Nb_Dependants
    # --- résultats (Score_Resilience et Niveau_Resilience existent déjà)
    ["Score_Criticite", "DOUBLE", "درجة الحرجية المحسوبة (0-100)", None, None, None],
    ["Priorite", "SHORT", "الأولوية", None, None, "D_Priorite"],
    ["Niveau_Sensibilite", "SHORT", "مستوى الحساسية", None, 3, "D_Sensibilite"],
]

CHAMPS_LIENS = [
    ["Substitut", "SHORT", "يوجد بديل", None, 9, "D_OuiNon"],   # pour DEP_02
]

# Domaine manquant sur Type_Actif de ces couches : signalé, non corrigé
TYPE_SANS_DOMAINE = [r"DS_Actifs\FC_Sites_Strategiques", r"DS_Reseaux\FC_Lignes_Electriques",
                     r"DS_Reseaux\FC_Conduites_Eau", r"DS_Reseaux\FC_Fibre_Optique",
                     r"DS_Reseaux\FC_Axes_Routiers"]

rapport = []


def log(msg):
    rapport.append(msg)
    arcpy.AddMessage(msg)
    print(msg)


def p(rel):
    return os.path.join(GDB, rel)


def creer_gdb_utm():
    if arcpy.Exists(GDB_SORTIE):
        raise RuntimeError(f"{GDB_SORTIE} existe déjà : la renommer ou la supprimer d'abord.")
    arcpy.management.CreateFileGDB(os.path.dirname(GDB_SORTIE), os.path.basename(GDB_SORTIE))
    sr = arcpy.SpatialReference(EPSG)
    arcpy.env.workspace = GDB_SOURCE
    for ds in arcpy.ListDatasets(feature_type="Feature") or []:
        # Projette le dataset entier ; les domaines utilisés suivent les champs
        arcpy.management.Project(os.path.join(GDB_SOURCE, ds), os.path.join(GDB_SORTIE, ds), sr)
        log(f"+ {ds} projeté en EPSG:{EPSG}")
    for fc in arcpy.ListFeatureClasses() or []:   # couches hors dataset éventuelles
        arcpy.management.Project(os.path.join(GDB_SOURCE, fc), os.path.join(GDB_SORTIE, fc), sr)
        log(f"+ {fc} projeté en EPSG:{EPSG}")
    for t in arcpy.ListTables() or []:
        arcpy.management.Copy(os.path.join(GDB_SOURCE, t), os.path.join(GDB_SORTIE, t))
        log(f"+ table {t} copiée")
    # Domaines qui ne sont utilisés par aucun champ : transférés aussi
    deja = {d.name.lower() for d in arcpy.da.ListDomains(GDB_SORTIE)}
    n = 0
    for d in arcpy.da.ListDomains(GDB_SOURCE):
        if d.name.lower() in deja or d.domainType != "CodedValue":
            continue
        tmp = r"memory\dom_tmp"
        arcpy.management.DomainToTable(GDB_SOURCE, d.name, tmp, "code", "libelle")
        arcpy.management.TableToDomain(tmp, "code", "libelle", GDB_SORTIE, d.name, d.description)
        arcpy.management.Delete(tmp)
        n += 1
    log(f"+ {n} domaines non utilisés transférés")


def supprimer_champs():
    for couche in COUCHES_ACTIFS:
        if not arcpy.Exists(p(couche)):
            continue
        presents = {f.name for f in arcpy.ListFields(p(couche))}
        a_supprimer = []
        for champ in CHAMPS_A_SUPPRIMER:
            if champ not in presents:
                continue
            with arcpy.da.SearchCursor(p(couche), [champ], f"{champ} IS NOT NULL") as cur:
                if next(iter(cur), None) is not None:
                    log(f"! {couche}.{champ} contient des valeurs : conservé")
                    continue
            a_supprimer.append(champ)
        if a_supprimer:
            arcpy.management.DeleteField(p(couche), a_supprimer)
            log(f"- {couche} : {', '.join(a_supprimer)}")


def ajouter_domaines():
    existants = {d.name.lower(): d for d in arcpy.da.ListDomains(GDB)}
    for nom, (ftype, desc, valeurs) in DOMAINES.items():
        d = existants.get(nom.lower())
        if d is None:
            log(f"+ domaine {nom}")
            arcpy.management.CreateDomain(GDB, nom, desc, ftype, "CODED")
            for code, lib in valeurs.items():
                arcpy.management.AddCodedValueToDomain(GDB, nom, code, lib)
        else:
            presents = {str(k) for k in (d.codedValues or {})}
            for code, lib in valeurs.items():
                if str(code) not in presents:
                    log(f"+ domaine {nom} : valeur {code}")
                    arcpy.management.AddCodedValueToDomain(GDB, nom, code, lib)


def ajouter_champs(couche, champs):
    if not arcpy.Exists(p(couche)):
        log(f"! {couche} introuvable : ignorée")
        return
    existants = {f.name.lower() for f in arcpy.ListFields(p(couche))}
    manquants = [c for c in champs if c[0].lower() not in existants]
    if not manquants:
        log(f"= {couche} : déjà à jour")
        return
    log(f"+ {couche} : {', '.join(c[0] for c in manquants)}")
    arcpy.management.AddFields(p(couche), manquants)
    for nom, _t, _a, _l, defaut, _d in manquants:
        if defaut is not None:   # valeur par défaut pour les NOUVELLES entités seulement
            arcpy.management.AssignDefaultToField(p(couche), nom, defaut)


def activer_suivi():
    for couche in COUCHES_ACTIFS + AUTRES_COUCHES:
        if not arcpy.Exists(p(couche)):
            continue
        d = arcpy.Describe(p(couche))
        if not getattr(d, "hasGlobalID", False):
            log(f"+ {couche} : GlobalID")
            arcpy.management.AddGlobalIDs(p(couche))
        if not getattr(d, "editorTrackingEnabled", False):
            log(f"+ {couche} : suivi des modifications")
            arcpy.management.EnableEditorTracking(
                p(couche), "created_user", "created_date", "last_edited_user",
                "last_edited_date", "ADD_FIELDS", "UTC")


def controles():
    """Contrôles de qualité : rien n'est modifié."""
    vus, doublons, sans_id, total = set(), set(), 0, 0
    for couche in COUCHES_ACTIFS:
        if not arcpy.Exists(p(couche)):
            continue
        n = int(arcpy.management.GetCount(p(couche))[0])
        total += n
        with arcpy.da.SearchCursor(p(couche), ["ID_Actif"]) as cur:
            for (ida,) in cur:
                if not ida:
                    sans_id += 1
                elif ida in vus:
                    doublons.add(ida)
                else:
                    vus.add(ida)
        log(f"  {couche} : {n} entités")
    log(f"  Total actifs : {total} | sans ID_Actif : {sans_id} | ID en double : {len(doublons)}")
    if doublons:
        log(f"  Doublons : {sorted(doublons)[:20]}")
    sr = arcpy.Describe(p("DS_Actifs")).spatialReference
    log(f"  Système de coordonnées : {sr.name}")
    for couche in TYPE_SANS_DOMAINE:
        log(f"! {couche}.Type_Actif sans domaine (à créer selon vos catégories)")


def main():
    if not arcpy.Exists(GDB_SOURCE):
        raise RuntimeError(f"Géodatabase introuvable : {GDB_SOURCE}")
    h = datetime.datetime.now().strftime("%Y%m%d_%H%M")
    log(f"Source : {GDB_SOURCE} (non modifiée)")
    log(f"Sortie : {GDB_SORTIE}")
    creer_gdb_utm()
    supprimer_champs()
    ajouter_domaines()
    for couche in COUCHES_ACTIFS:
        ajouter_champs(couche, CHAMPS_ACTIFS)
    ajouter_champs(r"DS_Dependances\FC_Liens_Dependance", CHAMPS_LIENS)
    if ACTIVER_SUIVI:
        activer_suivi()
    log("Contrôles :")
    controles()
    chemin_rapport = os.path.join(os.path.dirname(GDB_SORTIE), f"rapport_preparation_{h}.txt")
    with open(chemin_rapport, "w", encoding="utf-8") as f:
        f.write("\n".join(rapport))
    log(f"Rapport : {chemin_rapport}")
    log("Terminé. Travailler désormais dans " + GDB_SORTIE)


if __name__ == "__main__":
    main()
