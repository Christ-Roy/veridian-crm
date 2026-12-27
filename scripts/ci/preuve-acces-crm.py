#!/usr/bin/env python3
"""Preuve du verrou du CRM (VER-300) sur la préprod, par la route signée du Hub.

  preuve-acces-crm.py --drapeau leve|baisse

Drapeau VERIDIAN_CRM_ACCES_EXIGE levé : un compte neuf sans motif est refusé (403 crm_access_required) et n'existe pas au CRM ;
avec « achat », son espace naît. Un compte historique, espace déjà créé, garde le sien : provisioning rejoué sans motif et lien
de connexion acceptés. Un motif inconnu est refusé (400) dans les deux états. Drapeau baissé : sans motif, l'espace naît.
Tout est retiré à la fin. Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import json
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402


class Preuve:
    def __init__(self):
        self.c, self.crees, self.echecs = ta.Client("staging"), [], []

    def compte(self, nom):
        email = f"e2e-acces-{nom}-{int(time.time())}@test.veridian.site"
        return {"tenant_id": str(uuid.uuid4()), "owner_email": email,
                "workspace_name": f"e2e acces {nom}", "plan": "free", "metadata": {"hub_user_id": str(uuid.uuid4())}, "email_proven": True}

    def provisionner(self, compte, acces=None):
        code, texte, _ = self.c.signe("/api/tenants/provision", {**compte, **({"acces": acces} if acces else {})})
        if code == 200:
            self.crees.append(compte)
        elif code >= 500 or code in (401, 429):
            raise ta.Echec(f"provision {code} : {texte[:160]}", 2)
        return code, json.loads(texte) if texte.startswith("{") else {}

    def connu(self, compte):
        return any((u.get("email") or "").lower() == compte["owner_email"] for u in self.c.utilisateurs())

    def controle(self, nom, ok, detail=""):
        print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
        if not ok:
            self.echecs.append(nom)

    def jouer(self, leve):
        historique, neuf, client = self.compte("historique"), self.compte("neuf"), self.compte("achat")
        code, d = self.provisionner(historique, "historique")
        self.controle("compte historique : espace en place", code == 200 and d.get("created") is True, f"{code} {d.get('error', '')}")
        ws = d.get("workspace_id")
        code, d = self.provisionner(neuf, "gratuit")
        self.controle("motif inconnu refusé", code == 400 and d.get("error") == "invalid_acces", f"{code} {d.get('error', '')}")
        code, d = self.provisionner(neuf)
        if leve:
            self.controle("compte neuf sans droit : refusé", code == 403 and d.get("error") == "crm_access_required", f"{code} {d.get('error', '')}")
            self.controle("compte neuf sans droit : absent du CRM", not self.connu(neuf))
        else:
            self.controle("compte neuf, drapeau baissé : espace créé", code == 200 and d.get("created") is True, f"{code} {d.get('error', '')}")
        code, d = self.provisionner(client, "achat")
        self.controle("compte neuf avec achat : espace créé", code == 200 and d.get("created") is True, f"{code} {d.get('error', '')}")
        self.controle("compte neuf avec achat : présent au CRM", self.connu(client))
        code, d = self.provisionner(historique)
        self.controle("compte historique sans motif : son espace s'ouvre", code == 200 and d.get("created") is False and d.get("workspace_id") == ws
                      and bool(d.get("magic_link")), f"{code} créé {d.get('created')}")

    def ranger(self):
        for compte in {x["tenant_id"]: x for x in self.crees}.values():
            code, _, _ = self.c.signe(f"/api/tenants/{compte['tenant_id']}", None, "DELETE")
            code_u, _, _ = self.c.signe("/api/hub/users/sync", {"hub_user_id": compte["metadata"]["hub_user_id"], "deleted": True})
            print(f"retrait {compte['workspace_name']} : {code}, compte {code_u}", flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--drapeau", required=True, choices=("leve", "baisse"))
    a, preuve = p.parse_args(), Preuve()
    try:
        preuve.jouer(a.drapeau == "leve")
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    finally:
        preuve.ranger()
    print(f"VRAI : verrou du CRM conforme, drapeau {a.drapeau}" if not preuve.echecs else f"FAUX : {', '.join(preuve.echecs)}")
    return 1 if preuve.echecs else 0


if __name__ == "__main__":
    sys.exit(main())
