#!/usr/bin/env python3
"""Épreuves du décideur de promotion. Lancé par le job `promotion` avant de décider : un décideur faux ne promeut rien."""
import importlib.util
import pathlib
import sys

spec = importlib.util.spec_from_file_location("p", pathlib.Path(__file__).with_name("promotion-dependances.py"))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


def c(sha, auteur, fichiers, sujet="sujet"):
    return {"sha": sha * 8, "auteur": auteur, "sujet": sujet, "fichiers": fichiers}


DEP = c("d", p.DEPENDABOT, ["yarn.lock", "package.json"], "chore(deps): bump x")
CAS = [
    ("fusion, Dependabot seul", p.FUSION, [DEP], True),
    ("fusion, déploiement et doc avant", p.FUSION, [c("a", "brunon5", ["deploy/crm-prod.nomad.hcl"]), c("b", "brunon5", ["docs/x.md", "README.md"]), DEP], True),
    ("fusion, outillage scripts/ et .github/ avant", p.FUSION, [c("a", "brunon5", ["scripts/ci/x.sh", ".github/workflows/y.yml"]), DEP], True),
    ("fusion, apps du dépôt (hors image) avant", p.FUSION, [c("a", "brunon5", ["packages/twenty-apps/public/exa/yarn.lock"]), DEP], True),
    ("fusion, code produit avant", p.FUSION, [c("a", "brunon5", ["packages/twenty-server/src/x.ts"]), DEP], False),
    ("fusion, commit mêlé produit et doc", p.FUSION, [c("a", "brunon5", ["docs/x.md", "packages/twenty-front/src/y.tsx"]), DEP], False),
    ("fusion, commit sans fichier", p.FUSION, [c("a", "brunon5", []), DEP], False),
    ("fusion, tête pas Dependabot", p.FUSION, [DEP, c("e", "brunon5", ["deploy/x.hcl"])], False),
    ("lancée par un humain", "brunon5", [DEP], False),
    ("rien à promouvoir", p.FUSION, [], False),
]

echecs = 0
for nom, acteur, commits, attendu in CAS:
    ok, raison = p.decider(acteur, commits)
    marque = "OK " if ok == attendu else "FAUX"
    echecs += ok != attendu
    print(f"{marque} {nom} : {ok} ({raison})")
print(f"{len(CAS) - echecs}/{len(CAS)} épreuves")
sys.exit(1 if echecs else 0)
