#!/usr/bin/env python3
"""promotion-dependances.py : après un déploiement staging vert, la mise à jour Dependabot fusionnée seule peut-elle
partir en prod sans humain ? (chantier « patch auto », 11/12/2026). Même modèle que notifuse-veridian
(scripts/ci/promotion-dependances.py), adapté au CRM : tronc `staging`, prod servie lue sur /client-config.

Oui seulement si :
  1. la CI qui a déployé staging a été lancée par la fusion automatique (github-actions[bot]) ;
  2. le commit de tête est un commit Dependabot ;
  3. chaque commit entre ce que la prod SERT (appVersion 2.56.1-veridian-<sha7>) et la tête pourrait partir seul :
     commit Dependabot, ou commit hors produit (motif partagé .github/scripts/hors-produit.regex : rien de tout ça
     n'entre dans l'image).
Sinon un changement de code en attente partirait en prod caché derrière une mise à jour de dépendance.

Entrées (environnement) : DEPOT, TETE (sha complet), ACTEUR (qui a lancé la CI), URL_CONFIG (défaut : prod).
Sortie : `ok=true|false`, `raison=...`, `tete=...` (format GITHUB_OUTPUT). Codes : 0 décidé, 2 NON ABOUTI (le job le
traite comme « non »).
"""
import json
import os
import re
import subprocess
import sys
import urllib.request

DEPENDABOT = "dependabot[bot]"
FUSION = "github-actions[bot]"
HORS_PRODUIT = re.compile(open(os.environ.get("HORS_PRODUIT_REGEX") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "hors-produit.regex")).read().strip())


def hors_produit(fichiers):
    return bool(fichiers) and all(HORS_PRODUIT.search(f) for f in fichiers)


def commit_sur(c):
    return c["auteur"] == DEPENDABOT or hors_produit(c["fichiers"])


def decider(acteur, commits):
    """commits : du plus ancien au plus récent, ceux de la tête absents de la prod. Retourne (ok, raison)."""
    if acteur != FUSION:
        return False, f"CI lancée par {acteur or 'inconnu'}, pas par la fusion automatique"
    if not commits:
        return False, "la prod sert déjà ce commit"
    tete = commits[-1]
    if tete["auteur"] != DEPENDABOT:
        return False, f"tête {tete['sha'][:8]} pas Dependabot ({tete['auteur']})"
    for c in commits[:-1]:
        if not commit_sur(c):
            return False, f"{c['sha'][:8]} « {c['sujet'].splitlines()[0][:60]} » touche le produit : promotion à faire à la main"
    return True, f"{len(commits)} commit(s) sûrs entre la prod et {tete['sha'][:8]}"


def gh(chemin):
    return json.loads(subprocess.check_output(["gh", "api", chemin], text=True))


def mesurer(depot, tete, url_config):
    with urllib.request.urlopen(url_config, timeout=20) as r:
        version = json.load(r).get("appVersion", "")
    m = re.search(r"-veridian-([0-9a-f]{7,40})$", version)
    if not m:
        raise RuntimeError(f"appVersion illisible : « {version} »")
    prod = gh(f"repos/{depot}/commits/{m.group(1)}")["sha"]
    cmp = gh(f"repos/{depot}/compare/{prod}...{tete}")
    if cmp.get("behind_by", 0):
        raise RuntimeError(f"la prod {prod[:8]} n'est pas un ancêtre de {tete[:8]}")
    if cmp.get("total_commits", 0) > len(cmp.get("commits", [])):
        raise RuntimeError("trop de commits entre la prod et la tête pour une comparaison complète")
    commits = []
    for c in cmp["commits"]:
        detail = gh(f"repos/{depot}/commits/{c['sha']}")
        commits.append({
            "sha": c["sha"],
            "auteur": (c.get("author") or {}).get("login", ""),
            "sujet": c["commit"]["message"],
            "fichiers": [f["filename"] for f in detail.get("files", [])],
        })
    return commits


def main():
    e = os.environ
    tete = e.get("TETE", "")
    try:
        commits = []
        if e.get("ACTEUR") == FUSION:
            commits = mesurer(e["DEPOT"], tete, e.get("URL_CONFIG", "https://crm.app.veridian.site/client-config"))
        ok, raison = decider(e.get("ACTEUR", ""), commits)
        rc = 0
    except Exception as x:  # noqa: BLE001 : toute mesure ratée = NON ABOUTI, jamais un oui
        ok, raison, rc = False, f"NON ABOUTI : {x}", 2
    print(f"ok={'true' if ok else 'false'}")
    print(f"raison={raison}")
    print(f"tete={tete}")
    return rc


if __name__ == "__main__":
    sys.exit(main())
