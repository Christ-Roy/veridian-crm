#!/usr/bin/env python3
"""Coût d'un espace CRM et nombre d'espaces tenables, mesurés par paliers d'espaces jetables sur un namespace k3s.

  capacite-espaces.py [--env staging] [--ns crm-staging] [--pg bases/crm-staging-1] [--paliers 1,5,10] [--fenetre 300]
                      [--actif 1000] [--garder]

À chaque palier (nombre total d'espaces jetables créés par cet outil) : durée de création de chaque espace, base (espaces,
taille, relations, taille moyenne d'un schéma d'espace), mémoire et processeur du serveur, du worker et de Redis, mémoire
interne de Redis, connexions PostgreSQL, jobs pris par minute par le worker (par nom, sur --fenetre s), latence p50/p95/p99
d'une lecture REST sur le premier jetable. --actif N : au dernier palier, N sociétés sont créées dans le premier jetable,
puis la mesure est rejouée (espace actif contre espace vide). Les jetables sont retirés à la fin, sauf --garder.
Sortie : un tableau par palier sur la sortie standard et paliers.json dans le dossier affiché.
Codes : 0 mesure rendue, 2 mesure non aboutie.
"""
import argparse
import collections
import json
import os
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

KUBECTL = os.environ.get("KUBECTL", str(Path.home() / ".local/opt/k8s/kubectl"))
os.environ.setdefault("KUBECONFIG", str(Path.home() / ".kube/veridian.yaml"))
ANSI = re.compile(r"\x1b\[[0-9;]*m")
DEBUT = re.compile(r"Processing job \S+ with name (\S+) on queue (\S+)")


def kube(*args, timeout=120):
    r = subprocess.run([KUBECTL, *args], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise ta.Echec(f"kubectl {' '.join(args[:4])} : {r.stderr.strip()[:200]}", 2)
    return r.stdout


class Mesure:
    def __init__(self, a):
        self.a, self.espaces, self.paliers = a, [], []
        self.dossier = Path(f"/tmp/capacite-espaces-{time.strftime('%Y%m%d-%H%M%S')}")
        self.dossier.mkdir(parents=True, exist_ok=True)

    def sql(self, *requetes):
        ns, pod = self.a.pg.split("/")
        args = ["-n", ns, "exec", pod, "-c", "postgres", "--", "psql", "-U", "postgres", "-d", "twenty", "-At", "-F", "\t"]
        for q in requetes:
            args += ["-c", q]
        return [l.split("\t") for l in kube(*args).splitlines()]

    def creer(self, n):
        motif = f"capacite{len(self.espaces) + 1}-{int(time.time()) % 100000}"
        t = time.time()
        r = subprocess.run(["twenty-admin", "--env", self.a.env, "jetable:creer", "--motif", motif], capture_output=True, text=True, timeout=300)
        duree = time.time() - t
        m = re.search(r"JETABLE (\S+)", r.stdout + r.stderr)
        if r.returncode != 0 or not m:
            raise ta.Echec(f"jetable:creer {motif} : {(r.stdout + r.stderr).strip()[-200:]}", 2)
        self.espaces.append(m.group(1))
        print(f"  espace {len(self.espaces)} ({m.group(1)}) créé en {duree:.1f} s", flush=True)
        time.sleep(1.2)  # l'adresse du compte jetable est horodatée à la seconde
        return duree

    def client(self, espace):
        v = ta.lire_creds()
        p = ta.prefixe(self.a.env, espace)
        return ta.Client(self.a.env), v[f"{p}_API_URL"], {"Content-Type": "application/json", "Authorization": f"Bearer {v[f'{p}_API_KEY']}"}

    def latence(self, espace, n=120):
        c, url, h = self.client(espace)
        durees, erreurs = [], 0
        for _ in range(n):
            t = time.time()
            code, _, _ = c.http(url + "/rest/companies?limit=20", None, h)
            durees.append((time.time() - t) * 1000)
            erreurs += code != 200
        q = statistics.quantiles(durees, n=100)
        return {"p50_ms": round(q[49]), "p95_ms": round(q[94]), "p99_ms": round(q[98]), "erreurs": erreurs, "n": n}

    def pods(self):
        res = {}
        for ligne in kube("-n", self.a.ns, "top", "pod", "--no-headers").splitlines():
            nom, cpu, mem = ligne.split()[:3]
            if "migrer" in nom:
                continue
            role = "worker" if "worker" in nom else "redis" if "redis" in nom else "serveur"
            res.setdefault(role, []).append({"pod": nom, "cpu": cpu, "memoire": mem})
        return res

    def redis(self):
        sortie = kube("-n", self.a.ns, "exec", "deploy/crm-redis", "--", "sh", "-c",
                      'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning info memory | grep -E "^used_memory_human|^used_memory_peak_human";'
                      ' redis-cli -a "$REDIS_PASSWORD" --no-auth-warning dbsize')
        return " ".join(l.strip() for l in sortie.splitlines())

    def jobs(self):
        """Jobs pris par le worker pendant la fenêtre : total par nom et pic à la minute."""
        par_nom, par_minute = collections.Counter(), collections.Counter()
        for p in json.loads(kube("-n", self.a.ns, "get", "pods", "-l", "app.kubernetes.io/component=worker", "-o", "json"))["items"]:
            texte = kube("-n", self.a.ns, "logs", p["metadata"]["name"], f"--since={self.a.fenetre}s", "--timestamps")
            for ligne in texte.splitlines():
                if m := DEBUT.search(ANSI.sub("", ligne)):
                    par_nom[m.group(1)] += 1
                    par_minute[ligne[:16]] += 1
        return {"total": sum(par_nom.values()), "pic_minute": max(par_minute.values(), default=0),
                "par_minute_moyen": round(sum(par_nom.values()) / max(self.a.fenetre / 60, 1), 1), "par_nom": dict(par_nom.most_common(12))}

    def releve(self, etiquette):
        print(f"--- {etiquette} : attente de la fenêtre ({self.a.fenetre} s)", flush=True)
        time.sleep(self.a.fenetre)
        base = self.sql(
            "select count(*) from core.workspace",
            "select pg_database_size('twenty')",
            "select count(*) from pg_class",
            "select count(*), coalesce(avg(s),0)::bigint, coalesce(max(s),0) from (select sum(pg_total_relation_size(c.oid)) s"
            " from pg_namespace n join pg_class c on c.relnamespace=n.oid where n.nspname like 'workspace_%' and c.relkind='r' group by n.nspname) x",
            "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname like 'workspace_%'",
            "select count(*) from pg_stat_activity where datname='twenty'")
        palier = {
            "etiquette": etiquette, "heure": time.strftime("%Y-%m-%d %H:%M:%S"),
            "base": {"espaces": int(base[0][0]), "taille_mo": round(int(base[1][0]) / 2**20, 1), "relations": int(base[2][0]),
                     "schemas": int(base[3][0]), "schema_moyen_mo": round(int(base[3][1]) / 2**20, 2),
                     "schema_max_mo": round(int(base[3][2]) / 2**20, 2), "relations_espaces": int(base[4][0]),
                     "connexions": int(base[5][0])},
            "pods": self.pods(), "redis": self.redis(), "jobs": self.jobs(),
            "latence": self.latence(self.espaces[0]) if self.espaces else None,
        }
        self.paliers.append(palier)
        print(json.dumps(palier, ensure_ascii=False), flush=True)
        (self.dossier / "paliers.json").write_text(json.dumps(self.paliers, ensure_ascii=False, indent=1))

    def activer(self, n):
        c, url, h = self.client(self.espaces[0])
        t = time.time()
        for i in range(0, n, 60):
            lot = [{"name": f"Capacité {i + j}", "domainName": {"primaryLinkUrl": f"https://capacite-{i + j}.invalid"}} for j in range(min(60, n - i))]
            code, texte, _ = c.http(url + "/rest/batch/companies", json.dumps(lot).encode(), h)
            if code not in (200, 201):
                raise ta.Echec(f"batch companies {code} : {texte[:160]}", 2)
        print(f"  {n} sociétés créées dans {self.espaces[0]} en {time.time() - t:.1f} s", flush=True)

    def jouer(self):
        self.releve("0 espace créé par l'outil")
        durees = []
        for cible in [int(x) for x in self.a.paliers.split(",")]:
            while len(self.espaces) < cible:
                durees.append(self.creer(cible))
            print(f"création : {len(durees)} espaces, médiane {statistics.median(durees):.1f} s, max {max(durees):.1f} s", flush=True)
            self.releve(f"{cible} espace(s) vide(s)")
        if self.a.actif:
            self.activer(self.a.actif)
            self.releve(f"{len(self.espaces)} espaces dont 1 actif ({self.a.actif} sociétés)")

    def ranger(self):
        if self.a.garder:
            print("gardés :", " ".join(self.espaces))
            return
        for e in self.espaces:
            r = subprocess.run(["twenty-admin", "--env", self.a.env, "jetable:retirer", e], capture_output=True, text=True, timeout=300)
            print(f"retrait {e} : code {r.returncode}", flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging",))
    p.add_argument("--ns", default="crm-staging")
    p.add_argument("--pg", default="bases/crm-staging-1")
    p.add_argument("--paliers", default="1,5,10")
    p.add_argument("--fenetre", type=int, default=300)
    p.add_argument("--actif", type=int, default=1000)
    p.add_argument("--garder", action="store_true")
    m = None
    try:
        m = Mesure(p.parse_args())
        print(f"dossier : {m.dossier}", flush=True)
        m.jouer()
    except (ta.Echec, subprocess.TimeoutExpired) as err:
        print(f"NON ABOUTI {err}")
        return 2
    finally:
        if m:
            m.ranger()
    print(f"MESURE RENDUE : {m.dossier}/paliers.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
