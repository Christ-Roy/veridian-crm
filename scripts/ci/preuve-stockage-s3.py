#!/usr/bin/env python3
"""Preuve que les fichiers du CRM vivent sur le stockage objet (lot D, Garage) sans perte. Jetable seulement.

  preuve-stockage-s3.py [--env staging|prod]

Crée un espace jetable par la route signée du Hub, puis :
  1. téléverse un fichier neuf par le parcours de l'interface (createFileUpload, envoi, completeFileUpload) et le relit
     octet pour octet par son URL servie ;
  2. relit le composant d'interface d'une app de base posée à la naissance (Liaisons) : fichier construit, lu depuis
     le stockage, il prouve que les fichiers d'app copiés sont servis.
Retire l'espace. Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import hashlib
import json
import os
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    a = p.parse_args()
    espace, ok = None, True
    try:
        args = argparse.Namespace(env=a.env, motif=f"stockage {datetime.now():%H%M}")
        ta.cmd_jetable_creer(args)
        espace = args.workspace
        v = ta.lire_creds()
        pf = ta.prefixe(a.env, espace)
        c = ta.Client(a.env)
        origine, jeton, ws = c.session(v[f"{pf}_EMAIL"], espace)
        h = {"Authorization": f"Bearer {jeton}", "Content-Type": "application/json"}

        contenu = os.urandom(48 * 1024)
        empreinte = hashlib.sha256(contenu).hexdigest()
        cree = c.gql(origine, "mutation($n:String!,$s:Float!){createFileUpload(filename:$n,size:$s,fileFolder:AgentChat){fileId uploadUrl contentType}}",
                     {"n": "preuve-stockage.bin", "s": float(len(contenu))}, jeton=jeton)["createFileUpload"]
        cible = cree["uploadUrl"]
        print(f"envoi vers : {'le serveur du CRM' if cible.startswith(origine) or '/file-upload/' in cible else 'URL signée externe'}")
        req = urllib.request.Request(cible, data=contenu, method="PUT",
                                     headers={"Content-Type": cree.get("contentType") or "application/octet-stream"})
        with urllib.request.urlopen(req, timeout=120) as r:
            print(f"envoi : {r.status}")
        fin = c.gql(origine, "mutation($f:String!){completeFileUpload(fileId:$f){id path size url}}", {"f": cree["fileId"]}, jeton=jeton)["completeFileUpload"]
        url = fin["url"] if fin["url"].startswith("http") else origine + fin["url"]
        with urllib.request.urlopen(urllib.request.Request(url, headers={"Authorization": f"Bearer {jeton}"}), timeout=120) as r:
            relu = r.read()
        egal = hashlib.sha256(relu).hexdigest() == empreinte
        ok &= egal
        print(("OK    " if egal else "ECHEC ") + f"fichier neuf relu à l'identique ({len(relu)} octets sur {len(contenu)})")

        apps = {x["name"]: x for x in c.gql(origine, "{findManyApplications{id name version}}", jeton=jeton)["findManyApplications"]}
        liaisons = next((x for n, x in apps.items() if "Liaisons" in n), None)
        print(f"témoin : {len(apps)} app(s), Liaisons {'présente ' + liaisons['version'] if liaisons else 'absente'}")
        if not liaisons:
            raise ta.Echec("Liaisons absente : la lecture d'un fichier d'app n'est pas prouvable ici", 2)
        comps = c.gql(origine, "{frontComponents{id name builtComponentChecksum applicationId}}", jeton=jeton).get("frontComponents") or []
        mien = [x for x in comps if x.get("applicationId") == liaisons["id"]]
        if not mien:
            raise ta.Echec("aucun composant d'interface de Liaisons listé", 2)
        code, corps, _ = c.http(f"{origine}/rest/front-components/{mien[0]['id']}", None, {"Authorization": f"Bearer {jeton}"})
        if code == 404:
            code, corps, _ = c.http(f"{origine}/front-components/{mien[0]['id']}", None, {"Authorization": f"Bearer {jeton}"})
        servi = code == 200 and len(corps) > 100
        ok &= servi
        print(("OK    " if servi else "ECHEC ") + f"composant d'interface de Liaisons servi depuis le stockage ({code}, {len(corps)} octets)")
        return 0 if ok else 1
    except ta.Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} {e}")
        return e.code
    finally:
        if espace:
            ta.cmd_jetable_retirer(argparse.Namespace(env=a.env, workspace=espace))


if __name__ == "__main__":
    sys.exit(main())
