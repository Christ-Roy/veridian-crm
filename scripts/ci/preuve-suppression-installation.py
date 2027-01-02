#!/usr/bin/env python3
"""Un espace se supprime pendant que ses apps de base s'installent (02/01/2027 : 500 en production, l'espace restait).

  preuve-suppression-installation.py [--env staging|prod] [--tours 8]

Chaque tour crée un espace d'essai par la route signée du Hub, guette en base la ligne de la première app (l'écriture de sa
structure suit aussitôt), attend un instant différent, puis envoie `DELETE /api/tenants/<tenant>` comme le Hub. Attendu : 200 du premier coup, plus rien en base
(espace, liens, apps, champs, schéma), et aucun interblocage ni échec de tâche dans les journaux : PostgreSQL choisit au hasard qui il
sacrifie, la suppression (500 au Hub) ou l'installation (seul le journal le dit). Un tour où aucune
installation n'avait commencé, ou toutes fini, ne prouve rien : il en faut au moins la moitié en cours, sinon non abouti.
En prod : hub compte-service run --variable OPERATEUR_BASTION --audience crm -- python3 <ce script> --env prod
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import os
import re
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

APPS_DE_BASE = ("1a1ab23e-60e5-4eca-be1f-718c96055c79", "dccc9944-ddb7-4019-a95d-ec27679f70ba",
                "e3df4b02-559e-4624-b985-3fd49cfd1725")
LIEUX = {"staging": ("crm-staging-1", "crm-staging"), "prod": ("pg-saas-1", "crm")}
INSTANTS = (1, 5, 6, 7, 8, 9, 10, 12)   # la structure s'écrit 4 à 12 s après la première app
ECHECS = re.compile(r"deadlock detected|Failed to install app|Deferred action \S+ \S+ failed|migration failed after")
K = ["kubectl", "--kubeconfig", str(Path.home() / ".kube/veridian.yaml")]


def sql(env, requete):
    r = subprocess.run([*K, "-n", "bases", "exec", LIEUX[env][0], "-c", "postgres", "--", "psql", "-d", "twenty", "-At", "-c", requete],
                       capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        raise ta.Echec(f"lecture de la base impossible : {r.stderr[-160:]}", 2)
    return r.stdout.strip()


def guetter_installation(env, espace):
    """Guet dans le conteneur de la base, par lectures courtes : la copie de la production annule une lecture longue."""
    requete = f"""select 1 from core.application where "workspaceId"='{espace}' and "universalIdentifier"='{APPS_DE_BASE[0]}'"""
    guet = 'for i in $(seq 1 300); do [ "$(psql -d twenty -At -c "$0" 2>/dev/null)" = 1 ] && exit 0; sleep 0.1; done; exit 1'
    subprocess.run([*K, "-n", "bases", "exec", LIEUX[env][0], "-c", "postgres", "--", "sh", "-c", guet, requete],
                   capture_output=True, text=True, timeout=90)


def restes(env, espace):
    return sql(env, f"""select concat_ws(' ', 'espace', (select count(*) from core.workspace where id='{espace}'),
        'liens', (select count(*) from core."keyValuePair" where "workspaceId"='{espace}'),
        'apps', (select count(*) from core.application where "workspaceId"='{espace}'),
        'champs', (select count(*) from core."fieldMetadata" where "workspaceId"='{espace}'),
        'objets', (select count(*) from core."objectMetadata" where "workspaceId"='{espace}'))""")


def echecs_journaux(env, depuis):
    total, lues = [], 0
    pods = subprocess.run([*K, "-n", LIEUX[env][1], "get", "pods", "-o", "name"], capture_output=True, text=True, timeout=60).stdout.split()
    for pod in [p for p in pods if re.match(r"pod/crm-(worker-)?[0-9a-f]+-", p)]:
        r = subprocess.run([*K, "-n", LIEUX[env][1], "logs", pod, f"--since-time={depuis}"], capture_output=True, text=True, timeout=120)
        lignes = r.stdout.splitlines()
        lues += len(lignes)
        total += [l[:220] for l in lignes if ECHECS.search(l)]
    if lues == 0:
        raise ta.Echec("aucune ligne de journal lue : l'absence d'échec ne se prouve pas", 2)
    return total, lues


def tour(c, env, n, instant):
    tenant, personne = str(uuid.uuid4()), str(uuid.uuid4())
    email = f"e2e-suppression-{datetime.now():%H%M%S}-{n}@test.veridian.site"
    code, texte, _ = c.signe("/api/tenants/provision", {
        "tenant_id": tenant, "owner_email": email, "workspace_name": f"e2e suppression {n}", "plan": "free", "acces": "offert",
        "metadata": {"hub_user_id": personne}})
    if code != 200:
        raise ta.Echec(f"provision {code} {texte[:160]}", 2)
    try:
        espace = sql(env, f"""select "workspaceId" from core."keyValuePair" where key='veridian.hub_tenant:{tenant}'""")
        fin = time.time() + 15
        while not espace and time.time() < fin:   # la copie de lecture de la production a un léger retard
            time.sleep(1)
            espace = sql(env, f"""select "workspaceId" from core."keyValuePair" where key='veridian.hub_tenant:{tenant}'""")
        if not espace:
            raise ta.Echec("espace créé mais introuvable en base", 2)
        guetter_installation(env, espace)
        time.sleep(instant)
        uids = ",".join(f"'{u}'" for u in APPS_DE_BASE)
        commencees, finies = map(int, sql(env, f"""select count(*), count(version) from core.application
            where "workspaceId"='{espace}' and "universalIdentifier" in ({uids})""").split("|"))
        pendant = commencees > 0 and finies < len(APPS_DE_BASE)
        debut = time.monotonic()
        code, texte, _ = c.signe(f"/api/tenants/{tenant}", None, "DELETE")
        duree = time.monotonic() - debut
        time.sleep(3)
        reste = restes(env, espace)
        net = not re.search(r"[1-9]", reste)
        print(f"{'OK    ' if code == 200 and net else 'ECHEC '}tour {n} : {instant} s après la première app, {finies}/3 finies{'' if pendant else ' (hors fenêtre)'} ; DELETE {code} en {duree:.1f} s ; "
              f"reste : {reste}", flush=True)
        return code == 200 and net, pendant
    finally:
        for _ in range(4):   # jamais d'espace d'essai derrière soi, même quand l'épreuve est rouge
            if c.signe(f"/api/tenants/{tenant}", None, "DELETE")[0] in (200, 404):
                break
            time.sleep(10)
        c.signe("/api/hub/users/sync", {"hub_user_id": personne, "deleted": True})


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    p.add_argument("--tours", type=int, default=8)
    a = p.parse_args()
    os.environ.setdefault("KUBECONFIG", str(Path.home() / ".kube/veridian.yaml"))
    c = ta.Client(a.env)
    depuis = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    resultats = [tour(c, a.env, n + 1, INSTANTS[n % len(INSTANTS)]) for n in range(a.tours)]
    time.sleep(10)
    echecs, lues = echecs_journaux(a.env, depuis)
    print(("OK    " if not echecs else "ECHEC ") + f"journaux : {len(echecs)} échec(s) de tâche ou interblocage, {lues} lignes lues")
    for ligne in echecs[:8]:
        print(f"    {ligne}")
    pendant = sum(r[1] for r in resultats)
    print(f"témoin : {pendant}/{a.tours} tour(s) pendant l'installation")
    if not all(r[0] for r in resultats) or echecs:
        print("PREUVE ROUGE")
        return 1
    if pendant * 2 < a.tours:
        print("NON ABOUTI trop peu de suppressions tombées pendant l'installation")
        return 2
    print("PREUVE CONFORME")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ta.Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} {e}")
        sys.exit(e.code)
