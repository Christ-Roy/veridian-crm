#!/usr/bin/env python3
"""Rotation de la clé HMAC Hub <-> CRM : une clé du coffre est-elle acceptée ou refusée par le CRM ? Lecture seule.

  preuve-rotation-hmac.py --cle CRM_HUB_API_SECRET_PROD_NEXT --attendu accepte [--env prod]
  preuve-rotation-hmac.py --cle CRM_HUB_API_SECRET_PROD --attendu refuse

Signe v2 un `GET /api/hub/users` avec la clé nommée (lue dans le coffre, jamais affichée) et compare le statut :
accepte = 200, refuse = 401. Sert à chaque étape : NEXT accepté une fois posé, l'ancienne refusée une fois retirée.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--cle", required=True)
    p.add_argument("--attendu", required=True, choices=("accepte", "refuse"))
    p.add_argument("--env", default="prod", choices=("staging", "prod"))
    a = p.parse_args()
    os.environ.pop("VERIDIAN_JETON", None)
    valeur = os.environ.get(a.cle) or ta.lire_creds().get(a.cle)
    if not valeur or len(valeur) < 32:
        print(f"NON ABOUTI {a.cle} absente du coffre")
        return 2
    try:
        c = ta.Client(a.env)
        c._secret = valeur
        code, texte, _ = c.signe("/api/hub/users", None, "GET")
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    print(f"{a.cle} : {code} {texte[:60] if code != 200 else ''}")
    if code == 0 or code >= 500:
        print("NON ABOUTI serveur injoignable ou en erreur")
        return 2
    ok = code == 200 if a.attendu == "accepte" else code == 401
    print(("OK    " if ok else "ECHEC ") + f"{a.cle} {'acceptée' if a.attendu == 'accepte' else 'refusée'} par le CRM")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
