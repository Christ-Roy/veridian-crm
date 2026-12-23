#!/usr/bin/env python3
"""Preuve qu'une pièce jointe s'envoie et se relit sur le stockage objet, dans un espace réel, par sa clé API.

  preuve-piece-jointe.py [--env prod|staging] [--espace veridian-4]

Crée une personne de test libellée, lui joint un fichier neuf par le parcours natif (createFileUpload dans le dossier
du champ fichier des pièces jointes, envoi, completeFileUpload, puis enregistrement de la pièce jointe), relit le fichier
octet pour octet par l'URL que rend la fiche, puis détruit la pièce jointe et la personne.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402


class Api:
    def __init__(self, base, cle):
        self.base, self.cle = base.rstrip("/"), cle

    def appel(self, methode, chemin, corps=None):
        req = urllib.request.Request(self.base + chemin, method=methode,
                                     data=None if corps is None else json.dumps(corps).encode(),
                                     headers={"Authorization": f"Bearer {self.cle}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as r:
            brut = r.read()
        return json.loads(brut) if brut else {}

    def gql(self, chemin, requete, variables=None):
        rep = self.appel("POST", chemin, {"query": requete, "variables": variables or {}})
        if rep.get("errors"):
            raise RuntimeError(f"{chemin} : {rep['errors'][0].get('message')}")
        return rep["data"]


def lire(url, cle=None):
    h = {"Authorization": f"Bearer {cle}"} if cle else {}
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=120) as r:
        return r.read()


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="prod", choices=("staging", "prod"))
    p.add_argument("--espace", default="veridian-4")
    a = p.parse_args()
    v = ta.lire_creds()
    pf = ta.prefixe(a.env, a.espace)
    if not v.get(f"{pf}_API_KEY") or not v.get(f"{pf}_API_URL"):
        print(f"NON ABOUTI : {pf}_API_KEY ou {pf}_API_URL absent")
        return 2
    api = Api(v[f"{pf}_API_URL"], v[f"{pf}_API_KEY"])
    personne = piece = None
    try:
        objets = api.gql("/metadata", "{objects(paging:{first:500}){edges{node{nameSingular fields(paging:{first:200}){edges{node{id name type}}}}}}}")
        attachement = next(e["node"] for e in objets["objects"]["edges"] if e["node"]["nameSingular"] == "attachment")
        champ = next(f["node"] for f in attachement["fields"]["edges"] if f["node"]["name"] == "file")
        print(f"champ fichier des pièces jointes : {champ['type']}")

        contenu = os.urandom(64 * 1024)
        empreinte = hashlib.sha256(contenu).hexdigest()
        nom = f"preuve-stockage-{datetime.now():%Y%m%d-%H%M%S}.bin"
        cree = api.gql("/metadata", "mutation($n:String!,$s:Float!,$f:String!){createFileUpload(filename:$n,size:$s,fileFolder:FilesField,fieldMetadataId:$f){fileId uploadUrl contentType}}",
                       {"n": nom, "s": float(len(contenu)), "f": champ["id"]})["createFileUpload"]
        req = urllib.request.Request(cree["uploadUrl"], data=contenu, method="PUT",
                                     headers={"Content-Type": cree.get("contentType") or "application/octet-stream"})
        with urllib.request.urlopen(req, timeout=120) as r:
            print(f"envoi : {r.status}")
        api.gql("/metadata", "mutation($f:String!){completeFileUpload(fileId:$f){id}}", {"f": cree["fileId"]})

        personne = api.appel("POST", "/rest/people", {"name": {"firstName": "Test stockage", "lastName": f"à supprimer {datetime.now():%H%M}"}})["data"]["createPerson"]["id"]
        piece = api.appel("POST", "/rest/attachments", {"name": nom, "targetPersonId": personne,
                                                         "file": [{"fileId": cree["fileId"], "label": nom}]})["data"]["createAttachment"]["id"]
        fiche = api.appel("GET", f"/rest/attachments/{piece}")["data"]["attachment"]
        fichiers = fiche.get("file") or []
        url = fichiers[0].get("url") if fichiers else None
        if not url:
            print(f"ECHEC : la pièce jointe ne rend pas d'URL ({json.dumps(fichiers)[:200]})")
            return 1
        relu = lire(url if url.startswith("http") else api.base + url)
        egal = hashlib.sha256(relu).hexdigest() == empreinte
        print(("OK    " if egal else "ECHEC ") + f"pièce jointe relue à l'identique par sa fiche ({len(relu)} octets sur {len(contenu)})")

        anciennes = api.appel("GET", f"/rest/attachments?limit=3&order_by=createdAt[AscNullsLast]&filter=createdAt[lt]:{datetime.now():%Y-%m-%d}")["data"]["attachments"]
        anciennes = [x for x in anciennes if (x.get("file") or [{}])[0].get("url")]
        if not anciennes:
            print("NON ABOUTI : aucune ancienne pièce jointe avec fichier à relire")
            return 2
        for x in anciennes:
            u = x["file"][0]["url"]
            octets = len(lire(u if u.startswith("http") else api.base + u))
            egal &= octets > 0
            print(("OK    " if octets else "ECHEC ") + f"ancienne pièce jointe du {x['createdAt'][:10]} relue ({octets} octets)")
        return 0 if egal else 1
    except (urllib.error.URLError, RuntimeError, StopIteration, KeyError) as e:
        detail = e.read().decode(errors="replace")[:300] if isinstance(e, urllib.error.HTTPError) else ""
        print(f"NON ABOUTI : {type(e).__name__} {e} {detail}")
        return 2
    finally:
        for chemin in ([f"/rest/attachments/{piece}"] if piece else []) + ([f"/rest/people/{personne}"] if personne else []):
            try:
                api.appel("DELETE", chemin + "?soft_delete=false")
                print(f"retiré : {chemin.split('/')[2]}")
            except urllib.error.URLError as e:
                print(f"RESTE À RETIRER : {chemin} ({e})")


if __name__ == "__main__":
    sys.exit(main())
