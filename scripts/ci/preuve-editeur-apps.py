#!/usr/bin/env python3
"""Preuve que seul le jeton d'éditeur dépose du code d'app (VERIDIAN_APP_EDITOR_API_KEY_IDS, 30/11/2026). Rien n'est publié.

  preuve-editeur-apps.py [--env staging|prod] [--editeur <espace>]

Sur completeAppTarballUpload avec un fichier inventé (les routes de développement créeraient une vraie app : couvertes par
`editeur-apps.veridian.spec.ts`, même garde) :
  - la clé Admin de l'espace éditeur (celle des agents) doit être refusée par la garde (FORBIDDEN) ;
  - le jeton d'éditeur doit passer la garde et buter sur l'objet inexistant (toute autre erreur que FORBIDDEN).
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

REFUS = ("This endpoint is not available to this caller", "You do not have permission", "FORBIDDEN")
ROUTES = {
    "completeAppTarballUpload": lambda: ('mutation($f:UUID!){completeAppTarballUpload(fileId:$f){id}}', {"f": str(uuid.uuid4())}),
}


def appel(c, url, cle, route):
    q, v = ROUTES[route]()
    try:
        ta._gql_cle(c, url, cle, q, v)
        return "ACCEPTÉ"
    except ta.Echec as e:
        return str(e)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="prod", choices=("staging", "prod"))
    p.add_argument("--editeur")
    a = p.parse_args()
    espace = a.editeur or ta.EDITEUR[a.env]
    v = ta.lire_creds()
    pf = ta.prefixe(a.env, espace)
    if not v.get(f"{pf}_API_KEY") or not v.get(f"{pf}_EDITEUR_API_KEY"):
        print(f"NON ABOUTI clé Admin ou jeton d'éditeur absent pour {espace}")
        return 2
    url = v[f"{pf}_API_URL"].rstrip("/")
    c = ta.Client(a.env)
    ok = True
    for route in ROUTES:
        agent = appel(c, url, v[f"{pf}_API_KEY"], route)
        editeur = appel(c, url, v[f"{pf}_EDITEUR_API_KEY"], route)
        refuse_agent = any(m in agent for m in REFUS)
        passe_editeur = editeur != "ACCEPTÉ" and not any(m in editeur for m in REFUS)
        if editeur == "ACCEPTÉ":
            print(f"NON ABOUTI {route} : l'appel inventé a été accepté, la preuve ne sait plus distinguer")
            return 2
        ok &= refuse_agent and passe_editeur
        print(("OK    " if refuse_agent else "ECHEC ") + f"{route} : clé Admin d'agent refusée ({agent[:90]})")
        print(("OK    " if passe_editeur else "ECHEC ") + f"{route} : jeton d'éditeur passe la garde ({editeur[:90]})")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
