#!/usr/bin/env python3
"""Preuve VER-283 en prod : le jeton de compte de service du Hub ouvre les routes d'administration du CRM, et rien d'autre.

  hub compte-service run --variable OPERATEUR_BASTION --audience crm -- python3 scripts/ci/preuve-compte-service.py --attendu accepte
  hub compte-service run --variable OPERATEUR_BASTION --audience notifuse -- python3 scripts/ci/preuve-compte-service.py --attendu refuse

Le jeton arrive dans VERIDIAN_JETON (jamais affiché, jamais écrit). `accepte` : GET /api/hub/users en 200, issue-magic-link
refusé en 403 service_token_not_allowed, jeton altéré refusé en 401. `refuse` : un jeton d'une autre audience est refusé en 401.
Vu échouer : `accepte` sur une version sans la porte (HMAC seul, 401). Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("CRM_URL", "https://crm.app.veridian.site")


def appel(methode, chemin, jeton, corps=None):
    donnees = json.dumps(corps).encode() if corps is not None else None
    req = urllib.request.Request(BASE + chemin, data=donnees, method=methode,
                                 headers={"Authorization": f"Bearer {jeton}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, r.read(300).decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read(300).decode(errors="replace")
    except OSError as e:
        return 0, str(e)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--attendu", required=True, choices=("accepte", "refuse"))
    a = p.parse_args()
    jeton = os.environ.get("VERIDIAN_JETON", "")
    if jeton.count(".") != 2:
        print("NON ABOUTI VERIDIAN_JETON absent : lancer sous `hub compte-service run`")
        return 2
    admin = appel("GET", "/api/hub/users", jeton)
    print(f"GET /api/hub/users : {admin[0]} {admin[1][:80]}")
    if admin[0] == 0 or admin[0] >= 500:
        print("NON ABOUTI serveur injoignable ou en erreur")
        return 2
    if a.attendu == "refuse":
        ok = admin[0] == 401
        print(("OK    " if ok else "ECHEC ") + "jeton d'une autre audience refusé")
        return 0 if ok else 1
    tete, charge, signature = jeton.split(".")
    altere = f"{tete}.{charge}.{signature[:-4]}{'AAAA' if not signature.endswith('AAAA') else 'BBBB'}"
    falsifie = appel("GET", "/api/hub/users", altere)
    lien = appel("POST", "/api/sso/issue-magic-link", jeton, {"hub_user_id": "11111111-2222-4333-8444-555555555555", "email": "exemple@veridian.site"})
    print(f"jeton altéré : {falsifie[0]} {falsifie[1][:80]}")
    print(f"issue-magic-link : {lien[0]} {lien[1][:80]}")
    ok = admin[0] == 200 and falsifie[0] == 401 and lien[0] == 403 and "service_token_not_allowed" in lien[1]
    print(("OK    " if ok else "ECHEC ") + "routes d'admin ouvertes au jeton, issue-magic-link fermé, jeton altéré refusé")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
