#!/usr/bin/env python3
"""Épreuves de sabotage à jouer sur ce commit (infra, 29/12/2026 : 45 travaux à chaque poussée, 49 min).

  choisir-epreuves.py [--tout]          écrit scripts=[...] dans GITHUB_OUTPUT, les plus longues d'abord
  choisir-epreuves.py --completes SHA   0 si toutes ont réussi sur ce commit, 1 sinon, 2 non abouti (exigé avant la prod)

Une épreuve se rejoue quand un fichier de l'un des dossiers qu'elle nomme a changé depuis la dernière CI verte de la branche :
elle prouve que la spec voit le défaut, ce qui ne change qu'avec la spec ou le code saboté. La spec elle-même tourne à chaque
poussée (tests-amont). Au moindre doute (pas de CI verte, comparaison tronquée, fichier commun), tout est joué.
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

RACINE = (Path(__file__).resolve().parent / "../..").resolve()
EPREUVES = RACINE / "scripts/ci"
CI = "veridian-crm-ci.yaml"
LONGUES = ["mutations-emprunt-borne", "patch-survival", "mutations-gmail-hub", "mutations-suspension", "mutations-connexion"]
COMMUNS = re.compile(r"^(yarn\.lock|nx\.json|\.nvmrc|\.yarnrc\.yml|tsconfig[^/]*|\.github/scripts/choisir-epreuves\.py|\.github/workflows/veridian-crm-ci\.yaml)$"
                     r"|(^|/)(package\.json|jest\.config\.[a-z]+|\.swcrc)$|^packages/twenty-(shared|emails|client-sdk)/")
CHEMIN = re.compile(r"[\w@.-]+(?:/[\w@.-]+)+/?")
TROP_LARGE = re.compile(r"^(\.\.?|/|src|packages(/[\w-]+)?(/src)?(/(engine|modules))?(/core-modules|/metadata-modules)?|scripts(/ci)?|engine(/core-modules)?|dev/null|usr/bin.*|tmp.*)/?$")


def toutes():
    noms = sorted(p.stem for p in EPREUVES.glob("mutations-*.sh")) + ["patch-survival"]
    return sorted(noms, key=lambda n: (LONGUES.index(n) if n in LONGUES else len(LONGUES), n))


def dossiers(nom):
    """Dossiers nommés par l'épreuve : celui de chaque fichier cité, et chaque dossier cité tel quel."""
    trouves = set()
    texte = (EPREUVES / f"{nom}.sh").read_text()
    for _ in range(3):
        for var, valeur in re.findall(r"""^\s*(\w+)=["']?([\w@.$/{}-]+)["']?\s*$""", texte, re.M):
            if "/" in valeur and f"${var}" not in valeur:
                texte = re.sub(rf"\$(?:{var}\b|\{{{var}\}})", valeur, texte)
    for jeton in CHEMIN.findall(texte):
        jeton = re.sub(r"^(\.\.?/)+", "", jeton).rstrip("/")
        if re.match(r"\d+/\d+|TMP|-/|A-Z", jeton):
            continue
        d = jeton.rsplit("/", 1)[0] if re.search(r"\.\w+$", jeton) else jeton
        d = re.sub(r"/__tests__$", "", d)
        if not TROP_LARGE.match(d):
            trouves.add(d)
    return trouves


def choisir(changes):
    """`changes` : chemins changés, ou None si on ne sait pas."""
    if changes is None or any(COMMUNS.search(f) for f in changes):
        return toutes()
    garde = []
    for nom in toutes():
        ds = dossiers(nom)
        touche = any(f == f"scripts/ci/{nom}.sh" or f"/{d}/" in f"/{f}" for f in changes for d in ds or [""])
        types = nom == "mutations-types-serveur" and any(f.startswith("packages/twenty-server/") for f in changes)
        if nom == "patch-survival" or not ds or touche or types:
            garde.append(nom)
    return garde


def gh(chemin):
    r = subprocess.run(["gh", "api", chemin], capture_output=True, text=True, timeout=60)
    if r.returncode:
        raise RuntimeError(r.stderr.strip()[:200])
    return json.loads(r.stdout)


def changes_depuis_le_vert(depot, branche, sha):
    runs = gh(f"repos/{depot}/actions/workflows/{CI}/runs?branch={branche}&status=success&per_page=10")["workflow_runs"]
    base = next((r["head_sha"] for r in runs if r["event"] in ("push", "workflow_dispatch")), None)
    if not base:
        return None, "aucune CI verte"
    c = gh(f"repos/{depot}/compare/{base}...{sha}")
    if c["status"] not in ("ahead", "identical") or len(c.get("files", [])) >= 300:
        return None, f"comparaison avec {base[:7]} : {c['status']}, {len(c.get('files', []))} fichiers"
    return [f["filename"] for f in c["files"]] + [f["previous_filename"] for f in c["files"] if f.get("previous_filename")], f"depuis {base[:7]}"


def manquantes(jobs, attendues=None):
    faites = {m[1] for j in jobs if j["conclusion"] == "success" and (m := re.fullmatch(r"patch-survival \((.+)\)", j["name"]))}
    return [n for n in attendues or toutes() if n not in faites]


def completes(depot, sha):
    """La liste vient du commit livré, pas de l'arbre local : le job de prod ne fait pas de checkout."""
    fichiers = [f["name"] for f in gh(f"repos/{depot}/contents/scripts/ci?ref={sha}")]
    attendues = ["patch-survival"] + sorted(n[:-3] for n in fichiers if re.fullmatch(r"mutations-.+\.sh", n))
    if len(attendues) < 2:
        raise RuntimeError("aucune épreuve lue sur ce commit")
    jobs = []
    for r in gh(f"repos/{depot}/actions/workflows/{CI}/runs?head_sha={sha}&per_page=20")["workflow_runs"]:
        page = 1
        while True:
            lot = gh(f"repos/{depot}/actions/runs/{r['id']}/jobs?per_page=100&page={page}")["jobs"]
            jobs += lot
            if len(lot) < 100:
                break
            page += 1
    return attendues, manquantes(jobs, attendues)


def main():
    depot = os.environ["GITHUB_REPOSITORY"]
    if "--completes" in sys.argv:
        sha = sys.argv[sys.argv.index("--completes") + 1]
        try:
            attendues, reste = completes(depot, sha)
        except Exception as e:
            print(f"NON ABOUTI : {e}")
            return 2
        if reste:
            print(f"::error::{len(reste)} épreuve(s) pas jouées sur {sha[:7]} : {' '.join(reste)}. Les jouer toutes : gh workflow run {CI} --ref staging")
            return 1
        print(f"{len(attendues)} épreuves vertes sur {sha[:7]}")
        return 0
    changes, raison = None, "épreuve complète demandée"
    if "--tout" not in sys.argv:
        try:
            changes, raison = changes_depuis_le_vert(depot, os.environ["BRANCHE"], os.environ["SHA"])
        except Exception as e:
            raison = f"comparaison impossible ({e})"
    scripts = choisir(changes)
    print(f"{len(scripts)} épreuve(s) sur {len(toutes())}, {raison} : {' '.join(scripts)}")
    with open(os.environ.get("GITHUB_OUTPUT", "/dev/stdout"), "a") as f:
        f.write(f"scripts={json.dumps(scripts)}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
