#!/usr/bin/env python3
"""Preuve de l'envoi de mail avec un worker arrêté au milieu, en préprod, vers un serveur SMTP d'épreuve qui compte tout.

  preuve-mail-worker.py --installer | --retirer        pose ou retire le serveur d'épreuve (pod et service puits-mail)
  preuve-mail-worker.py [--ns crm-staging] [--mails 6] [--delai 6]

Prérequis : puits-mail posé, deux workers prêts, et le worker en EMAIL_DRIVER=smtp, EMAIL_SMTP_HOST=puits-mail,
EMAIL_SMTP_PORT=2525, EMAIL_SMTP_NO_TLS=true (valeurs-staging.yaml). Aucun mail ne sort du cluster.
Les jobs sont posés dans email-queue comme le fait EmailService (4 essais). Le puits accepte chaque message, l'écrit dans son
journal, puis attend --delai s avant de répondre « 250 » : c'est la fenêtre où un arrêt brutal fait repartir un mail déjà pris.
  A témoin ; B worker arrêté proprement (SIGTERM) pendant l'envoi ; C worker tué (kill -9) pendant l'envoi.
Attendu : A et B, chaque mail reçu une fois. C : aucun mail perdu ; un mail reçu deux fois l'est sous le MÊME Message-ID, donc
reconnaissable par la boîte destinataire comme un seul message.
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import collections
import json
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path

KUBECTL = os.environ.get("KUBECTL", str(Path.home() / ".local/opt/k8s/kubectl"))
os.environ.setdefault("KUBECONFIG", str(Path.home() / ".kube/veridian.yaml"))
PUITS = r'''
import asyncio, os, re, time
DELAI = float(os.environ.get("DELAI", "6"))
async def client(r, w):
    async def dire(t):
        w.write((t + "\r\n").encode()); await w.drain()
    try:
        await dire("220 puits-mail")
        while (l := await r.readline()):
            c = l.decode(errors="replace").strip().upper()
            if c.startswith("EHLO") or c.startswith("HELO"): await dire("250 puits-mail")
            elif c.startswith("DATA"):
                await dire("354 fin par un point"); corps = []
                while (x := await r.readline()) and x.rstrip(b"\r\n") != b".": corps.append(x.decode(errors="replace"))
                t = "".join(corps); g = lambda n: (re.search(rf"^{n}: *(.*)$", t, re.M | re.I) or [None, "?"])[1].strip()
                print("RECU", g("Subject"), g("Message-ID"), flush=True)
                await asyncio.sleep(DELAI); await dire("250 pris")
            elif c.startswith("QUIT"): await dire("221 fin"); break
            else: await dire("250 ok")
    except (ConnectionError, asyncio.IncompleteReadError): pass
    finally: w.close()
async def main():
    s = await asyncio.start_server(client, "0.0.0.0", 2525)
    print("PRET", flush=True)
    async with s: await s.serve_forever()
asyncio.run(main())
'''
POSER = r'''
const {Queue}=require("bullmq");const Redis=require("ioredis");
(async()=>{const sujets=JSON.parse(process.argv[1]);const c=new Redis(process.env.REDIS_URL,{maxRetriesPerRequest:null});
const q=new Queue("email-queue",{connection:c});
for(const s of sujets)await q.add("EmailSenderJob",{from:"noreply@veridian.site",to:"e2e-puits@test.veridian.site",subject:s,text:"épreuve",messageId:process.argv[2]==="1"?"<"+s+"@"+"crm.veridian.site>":undefined},{attempts:4,backoff:{type:"exponential",delay:5000,jitter:0.5},removeOnComplete:true});
await q.close();c.disconnect();console.log("poses",sujets.length)})().catch(e=>{console.error(String(e));process.exit(1)})
'''


class NonAbouti(Exception):
    pass


def kube(*args, entree=None, timeout=90):
    r = subprocess.run([KUBECTL, *args], input=entree, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise NonAbouti(f"kubectl {' '.join(args[:4])} : {r.stderr.strip()[:200]}")
    return r.stdout


def manifeste(ns, delai):
    etiquettes = {"app": "puits-mail", "veridian.site/client": "veridian", "veridian.site/criticite": "jetable", "veridian.site/domaine": "saas",
                  "veridian.site/environnement": "staging", "veridian.site/produit": "crm"}
    pod = {"apiVersion": "v1", "kind": "Pod", "metadata": {"name": "puits-mail", "namespace": ns, "labels": etiquettes}, "spec": {
        "priorityClassName": "veridian-staging", "automountServiceAccountToken": False, "affinity": {"nodeAffinity": {"requiredDuringSchedulingIgnoredDuringExecution": {
            "nodeSelectorTerms": [{"matchExpressions": [{"key": "veridian.site/role-lot", "operator": "In", "values": ["true"]}]}]}}},
        "securityContext": {"runAsNonRoot": True, "runAsUser": 65534, "seccompProfile": {"type": "RuntimeDefault"}},
        "containers": [{"name": "puits", "image": "docker.io/library/python:3.12-alpine", "command": ["python", "-u", "-c", PUITS],
                        "env": [{"name": "DELAI", "value": str(delai)}], "ports": [{"containerPort": 2525}],
                        "securityContext": {"allowPrivilegeEscalation": False, "readOnlyRootFilesystem": True, "capabilities": {"drop": ["ALL"]}},
                        "resources": {"requests": {"cpu": "10m", "memory": "32Mi"}, "limits": {"memory": "64Mi"}}}]}}
    service = {"apiVersion": "v1", "kind": "Service", "metadata": {"name": "puits-mail", "namespace": ns, "labels": etiquettes},
               "spec": {"selector": {"app": "puits-mail"}, "ports": [{"port": 2525}]}}
    return json.dumps({"apiVersion": "v1", "kind": "List", "items": [pod, service]})


class Epreuve:
    def __init__(self, a):
        self.a, self.echecs, self.non_aboutis = a, [], []

    def controle(self, nom, ok, detail=""):
        print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
        if not ok:
            self.echecs.append(nom)

    def workers(self):
        pods = json.loads(kube("-n", self.a.ns, "get", "pods", "-l", "app.kubernetes.io/component=worker", "-o", "json"))["items"]
        return [p["metadata"]["name"] for p in pods if not p["metadata"].get("deletionTimestamp")
                and all(c.get("ready") for c in p["status"].get("containerStatuses") or [{}])]

    def recus(self, marque):
        vus = collections.defaultdict(list)
        for ligne in kube("-n", self.a.ns, "logs", "puits-mail").splitlines():
            if ligne.startswith(f"RECU {marque}"):
                _, sujet, ident = ligne.split(" ", 2)
                vus[sujet].append(ident)
        return vus

    def vague(self, lettre, coup=None):
        marque = f"mail-{lettre}-{uuid.uuid4().hex[:8]}"
        sujets = [f"{marque}-{i}" for i in range(self.a.mails)]
        pod = self.workers()[0]
        kube("-n", self.a.ns, "exec", pod, "--", "node", "-e", POSER, json.dumps(sujets), "1" if self.a.ident_fixe else "0")
        if coup:
            fin, cible = time.time() + 60, None
            while time.time() < fin and not cible:
                for w in self.workers():
                    journal = kube("-n", self.a.ns, "logs", w, "--since=60s")
                    pris = journal.count("with name EmailSenderJob on queue") - journal.count("with name EmailSenderJob processed")
                    if pris > 0 and self.recus(marque):
                        cible = w
                        break
                time.sleep(0.5)
            if not cible:
                self.non_aboutis.append(f"vague {lettre}")
                print(f"NON ABOUTI vague {lettre} : aucun worker vu en plein envoi", flush=True)
            elif coup == "sigterm":
                kube("-n", self.a.ns, "delete", "pod", cible, "--wait=false")
            else:
                kube("-n", self.a.ns, "exec", cible, "--", "sh", "-c",
                     "for p in /proc/[0-9]*; do grep -q 'dist/queue-worke[r]' $p/cmdline 2>/dev/null && kill -9 ${p#/proc/}; done; true")
            print(f"vague {lettre} : {coup} sur {cible}", flush=True)
        fin = time.time() + self.a.mails * self.a.delai + 60
        while time.time() < fin and len(self.recus(marque)) < len(sujets):
            time.sleep(3)
        time.sleep(200 if coup == "kill9" else self.a.delai + 15)  # verrou de 120 s puis contrôle des jobs bloqués
        vus = self.recus(marque)
        doubles = {s: i for s, i in vus.items() if len(i) > 1}
        self.controle(f"vague {lettre} : aucun mail perdu", len(vus) == len(sujets), f"{len(vus)} reçus sur {len(sujets)}")
        if coup == "kill9":
            print(f"MESURE vague {lettre} : {len(doubles)} mail(s) reçu(s) deux fois", flush=True)
            if not doubles:
                self.non_aboutis.append("vague C sans doublon : l'arrêt n'est pas tombé dans la fenêtre")
            self.controle(f"vague {lettre} : un doublon garde son Message-ID", all(len(set(i)) == 1 for i in doubles.values()), str(doubles))
        else:
            self.controle(f"vague {lettre} : aucun mail en double", not doubles, str(doubles))

    def jouer(self):
        if len(self.workers()) < 2:
            raise NonAbouti("il faut deux workers prêts")
        if "PRET" not in kube("-n", self.a.ns, "logs", "puits-mail"):
            raise NonAbouti("puits-mail pas prêt")
        self.vague("A")
        self.vague("B", "sigterm")
        fin = time.time() + 240
        while time.time() < fin and len(self.workers()) < 2:
            time.sleep(5)
        self.vague("C", "kill9")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--ns", default="crm-staging")
    p.add_argument("--mails", type=int, default=6)
    p.add_argument("--delai", type=float, default=6)
    p.add_argument("--sans-ident", dest="ident_fixe", action="store_false", help="sabotage : pas de Message-ID à la mise en file")
    p.add_argument("--installer", action="store_true")
    p.add_argument("--retirer", action="store_true")
    a = p.parse_args()
    try:
        if a.installer:
            print(kube("apply", "-f", "-", entree=manifeste(a.ns, a.delai)))
            print(kube("-n", a.ns, "wait", "--for=condition=Ready", "pod/puits-mail", "--timeout=80s"))
            return 0
        if a.retirer:
            print(kube("-n", a.ns, "delete", "pod/puits-mail", "service/puits-mail", "--ignore-not-found"))
            return 0
        e = Epreuve(a)
        e.jouer()
    except (NonAbouti, subprocess.TimeoutExpired) as err:
        print(f"NON ABOUTI {err}")
        return 2
    if e.echecs:
        print(f"FAUX : {', '.join(e.echecs)}")
        return 1
    if e.non_aboutis:
        print(f"NON ABOUTI : {', '.join(e.non_aboutis)}")
        return 2
    print("VRAI : aucun mail perdu, aucun double hors arrêt brutal, et ce double garde son identifiant")
    return 0


if __name__ == "__main__":
    sys.exit(main())
