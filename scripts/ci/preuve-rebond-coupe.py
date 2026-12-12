#!/usr/bin/env python3
"""Preuve de la coupure du rebond (VER-275, CONTRAT-HUB §6bis.8.3, VERIDIAN_REBOND_COUPE). Aucune session ouverte.

  preuve-rebond-coupe.py [--env staging|prod] [--attendu coupe|ouvert]

Trois appels signés v2 à `POST /api/sso/issue-magic-link`, pour un hub_user_id inventé (aucun compte réel touché) :
- entrée ordinaire : coupé → 410 rebond_coupe ; ouvert → 400 user_not_in_app (passe la porte, aucun espace) ;
- emprunt expiré : 400 emprunt_expire dans les deux états ;
- emprunt valide : passe la porte même coupée → 400 user_not_in_app (jamais 410).
`--attendu ouvert` décrit l'état d'avant : c'est le contrôle vu échouer, à jouer sur une version sans la coupure.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

ROUTE = "/api/sso/issue-magic-link"


def iso(delta):
    return (datetime.now(timezone.utc) + delta).isoformat().replace("+00:00", "Z")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="prod", choices=("staging", "prod"))
    p.add_argument("--attendu", default="coupe", choices=("coupe", "ouvert"))
    a = p.parse_args()
    # Adresse non prouvée : aucun rattachement par adresse, seul le hub_user_id inventé est cherché.
    base = {"email": "exemple@veridian.site", "email_proven": False}
    emprunt = {"id": f"preuve-{uuid.uuid4().hex[:8]}", "par": "cle:preuve-coupure"}
    try:
        c = ta.Client(a.env)
        ordinaire = c.signe(ROUTE, {**base, "hub_user_id": str(uuid.uuid4())}, "POST")
        expire = c.signe(ROUTE, {**base, "hub_user_id": str(uuid.uuid4()), "emprunt": {**emprunt, "expire_le": iso(timedelta(minutes=-5))}}, "POST")
        valide = c.signe(ROUTE, {**base, "hub_user_id": str(uuid.uuid4()), "emprunt": {**emprunt, "expire_le": iso(timedelta(minutes=30))}}, "POST")
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    for nom, (code, texte, _) in (("ordinaire", ordinaire), ("emprunt expiré", expire), ("emprunt valide", valide)):
        print(f"{nom} : {code} {texte[:90]}")
    if any(r[0] in (401, 429) or r[0] >= 500 for r in (ordinaire, expire, valide)):
        print("NON ABOUTI signature, débit ou serveur : rien n'est jugé")
        return 2
    coupe = ordinaire[0] == 410 and "rebond_coupe" in ordinaire[1]
    ouvert = ordinaire[0] == 400 and "user_not_in_app" in ordinaire[1]
    expire_ok = expire[0] == 400 and "emprunt_expire" in expire[1]
    valide_ok = valide[0] == 400 and "user_not_in_app" in valide[1]
    ok = (coupe if a.attendu == "coupe" else ouvert) and expire_ok and valide_ok
    print(("OK    " if ok else "ECHEC ") + (
        "rebond coupé, emprunt seul admis, expiré refusé" if a.attendu == "coupe" else "rebond encore ouvert (état d'avant)"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
