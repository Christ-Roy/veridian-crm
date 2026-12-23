#!/usr/bin/env python3
"""Chronomètre la première ouverture d'un espace neuf (infra, 23/12 : 69 s du clic à la page des sociétés).

  mesure-premiere-ouverture.py [--env prod|staging] [--duree 120] [--pas 2]

Crée un espace jetable comme le Hub le fait à la première ouverture, puis rejoue toutes les `--pas` secondes les
requêtes de démarrage du front sur /metadata (ObjectMetadataItems, FindAllViews, ObjectRecordCounts). Chaque mesure
donne sa durée, sa taille et le nombre d'apps de base déjà installées. L'espace est retiré à la fin.
Codes : 0 mesure aboutie, 2 non abouti.
"""
import argparse
import json
import re
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

FRONT = Path(__file__).resolve().parents[2] / "packages/twenty-front/src/modules"
APPS_DE_BASE = ("1a1ab23e-60e5-4eca-be1f-718c96055c79", "dccc9944-ddb7-4019-a95d-ec27679f70ba",
                "e3df4b02-559e-4624-b985-3fd49cfd1725")


class Http:
    """Appels avec la seule clé de l'espace : ta.Client exige le secret HMAC du Hub, absent du bastion en prod."""
    ouvreur = urllib.request.build_opener()
    http = ta.Client.http


def gabarit(fichier, nom):
    texte = (FRONT / fichier).read_text()
    m = re.search(rf"export const {nom} = gql`(.*?)`;", texte, re.S)
    if not m:
        raise ta.Echec(f"{nom} introuvable dans {fichier}", 2)
    return re.sub(r"\$\{[A-Z_]+\}", "", m.group(1))


def requetes():
    fragment = gabarit("object-metadata/graphql/fragment.ts", "OBJECT_METADATA_FRAGMENT")
    objets = gabarit("object-metadata/graphql/queries.ts", "FIND_MANY_OBJECT_METADATA_ITEMS")
    comptes = gabarit("object-metadata/graphql/queries.ts", "OBJECT_RECORD_COUNTS")
    return {"ObjectMetadataItems": fragment + objets, "ObjectRecordCounts": comptes}


def chrono(c, url, cle, requete):
    debut = time.monotonic()
    code, texte, _ = c.http(url + "/metadata", json.dumps({"query": requete}).encode(),
                            {"Authorization": f"Bearer {cle}", "Content-Type": "application/json"})
    duree = time.monotonic() - debut
    erreur = ""
    try:
        d = json.loads(texte)
        if d.get("errors"):
            erreur = d["errors"][0].get("message", "")[:80]
    except ValueError:
        erreur = f"illisible {code}"
    return duree, len(texte), erreur


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="prod", choices=("staging", "prod"))
    p.add_argument("--duree", type=int, default=120)
    p.add_argument("--pas", type=float, default=2)
    a = p.parse_args()
    espace = None
    try:
        rq = requetes()
        t0 = time.monotonic()
        args = argparse.Namespace(env=a.env, motif=f"mesure {datetime.now():%H%M}")
        ta.cmd_jetable_creer(args)
        espace = args.workspace
        print(f"T+{time.monotonic() - t0:6.1f} s  espace créé et clé rangée ({datetime.utcnow():%H:%M:%S}Z)")
        v = ta.lire_creds()
        pf = ta.prefixe(a.env, espace)
        url, cle = v[f"{pf}_API_URL"], v[f"{pf}_API_KEY"]
        c = Http()
        fin = time.monotonic() + a.duree
        while time.monotonic() < fin:
            ligne = []
            for nom, requete in rq.items():
                duree, taille, erreur = chrono(c, url, cle, requete)
                ligne.append(f"{nom} {duree:5.2f} s {taille // 1024:5d} Ko{' ERREUR ' + erreur if erreur else ''}")
            try:
                apps = ta._installees(c, url, cle)
                posees = sum(1 for u in APPS_DE_BASE if (apps.get(u) or {}).get("version"))
            except ta.Echec:
                posees = "?"
            print(f"T+{time.monotonic() - t0:6.1f} s  apps {posees}/3  " + "  ".join(ligne), flush=True)
            time.sleep(a.pas)
        return 0
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    except Exception as e:
        print(f"NON ABOUTI {type(e).__name__} : {str(e)[:200]}")
        return 2
    finally:
        if espace:
            ta.cmd_jetable_retirer(argparse.Namespace(env=a.env, workspace=espace))


if __name__ == "__main__":
    sys.exit(main())
