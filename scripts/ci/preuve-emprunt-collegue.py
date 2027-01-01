#!/usr/bin/env python3
"""Personne ne prend la place d'un collègue dans un espace, même un Admin dont le rôle en porte le droit (parente, 01/01/2027).

  preuve-emprunt-collegue.py <espace jetable de préproduction>

Un second membre est rattaché, puis l'Admin demande son identité par l'API, sans passer par l'écran.
Témoins : le rôle de l'Admin porte bien IMPERSONATE (le refus ne vient donc pas d'un droit absent) et la même session lit ses fiches.
Le second membre est retiré à la fin. Aucun jeton n'est affiché. Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "cli"))
import twenty_admin as ta  # noqa: E402

DROITS = "{currentUser{currentUserWorkspace{permissionFlags}}}"
MEMBRES = "{workspaceMembers(first:20){edges{node{userId userEmail}}}}"
EMPRUNT = "mutation($u:UUID!,$w:UUID!){impersonate(userId:$u,workspaceId:$w){workspace{id}}}"


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    espace = sys.argv[1]
    creds, prefixe = ta.lire_creds(), ta.prefixe("staging", espace)
    tenant, admin = creds.get(f"{prefixe}_JETABLE_TENANT_ID"), creds.get(f"{prefixe}_EMAIL")
    if not tenant:
        print(f"NON ABOUTI : {espace} n'est pas un espace jetable")
        return 2
    c, rates = ta.Client("staging"), 0
    collegue, identite = f"e2e-jetable-collegue-{int(time.time())}@test.veridian.site", str(uuid.uuid4())

    def controle(nom, ok, detail=""):
        nonlocal rates
        rates += not ok
        print(f"{'OK   ' if ok else 'ECHEC'} {nom} : {detail}"[:220], flush=True)

    try:
        code, texte, _ = c.signe(f"/api/tenants/{tenant}/sync-member",
                                 {"hub_user_id": identite, "email": collegue, "email_proven": True})
        if code not in (200, 201):
            raise ta.Echec(f"rattachement du collègue : HTTP {code} {texte[:120]}", 2)
        origine, jeton, ws = c.session(admin, espace)
        droits = c.gql(origine, DROITS, jeton=jeton)["currentUser"]["currentUserWorkspace"]["permissionFlags"]
        if "IMPERSONATE" not in droits:
            raise ta.Echec("le rôle de l'Admin ne porte pas IMPERSONATE : un refus ne prouverait rien", 2)
        membres = [e["node"] for e in c.gql(origine, MEMBRES, jeton=jeton, chemin="/graphql")["workspaceMembers"]["edges"]]
        cible = next((m["userId"] for m in membres if m["userEmail"] == collegue), None)
        if not cible:
            raise ta.Echec("collègue introuvable parmi les membres", 2)
        controle("témoin : l'Admin porte le droit et voit son collègue", True, f"{len(membres)} membres")
        nom = "l'Admin est refusé quand il demande l'identité du collègue"
        try:
            c.gql(origine, EMPRUNT, {"u": cible, "w": ws["id"]}, jeton)
            controle(nom, False, "identité accordée")
        except ta.Echec as e:
            controle(nom, "mpersonat" in str(e), e)
        lu = c.gql(origine, "{people(first:1){totalCount}}", jeton=jeton, chemin="/graphql")
        controle("témoin : la même session lit toujours ses fiches", lu["people"]["totalCount"] >= 0, lu)
    except ta.Echec as e:
        print(f"NON ABOUTI : {e}")
        return 2
    finally:
        retrait, _, _ = c.signe(f"/api/tenants/{tenant}/remove-member", {"hub_user_id": identite, "email": collegue})
        depart, _, _ = c.signe("/api/hub/users/sync", {"hub_user_id": identite, "deleted": True})
        print(f"collègue d'épreuve retiré : HTTP {retrait}, {depart}")
    print("FAUX : un collègue peut être emprunté" if rates else "VRAI : personne n'emprunte un collègue")
    return 1 if rates else 0


if __name__ == "__main__":
    sys.exit(main())
