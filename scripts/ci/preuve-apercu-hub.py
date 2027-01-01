#!/usr/bin/env python3
"""Preuve des chiffres du CRM sur le tableau de bord du Hub (`apercu_espace`), dans un espace JETABLE.

  preuve-apercu-hub.py <espace jetable> [--env staging] [--champ-des-reponses] [--sabotage]

Des fiches témoins sont créées, et chaque nombre doit bouger d'exactement ce qui a été semé : tâches du jour et en retard comptées ;
demain, terminées, à quelqu'un d'autre ou sans personne, non ; une réponse de prospect est une ligne à part. Fiches détruites à la fin.
--champ-des-reponses : crée sur les tâches le champ `hubExtId` que l'app Liaisons apporte, pour éprouver les réponses sans l'installer.
--sabotage : une tâche du jour de plus est semée sans être attendue, l'épreuve doit sortir en 1.
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402


class Epreuve:
    def __init__(self, a):
        self.a, self.c, self.echecs, self.semes = a, ta.Client(a.env), [], []
        acces, p = ta.lire_creds(), ta.prefixe(a.env, a.espace)
        if not (acces.get(f"{p}_JETABLE_TENANT_ID") or acces.get(f"{p}_JETABLE_HUB_EMAIL")):
            raise ta.Echec(f"{a.espace} n'est pas un espace jetable", 2)
        self.compte = acces[f"{p}_EMAIL"]
        self.origine, self.jeton, _ = self.c.session(self.compte, a.espace)

    def gql(self, requete, variables=None):
        return self.c.gql(self.origine, requete, variables, self.jeton, "/graphql")

    def controle(self, nom, ok, detail=""):
        print(f"{'OK   ' if ok else 'ECHEC'} {nom} : {detail}"[:230], flush=True)
        if not ok:
            self.echecs.append(nom)

    def apercu(self):
        debut = time.time()
        code, texte, _ = self.c.http(self.origine + "/mcp", json.dumps({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "apercu_espace", "arguments": {}}}).encode(),
            {"Authorization": f"Bearer {self.jeton}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
        ligne = next((x[5:] for x in texte.splitlines() if x.startswith("data:")), texte)
        try:
            contenu = json.loads(json.loads(ligne)["result"]["content"][0]["text"])
        except (ValueError, KeyError, IndexError, TypeError):
            raise ta.Echec(f"apercu_espace illisible : HTTP {code} {texte[:160]}", 2) from None
        if not contenu.get("success"):
            raise ta.Echec(f"apercu_espace refusé : {contenu.get('error')}", 2)
        r = contenu["result"]
        nombres = {i["libelle"]: i["valeur"] for i in r["indicateurs"]}
        nombres["reponses"] = None if "a_faire" not in r else sum(x["nombre"] for x in r["a_faire"] if x.get("genre") == "reponses")
        nombres["a_faire du jour"] = None if "a_faire" not in r else sum(x["nombre"] for x in r["a_faire"] if "genre" not in x)
        return nombres, r, time.time() - debut

    def temps_temoin(self):
        debut = time.time()
        self.c.http(self.origine + "/mcp", json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
            "name": "get_workspace_settings", "arguments": {}}}).encode(),
            {"Authorization": f"Bearer {self.jeton}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
        return time.time() - debut

    def semer(self, objet, donnees):
        nom = objet[0].upper() + objet[1:]
        i = self.gql(f"mutation($d:{nom}CreateInput!){{create{nom}(data:$d){{id}}}}", {"d": donnees})[f"create{nom}"]["id"]
        self.semes.append((nom, i))

    def poser_le_champ(self):
        meta = lambda q, v=None: self.c.gql(self.origine, q, v, self.jeton)  # noqa: E731
        objets = meta("{objects(paging:{first:200}){edges{node{id nameSingular fieldsList{name}}}}}")["objects"]["edges"]
        tache = next(o["node"] for o in objets if o["node"]["nameSingular"] == "task")
        if any(f["name"] == "hubExtId" for f in tache["fieldsList"]):
            return
        meta("mutation($i:CreateOneFieldMetadataInput!){createOneField(input:$i){id}}", {"i": {"field": {
            "objectMetadataId": tache["id"], "type": "TEXT", "name": "hubExtId", "label": "Identifiant Veridian", "isLabelSyncedWithName": False}}})
        time.sleep(3)

    def attendre_liaisons(self):
        debut = time.time()
        while time.time() - debut < 120:
            champs = self.gql('{__type(name:"Task"){fields{name}}}')["__type"]["fields"]
            if any(f["name"] == "hubExtId" for f in champs):
                print(f"      app Liaisons présente après {time.time() - debut:.0f} s", flush=True)
                return
            time.sleep(4)
        raise ta.Echec("l'app Liaisons n'est pas arrivée en 120 s", 2)

    def jouer(self):
        if self.a.attendre_liaisons:
            self.attendre_liaisons()
        if self.a.champ_des_reponses:
            self.poser_le_champ()
        moi = self.gql("{workspaceMembers{edges{node{id}}}}")["workspaceMembers"]["edges"][0]["node"]["id"]
        avant, _, _ = self.apercu()
        jour = datetime.now(timezone.utc)
        iso = lambda d: d.strftime("%Y-%m-%dT%H:%M:%S.000Z")  # noqa: E731
        ici = {"assigneeId": moi, "status": "TODO", "dueAt": iso(jour - timedelta(minutes=1))}
        self.semer("person", {"name": {"firstName": "Aperçu", "lastName": "Témoin"}})
        self.semer("opportunity", {"name": "Aperçu ouverte", "stage": "NEW"})
        self.semer("opportunity", {"name": "Aperçu gagnée", "stage": "CUSTOMER"})
        self.semer("task", {"title": "du jour", **ici})
        self.semer("task", {"title": "en retard", **ici, "dueAt": iso(jour - timedelta(days=9))})
        self.semer("task", {"title": "après-demain", **ici, "dueAt": iso(jour + timedelta(days=2))})
        self.semer("task", {"title": "terminée", **ici, "status": "DONE"})
        self.semer("task", {"title": "à personne", "status": "TODO", "dueAt": ici["dueAt"]})
        if self.a.sabotage:
            self.semer("task", {"title": "en trop", **ici})
        reponses = 1
        try:
            self.semer("task", {"title": "Répondre", **ici, "hubExtId": f"notifuse:reponse:epreuve-{int(time.time())}"})
        except ta.Echec as e:
            if "hubExtId" not in str(e):
                raise
            reponses = 0
            print("      espace sans l'app Liaisons : aucune réponse de prospect possible", flush=True)
        apres, brut, duree = self.apercu()
        for nom, attendu in (("Contacts", 1), ("Affaires ouvertes", 1), ("Tâches du jour", 2), ("a_faire du jour", 2), ("reponses", reponses)):
            a, b = avant.get(nom), apres.get(nom)
            self.controle(nom, None not in (a, b) and b - a == attendu, f"{a} puis {b}, attendu +{attendu}")
        self.controle("le même chiffre du jour en haut et dans la liste", apres.get("Tâches du jour") == apres.get("a_faire du jour"), "")
        self.controle("liens internes à l'app", all(x["chemin"].startswith("/") and not x["chemin"].startswith("//") for x in brut.get("a_faire", [])), "")
        # Le Hub coupe à 4 s et vise 2 s. Une préproduction chargée est lente pour tout : on donne aussi le temps d'un outil qui ne compte rien.
        serie = [duree] + [self.apercu()[2] for _ in range(self.a.appels)]
        print("      appels : " + " ".join(f"{d:.2f}" for d in serie), flush=True)
        durees = sorted(serie)
        temoin = sorted(self.temps_temoin() for _ in range(3))[1]
        self.controle("réponse avant la coupure du Hub (4 s)", durees[-1] < 4,
                      f"médiane {durees[len(durees) // 2]:.2f} s, pire {durees[-1]:.2f} s, outil témoin {temoin:.2f} s")

    def nettoyer(self):
        for nom, i in self.semes:
            try:
                self.gql(f"mutation($i:UUID!){{destroy{nom}(id:$i){{id}}}}", {"i": i})
            except ta.Echec as e:
                print(f"fiche {nom} non détruite : {e}", flush=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("espace")
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    p.add_argument("--champ-des-reponses", action="store_true")
    p.add_argument("--attendre-liaisons", action="store_true", help="espace de prod neuf : l'app de base s'installe après la naissance")
    p.add_argument("--appels", type=int, default=2)
    p.add_argument("--sabotage", action="store_true")
    a = p.parse_args()
    if a.env == "prod" and not os.environ.get("VERIDIAN_JETON"):  # même chemin que twenty-admin : compte de service du Hub
        os.execvp("hub", ["hub", "compte-service", "run", "--variable", "OPERATEUR_BASTION", "--audience", "crm", "--",
                          sys.executable, os.path.abspath(__file__), *sys.argv[1:]])
    e = None
    try:
        e = Epreuve(a)
        e.jouer()
    except ta.Echec as err:
        print(f"NON ABOUTI : {err}")
        return 2
    finally:
        if e is not None:
            e.nettoyer()
    print(f"FAUX : {len(e.echecs)} contrôle(s) en échec" if e.echecs else "VRAI : les chiffres du CRM tombent juste")
    return 1 if e.echecs else 0


if __name__ == "__main__":
    sys.exit(main())
