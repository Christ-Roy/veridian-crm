#!/usr/bin/env python3
"""Un espace retiré en différé se coupe, se masque et revient ; un retrait immédiat efface (CONTRAT-HUB §5.8.7, 02/01/2027).

  preuve-retrait-differe.py [--env staging|prod]

Sur un espace d'essai, par les routes signées du Hub : corps inattendu refusé sans rien toucher ; différé (date à 30 jours,
`by-email` muet, même date au rejeu) ; restauration dans l'état d'avant ; différé puis immédiat : plus rien, et la restauration répond 404.
En prod : hub compte-service run --variable OPERATEUR_BASTION --audience crm -- python3 <ce script> --env prod
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import json
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

DIFFERE = {"cause": "compte_epreuve", "effacement": "differe", "hub_user_id": None}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    env = p.parse_args().env
    c, tenant, personne = ta.Client(env), str(uuid.uuid4()), str(uuid.uuid4())
    chemin = f"/api/tenants/{tenant}"
    ok = True

    def constat(nom, vrai, lu=""):
        nonlocal ok
        ok &= bool(vrai)
        print(f"{'OK    ' if vrai else 'ECHEC '}{nom} {lu}", flush=True)

    def signe(route, corps, methode):
        code, texte, _ = c.signe(route, corps, methode)
        try:
            return code, json.loads(texte)
        except ValueError:
            return code, {}

    def espaces():
        code, d = signe(f"/api/users/by-email?hub_user_id={personne}", None, "GET")
        if code != 200:
            raise ta.Echec(f"by-email {code}", 2)
        return [e["status"] for e in d.get("workspaces") or []]

    code, d = signe("/api/tenants/provision", {
        "tenant_id": tenant, "owner_email": f"e2e-retrait-{datetime.now():%H%M%S}@test.veridian.site", "workspace_name": "e2e retrait",
        "plan": "free", "acces": "offert", "metadata": {"hub_user_id": personne}}, "POST")
    if code != 200:
        raise ta.Echec(f"provision {code} {str(d)[:160]}", 2)
    try:
        constat("témoin : l'espace est visible et actif", espaces() == ["active"], espaces())
        code, _ = signe(chemin, {"effacement": "plus tard"}, "DELETE")
        constat("corps inattendu refusé, espace intact", code == 400 and espaces() == ["active"], code)
        code, premier = signe(chemin, DIFFERE, "DELETE")
        date = premier.get("purge_eligible_at") or ""
        jours = (datetime.fromisoformat(date.replace("Z", "+00:00")) - datetime.now(timezone.utc)).days if date else None
        constat("différé : accepté, date à 30 jours", code == 200 and jours in (29, 30), f"{code} {date}")
        constat("différé : espace masqué", espaces() == [], espaces())
        constat("différé rejoué : même date", signe(chemin, DIFFERE, "DELETE") == (200, premier))
        code, d = signe(chemin + "/restore", {}, "POST")
        constat("restauré dans son état d'avant", code == 200 and d.get("status") == "active", f"{code} {d.get('status')}")
        time.sleep(2)
        constat("restauré : visible et actif", espaces() == ["active"], espaces())
        constat("restaurer deux fois : 404", signe(chemin + "/restore", {}, "POST")[0] == 404)
        signe(chemin, DIFFERE, "DELETE")
        code, d = signe(chemin, {"cause": "compte_efface", "effacement": "immediat", "hub_user_id": personne}, "DELETE")
        constat("différé puis immédiat : effacé, sans date", code == 200 and "purge_eligible_at" not in d, code)
        constat("effacé : la restauration répond 404", signe(chemin + "/restore", {}, "POST")[0] == 404)
        constat("effacé : un second retrait répond 404", signe(chemin, None, "DELETE")[0] == 404)
    finally:
        signe(chemin, None, "DELETE")
        signe("/api/hub/users/sync", {"hub_user_id": personne, "deleted": True}, "POST")
    print("PREUVE CONFORME" if ok else "PREUVE ROUGE")
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ta.Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} {e}")
        sys.exit(e.code)
