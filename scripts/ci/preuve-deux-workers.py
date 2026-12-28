#!/usr/bin/env python3
"""Preuve que le CRM tient plusieurs workers sans travail double, sur un namespace k3s et un espace jetable.

  preuve-deux-workers.py <espace jetable> [--env staging] [--ns crm-staging] [--pg bases/crm-staging-1] [--duree 3600]
                         [--par-vague 40] [--delai 3] [--dossier DIR] [--vagues A,B,C]

Prérequis : le Deployment crm-worker du namespace a au moins deux exemplaires prêts (valeurs-<env>.yaml).
Pendant --duree secondes :
  1. chaque occurrence de cron (job repeat:<nom>:<horodatage>) est prise une seule fois, sans trou, et par au moins deux
     workers au total (sinon l'essai ne prouve rien) ;
  2. trois vagues de webhooks vers un récepteur public lent (--delai s par livraison, sous les 5 s du job) :
     A témoin ; B un worker arrêté proprement (SIGTERM) en pleine livraison ; C un worker tué (kill -9 de node) en pleine
     livraison. Attendu : A et B sans double ni perte ; C sans perte, le job interrompu repris une seule fois ;
     D (--vagues D, --redis-ha <préfixe des pods>) : le maître Redis supprimé en pleine livraison. Refus, pertes et doubles
     sont des échecs, serveur et workers doivent se reconnecter seuls (vague E témoin, jouée juste après, sans perte ni double) ;
  3. mails (pilote logger) : aucun « Sent email to » répété ;
  4. connexions PostgreSQL et mémoire de chaque worker, chaque minute (connexions.tsv, memoire.tsv du dossier).
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import collections
import hashlib
import hmac
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlparse

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

KUBECTL = os.environ.get("KUBECTL", str(Path.home() / ".local/opt/k8s/kubectl"))
os.environ.setdefault("KUBECONFIG", str(Path.home() / ".kube/veridian.yaml"))
ETIQUETTE = "app.kubernetes.io/component=worker"
SECRET = secrets.token_hex(16)
RECUS = []
DELAI = [3.0]
ANSI = re.compile(r"\x1b\[[0-9;]*m")
DEBUT = re.compile(r"Processing job (\S+) with name (\S+) on queue (\S+)")
FIN = re.compile(r"Job (\S+) with name \S+ processed on queue (\S+)")
MAIL = re.compile(r"Sent email to: (.+)")


def kube(*args, timeout=60):
    r = subprocess.run([KUBECTL, *args], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise ta.Echec(f"kubectl {' '.join(args[:3])} : {r.stderr.strip()[:200]}", 2)
    return r.stdout


class Recepteur(BaseHTTPRequestHandler):
    def do_POST(self):
        corps = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        t = self.headers.get("X-Twenty-Webhook-Timestamp", "")
        attendu = hmac.new(SECRET.encode(), f"{t}:".encode() + corps, hashlib.sha256).hexdigest()
        try:
            charge = json.loads(corps)
        except ValueError:
            charge = {}
        charge["_evenement"] = self.headers.get("X-Veridian-Webhook-Event-Id")
        RECUS.append((time.time(), hmac.compare_digest(attendu, self.headers.get("X-Twenty-Webhook-Signature", "")), charge))
        time.sleep(DELAI[0])
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"recepteur-twenty-admin")

    def log_message(self, *args):
        pass


class Releve(threading.Thread):
    """Suit les logs de chaque exemplaire (pod, redémarrage) et relève mémoire et connexions chaque minute."""

    def __init__(self, a, dossier):
        super().__init__(daemon=True)
        self.a, self.dossier, self.suivis, self.ip, self.stop = a, dossier, {}, {}, threading.Event()
        self.vus = set()

    def pods(self):
        return json.loads(kube("-n", self.a.ns, "get", "pods", "-l", ETIQUETTE, "-o", "json"))["items"]

    def suivre(self):
        for p in self.pods():
            nom = p["metadata"]["name"]
            if p["status"].get("podIP"):
                self.ip[p["status"]["podIP"]] = nom
            for c in p["status"].get("containerStatuses") or []:
                if "running" not in (c.get("state") or {}):
                    continue
                cle = (nom, c["restartCount"])
                self.vus.add(cle)
                proc = self.suivis.get(cle)
                if proc is None or proc.poll() is not None:
                    # logs -f rejoue l'instance depuis son début : on réécrit son fichier, jamais de ligne en double
                    sortie = open(self.dossier / f"{nom}.{c['restartCount']}.log", "w")
                    self.suivis[cle] = subprocess.Popen([KUBECTL, "-n", self.a.ns, "logs", "-f", nom, "-c", c["name"]],
                                                        stdout=sortie, stderr=subprocess.DEVNULL)

    def mesurer(self):
        h = time.strftime("%H:%M:%S")
        try:
            for ligne in kube("-n", self.a.ns, "top", "pod", "-l", ETIQUETTE, "--no-headers").splitlines():
                nom, cpu, mem = ligne.split()[:3]
                with open(self.dossier / "memoire.tsv", "a") as f:
                    f.write(f"{h}\t{nom}\t{cpu}\t{mem}\n")
        except (ta.Echec, ValueError, subprocess.TimeoutExpired) as e:
            print("mesure mémoire :", e, flush=True)
        ns, pod = self.a.pg.split("/")
        q = "select coalesce(host(client_addr),'local'), state, count(*) from pg_stat_activity where datname='twenty' group by 1,2"
        try:
            for ligne in kube("-n", ns, "exec", pod, "-c", "postgres", "--", "psql", "-U", "postgres", "-At", "-F", "\t", "-c", q).splitlines():
                ip, etat, n = ligne.split("\t")
                with open(self.dossier / "connexions.tsv", "a") as f:
                    f.write(f"{h}\t{self.ip.get(ip, ip)}\t{etat}\t{n}\n")
        except (ta.Echec, ValueError, subprocess.TimeoutExpired) as e:
            print("mesure connexions :", e, flush=True)

    def run(self):
        dernier = 0
        while not self.stop.is_set():
            try:
                self.suivre()
                if time.time() - dernier >= 60:
                    dernier = time.time()
                    self.mesurer()
            except (ta.Echec, subprocess.TimeoutExpired) as e:
                print("relevé :", e, flush=True)
            self.stop.wait(5)
        time.sleep(5)
        for proc in self.suivis.values():
            proc.terminate()


def lire_logs(dossier):
    """jobId -> [(instance, termine)], mails -> compte, instances -> jobs pris."""
    jobs, mails = collections.defaultdict(list), collections.Counter()
    for f in sorted(dossier.glob("*.log")):
        instance, ouverts = f.stem, {}
        for ligne in f.read_text(errors="replace").splitlines():
            ligne = ANSI.sub("", ligne)
            # chaque file numérote ses jobs à partir de 1 : l'identifiant seul confond deux files
            cle = lambda m, file: m.group(1) if m.group(1).startswith("repeat:") else f"{file}#{m.group(1)}"
            if m := DEBUT.search(ligne):
                j = cle(m, m.group(3))
                ouverts[j] = len(jobs[j])
                jobs[j].append([instance, False, m.group(2)])
            elif m := FIN.search(ligne):
                i = ouverts.get(cle(m, m.group(2)))
                if i is not None:
                    jobs[cle(m, m.group(2))][i][1] = True
            elif m := MAIL.search(ligne):
                mails[m.group(1).strip()] += 1
    return jobs, mails


class Essai:
    def __init__(self, a):
        self.a, self.echecs, self.non_aboutis, self.webhook = a, [], [], None
        v = ta.lire_creds()
        p = ta.prefixe(a.env, a.espace)
        if not v.get(f"{p}_JETABLE_TENANT_ID"):
            raise ta.Echec(f"{a.espace} n'est pas un jetable rangé : refus", 2)
        self.c, self.url = ta.Client(a.env), v[f"{p}_API_URL"]
        self.h = {"Content-Type": "application/json", "Authorization": f"Bearer {v[f'{p}_API_KEY']}"}
        self.dossier = Path(a.dossier or f"/tmp/preuve-deux-workers-{time.strftime('%Y%m%d-%H%M%S')}")
        self.dossier.mkdir(parents=True, exist_ok=True)
        self.vagues, self.coups, self.refus = {}, {}, []
        self.marque = f"Essai workers {secrets.token_hex(3)}"   # nom unique : la recherche en base ne voit que cet essai

    def controle(self, nom, ok, detail=""):
        print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
        if not ok:
            self.echecs.append(nom)

    def non_abouti(self, nom, detail):
        print(f"NON ABOUTI {nom} : {detail}", flush=True)
        self.non_aboutis.append(nom)

    def gql(self, requete, variables=None):
        code, texte, _ = self.c.http(self.url + "/metadata", json.dumps({"query": requete, "variables": variables or {}}).encode(), self.h)
        d = json.loads(texte) if texte.startswith("{") else {}
        if code != 200 or d.get("errors"):
            raise ta.Echec(f"/metadata {code} : {(d.get('errors') or [{}])[0].get('message', texte[:120])}", 2)
        return d["data"]

    def fiches(self, nom):
        code, texte, _ = self.c.http(f"{self.url}/rest/companies?filter=" + quote(f'name[eq]:"{nom}"'), None, self.h, "GET")
        if code != 200:
            raise ta.Echec(f"recherche de {nom} : {code} {texte[:120]}", 2)
        return json.loads(texte)["data"]["companies"]

    def historiques(self, ids):
        vues = collections.Counter()
        for i in range(0, len(ids), 50):
            code, texte, _ = self.c.http(f"{self.url}/rest/timelineActivities?limit=200&filter=" + quote(f"targetCompanyId[in]:[{','.join(ids[i:i + 50])}]"),
                                         None, self.h, "GET")
            if code != 200:
                raise ta.Echec(f"lecture de l'historique : {code} {texte[:120]}", 2)
            vues.update(x["targetCompanyId"] for x in json.loads(texte)["data"]["timelineActivities"])
        return vues

    def actif(self, releve):
        """Un exemplaire qui livre un webhook en ce moment (Processing sans processed), et son instance."""
        for (nom, n), proc in releve.suivis.items():
            if proc.poll() is not None:
                continue
            ouverts = {}
            for ligne in (self.dossier / f"{nom}.{n}.log").read_text(errors="replace").splitlines()[-400:]:
                ligne = ANSI.sub("", ligne)
                if (m := DEBUT.search(ligne)) and m.group(2) == "CallWebhookJob":
                    ouverts[m.group(1)] = True
                elif m := FIN.search(ligne):
                    ouverts.pop(m.group(1), None)
            if ouverts:
                return nom, n
        return None

    def maitre(self):
        for i in range(3):
            pod = f"{self.a.redis_ha}-{i}"
            r = subprocess.run([KUBECTL, "-n", self.a.ns, "exec", pod, "-c", "redis", "--", "sh", "-c",
                                'REDISCLI_AUTH="$AUTH" redis-cli info replication'], capture_output=True, text=True, timeout=30)
            if "role:master" in r.stdout:
                return pod
        return None

    def tuer_maitre(self):
        pod = self.maitre()
        if not pod:
            raise ta.Echec("aucun maître Redis trouvé", 2)
        t = time.time()
        force = [] if self.a.arret_normal else ["--grace-period=0", "--force"]
        kube("-n", self.a.ns, "delete", "pod", pod, *force, "--wait=false")
        self.coups["D"] = ("maitre-redis", pod, t)
        print(f"vague D : maître {pod} supprimé en pleine livraison", flush=True)

        def suivre():
            while time.time() - t < 180:
                time.sleep(1)
                try:
                    nouveau = self.maitre()
                except subprocess.TimeoutExpired:
                    continue
                if nouveau and nouveau != pod:
                    print(f"vague D : nouveau maître {nouveau} vu après {time.time() - t:.0f} s", flush=True)
                    return
            print("vague D : aucun nouveau maître en 180 s", flush=True)
        threading.Thread(target=suivre, daemon=True).start()

    def vague(self, lettre, releve, coup=None):
        debut = len(RECUS)
        ids, durees = [], []

        def creer(i):
            if coup == "maitre-redis" and i == self.a.par_vague // 3:
                self.tuer_maitre()
            t = time.time()
            code, texte, _ = self.c.http(self.url + "/rest/companies", json.dumps({"name": f"{self.marque} {lettre} {i}"}).encode(), self.h)
            durees.append((time.time() - t) * 1000)
            if code == 429:
                raise ta.Echec("limite d'appels de la clé atteinte (100 par minute) : baisser --par-vague, ce refus ne dit rien de Redis", 2)
            if code == 201:
                ids.append(json.loads(texte)["data"]["createCompany"]["id"])
            elif lettre == "D":
                self.refus.append((f"{self.marque} {lettre} {i}", code, texte[:160]))
                time.sleep(1)
            else:
                raise ta.Echec(f"création société {code} : {texte[:120]}", 2)

        with ThreadPoolExecutor(self.a.paralleles) as groupe:
            list(groupe.map(creer, range(self.a.par_vague)))
        self.vagues[lettre] = set(ids)
        d = sorted(durees)
        print(f"vague {lettre} : {len(ids)} sociétés créées, durée médiane {d[len(d) // 2]:.0f} ms, p95 {d[int(len(d) * .95)]:.0f} ms, "
              f"maximum {d[-1]:.0f} ms", flush=True)
        if coup and coup != "maitre-redis":
            fin = time.time() + 90
            cible = None
            while time.time() < fin and not (cible := self.actif(releve)):
                time.sleep(0.5)
            if not cible:
                self.non_abouti(f"vague {lettre}", "aucun worker vu en pleine livraison")
            else:
                nom, n = cible
                if coup == "sigterm":
                    kube("-n", self.a.ns, "delete", "pod", nom, "--wait=false")
                else:
                    kube("-n", self.a.ns, "exec", nom, "--", "sh", "-c",
                         "for p in /proc/[0-9]*; do grep -q 'dist/queue-worke[r]' $p/cmdline 2>/dev/null && kill -9 ${p#/proc/}; done; true")
                self.coups[lettre] = (coup, f"{nom}.{n}", time.time())
                print(f"vague {lettre} : {coup} sur {nom} (instance {n}) en pleine livraison", flush=True)
        fin = time.time() + self.a.par_vague * DELAI[0] + 240
        while time.time() < fin and not self.vagues[lettre] <= {self.id_recu(c) for _, _, c in RECUS[debut:]}:
            time.sleep(2)
        time.sleep(200 if coup == "kill9" else 45)  # verrou de 120 s, contrôle des jobs bloqués toutes les 30 s

    @staticmethod
    def id_recu(charge):
        return ((charge or {}).get("record") or {}).get("id")

    def jouer(self):
        DELAI[0] = self.a.delai
        pods = [p for p in json.loads(kube("-n", self.a.ns, "get", "pods", "-l", ETIQUETTE, "-o", "json"))["items"]
                if all(c.get("ready") for c in p["status"].get("containerStatuses") or [{}])]
        if len(pods) < (1 if set(self.a.vagues.split(",")) <= {"D", "E"} else 2):
            raise ta.Echec(f"{len(pods)} worker prêt dans {self.a.ns} : il en faut deux (valeurs-{self.a.env}.yaml)", 2)
        releve = Releve(self.a, self.dossier)
        releve.start()
        t0 = time.time()
        serveur = ThreadingHTTPServer(("127.0.0.1", 0), Recepteur)
        threading.Thread(target=serveur.serve_forever, daemon=True).start()
        proc, url = ta._tunnel(serveur.server_address[1])
        try:
            for _ in range(45):
                try:
                    with urllib.request.urlopen(url, timeout=10) as r:
                        if r.read() == b"recepteur-twenty-admin":
                            break
                except Exception:
                    pass
                time.sleep(2)
            else:
                raise ta.Echec("le tunnel ne joint pas le récepteur en 90 s", 2)
            ta._attendre_dns(urlparse(url).hostname)
            role = next(r["id"] for r in self.gql("{getRoles{id label}}")["getRoles"] if r["label"] == "Admin")
            self.webhook = self.gql("mutation($i:CreateWebhookInput!){createWebhook(input:$i){id}}", {"i": {
                "roleId": role, "targetUrl": f"{url}/essai", "operations": ["company.created"], "secret": SECRET}})["createWebhook"]["id"]
            time.sleep(5)
            for lettre in self.a.vagues.split(","):
                self.vague(lettre, releve, {"B": "sigterm", "C": "kill9", "D": "maitre-redis"}.get(lettre))
            reste = self.a.duree - (time.time() - t0)
            print(f"vagues jouées ; relevé des crons jusqu'au bout de l'heure ({int(max(reste, 0))} s)", flush=True)
            time.sleep(max(reste, 0))
        finally:
            releve.stop.set()
            releve.join(30)
            proc.terminate()
            serveur.shutdown()
        self.juger(releve)

    def juger(self, releve):
        jobs, mails = lire_logs(self.dossier)
        tues = {inst for coup, inst, _ in self.coups.values() if coup == "kill9"}
        doubles = {j: p for j, p in jobs.items() if len(p) > 1}
        repris = {j: p for j, p in doubles.items() if len(p) == 2
                  and sorted((x[0] in tues and not x[1], x[0] not in tues) for x in p) == [(False, True), (True, False)]}
        autres = {j: [x[0] for x in p] for j, p in doubles.items() if j not in repris}
        print(f"jobs relevés : {len(jobs)} ; instances : {sorted({x[0] for p in jobs.values() for x in p})}", flush=True)
        self.controle("aucun job pris deux fois hors reprise après kill -9", not autres, str(list(autres.items())[:5]))

        crons = collections.defaultdict(set)
        for j, p in jobs.items():
            if j.startswith("repeat:"):
                _, nom, ts = j.rsplit(":", 2) if j.count(":") >= 2 else (None, j, "0")
                crons[nom].add(int(ts))
        preneurs = {x[0].rsplit(".", 1)[0] for j, p in jobs.items() if j.startswith("repeat:") for x in p}
        if not set(self.a.vagues.split(",")) <= {"D", "E"}:
            self.controle("les crons sont pris par au moins deux workers", len(preneurs) >= 2, str(sorted(preneurs)))
        trous = {}
        for nom, ts in crons.items():
            ts = sorted(ts)
            if len(ts) < 3:
                continue
            pas = collections.Counter(b - a for a, b in zip(ts, ts[1:])).most_common(1)[0][0]
            manque = [b for a, b in zip(ts, ts[1:]) if b - a > pas * 1.5]
            if manque:
                trous[nom] = len(manque)
        print(f"crons relevés : {len(crons)} noms, {sum(map(len, crons.values()))} occurrences", flush=True)
        self.controle("aucune occurrence de cron sautée", not trous, str(trous))

        jetes = sum(int(n) for f in self.dossier.glob("*.log") for n in re.findall(r"Dropped (\d+) webhook calls", f.read_text(errors="replace")))
        if jetes:
            self.non_abouti("limite de débit des webhooks", f"{jetes} appels jetés par WEBHOOK_CALL_RATE_LIMITING_LIMIT : les pertes ne prouvent rien")
        mal = [c for _, ok, c in RECUS if not ok]
        self.controle("toutes les livraisons sont signées", not mal, f"{len(mal)} non signées")
        anonymes = [c for _, ok, c in RECUS if ok and not c.get("_evenement")]
        self.controle("chaque webhook porte son identifiant d'événement", not anonymes, f"{len(anonymes)} sans identifiant sur {len(RECUS)}")
        recus = collections.Counter(self.id_recu(c) for _, ok, c in RECUS if ok)
        for lettre, ids in self.vagues.items():
            perdus = [i for i in ids if recus[i] == 0]
            deux = [i for i in ids if recus[i] > 1]
            if deux:
                empreintes = [{c.get("_evenement") for _, ok, c in RECUS if ok and self.id_recu(c) == i} for i in deux]
                self.controle(f"vague {lettre} : le destinataire reconnaît chaque doublon", all(len(e) == 1 and None not in e for e in empreintes),
                              f"{len(deux)} doublon(s)")
            historiques = self.historiques(sorted(ids))
            muettes = [i for i in ids if not historiques[i]]
            print(f"MESURE vague {lettre} : {sum(n > 1 for n in historiques.values())} fiche(s) à l'historique en double", flush=True)
            self.controle(f"vague {lettre} : chaque fiche a son historique", not muettes, f"{len(muettes)} sur {len(ids)} sans historique")
            if lettre == "D":
                print(f"MESURE vague D : {len(ids)} sociétés acceptées, {len(self.refus)} refusées pendant la bascule, "
                      f"{len(perdus)} livraisons perdues, {len(deux)} répétées", flush=True)
                for nom, code, texte in self.refus:
                    print(f"  refus {nom} : {code} {texte}", flush=True)
                ecrites = [nom for nom, _, _ in self.refus if self.fiches(nom)]
                print(f"MESURE vague D : {len(ecrites)} création(s) refusée(s) mais écrite(s) en base : {ecrites}", flush=True)
                self.controle("vague D : aucune création refusée", not self.refus, f"{len(self.refus)} refusées")
                self.controle("vague D : aucune livraison perdue", not perdus, f"{len(perdus)} perdues")
                self.controle("vague D : aucune livraison répétée", not deux, f"{len(deux)} répétées")
                continue
            self.controle(f"vague {lettre} : aucune livraison perdue", not perdus, f"{len(perdus)} perdues")
            if lettre == "C":
                self.controle("vague C : au plus une livraison répétée, une seule fois", len(deux) <= 1 and all(recus[i] == 2 for i in deux),
                              f"{len(deux)} répétée(s)")
                if not any(p[1][2] == "CallWebhookJob" for p in repris.values()):
                    self.non_abouti("vague C", "aucun webhook interrompu puis repris n'a été vu")
                else:
                    print(f"vague C : job(s) repris une fois : {[ (j, [x[0] for x in p]) for j, p in repris.items()]}", flush=True)
            else:
                self.controle(f"vague {lettre} : aucune livraison répétée", not deux, f"{len(deux)} répétée(s)")
        if "B" in self.coups:
            _, inst, _ = self.coups["B"]
            fini = [j for j, p in jobs.items() if any(x[0] == inst and x[2] == "CallWebhookJob" and x[1] for x in p)]
            ouvert = [j for j, p in jobs.items() if any(x[0] == inst and not x[1] for x in p)]
            self.controle("vague B : le worker arrêté finit ses jobs avant de sortir", not ouvert, f"ouverts {ouvert[:3]}, finis {len(fini)}")
        repetes = {k: n for k, n in mails.items() if n > 1}
        self.controle("aucun mail envoyé deux fois (pilote logger)", not repetes, f"{len(mails)} mails, répétés {repetes}")
        print(f"maximum des connexions par client : {self.maxima('connexions.tsv', somme=True)}", flush=True)
        print(f"maximum de mémoire par worker (Mi) : {self.maxima('memoire.tsv', somme=False)}", flush=True)

    def maxima(self, nom, somme):
        """connexions.tsv : heure, client, état, n (sommé par minute) ; memoire.tsv : heure, pod, cpu, mémoire."""
        f, cumul = self.dossier / nom, collections.defaultdict(int)
        for ligne in (f.read_text().splitlines() if f.exists() else []):
            heure, qui, *_, val = ligne.split("\t")
            n = int(re.sub(r"\D", "", val) or 0)
            cumul[(qui, heure)] = cumul[(qui, heure)] + n if somme else max(cumul[(qui, heure)], n)
        maxi = collections.defaultdict(int)
        for (qui, _), n in cumul.items():
            maxi[qui] = max(maxi[qui], n)
        return dict(sorted(maxi.items()))

    def ranger(self):
        if self.webhook:
            try:
                self.gql("mutation($i:UUID!){deleteWebhook(id:$i){id}}", {"i": self.webhook})
            except ta.Echec as e:
                print("rangement :", e, flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("espace")
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    p.add_argument("--ns", default="crm-staging")
    p.add_argument("--pg", default="bases/crm-staging-1")
    p.add_argument("--duree", type=int, default=3600)
    p.add_argument("--par-vague", type=int, default=40)
    p.add_argument("--delai", type=float, default=3)
    p.add_argument("--dossier")
    p.add_argument("--paralleles", type=int, default=1, help="créations simultanées")
    p.add_argument("--vagues", default="A,B,C")
    p.add_argument("--arret-normal", action="store_true", help="arrêter le maître Redis comme un vidage de machine, sans --force")
    p.add_argument("--redis-ha", default="crm-staging-redis-ha-server")
    e = None
    try:
        e = Essai(p.parse_args())
        print(f"dossier : {e.dossier}", flush=True)
        if any(e.dossier.glob("*.log")):
            raise ta.Echec("dossier déjà rempli : les journaux d'un essai précédent fausseraient le compte", 2)
        e.jouer()
    except ta.Echec as err:
        print(f"{'NON ABOUTI' if err.code == 2 else 'ECHEC'} {err}")
        return err.code
    finally:
        if e:
            e.ranger()
    if e.echecs:
        print(f"FAUX : {len(e.echecs)} contrôle(s) : {', '.join(e.echecs)}")
        return 1
    if e.non_aboutis:
        print(f"NON ABOUTI : {', '.join(e.non_aboutis)}")
        return 2
    print(f"VRAI : vagues {e.a.vagues}, chaque travail accepté fait une fois, la reprise après un arrêt brutal une seule fois")
    return 0


if __name__ == "__main__":
    sys.exit(main())
