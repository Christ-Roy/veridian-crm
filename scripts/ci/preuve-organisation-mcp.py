#!/usr/bin/env python3
"""CONTRAT-MCP §3 : une IA dont la personne a plusieurs organisations doit nommer celle où elle écrit (préproduction seulement).

  preuve-organisation-mcp.py [--sabotage adresse|emetteur|cle]

Le script crée une personne à deux organisations et une personne à une seule, signe leurs jetons de 2 minutes avec la clé de
PRÉPRODUCTION du Hub (accord du Hub, 01/01/2027 ; lue en mémoire, jamais affichée, écrite ni passée en argument), puis supprime tout.
Il éprouve le CRM, pas la porte du Hub. --sabotage fausse une des trois cibles : le script doit refuser de signer (code 2).
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import base64
import json
import subprocess
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import quote

import jwt

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "cli"))
import twenty_admin as ta  # noqa: E402

ADRESSE, EMETTEUR, CLE = "https://crm.staging.veridian.site", "https://hub.staging.veridian.site", "hubstg-2027-02"
META = "veridian/organisation"


class Epreuve:
    def __init__(self, sabotage):
        self.c, self.rates, self.espaces, self.personnes = ta.Client("staging"), 0, [], []
        self.adresse = "https://crm.app.veridian.site" if sabotage == "adresse" else self.c.base
        self.emetteur = "https://app.veridian.site" if sabotage == "emetteur" else EMETTEUR
        if self.adresse != ADRESSE or self.emetteur != EMETTEUR:
            raise ta.Echec("REFUS : adresse ou émetteur hors préproduction, aucune clé lue", 2)
        brut = subprocess.run(["kubectl", "--kubeconfig", str(Path.home() / ".kube/veridian.yaml"), "-n", "hub-staging", "get", "secret",
                               "hub-app", "-o", "jsonpath={.data.MCP_SIGNING_JWK}"], capture_output=True, text=True, check=True).stdout
        texte = base64.b64decode(brut).decode().strip()
        jwk = json.loads(texte if texte.startswith("{") else base64.b64decode(texte).decode())
        if sabotage == "cle":
            jwk["kid"] = "autre-cle"
        code, publiques, _ = self.c.http(f"{EMETTEUR}/.well-known/jwks.json")
        if code != 200:
            raise ta.Echec(f"Hub de préproduction injoignable : HTTP {code}", 2)
        servie = next((k for k in json.loads(publiques)["keys"] if k["kid"] == CLE), {})
        if jwk.get("kid") != CLE or jwk.get("x") != servie.get("x"):
            raise ta.Echec("REFUS : la clé lue n'est pas celle de la préproduction", 2)
        self.cle = jwt.algorithms.ECAlgorithm.from_jwk(json.dumps(jwk))

    def controle(self, nom, ok, detail=""):
        self.rates += not ok
        print(f"{'OK   ' if ok else 'ECHEC'} {nom} : {detail}"[:230], flush=True)

    def personne(self, organisations):
        email = f"e2e-jetable-org-{int(time.time() * 1000)}@test.veridian.site"
        identite, tenants = str(uuid.uuid4()), []
        self.personnes.append(identite)
        for n in range(organisations):
            tenant = str(uuid.uuid4())
            code, texte, _ = self.c.signe("/api/tenants/provision", {
                "tenant_id": tenant, "owner_email": email, "workspace_name": f"e2e organisation {n + 1}", "plan": "free",
                "acces": "offert", "email_proven": True, "metadata": {"hub_user_id": identite}})
            if code not in (200, 201):
                raise ta.Echec(f"création de l'espace : HTTP {code} {texte[:140]}", 2)
            self.espaces.append(tenant)
            tenants.append(tenant)
        code, texte, _ = self.c.signe(f"/api/users/by-email?email={quote(email, safe='')}", None, "GET")
        adresses = {w["tenant_id"]: w["subdomain"] for w in json.loads(texte).get("workspaces", [])} if code == 200 else {}
        siens = {t: adresses.get(t) for t in tenants}
        if not all(siens.values()):
            raise ta.Echec(f"espaces de la personne illisibles : HTTP {code}", 2)
        return {"email": email, "sub": identite, "organisations": siens}

    def jeton(self, p, tenant=None):
        if not p["email"].endswith("@test.veridian.site") or p["sub"] not in self.personnes:
            raise ta.Echec("REFUS : personne qui n'est pas un compte jetable de cette épreuve", 2)
        t = int(time.time())
        charge = {"iss": self.emetteur, "aud": f"{self.adresse}/mcp", "sub": p["sub"], "email": p["email"], "email_verified": True,
                  "scope": "veridian", "client_id": "mcpc_epreuve-crm", "client_name": "Épreuve CRM", "iat": t, "exp": t + 120,
                  "jti": str(uuid.uuid4())} | ({"tenant_id": tenant} if tenant else {})
        return jwt.encode(charge, self.cle, algorithm="ES256", headers={"kid": CLE})

    def appel(self, jeton, outil, arguments=None):
        code, texte, _ = self.c.http(f"{self.adresse}/mcp", json.dumps({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": outil, "arguments": arguments or {}}}).encode(),
            {"Authorization": f"Bearer {jeton}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
        ligne = next((x[5:] for x in texte.splitlines() if x.startswith("data:")), texte)
        try:
            return code, json.loads(ligne), texte
        except ValueError:
            raise ta.Echec(f"{outil} illisible : HTTP {code} {texte[:140]}", 2) from None

    def contacts(self, p, sous_domaine, nom):
        origine, session, _ = self.c.session(p["email"], sous_domaine)
        return self.c.gql(origine, "query($n:String!){people(filter:{name:{lastName:{eq:$n}}}){totalCount}}", {"n": nom}, session,
                          "/graphql")["people"]["totalCount"]

    def jouer(self):
        deux, une = self.personne(2), self.personne(1)
        (t1, s1), (t2, s2) = deux["organisations"].items()
        marque = f"Epreuve{int(time.time())}"
        fiche = {"name": {"firstName": "Jean", "lastName": marque}}

        for nom, outil, arguments in (
                ("création directe", "create_one_person", fiche),
                ("création par execute_tool", "execute_tool", {"toolName": "create_one_person", "arguments": fiche}),
                ("outil inconnu", "outil_inconnu", {}),
                ("aperçu du tableau de bord", "apercu_espace", {})):
            code, r, texte = self.appel(self.jeton(deux), outil, arguments)
            donnees = (r.get("error") or {}).get("data") or {}
            liste = {o.get("tenant_id"): o.get("nom") for o in donnees.get("organisations", [])}
            attendu = code == 403 and donnees.get("error") == "tenant_required" and "tenant_required" in texte
            if outil != "apercu_espace":
                attendu = attendu and set(liste) == {t1, t2} and all(liste.values())
            self.controle(f"deux organisations, {nom} sans la nommer : refusé", attendu,
                          f"HTTP {code} {donnees.get('error')}, {len(liste)} organisations proposées")
        ecrits = [self.contacts(deux, s, marque) for s in (s1, s2)]
        self.controle("rien n'a été écrit dans aucune des deux", ecrits == [0, 0], ecrits)

        code, r, _ = self.appel(self.jeton(deux), "find_many_people", {"limit": 1, "select": ["id"]})
        lue = ((r.get("result") or {}).get("_meta") or {}).get(META) or {}
        self.controle("lecture sans la nommer : servie, et la réponse dit laquelle", code == 200 and lue.get("tenant_id") in (t1, t2)
                      and bool(lue.get("nom")) and not r["result"].get("isError"), f"HTTP {code}, organisation dite : {lue.get('nom')}")

        code, r, _ = self.appel(self.jeton(deux, t2), "create_one_person", fiche)
        ecrits = [self.contacts(deux, s, marque) for s in (s1, s2)]
        self.controle("écriture avec l'organisation nommée : faite là, et là seulement", code == 200 and ecrits == [0, 1],
                      f"HTTP {code}, contacts écrits {ecrits}")
        self.controle("organisation nommée : aucune mention ajoutée", META not in json.dumps(r), "")

        code, r, _ = self.appel(self.jeton(une), "create_one_person", fiche)
        ecrits = self.contacts(une, next(iter(une["organisations"].values())), marque)
        self.controle("une seule organisation : l'écriture passe comme avant", code == 200 and ecrits == 1 and META not in json.dumps(r),
                      f"HTTP {code}, contacts écrits {ecrits}")

    def nettoyer(self):
        for tenant in self.espaces:
            code, _, _ = self.c.signe(f"/api/tenants/{tenant}", None, "DELETE")
            if code != 200:
                print(f"espace d'épreuve {tenant} non supprimé : HTTP {code}")
        for identite in self.personnes:
            self.c.signe("/api/hub/users/sync", {"hub_user_id": identite, "deleted": True})
        restent = [u for u in self.c.utilisateurs() if u.get("hub_user_id") in self.personnes]
        print(f"comptes d'épreuve restants : {len(restent)}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--sabotage", choices=["adresse", "emetteur", "cle"])
    a = p.parse_args()
    try:
        e = Epreuve(a.sabotage)
    except ta.Echec as x:
        print(f"NON ABOUTI : {x}")
        return 2
    except subprocess.CalledProcessError:
        print("NON ABOUTI : clé de préproduction illisible")
        return 2
    try:
        e.jouer()
    except ta.Echec as x:
        print(f"NON ABOUTI : {x}")
        return 2
    finally:
        e.nettoyer()
    print("FAUX" if e.rates else "VRAI : une IA nomme l'organisation où elle écrit, et sait laquelle elle a lue")
    return 1 if e.rates else 0


if __name__ == "__main__":
    sys.exit(main())
