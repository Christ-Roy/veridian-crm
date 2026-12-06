#!/usr/bin/env python3
"""Preuve qu'une clé API révoquée est refusée sur toutes les copies du CRM, dès la réponse de la révocation.

Parcours réel sur un espace de démonstration : clé créée par twenty-admin (agent:grant), quelques appels REST pour
remplir les caches de chaque copie, révocation native (agent:revoke), puis 20 appels immédiats. Les 20 doivent répondre 403.
La valeur de la clé ne s'affiche jamais : elle vit dans le coffre et en mémoire de ce processus.

  preuve <espace> --email <membre> [--env prod|staging] [--appels 20]

Codes : 0 vrai (20 refus), 1 faux (au moins un appel accepté après révocation), 2 mesure non aboutie
(clé non créée, appels de réchauffement refusés, statut inattendu, révocation en échec).
"""
import argparse
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

REST = "/rest/people?limit=1"
REFUS = 403
ACCEPTE = 200
TWENTY_ADMIN = str(Path.home() / "bin/twenty-admin")


class _SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def statut(url, cle):
    requete = urllib.request.Request(url + REST, headers={"Authorization": f"Bearer {cle}"})
    try:
        with urllib.request.build_opener(_SansRedirection).open(requete, timeout=10) as reponse:
            return reponse.status
    except urllib.error.HTTPError as err:
        return err.code
    except (urllib.error.URLError, TimeoutError, OSError):
        return None


def lancer(*arguments):
    return subprocess.run([TWENTY_ADMIN, *arguments], capture_output=True, text=True, timeout=280).returncode


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("espace")
    p.add_argument("--env", choices=["staging", "prod"], default="prod")
    p.add_argument("--email", required=True)
    p.add_argument("--appels", type=int, default=20)
    a = p.parse_args()

    if lancer("--env", a.env, "agent:grant", a.espace, "--email", a.email, "--nom", "mesure", "--jours", "1") != 0:
        print("NON ABOUTI : agent:grant a échoué")
        return 2

    try:
        url, cle = ta._cle(a.env, a.espace)
    except ta.Echec as err:
        print(f"NON ABOUTI {err}")
        lancer("--env", a.env, "agent:revoke", a.espace, "--confirm-espace", a.espace)
        return 2

    rechauffement = [statut(url, cle) for _ in range(6)]
    if any(code != ACCEPTE for code in rechauffement):
        print(f"NON ABOUTI : réchauffement hors 200 {rechauffement}")
        lancer("--env", a.env, "agent:revoke", a.espace, "--confirm-espace", a.espace)
        return 2

    if lancer("--env", a.env, "agent:revoke", a.espace, "--confirm-espace", a.espace) != 0:
        print("NON ABOUTI : agent:revoke a échoué")
        return 2

    apres = [statut(url, cle) for _ in range(a.appels)]
    print(f"appels après révocation : {' '.join(str(code) for code in apres)}")

    if any(code is None or code not in (ACCEPTE, REFUS) for code in apres):
        print("NON ABOUTI : statut inattendu ou erreur réseau")
        return 2
    if any(code == ACCEPTE for code in apres):
        print(f"FAUX : {apres.count(ACCEPTE)} appel(s) accepté(s) après révocation")
        return 1
    print(f"VRAI : {len(apres)} appels refusés (403) après révocation")
    return 0


if __name__ == "__main__":
    sys.exit(main())
