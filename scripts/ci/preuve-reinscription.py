#!/usr/bin/env python3
"""Une personne supprime son compte Veridian puis se réinscrit avec la même adresse : identité du Hub neuve (préproduction).

  preuve-reinscription.py

Règle (parente, 01/01/2027) : elle repart avec un espace neuf et ne retrouve jamais l'ancien. Trois cas, chacun sur des espaces
créés puis supprimés ici : espace supprimé et départ annoncé ; espace supprimé seul ; personne encore membre de l'espace d'un autre.
Témoin : sans aucune suppression, une identité neuve à la même adresse doit rester refusée (sinon une adresse ouvrirait le compte d'autrui).
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import json
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "cli"))
import twenty_admin as ta  # noqa: E402

c, rates, espaces = ta.Client("staging"), 0, []


def controle(nom, ok, detail=""):
    global rates
    rates += not ok
    print(f"{'OK   ' if ok else 'ECHEC'} {nom} : {detail}"[:200], flush=True)


def creer(identite, email):
    tenant = str(uuid.uuid4())
    code, texte, _ = c.signe("/api/tenants/provision", {
        "tenant_id": tenant, "owner_email": email, "workspace_name": "e2e reinscription", "plan": "free", "acces": "offert",
        "email_proven": True, "metadata": {"hub_user_id": identite}})
    try:
        corps = json.loads(texte)
    except ValueError:
        raise ta.Echec(f"provision illisible : HTTP {code}", 2) from None
    if code in (200, 201):
        espaces.append(tenant)
    return tenant, code, corps


def supprimer(tenant):
    code, texte, _ = c.signe(f"/api/tenants/{tenant}", None, "DELETE")
    if code != 200:
        raise ta.Echec(f"suppression d'espace : HTTP {code} {texte[:120]}", 2)
    espaces.remove(tenant)


def partir(identite):
    code, texte, _ = c.signe("/api/hub/users/sync", {"hub_user_id": identite, "deleted": True})
    if code not in (200, 404):
        raise ta.Echec(f"départ : HTTP {code} {texte[:120]}", 2)
    return code


def espace_de(corps):
    return corps.get("workspace_id") or corps.get("workspaceId") or corps.get("external_tenant_id")


def cas(nom, annonce, chez_un_tiers=False):
    email = f"e2e-jetable-{int(time.time() * 1000)}@test.veridian.site"
    ancien, neuf = str(uuid.uuid4()), str(uuid.uuid4())
    t1, code, corps = creer(ancien, email)
    if code not in (200, 201):
        raise ta.Echec(f"premier espace refusé : HTTP {code} {str(corps)[:140]}", 2)
    premier = espace_de(corps)
    if chez_un_tiers:
        tiers, code, _ = creer(str(uuid.uuid4()), f"tiers-{email}")
        code, texte, _ = c.signe(f"/api/tenants/{tiers}/sync-member", {"hub_user_id": ancien, "email": email, "email_proven": True})
        if code not in (200, 201):
            raise ta.Echec(f"rattachement au tiers : HTTP {code} {texte[:120]}", 2)
    supprimer(t1)
    depart = f", départ HTTP {partir(ancien)}" if annonce else ""
    _, code, corps = creer(neuf, email)
    controle(f"{nom} : espace neuf à la réinscription", code in (200, 201) and espace_de(corps) != premier,
             f"HTTP {code} {corps.get('error', '')}{depart}")


def main():
    try:
        email = f"e2e-jetable-{int(time.time() * 1000)}@test.veridian.site"
        creer(str(uuid.uuid4()), email)
        _, code, corps = creer(str(uuid.uuid4()), email)
        controle("témoin : compte vivant, une autre identité à la même adresse est refusée", code == 409, f"HTTP {code} {corps.get('error', '')}")
        cas("espace supprimé et départ annoncé", annonce=True)
        cas("espace supprimé seul", annonce=False)
        cas("encore membre chez un tiers, départ annoncé", annonce=True, chez_un_tiers=True)
    except ta.Echec as e:
        print(f"NON ABOUTI : {e}")
        return 2
    finally:
        for t in list(espaces):
            try:
                supprimer(t)
            except ta.Echec as e:
                print(f"espace d'épreuve {t} non supprimé : {e}")
    print(f"FAUX : {rates} cas en échec" if rates else "VRAI : la réinscription repart toujours à neuf")
    return 1 if rates else 0


if __name__ == "__main__":
    sys.exit(main())
