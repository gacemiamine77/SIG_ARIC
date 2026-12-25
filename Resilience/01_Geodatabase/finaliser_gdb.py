# -*- coding: utf-8 -*-
"""
Finalise Resilience_IC_UTM.gdb livrée dans ce dossier (à lancer UNE fois dans ArcGIS Pro).

La gdb livrée reprend exactement la structure de votre Resilience_IC.gdb
(6 datasets, 16 couches, 32 domaines, alias arabes), déjà préparée comme le fait
l'outil « تهيئة القاعدة » (mettre_a_niveau_gdb.py) : projetée en UTM 31N,
4 champs Ind_* supprimés, 4 domaines et 13 champs d'indicateurs ajoutés,
Substitut ajouté à FC_Liens_Dependance.

Elle a été générée hors ArcGIS (GDAL). Ce script ajoute ce que seul ArcGIS écrit :
  - valeurs par défaut des champs entiers (Secours_Energie = 9, Niveau_Sensibilite = 3...) ;
  - GlobalID et suivi des modifications (Editor Tracking) ;
puis lance les contrôles de mettre_a_niveau_gdb.py.

Exécution : fenêtre Python d'ArcGIS Pro, ou
    "C:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\scripts\\propy.bat" finaliser_gdb.py
Fermer d'abord les cartes qui utilisent la gdb. Licence Basic suffisante.
"""
import os
import sys

import arcpy

ICI = os.path.dirname(os.path.abspath(__file__))
GDB = os.path.join(ICI, "Resilience_IC_UTM.gdb")
TOOLBOX = os.path.join(ICI, "..", "02_Application_AddIn", "Toolbox")

sys.path.insert(0, os.path.abspath(TOOLBOX))
import mettre_a_niveau_gdb as m  # noqa: E402

m.GDB = m.GDB_SORTIE = GDB


def valeurs_par_defaut():
    for couches, champs in ((m.COUCHES_ACTIFS, m.CHAMPS_ACTIFS),
                            ([r"DS_Dependances\FC_Liens_Dependance"], m.CHAMPS_LIENS)):
        for couche in couches:
            for nom, _t, _a, _l, defaut, _d in champs:
                if defaut is not None:
                    arcpy.management.AssignDefaultToField(m.p(couche), nom, defaut)
    m.log("Valeurs par défaut affectées")


def main():
    if not arcpy.Exists(GDB):
        raise RuntimeError(f"Introuvable : {GDB}")
    valeurs_par_defaut()
    m.activer_suivi()
    m.log("Contrôles :")
    m.controles()
    m.log("Terminé. Dans la boîte à outils, choisir directement cette gdb : "
          "l'étape « تهيئة القاعدة » est déjà faite.")


if __name__ == "__main__":
    main()
