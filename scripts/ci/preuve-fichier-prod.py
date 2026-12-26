#!/usr/bin/env python3
"""Preuve qu'un fichier de prod se lit et se télécharge depuis la page de son espace, sans ouvrir de session de membre.

  preuve-fichier-prod.py <espace> <objet pluriel> <id de la fiche> <champ fichiers> <dossier>

La clé API rangée de l'espace lit la fiche : l'URL signée du fichier doit porter l'hôte de l'espace. Puis Chromium (node02)
charge la vraie réponse de <hôte de l'espace>/objects/<objet> avec ses en-têtes, CSP comprise, mais avec un corps vide : le
script de l'application, qui renvoie un visiteur sans session vers la page de connexion, ne tourne pas. Depuis ce document :
fetch() 200 du fichier entier (connect-src), son lu (media-src). Une violation de CSP est un échec. La CSP n'est jamais touchée.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import json
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

VENV = "$HOME/.cache/veridian-parcours-venv/bin/python"
NAVIGATEUR = r'''
import json, re, sys
from playwright.sync_api import sync_playwright
e = json.loads(sys.stdin.read()); csp = []
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    page = b.new_page(viewport={"width": 900, "height": 420})
    page.on("console", lambda m: csp.append(m.text) if "Content Security Policy" in m.text or "Refused to" in m.text else None)

    def sans_script(route):
        vraie = route.fetch()
        route.fulfill(response=vraie, body="<!doctype html><html><head><meta charset=utf-8></head><body></body></html>")

    page.route(e["page"], sans_script)
    rep = page.goto(e["page"], wait_until="domcontentloaded", timeout=90000)
    doc = {"url": page.url, "statut": rep.status,
           "csp": [h["value"].split("script-src")[0] + "… media-src " + (re.search(r"media-src ([^;]*)", h["value"]) or [None, "?"])[1]
                   + " ; connect-src " + (re.search(r"connect-src ([^;]*)", h["value"]) or [None, "?"])[1]
                   for h in rep.headers_array() if h["name"].lower() == "content-security-policy" and "default-src" in h["value"]]}
    r = page.evaluate("""async (url) => {
      const r = {};
      try { const rep = await fetch(url); r.statut = rep.status; r.type = rep.headers.get('content-type'); r.octets = (await rep.arrayBuffer()).byteLength; }
      catch (x) { r.fetch = String(x); }
      document.body.innerHTML = '<h2 style="font-family:sans-serif">20261219_161702_in.ogg, lu depuis ' + location.host + '</h2><audio id="a" controls style="width:860px"></audio><p id="p" style="font-family:sans-serif"></p>';
      r.son = await new Promise((ok) => {
        const a = document.getElementById('a'); let fin = false; const rendre = (v) => { if (!fin) { fin = true; ok(v); } };
        a.onloadedmetadata = async () => { try { a.muted = true; a.currentTime = 30; await a.play(); } catch (x) { return rendre({ duree: a.duration, erreur: String(x) }); }
          setTimeout(() => { document.getElementById('p').textContent = 'Durée ' + Math.round(a.duration) + ' s, lecture en cours à ' + a.currentTime.toFixed(1) + ' s'; rendre({ duree: a.duration, lu: a.currentTime }); }, 3000); };
        a.onerror = () => rendre({ erreur: 'media ' + (a.error && a.error.code) });
        a.src = url; setTimeout(() => rendre({ erreur: 'délai' }), 60000);
      });
      return r;
    }""", e["url"])
    page.screenshot(path="/tmp/preuve-fichier-prod.png")
    r["document"] = doc
    r["csp"] = [re.sub(r"token=[^&'\" ]+", "token=…", c)[:200] for c in csp]
    print(json.dumps(r))
    b.close()
'''


def main():
    espace, objet, fiche, champ, dossier = sys.argv[1:6]
    v = ta.lire_creds()
    p = ta.prefixe("prod", espace)
    req = urllib.request.Request(f"{v[f'{p}_API_URL']}/rest/{objet}/{fiche}", headers={"Authorization": f"Bearer {v[f'{p}_API_KEY']}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as rep:
            code, texte = rep.status, rep.read().decode()
    except urllib.error.HTTPError as err:
        code, texte = err.code, ""
    if code != 200:
        print(f"NON ABOUTI : lecture de la fiche {code}")
        return 2
    fichiers = (next(iter(json.loads(texte)["data"].values())) or {}).get(champ) or []
    url = (fichiers[0] if fichiers else {}).get("url")
    if not url:
        print(f"NON ABOUTI : aucun fichier signé dans {champ}")
        return 2
    origine = f"https://{espace}.{urlparse(ta.ENVS['prod'][0]).hostname}"
    echecs = []

    def controle(nom, ok, detail=""):
        print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
        if not ok:
            echecs.append(nom)

    controle("l'URL signée porte l'hôte de l'espace", urlparse(url).netloc == urlparse(origine).netloc, f"{urlparse(url).netloc} pour {urlparse(origine).netloc}")
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False) as f:
        f.write(NAVIGATEUR)
    if subprocess.run(["scp", "-q", f.name, "node02:/tmp/preuve-fichier-prod-navigateur.py"]).returncode != 0:
        print("NON ABOUTI : node02 injoignable")
        return 2
    Path(f.name).unlink()
    r = subprocess.run(["ssh", "-o", "ConnectTimeout=10", "node02", f"nice -n 10 {VENV} /tmp/preuve-fichier-prod-navigateur.py"],
                       input=json.dumps({"page": f"{origine}/objects/{objet}", "url": url}), text=True, capture_output=True, timeout=600)
    try:
        res = json.loads(r.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        print(f"NON ABOUTI : {r.stderr[-400:]}")
        return 2
    Path(dossier).mkdir(parents=True, exist_ok=True)
    subprocess.run(["scp", "-q", "node02:/tmp/preuve-fichier-prod.png", dossier])
    d = res.get("document") or {}
    print(f"document : {d.get('url')} statut {d.get('statut')} CSP {d.get('csp')}", flush=True)
    controle("le document est la page de l'espace", urlparse(d.get("url") or "").netloc == urlparse(origine).netloc and d.get("statut") == 200, d.get("url", ""))
    controle(f"téléchargement depuis la page : {res.get('statut')} ({res.get('type')}, {res.get('octets')} octets)", res.get("statut") == 200, res.get("fetch", ""))
    s = res.get("son") or {}
    controle(f"son lu : durée {s.get('duree')} s, lecture à {s.get('lu')} s", (s.get("duree") or 0) > 0 and (s.get("lu") or 0) > 30, s.get("erreur", ""))
    controle("aucune violation de CSP", not res.get("csp"), " | ".join(res.get("csp") or []))
    print("VRAI : le fichier se lit et se télécharge depuis la page de son espace" if not echecs else f"FAUX : {', '.join(echecs)}")
    return 1 if echecs else 0


if __name__ == "__main__":
    sys.exit(main())
