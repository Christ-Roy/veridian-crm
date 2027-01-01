#!/usr/bin/env python3
"""La carte du CRM sur le vrai tableau de bord du Hub dit les mêmes chiffres que le CRM (prod, espace JETABLE).

  preuve-carte-crm-hub.py <espace jetable> <dossier> [--noeud rise] [--sabotage]

Des fiches sont semées au CRM, un vrai navigateur (session d'épreuve du Hub) ouvre le tableau de bord, et chaque nombre affiché est comparé à
celui que le CRM rend. Capture dans <dossier>. --sabotage : une tâche est semée après la lecture du CRM, l'épreuve doit sortir en 1.
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ICI = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("apercu", ICI / "preuve-apercu-hub.py")
apercu = importlib.util.module_from_spec(spec)
spec.loader.exec_module(apercu)
Echec = apercu.ta.Echec
LA_BAS = "/tmp/carte-crm"


def lire_page(compte, noeud, dossier):
    with tempfile.TemporaryDirectory() as t:
        fichier = os.path.join(t, "session.json")
        if subprocess.run(["hub", "session-epreuve", compte, "--cookie-fichier", fichier], capture_output=True).returncode:
            raise Echec("session d'épreuve du Hub refusée", 2)
        session = json.dumps(json.loads(Path(fichier).read_text()))
    subprocess.run(["ssh", noeud, f"mkdir -p {LA_BAS}"], check=True)
    subprocess.run(["scp", "-q", str(ICI / "lire-tableau-de-bord.py"), f"{noeud}:{LA_BAS}/"], check=True)
    r = subprocess.run(["ssh", noeud, f"nice -n 10 $HOME/.cache/veridian-parcours-venv/bin/python {LA_BAS}/lire-tableau-de-bord.py {LA_BAS}"],
                       input=session + "\n", capture_output=True, text=True)
    subprocess.run(["scp", "-q", f"{noeud}:{LA_BAS}/tableau-de-bord.png", dossier])
    subprocess.run(["ssh", noeud, f"rm -rf {LA_BAS}"])
    lu = next((x[3:] for x in r.stdout.splitlines() if x.startswith("LU ")), None)
    if not lu:
        raise Echec(f"tableau de bord illisible : {(r.stderr.strip().splitlines() or ['aucune sortie'])[-1][:200]}", 2)
    return json.loads(lu)


def jouer(e, a):
    e.attendre_liaisons()
    time.sleep(30)  # l'installation de l'app vide les caches de l'espace : on mesure un espace installé
    moi = e.gql("{workspaceMembers{edges{node{id}}}}")["workspaceMembers"]["edges"][0]["node"]["id"]
    hier = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    tache = {"assigneeId": moi, "status": "TODO", "dueAt": hier}
    e.semer("person", {"name": {"firstName": "Carte", "lastName": "Témoin"}})
    e.semer("opportunity", {"name": "Carte ouverte", "stage": "NEW"})
    for i in range(3):
        e.semer("task", {"title": f"Rappeler {i}", **tache})
    e.semer("task", {"title": "Répondre", **tache, "hubExtId": f"notifuse:reponse:carte-{int(time.time())}"})
    _, brut, _ = e.apercu()
    if a.sabotage:
        e.semer("task", {"title": "en trop", **tache})
    lu = lire_page(e.compte, a.noeud, a.dossier)
    carte = next((c for n, c in lu["cartes"].items() if n in ("carte-twenty", "carte-crm")), None)
    e.controle("la carte du CRM est sur la page", carte is not None, ", ".join(lu["cartes"]))
    if carte:
        e.controle("elle montre ses chiffres, pas sa phrase de repli", not carte["repli"])
        for i in brut["indicateurs"]:
            vu = "".join(x for x in carte["chiffres"].get(i["libelle"], "") if x.isdigit())
            e.controle(i["libelle"], vu == str(i["valeur"]), f"CRM {i['valeur']}, page {vu or 'absent'}")
    for x in brut.get("a_faire", []):
        print(f"      « Aujourd'hui » au CRM : {x['nombre']} {x['libelle']} ; sur la page : {'oui' if x['libelle'].lower() in lu['texte'].lower() else 'non'}")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("espace")
    p.add_argument("dossier")
    p.add_argument("--noeud", default="rise")
    p.add_argument("--sabotage", action="store_true")
    a = p.parse_args()
    if not os.environ.get("VERIDIAN_JETON"):  # même chemin que twenty-admin : compte de service du Hub
        os.execvp("hub", ["hub", "compte-service", "run", "--variable", "OPERATEUR_BASTION", "--audience", "crm", "--",
                          sys.executable, os.path.abspath(__file__), *sys.argv[1:]])
    a.env = "prod"
    os.makedirs(a.dossier, exist_ok=True)
    e = None
    try:
        e = apercu.Epreuve(a)
        jouer(e, a)
    except Echec as err:
        print(f"NON ABOUTI : {err}")
        return 2
    finally:
        if e is not None:
            e.nettoyer()
    print(f"FAUX : {len(e.echecs)} contrôle(s) en échec" if e.echecs else "VRAI : la carte dit les chiffres du CRM")
    return 1 if e.echecs else 0


if __name__ == "__main__":
    sys.exit(main())
