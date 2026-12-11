#!/usr/bin/env python3
"""lock-coherent.py [racine] : chaque dépendance déclarée par un workspace Yarn a son descripteur dans le yarn.lock racine.

Pourquoi (12/12/2026) : la PR Dependabot #78 a monté lodash.omit à 4.18.0 dans packages/twenty-server/package.json sans
toucher au yarn.lock racine. La CI est passée verte et l'image a résolu la version à la volée : le lockfile ne disait
plus ce qui était servi, et `yarn install --immutable` refusait ensuite de tourner. Contrôle statique, une seconde, sans
réseau : `nom@npm:plage` (ou `nom@plage` pour un protocole explicite) doit figurer parmi les clés du lockfile.

Codes : 0 cohérent · 1 écart (liste sur la sortie) · 2 non abouti (lockfile ou manifeste illisible).
"""
import glob
import json
import os
import re
import sys

racine = sys.argv[1] if len(sys.argv) > 1 else "."
SECTIONS = ("dependencies", "devDependencies", "optionalDependencies")
PROTOCOLES_IGNORES = ("workspace:", "portal:", "link:", "file:", "patch:", "exec:", "git", "github:", "http")


def lire_json(chemin):
    with open(chemin, encoding="utf-8") as f:
        return json.load(f)


try:
    racine_pkg = lire_json(os.path.join(racine, "package.json"))
    with open(os.path.join(racine, "yarn.lock"), encoding="utf-8") as f:
        lock = f.read()
except (OSError, ValueError) as e:
    print(f"NON ABOUTI : {e}")
    sys.exit(2)

descripteurs = set()
for ligne in lock.splitlines():
    if ligne and not ligne.startswith((" ", "#")) and ligne.endswith(":"):
        for d in ligne[:-1].split(", "):
            descripteurs.add(d.strip('"'))
if len(descripteurs) < 100:
    print(f"NON ABOUTI : seulement {len(descripteurs)} descripteurs lus dans yarn.lock")
    sys.exit(2)

motifs = racine_pkg.get("workspaces", [])
if isinstance(motifs, dict):
    motifs = motifs.get("packages", [])
manifestes = [os.path.join(racine, "package.json")]
for m in motifs:
    manifestes += sorted(glob.glob(os.path.join(racine, m, "package.json")))

ecarts, vus = [], 0
for chemin in manifestes:
    try:
        pkg = lire_json(chemin)
    except (OSError, ValueError) as e:
        print(f"NON ABOUTI : {chemin} : {e}")
        sys.exit(2)
    for section in SECTIONS:
        for nom, plage in (pkg.get(section) or {}).items():
            if not isinstance(plage, str) or plage.startswith(PROTOCOLES_IGNORES) or "/" in plage and ":" not in plage:
                continue
            vus += 1
            attendu = f"{nom}@{plage}" if re.match(r"^[a-z]+:", plage) else f"{nom}@npm:{plage}"
            if attendu not in descripteurs:
                ecarts.append(f"{os.path.relpath(chemin, racine)} : {section}.{nom} = {plage} (absent du yarn.lock : {attendu})")

if not vus:
    print("NON ABOUTI : aucune dépendance lue dans les manifestes")
    sys.exit(2)
if ecarts:
    print(f"LOCK_INCOHERENT : {len(ecarts)} écart(s) sur {vus} dépendances")
    print("\n".join(ecarts))
    print("Corriger : yarn install --mode=update-lockfile (sur un nœud, pas le bastion), puis commiter yarn.lock.")
    sys.exit(1)
print(f"LOCK_COHERENT : {vus} dépendances de {len(manifestes)} manifestes présentes dans le yarn.lock")
