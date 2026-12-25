# -*- coding: utf-8 -*-
"""
Calcul des 11 indicateurs pilotes, des deux scores et de la priorité
dans Resilience_IC_UTM.gdb (wilaya de Ouargla).

À lancer après mettre_a_niveau_gdb.py, chaque fois que les données changent.
Le script n'écrit que dans les champs calculés et les résultats :
    Niveau_Alea_Site, Temps_Acces_PC_min, Nb_Sans_Substitut, Nb_Voisins_500m,
    Nb_Dependants, Score_Resilience, Niveau_Resilience, Score_Criticite, Priorite
Les champs que vous saisissez ne sont jamais modifiés.

Étapes
  1. Indicateurs calculés : EXP_01, RES_01, CRI_03, DEP_02, INT_02
  2. Mise à l'échelle 0-1 de chaque indicateur (1 = favorable)
  3. Score_Resilience = 100 × moyenne des 8 indicateurs de résilience disponibles
     Score_Criticite  = 100 × moyenne de CRI_01, CRI_03 et EXP_01
  4. Niveau_Resilience (1 faible, 2 moyen, 3 élevé) et Priorite (matrice)

Règles
  * Valeur absente (NULL) ou « غير معروف » (9) : indicateur ignoré, jamais 0.
  * Score calculé seulement si au moins la moitié de ses indicateurs existe.
  * Distances en mètres : la gdb doit être en projection UTM (EPSG:32631).

Licence ArcGIS Pro Basic suffisante (pas de Network Analyst : RES_01 est
approché par la distance en ligne droite × facteur de détour).
"""
import os
from collections import defaultdict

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
GDB = _trouver_gdb("Resilience_IC_UTM.gdb")   # ou un chemin explicite
RAYON_VOISINAGE_M = 500       # INT_02
VITESSE_KMH = 40              # RES_01 : vitesse moyenne d'intervention
FACTEUR_DETOUR = 1.3          # RES_01 : route réelle ≈ 1,3 × ligne droite
SEUIL_CRITICITE = 50          # matrice de priorité
SEUIL_RESILIENCE = 50
CLASSES_RESILIENCE = (40, 70) # < 40 faible, < 70 moyen, sinon élevé
# -----------------------------------------------------------------------

ACTIFS_PONCTUELS = [   # DS_Actifs : tous les indicateurs
    r"DS_Actifs\FC_Energie", r"DS_Actifs\FC_Eau", r"DS_Actifs\FC_Telecom",
    r"DS_Actifs\FC_Sante", r"DS_Actifs\FC_Transport", r"DS_Actifs\FC_Sites_Strategiques",
]
RESEAUX = [            # DS_Reseaux : RES_01 et INT_02 non pertinents pour une ligne
    r"DS_Reseaux\FC_Lignes_Electriques", r"DS_Reseaux\FC_Conduites_Eau",
    r"DS_Reseaux\FC_Fibre_Optique", r"DS_Reseaux\FC_Axes_Routiers",
]
ZONES_ALEA = r"DS_Alea_Risques\FC_Zones_Alea"
SECOURS = r"DS_Intervention\FC_Moyens_Secours"
LIENS = r"DS_Dependances\FC_Liens_Dependance"

# Indicateurs de résilience : (champ, sens, échelle)
#   sens +1 : plus c'est grand, mieux c'est ; -1 : l'inverse
#   échelle "fixe" (bornes connues) ou "minmax" (dans la couche = le secteur)
RESILIENCE = [
    ("Etat_Physique",          +1, (1, 5)),     # ROB_02
    ("Secours_Energie",        +1, (0, 1)),     # RED_03
    ("Temps_Acces_PC_min",     -1, "minmax"),   # RES_01
    ("Delai_Retablissement_j", -1, "minmax"),   # RAP_02
    ("Nb_Sans_Substitut",      -1, "minmax"),   # DEP_02
    ("Nb_Voisins_500m",        -1, "minmax"),   # INT_02
    ("Plan_Continuite",        +1, (0, 1)),     # ORG_01
    ("Telesurveillance",       +1, (0, 1)),     # OBS_01
]
CRITICITE = [
    ("Pop_Desservie",    +1, "minmax"),         # CRI_01
    ("Nb_Dependants",    +1, "minmax"),         # CRI_03
    ("Niveau_Alea_Site", +1, (0, 5)),           # EXP_01
]
INCONNU = 9   # code « غير معروف » du domaine D_OuiNon


def log(msg):
    arcpy.AddMessage(msg)
    print(msg)


def p(rel):
    return os.path.join(GDB, rel)


def lire(rel, champs, where=None):
    if not arcpy.Exists(p(rel)):
        return []
    with arcpy.da.SearchCursor(p(rel), champs, where) as cur:
        return [list(r) for r in cur]


# ------------------------------------------------ 1. INDICATEURS CALCULÉS
def exp_01(rel, zones):
    """Niveau d'aléa maximal des zones touchées (0 = hors zone d'aléa)."""
    with arcpy.da.UpdateCursor(p(rel), ["SHAPE@", "Niveau_Alea_Site"]) as cur:
        for forme, _ in cur:
            if forme is None:
                continue
            if not zones:        # couche d'aléa encore vide : pas de valeur
                cur.updateRow([forme, None])
                continue
            niveaux = [niv for z, niv in zones if niv is not None and not forme.disjoint(z)]
            cur.updateRow([forme, max(niveaux) if niveaux else 0])


def res_01(rel, secours):
    """Minutes jusqu'au moyen de secours le plus proche."""
    with arcpy.da.UpdateCursor(p(rel), ["SHAPE@", "Temps_Acces_PC_min"]) as cur:
        for forme, _ in cur:
            if forme is None or not secours:
                continue
            d = min(forme.distanceTo(s) for s in secours)
            cur.updateRow([forme, round(d / 1000 * FACTEUR_DETOUR / VITESSE_KMH * 60, 1)])


def int_02(rel, tous_points):
    """Nombre d'autres actifs (DS_Actifs) à moins de RAYON_VOISINAGE_M."""
    with arcpy.da.UpdateCursor(p(rel), ["SHAPE@", "ID_Actif", "Nb_Voisins_500m"]) as cur:
        for forme, ida, _ in cur:
            if forme is None:
                continue
            n = sum(1 for autre_id, g in tous_points
                    if autre_id != ida and forme.distanceTo(g) <= RAYON_VOISINAGE_M)
            cur.updateRow([forme, ida, n])


def dependances():
    """Prépare CRI_03 (aval : direct + indirect) et DEP_02 (amont sans substitut)."""
    aval = defaultdict(set)
    sans_substitut = defaultdict(int)
    a_des_liens = set()
    for src, dep, subst in lire(LIENS, ["ID_Source", "ID_Dependant", "Substitut"]):
        if not src or not dep:
            continue
        aval[src].add(dep)
        a_des_liens.update([src, dep])
        if subst != 1:            # 0 = pas de substitut ; 9/NULL = inconnu → prudence
            sans_substitut[dep] += 1

    def cascade(ida):
        vus, pile = set(), [ida]
        while pile:
            for suivant in aval.get(pile.pop(), ()):
                if suivant not in vus and suivant != ida:
                    vus.add(suivant)
                    pile.append(suivant)
        return len(vus)

    return cascade, sans_substitut, a_des_liens


def cri_03_dep_02(rel, cascade, sans_substitut, a_des_liens):
    with arcpy.da.UpdateCursor(p(rel), ["ID_Actif", "Nb_Dependants", "Nb_Sans_Substitut"]) as cur:
        for ida, _, _ in cur:
            if not ida:
                continue
            if not a_des_liens:          # table des liens vide : on n'invente pas de zéros
                cur.updateRow([ida, None, None])
            else:
                cur.updateRow([ida, cascade(ida), sans_substitut.get(ida, 0)])


# ------------------------------------------------ 2-4. SCORES ET PRIORITÉ
def echelle(valeurs, sens, regle):
    """Ramène une liste de valeurs à 0-1 (1 = favorable). None reste None."""
    vals = [v for v in valeurs if v is not None]
    if regle == "minmax":
        if not vals:
            return [None] * len(valeurs)
        lo, hi = min(vals), max(vals)
    else:
        lo, hi = regle
    res = []
    for v in valeurs:
        if v is None:
            res.append(None)
            continue
        x = 0.5 if hi == lo else (min(max(v, lo), hi) - lo) / (hi - lo)
        res.append(x if sens > 0 else 1 - x)
    return res


def score(colonnes, i):
    vals = [c[i] for c in colonnes if c[i] is not None]
    if len(vals) * 2 < len(colonnes):
        return None
    return round(100 * sum(vals) / len(vals), 1)


def niveau(s):
    if s is None:
        return None
    return 1 if s < CLASSES_RESILIENCE[0] else 2 if s < CLASSES_RESILIENCE[1] else 3


def priorite(crit, resi):
    if crit is None or resi is None:
        return None
    haute, faible = crit >= SEUIL_CRITICITE, resi < SEUIL_RESILIENCE
    return 1 if haute and faible else 2 if haute else 3 if faible else 4


def scores(rel):
    champs_r = [c for c, _, _ in RESILIENCE]
    champs_c = [c for c, _, _ in CRITICITE]
    lignes = lire(rel, champs_r + champs_c)
    if not lignes:
        return 0
    # valeurs « inconnu » des champs oui/non → None
    for ligne in lignes:
        for j, (champ, _s, regle) in enumerate(RESILIENCE):
            if regle == (0, 1) and ligne[j] == INCONNU:
                ligne[j] = None
    cols_r = [echelle([l[j] for l in lignes], s, r) for j, (_c, s, r) in enumerate(RESILIENCE)]
    k = len(RESILIENCE)
    cols_c = [echelle([l[k + j] for l in lignes], s, r) for j, (_c, s, r) in enumerate(CRITICITE)]

    sortie = ["Score_Resilience", "Niveau_Resilience", "Score_Criticite", "Priorite"]
    n = 0
    with arcpy.da.UpdateCursor(p(rel), sortie) as cur:
        for i, _ in enumerate(cur):
            sr, sc = score(cols_r, i), score(cols_c, i)
            cur.updateRow([sr, niveau(sr), sc, priorite(sc, sr)])
            n += sr is not None
    return n


# ------------------------------------------------ PRINCIPAL
def main():
    if not arcpy.Exists(GDB):
        raise RuntimeError(f"Géodatabase introuvable : {GDB}")
    sr = arcpy.Describe(p("DS_Actifs")).spatialReference
    if sr.type != "Projected":
        raise RuntimeError("La gdb n'est pas projetée : lancer d'abord mettre_a_niveau_gdb.py")

    zones = lire(ZONES_ALEA, ["SHAPE@", "Niveau_Alea"])
    secours = [g for (g,) in lire(SECOURS, ["SHAPE@"]) if g is not None]
    tous_points = [(ida, g) for rel in ACTIFS_PONCTUELS
                   for ida, g in lire(rel, ["ID_Actif", "SHAPE@"]) if g is not None]
    cascade, sans_substitut, a_des_liens = dependances()
    log(f"Zones d'aléa : {len(zones)} | moyens de secours : {len(secours)} | "
        f"actifs ponctuels : {len(tous_points)} | liens : {'oui' if a_des_liens else 'aucun'}")

    for rel in ACTIFS_PONCTUELS + RESEAUX:
        if not arcpy.Exists(p(rel)):
            log(f"! {rel} introuvable")
            continue
        exp_01(rel, zones)
        if rel in ACTIFS_PONCTUELS:
            res_01(rel, secours)
            int_02(rel, tous_points)
        cri_03_dep_02(rel, cascade, sans_substitut, a_des_liens)
        n_total = int(arcpy.management.GetCount(p(rel))[0])
        n_score = scores(rel)
        log(f"{rel} : {n_total} actifs, {n_score} avec un score de résilience")
    log("Terminé. Symboliser les couches sur Priorite (1 = rouge … 4 = vert).")


if __name__ == "__main__":
    main()
