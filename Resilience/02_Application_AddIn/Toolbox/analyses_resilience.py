# -*- coding: utf-8 -*-
"""
Fonctions d'analyse pures (sans arcpy) pour les outils d'aide à la décision.
Elles sont testables hors d'ArcGIS Pro ; ResilienceIC.pyt s'occupe des lectures
et écritures dans la géodatabase.

Conventions
  aval[src] = [(dep, substitut, delai_h), ...]   lien ID_Source -> ID_Dependant
  substitut : 1 = oui, 0 = non, 9 / None = inconnu
"""
import heapq
import math
from collections import defaultdict, deque


def lien_critique(substitut, prudence=True):
    """Le dépendant tombe-t-il si la source tombe ? (pas de substitut)"""
    return substitut == 0 or (prudence and substitut != 1)


# ------------------------------------------------------------------ cascade
def cascade(depart, aval, prudence=True):
    """Ensemble des actifs qui tombent après `depart` (sans `depart`)."""
    vus, file = set(), deque([depart])
    while file:
        cur = file.popleft()
        for dep, subst, _d in aval.get(cur, ()):
            if dep != depart and dep not in vus and lien_critique(subst, prudence):
                vus.add(dep)
                file.append(dep)
    return vus


def propager(directs, aval, prudence=True, delai_defaut=0.0):
    """
    Chronologie de la panne (plus courts délais, type Dijkstra).
    directs : {id: heure_de_panne}
    Retourne heure[id], parent[id] (la source qui a fait tomber l'actif, None si direct).
    """
    heure = dict(directs)
    parent = {i: None for i in directs}
    tas = [(t, i) for i, t in directs.items()]
    heapq.heapify(tas)
    while tas:
        t, cur = heapq.heappop(tas)
        if t > heure.get(cur, math.inf):
            continue
        for dep, subst, delai in aval.get(cur, ()):
            if not lien_critique(subst, prudence):
                continue
            d = delai if delai is not None and delai >= 0 else delai_defaut
            if t + d < heure.get(dep, math.inf):
                heure[dep] = t + d
                parent[dep] = cur
                heapq.heappush(tas, (t + d, dep))
    return heure, parent


def retablir(heure, directs, aval, duree_reparation_h, prudence=True):
    """
    Heure de rétablissement de chaque actif en panne.
    - actif touché directement : heure de panne + sa durée de réparation ;
    - actif tombé par cascade : quand toutes ses sources critiques en panne sont rétablies.
    """
    amont = defaultdict(list)            # dep -> sources critiques en panne
    for src, liens in aval.items():
        if src not in heure:
            continue
        for dep, subst, _d in liens:
            if dep in heure and lien_critique(subst, prudence):
                amont[dep].append(src)
    retour = {}
    for i in heure:
        propre = heure[i] + duree_reparation_h(i) if i in directs else heure[i]
        retour[i] = propre
    # relaxation (les cycles sont bornés par le nombre d'actifs)
    for _ in range(len(heure) + 1):
        change = False
        for dep, sources in amont.items():
            r = max([retour[dep]] + [retour[s] for s in sources])
            if r > retour[dep] + 1e-9:
                retour[dep] = r
                change = True
        if not change:
            break
    return retour


def courbe(heure, retour, pop, pop_totale, horizon_h, pas_h=1.0):
    """
    Fonctionnalité Q(t) en % = 100 × (1 − population privée / population totale).
    Retourne la liste [(t, nb_hs, pop_privee, Q)] et la perte de résilience (aire, %·h).
    """
    points, perte = [], 0.0
    n = int(math.ceil(horizon_h / pas_h))
    for k in range(n + 1):
        t = k * pas_h
        hs = [i for i in heure if heure[i] <= t < retour[i]]
        privee = sum(pop.get(i) or 0 for i in hs)
        q = 100.0 if not pop_totale else max(0.0, 100.0 * (1 - privee / pop_totale))
        points.append((t, len(hs), privee, round(q, 2)))
    for (t0, _a, _b, q0), (t1, _c, _d, q1) in zip(points, points[1:]):
        perte += (100 - (q0 + q1) / 2) * (t1 - t0)
    return points, round(perte, 1)


def recit(heure, parent, retour, noms, pop):
    """Récit chronologique en arabe : comment le système s'effondre puis se rétablit."""
    lignes = []
    for i in sorted(heure, key=lambda x: (heure[x], x)):
        nom = noms.get(i, i)
        p = pop.get(i)
        txt_pop = f" ({p:,} نسمة)" if p else ""
        if parent[i] is None:
            lignes.append(f"الساعة {heure[i]:g}: تعطّل مباشر لـ {nom}{txt_pop}.")
        else:
            lignes.append(f"الساعة {heure[i]:g}: تعطّل {nom}{txt_pop} لأنه يعتمد على "
                          f"{noms.get(parent[i], parent[i])} دون بديل.")
    for i in sorted(retour, key=lambda x: (retour[x], x)):
        lignes.append(f"الساعة {retour[i]:g}: عودة {noms.get(i, i)} إلى الخدمة.")
    return lignes


# ------------------------------------------------------------------ priorités
def indice_risque(criticite, resilience):
    """Indice 0-100 : critique ET peu résilient. None si une des deux manque."""
    if criticite is None or resilience is None:
        return None
    return round(criticite * (100 - resilience) / 100, 1)


# ------------------------------------------------------------------ grappes
def grappes(points, rayon):
    """
    points : [(id, secteur, x, y)] ; regroupe ceux qui sont à moins de `rayon`
    (union-find). Retourne {id: numero_grappe} et {numero: nb_secteurs}.
    """
    parent = {p[0]: p[0] for p in points}

    def racine(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    r2 = rayon * rayon
    for i, (a, _sa, xa, ya) in enumerate(points):
        for b, _sb, xb, yb in points[i + 1:]:
            if (xa - xb) ** 2 + (ya - yb) ** 2 <= r2:
                parent[racine(a)] = racine(b)
    num, groupe, secteurs = {}, {}, defaultdict(set)
    for pid, sect, _x, _y in points:
        r = racine(pid)
        num.setdefault(r, len(num) + 1)
        groupe[pid] = num[r]
        secteurs[num[r]].add(sect)
    return groupe, {g: len(s) for g, s in secteurs.items()}


# ------------------------------------------------------------------ couverture
def temps_min(dist_m, vitesse_kmh, detour):
    return dist_m * detour / 1000.0 / vitesse_kmh * 60.0


def meilleur_site(candidats, cibles, secours, vitesse_kmh, detour, seuil_min):
    """
    Site d'une nouvelle unité qui couvre (≤ seuil_min) le plus de cibles non couvertes.
    candidats, secours : [(x, y)] ; cibles : [(id, x, y, poids)].
    Retourne (x, y, gain_poids, ids_gagnes) ou None.
    """
    def t(xa, ya, xb, yb):
        return temps_min(math.hypot(xa - xb, ya - yb), vitesse_kmh, detour)

    non_couvertes = [c for c in cibles
                     if not secours or min(t(c[1], c[2], sx, sy) for sx, sy in secours) > seuil_min]
    meilleur = None
    for cx, cy in candidats:
        gagnes = [c for c in non_couvertes if t(c[1], c[2], cx, cy) <= seuil_min]
        gain = sum(c[3] for c in gagnes)
        if gagnes and (meilleur is None or gain > meilleur[2]):
            meilleur = (cx, cy, gain, [c[0] for c in gagnes])
    return meilleur


def grille(xmin, ymin, xmax, ymax, n=60):
    """Grille régulière d'environ n × n candidats sur l'emprise."""
    pas = max((xmax - xmin), (ymax - ymin)) / n or 1.0
    xs = [xmin + k * pas for k in range(int((xmax - xmin) / pas) + 1)]
    ys = [ymin + k * pas for k in range(int((ymax - ymin) / pas) + 1)]
    return [(x, y) for x in xs for y in ys]


# ------------------------------------------------------------------ contrôle des liens
def composantes_cycliques(aval):
    """Groupes d'actifs en dépendance mutuelle (cycles), algorithme de Tarjan itératif."""
    index, bas, sur_pile, pile, res = {}, {}, set(), [], []
    noeuds = set(aval) | {d for liens in aval.values() for d, *_ in liens}
    compteur = [0]
    for depart in noeuds:
        if depart in index:
            continue
        travail = [(depart, iter([d for d, *_ in aval.get(depart, ())]))]
        index[depart] = bas[depart] = compteur[0]; compteur[0] += 1
        pile.append(depart); sur_pile.add(depart)
        while travail:
            v, it = travail[-1]
            avance = False
            for w in it:
                if w not in index:
                    index[w] = bas[w] = compteur[0]; compteur[0] += 1
                    pile.append(w); sur_pile.add(w)
                    travail.append((w, iter([d for d, *_ in aval.get(w, ())])))
                    avance = True
                    break
                if w in sur_pile:
                    bas[v] = min(bas[v], index[w])
            if avance:
                continue
            travail.pop()
            if travail:
                bas[travail[-1][0]] = min(bas[travail[-1][0]], bas[v])
            if bas[v] == index[v]:
                comp = []
                while True:
                    w = pile.pop(); sur_pile.discard(w); comp.append(w)
                    if w == v:
                        break
                if len(comp) > 1:
                    res.append(sorted(comp))
    return res


def controler_liens(liens, ids_connus):
    """
    liens : [(src, dep, substitut)] ; retourne un dict de constats :
    inconnus (ids absents), boucles (src == dep), doublons (même paire), sans_substitut_connu.
    """
    vus, doublons, inconnus, boucles, inconnu_subst = set(), [], set(), [], 0
    for src, dep, subst in liens:
        for i in (src, dep):
            if i and i not in ids_connus:
                inconnus.add(i)
        if src and src == dep:
            boucles.append(src)
        if (src, dep) in vus:
            doublons.append((src, dep))
        vus.add((src, dep))
        if subst not in (0, 1):
            inconnu_subst += 1
    return dict(inconnus=sorted(inconnus), boucles=boucles, doublons=doublons,
                sans_substitut_connu=inconnu_subst)


# ------------------------------------------------------- scénario d'aléa
def niveaux_cascade(directs, aval, prudence=True):
    """
    Panne en largeur à partir de plusieurs actifs touchés ensemble.
    Retourne niveau[id] (0 = touché directement) et source[id] (actif qui l'a fait tomber).
    """
    niveau = {i: 0 for i in directs}
    source = {i: None for i in directs}
    file = deque(sorted(directs))
    while file:
        cur = file.popleft()
        for dep, subst, _d in aval.get(cur, ()):
            if dep not in niveau and lien_critique(subst, prudence):
                niveau[dep] = niveau[cur] + 1
                source[dep] = cur
                file.append(dep)
    return niveau, source


def bilan_secteurs(niveau, secteur, pop):
    """
    {secteur: [nb_directs, nb_cascade, pop_privee]} : population desservie par les actifs
    en panne de ce secteur (borne haute : une même population peut dépendre de deux actifs).
    """
    res = defaultdict(lambda: [0, 0, 0])
    for i, n in niveau.items():
        b = res[secteur.get(i, "?")]
        b[0 if n == 0 else 1] += 1
        b[2] += pop.get(i) or 0
    return dict(res)


# ------------------------------------------------- analyse de sensibilité
def score_pondere(valeurs, poids):
    """Moyenne pondérée 0-100 des valeurs disponibles ; None si moins de la moitié disponible."""
    dispo = [(v, w) for v, w in zip(valeurs, poids) if v is not None]
    if len(dispo) * 2 < len(valeurs) or not dispo:
        return None
    sw = sum(w for _v, w in dispo)
    return 100 * sum(v * w for v, w in dispo) / sw if sw else None


def _priorite(crit, resi, seuil_c, seuil_r):
    if crit is None or resi is None:
        return None
    haute, faible = crit >= seuil_c, resi < seuil_r
    return 1 if haute and faible else 2 if haute else 3 if faible else 4


def _classement(lignes_r, lignes_c, poids_r, poids_c, seuils):
    """Indice de risque, rang (1 = plus prioritaire) et priorité de chaque actif."""
    indices, prios = [], []
    for vr, vc in zip(lignes_r, lignes_c):
        r, c = score_pondere(vr, poids_r), score_pondere(vc, poids_c)
        indices.append(None if r is None or c is None else c * (100 - r) / 100)
        prios.append(_priorite(c, r, *seuils))
    ordre = sorted((i for i, v in enumerate(indices) if v is not None), key=lambda i: -indices[i])
    rang = [None] * len(indices)
    for k, i in enumerate(ordre, 1):
        rang[i] = k
    return indices, rang, prios


def _quantile(vals, q):
    s = sorted(vals)
    if not s:
        return None
    pos = q * (len(s) - 1)
    lo = int(pos)
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def sensibilite_poids(lignes_r, lignes_c, n_iter=500, amplitude=0.2, top_n=10,
                      seuils=(50, 50), graine=1):
    """
    Monte Carlo sur les poids : chaque poids (1 au départ) est tiré dans
    [1 - amplitude, 1 + amplitude] à chaque itération, puis le classement est refait.
    lignes_r / lignes_c : par actif, valeurs 0-1 (ou None) des indicateurs de résilience / criticité.
    Retourne (resultats par actif, influence par indicateur, spearman).
      resultats[i] = dict(indice, rang, rang_moy, rang_p05, rang_p95, pct_top, pct_prio)
      influence = [(groupe, j, decalage_moyen_des_rangs)]  (« un indicateur retiré à la fois »)
      spearman = dict(moyen, minimum) : corrélation de rang avec le classement d'origine
    """
    import random
    rnd = random.Random(graine)
    kr, kc = len(lignes_r[0]) if lignes_r else 0, len(lignes_c[0]) if lignes_c else 0
    base_i, base_rang, base_prio = _classement(lignes_r, lignes_c, [1] * kr, [1] * kc, seuils)
    n = len(base_i)
    rangs = [[] for _ in range(n)]
    top = [0] * n
    meme = [0] * n
    rhos = []
    for _ in range(n_iter):
        wr = [rnd.uniform(1 - amplitude, 1 + amplitude) for _ in range(kr)]
        wc = [rnd.uniform(1 - amplitude, 1 + amplitude) for _ in range(kc)]
        _ind, rang, prio = _classement(lignes_r, lignes_c, wr, wc, seuils)
        for i in range(n):
            if rang[i] is not None:
                rangs[i].append(rang[i])
                top[i] += rang[i] <= top_n
            meme[i] += prio[i] is not None and prio[i] == base_prio[i]
        rho = spearman(base_rang, rang)
        if rho is not None:
            rhos.append(rho)
    res = []
    for i in range(n):
        r = rangs[i]
        res.append(dict(
            indice=None if base_i[i] is None else round(base_i[i], 1), rang=base_rang[i],
            rang_moy=round(sum(r) / len(r), 1) if r else None,
            rang_p05=_quantile(r, 0.05), rang_p95=_quantile(r, 0.95),
            pct_top=round(100 * top[i] / n_iter, 1) if r else None,
            pct_prio=round(100 * meme[i] / n_iter, 1) if base_prio[i] is not None else None))
    influence = []
    for groupe, k in (("R", kr), ("C", kc)):
        for j in range(k):
            wr, wc = [1] * kr, [1] * kc
            (wr if groupe == "R" else wc)[j] = 0
            _ind, rang, _p = _classement(lignes_r, lignes_c, wr, wc, seuils)
            ecarts = [abs(rang[i] - base_rang[i]) for i in range(n)
                      if rang[i] is not None and base_rang[i] is not None]
            influence.append((groupe, j, round(sum(ecarts) / len(ecarts), 2) if ecarts else None))
    stats = dict(moyen=round(sum(rhos) / len(rhos), 3) if rhos else None,
                 minimum=round(min(rhos), 3) if rhos else None)
    return res, influence, stats


def spearman(r1, r2):
    """Coefficient de Spearman entre deux classements (rangs 1..n, None ignorés)."""
    paires = [(a, b) for a, b in zip(r1, r2) if a is not None and b is not None]
    n = len(paires)
    if n < 3:
        return None
    # re-classer sur les seuls éléments communs
    ra = {i: k for k, i in enumerate(sorted(range(n), key=lambda i: paires[i][0]), 1)}
    rb = {i: k for k, i in enumerate(sorted(range(n), key=lambda i: paires[i][1]), 1)}
    d2 = sum((ra[i] - rb[i]) ** 2 for i in range(n))
    return 1 - 6 * d2 / (n * (n * n - 1))


def stabilite(rang_p05, rang_p95, n_classes):
    """Libellé de stabilité d'un rang selon la largeur de l'intervalle 5 %-95 %."""
    if rang_p05 is None:
        return None
    largeur = rang_p95 - rang_p05
    if largeur <= max(2, 0.1 * n_classes):
        return "مستقر"
    if largeur <= max(5, 0.3 * n_classes):
        return "متوسط الاستقرار"
    return "حساس للأوزان"
