#!/usr/bin/env python3
"""Lance preuve-fichiers-navigateur.py sur node02 (Chromium du parcours), le lien de connexion passé par stdin, jamais affiché.

  preuve-fichiers-node02.py staging <espace jetable> <dossier>                  envoi + lecture sur une fiche société
  preuve-fichiers-node02.py prod <adresse du membre> <chemin de la fiche> <dossier> [texte à cliquer]   lecture, par l'emprunt du Hub

Codes : ceux de la preuve (0 vrai, 1 faux, 2 non abouti).
"""
import json
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

VENV = "$HOME/.cache/veridian-parcours-venv/bin/python"


def lien_staging(espace):
    v = ta.lire_creds()
    p = ta.prefixe("staging", espace)
    if not v.get(f"{p}_JETABLE_HUB_USER_ID"):
        raise ta.Echec(f"{espace} n'est pas un jetable rangé", 2)
    c = ta.Client("staging")
    domaine = urlparse(c.base).hostname
    code, texte, _ = c.signe("/api/sso/issue-magic-link", {"hub_user_id": v[f"{p}_JETABLE_HUB_USER_ID"], "email": v[f"{p}_EMAIL"],
                                                           "next": f"https://{espace}.{domaine}/"}, hmac_seul=True)
    if code != 200:
        raise ta.Echec(f"issue-magic-link {code} {texte[:120]}", 2)
    return json.loads(texte)["magic_link_url"]


def premiere_societe(espace):
    v = ta.lire_creds()
    p = ta.prefixe("staging", espace)
    code, texte, _ = ta.Client("staging").http(v[f"{p}_API_URL"] + "/rest/companies?limit=1", None,
                                               {"Authorization": f"Bearer {v[f'{p}_API_KEY']}"})
    if code != 200:
        raise ta.Echec(f"sociétés du jetable : {code}", 2)
    return json.loads(texte)["data"]["companies"][0]["id"]


def lien_prod(email):
    hub = ta._hub_cli()
    statut, corps = hub.call("prod", "POST", "impersonate", {"email": email, "raison": "preuve-fichiers : lecture d'un enregistrement"[:200]}, timeout=45)
    lien = (corps.get("links") or {}).get("crm") if statut in (200, 201) else None
    if not lien:
        raise ta.Echec(f"emprunt du Hub sans lien crm ({statut})", 2)
    return lien


def main():
    env = sys.argv[1]
    try:
        if env == "staging":
            espace, dossier, options, clic = sys.argv[2], Path(sys.argv[3]), ["--envoi"], None
            page = f"/object/company/{premiere_societe(espace)}"
            lien = lien_staging(espace)
        else:
            email, page, dossier, options = sys.argv[2], sys.argv[3], Path(sys.argv[4]), []
            clic = sys.argv[5] if len(sys.argv) > 5 else None
            lien = lien_prod(email)
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    dossier.mkdir(parents=True, exist_ok=True)
    script = Path(__file__).with_name("preuve-fichiers-navigateur.py")
    if subprocess.run(["scp", "-q", str(script), "node02:/tmp/preuve-fichiers-navigateur.py"]).returncode != 0:
        print("NON ABOUTI : node02 injoignable")
        return 2
    r = subprocess.run(["ssh", "-o", "ConnectTimeout=10", "node02",
                        f"rm -rf /tmp/preuve-fichiers-out; nice -n 10 {VENV} -u /tmp/preuve-fichiers-navigateur.py /tmp/preuve-fichiers-out {' '.join(options)}"],
                       input=json.dumps({"lien": lien, "page": page, "clic": clic}), text=True, capture_output=True, timeout=900)
    print(r.stdout[-6000:], r.stderr[-1500:] if r.returncode not in (0, 1) else "", flush=True)
    subprocess.run(["scp", "-q", "node02:/tmp/preuve-fichiers-out/*.png", str(dossier)])
    return r.returncode


if __name__ == "__main__":
    sys.exit(main())
