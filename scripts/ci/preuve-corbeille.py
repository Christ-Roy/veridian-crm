#!/usr/bin/env python3
"""Une fiche détruite par un programme reste 30 jours en corbeille, une personne efface pour de bon (02/01/2027).

  preuve-corbeille.py [--env staging|prod]

Sur un espace d'essai, relu par l'API après chaque geste : détruire par une clé d'API (GraphQL une fiche, GraphQL en masse,
REST) laisse la fiche en corbeille, et la restaurer la rend ; détruire par la session d'un membre l'efface. Témoin : une fiche
jamais touchée est lue vivante. L'espace est retiré à la fin.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

LIRE = "query($f:PersonFilterInput){people(filter:$f){edges{node{id deletedAt}}}}"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    env = p.parse_args().env
    args = argparse.Namespace(env=env, motif=f"corbeille {datetime.now():%H%M}")
    ta.cmd_jetable_creer(args)
    try:
        v, pf = ta.lire_creds(), ta.prefixe(env, args.workspace)
        c, url, cle = ta.Client(env), v[f"{pf}_API_URL"], v[f"{pf}_API_KEY"]
        _, session, _ = c.session(v[f"{pf}_EMAIL"], args.workspace)
        gql = lambda jeton, q, var=None: ta._gql_cle(c, url, jeton, q, var, "/graphql")
        creer = lambda: gql(cle, 'mutation{createPerson(data:{jobTitle:"essai"}){id}}')["createPerson"]["id"]

        def etat(fiche):
            vivante = gql(cle, LIRE, {"f": {"id": {"eq": fiche}}})["people"]["edges"]
            jetee = gql(cle, LIRE, {"f": {"id": {"eq": fiche}, "deletedAt": {"is": "NOT_NULL"}}})["people"]["edges"]
            return "vivante" if vivante else "en corbeille" if jetee else "effacée"

        def rest(fiche):
            req = urllib.request.Request(f"{url}/rest/people/{fiche}", method="DELETE", headers={"Authorization": f"Bearer {cle}"})
            try:
                urllib.request.urlopen(req, timeout=60).read()
            except urllib.error.HTTPError as e:
                raise ta.Echec(f"REST {e.code}")

        une = "mutation($i:UUID!){destroyPerson(id:$i){id}}"
        masse = "mutation($f:PersonFilterInput){destroyPeople(filter:$f){id}}"
        temoin, a, b, d, e = (creer() for _ in range(5))
        if etat(temoin) != "vivante":
            raise ta.Echec("le témoin n'est pas lu vivant", 2)
        gql(cle, une, {"i": a})
        gql(cle, masse, {"f": {"id": {"in": [b]}}})
        rest(d)
        gql(session, une, {"i": e})
        constats = [("clé, une fiche", etat(a), "en corbeille"), ("clé, en masse", etat(b), "en corbeille"),
                    ("clé, REST", etat(d), "en corbeille"), ("personne, une fiche", etat(e), "effacée"), ("témoin", etat(temoin), "vivante")]
        if constats[0][1] == "en corbeille":
            gql(cle, "mutation($i:UUID!){restorePerson(id:$i){id}}", {"i": a})
        constats.append(("clé, fiche restaurée", etat(a), "vivante"))
        ok = True
        for nom, lu, attendu in constats:
            ok &= lu == attendu
            print(f"{'OK    ' if lu == attendu else 'ECHEC '}{nom} : {lu} (attendu : {attendu})")
        print("PREUVE CONFORME" if ok else "PREUVE ROUGE")
        return 0 if ok else 1
    finally:
        ta.cmd_jetable_retirer(argparse.Namespace(env=env, workspace=args.workspace))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ta.Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} {e}")
        sys.exit(e.code)
