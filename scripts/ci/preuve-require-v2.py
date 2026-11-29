#!/usr/bin/env python3
"""Preuve que le CRM n'accepte plus que la signature v2 du Hub (VER-264, VERIDIAN_HMAC_REQUIRE_V2). Lecture seule.

  preuve-require-v2.py [--env staging|prod] [--attendu v2|v1]

Sur `GET /api/hub/users` (sans corps) : une signature v1 neuve et valide doit prendre 401 signature_v2_required ;
une signature v2 neuve passe (témoin : 200, la route et le secret sont bons). `--attendu v1` décrit l'état d'avant
(v1 acceptée) : c'est le contrôle vu échouer, à jouer sur une version servie sans l'interrupteur.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import hashlib
import hmac
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

ROUTE = "/api/hub/users"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    p.add_argument("--attendu", default="v2", choices=("v2", "v1"))
    a = p.parse_args()
    try:
        c = ta.Client(a.env)
        t = str(int(time.time() * 1000))
        v1 = hmac.new(c.secret.encode(), f"{t}.".encode(), hashlib.sha256).hexdigest()
        code_v1, texte_v1, _ = c.http(c.base + ROUTE, None, {"X-Veridian-Timestamp": t, "X-Veridian-Hub-Signature": v1})
        code_v2, texte_v2, _ = c.signe(ROUTE, None, "GET")
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    print(f"témoin v2 : {code_v2}")
    if code_v2 != 200:
        print(f"NON ABOUTI la v2 ne passe pas ({code_v2} {texte_v2[:120]}) : secret, route ou serveur")
        return 2
    refusee = code_v1 == 401 and "signature_v2_required" in texte_v1
    print(f"v1 neuve : {code_v1} {texte_v1[:80]}")
    ok = refusee if a.attendu == "v2" else code_v1 == 200
    print(("OK    " if ok else "ECHEC ") + ("v1 refusée, v2 seule acceptée" if a.attendu == "v2" else "v1 encore acceptée (état d'avant)"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
