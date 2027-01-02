#!/usr/bin/env python3
"""Supprimer un champ, un objet ou une vue par une clé d'API en garde une copie complète dans l'espace (02/01/2027).

  preuve-copie-structure.py        préproduction seulement : la copie se relit en base

Sur un espace d'essai : un objet à deux champs et deux fiches, une vue. Le champ part, puis la vue, puis l'objet ; après chaque
geste, la table `_veridianCorbeille` est relue : définitions, valeurs et fiches doivent y être, avec leur contenu.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

os.environ["KUBECONFIG"] = str(Path.home() / ".kube/veridian.yaml")
PSQL = ["kubectl", "-n", "bases", "exec", "-i", "crm-staging-1", "-c", "postgres", "--", "psql", "-d", "twenty", "-At"]


def sql(requete):
    r = subprocess.run(PSQL, input=requete, capture_output=True, text=True, timeout=60)
    if r.returncode or "ERROR" in r.stderr:
        raise ta.Echec(f"base illisible : {r.stderr.strip()[-200:]}", 2)
    return r.stdout.strip()


def main():
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    args = argparse.Namespace(env="staging", motif=f"copie {datetime.now():%H%M}")
    ta.cmd_jetable_creer(args)
    try:
        v, pf = ta.lire_creds(), ta.prefixe("staging", args.workspace)
        c, url, cle = ta.Client("staging"), v[f"{pf}_API_URL"], v[f"{pf}_API_KEY"]

        def meta(q, var=None):
            for _ in range(12):
                try:
                    return ta._gql_cle(c, url, cle, q, var, "/metadata")
                except ta.Echec as e:
                    if "deferred schema action" not in str(e):
                        raise
                    time.sleep(5)
            raise ta.Echec("les apps de l'espace d'essai s'installent encore", 2)

        donnees = lambda q, var=None: ta._gql_cle(c, url, cle, q, var, "/graphql")
        ok = True

        def constat(nom, vrai, lu=""):
            nonlocal ok
            ok &= bool(vrai)
            print(f"{'OK    ' if vrai else 'ECHEC '}{nom} {lu}", flush=True)

        objet = meta("mutation($i:CreateOneObjectInput!){createOneObject(input:$i){id}}", {"i": {"object": {
            "nameSingular": "essaiCopie", "namePlural": "essaiCopies", "labelSingular": "Essai copie", "labelPlural": "Essai copies",
            "icon": "IconBox"}}})["createOneObject"]["id"]
        champ = lambda nom: meta("mutation($i:CreateOneFieldMetadataInput!){createOneField(input:$i){id}}", {"i": {"field": {
            "objectMetadataId": objet, "name": nom, "label": nom, "type": "TEXT"}}})["createOneField"]["id"]
        couleur, taille = champ("couleur"), champ("taille")
        for n in (1, 2):
            donnees("mutation($d:EssaiCopieCreateInput!){createEssaiCopie(data:$d){id}}",
                    {"d": {"name": f"fiche {n}", "couleur": f"rouge {n}", "taille": f"grande {n}"}})
        vue = meta("mutation($i:CreateViewInput!){createView(input:$i){id}}", {"i": {
            "name": "Vue essai", "objectMetadataId": objet, "icon": "IconList"}})["createView"]["id"]

        schema = sql(f"""SELECT w."databaseSchema" FROM core."objectMetadata" o JOIN core.workspace w ON w.id = o."workspaceId"
                         WHERE o.id = '{objet}'""")
        if not schema or sql(f"""SELECT to_regclass('"{schema}"."_essaiCopie"') IS NOT NULL""") != "t":
            raise ta.Echec("table de l'objet d'essai introuvable", 2)

        def corbeille(genre, source):
            if sql(f"""SELECT to_regclass('"{schema}"."_veridianCorbeille"') IS NOT NULL""") != "t":
                return []
            return json.loads(sql(f"""SELECT coalesce(json_agg(donnee ORDER BY id), '[]') FROM "{schema}"."_veridianCorbeille"
                                      WHERE genre = '{genre}' AND source = '{source}'"""))

        meta("mutation($i:DeleteOneFieldInput!){deleteOneField(input:$i){id}}", {"i": {"id": couleur}})
        constat("champ : définition gardée", couleur in [d["id"] for d in corbeille("definition", "fieldMetadata")])
        valeurs = sorted(map(json.dumps, corbeille("valeur", "_essaiCopie")))
        constat("champ : ses 2 valeurs, et elles seules", valeurs == ['{"couleur": "rouge 1"}', '{"couleur": "rouge 2"}'], valeurs)

        meta("mutation($i:String!){destroyView(id:$i)}", {"i": vue})
        constat("vue : définition gardée", vue in [d["id"] for d in corbeille("definition", "view")])

        meta("mutation($i:UpdateOneObjectInput!){updateOneObject(input:$i){id}}", {"i": {"id": objet, "update": {"isActive": False}}})
        meta("mutation($i:DeleteOneObjectInput!){deleteOneObject(input:$i){id}}", {"i": {"id": objet}})
        constat("objet : définition gardée", objet in [d["id"] for d in corbeille("definition", "objectMetadata")])
        constat("objet : son autre champ gardé", taille in [d["id"] for d in corbeille("definition", "fieldMetadata")])
        fiches = sorted(f"{d.get('name')} {d.get('taille')}" for d in corbeille("fiche", "_essaiCopie"))
        constat("objet : ses 2 fiches entières", fiches == ["fiche 1 grande 1", "fiche 2 grande 2"], fiches)
        constat("témoin : la table de l'objet a disparu", sql(f"""SELECT to_regclass('"{schema}"."_essaiCopie"') IS NULL""") == "t")
        print("PREUVE CONFORME" if ok else "PREUVE ROUGE")
        return 0 if ok else 1
    finally:
        ta.cmd_jetable_retirer(argparse.Namespace(env="staging", workspace=args.workspace))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ta.Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} {e}")
        sys.exit(e.code)
