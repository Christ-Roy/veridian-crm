#!/usr/bin/env python3
"""Preuve, dans un vrai Chromium, qu'un fichier du CRM se lit, se voit, se télécharge et s'envoie depuis la page d'un espace.

  echo '{"lien": "<lien>", "page": "<chemin>", "clic": "<texte à cliquer>"}' | preuve-fichiers-navigateur.py <dossier> [--envoi]

Le lien de connexion vient de l'appelant par stdin (jamais en argument). --envoi : sur la fiche ouverte, onglet des fichiers,
un son (.ogg) et une image (.png) générés sont envoyés par le champ de fichier natif. Puis, pour chaque lien /file/ de la page :
hôte égal à celui de la page, fetch() 200 (connect-src), son lu (durée > 0, temps qui avance : media-src), image décodée
(img-src). Toute violation de CSP vue dans la console est un échec. Captures dans <dossier>.
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

dossier = Path(sys.argv[1])
envoi = "--envoi" in sys.argv
dossier.mkdir(parents=True, exist_ok=True)
PAGES = []
entree = json.loads(sys.stdin.read())
echecs, csp = [], []


def controle(nom, ok, detail=""):
    print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
    if not ok:
        echecs.append(nom)


def fichiers_essai():
    d = Path(tempfile.mkdtemp())
    son, image = d / "essai-hote-fichier.ogg", d / "essai-hote-fichier.png"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:a", "libopus", str(son)], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=64x64", "-frames:v", "1", str(image)], check=True)
    return [str(son), str(image)]


VERIFIER = """async (url) => {
  const r = { url };
  try {
    const rep = await fetch(url);
    r.statut = rep.status; r.type = rep.headers.get('content-type'); r.octets = (await rep.arrayBuffer()).byteLength;
  } catch (e) { r.fetch = String(e); }
  if (/audio|ogg|mpeg|wav|webm/.test(r.type || '') || /\\.(ogg|mp3|wav|m4a|webm)(\\?|$)/.test(url)) {
    r.son = await new Promise((ok) => {
      const a = new Audio(); let fin = false;
      const rendre = (v) => { if (!fin) { fin = true; ok(v); } };
      a.onloadedmetadata = async () => {
        try { a.muted = true; await a.play(); } catch (e) { return rendre({ duree: a.duration, erreur: String(e) }); }
        setTimeout(() => rendre({ duree: a.duration, lu: a.currentTime }), 2500);
      };
      a.onerror = () => rendre({ erreur: 'media ' + (a.error && a.error.code) });
      a.src = url; setTimeout(() => rendre({ erreur: 'délai' }), 20000);
    });
  }
  if (/image\\//.test(r.type || '')) {
    r.image = await new Promise((ok) => { const i = new Image(); i.onload = () => ok({ largeur: i.naturalWidth });
      i.onerror = () => ok({ erreur: 'image' }); i.src = url; setTimeout(() => ok({ erreur: 'délai' }), 15000); });
  }
  return r;
}"""


def main():
    with sync_playwright() as p:
        navigateur = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
        page = navigateur.new_page(viewport={"width": 1400, "height": 900})
        PAGES.append(page)
        page.on("console", lambda m: csp.append(m.text) if "Content Security Policy" in m.text or "Refused to" in m.text else None)
        page.goto(entree["lien"], wait_until="domcontentloaded", timeout=90000)
        page.wait_for_url(re.compile(r"/objects/|/object/|/settings|/plan-required|/welcome"), timeout=90000)
        origine = f"{urlparse(page.url).scheme}://{urlparse(page.url).netloc}"
        print(f"connecté sur {origine}", flush=True)
        page.goto(origine + entree["page"], wait_until="domcontentloaded", timeout=90000)
        page.wait_for_timeout(6000)
        if envoi:
            page.get_by_text(re.compile(r"^(Files|Fichiers)$")).locator("visible=true").first.click(timeout=30000)
            page.wait_for_timeout(2000)
            for chemin in fichiers_essai():
                bouton = page.get_by_text(re.compile(r"^(Add file|Ajouter un fichier)$")).locator("visible=true")
                if not bouton.count():
                    bouton = page.locator("button:has(svg.tabler-icon-plus)").locator("visible=true")
                with page.expect_file_chooser(timeout=30000) as choix:
                    bouton.first.click(timeout=30000)
                choix.value.set_files(chemin)
                page.wait_for_timeout(6000)
            for _ in range(40):
                if page.get_by_text("essai-hote-fichier", exact=False).count() >= 2:
                    break
                page.wait_for_timeout(1500)
            controle("envoi : le son et l'image apparaissent dans les fichiers", page.get_by_text("essai-hote-fichier", exact=False).count() >= 2,
                     str(page.get_by_text("essai-hote-fichier", exact=False).count()))
            page.wait_for_timeout(3000)
        if entree.get("clic"):
            page.get_by_text(entree["clic"]).locator("visible=true").first.click(timeout=30000)
            page.wait_for_timeout(5000)
        page.screenshot(path=str(dossier / "fiche.png"), full_page=False)
        liens = page.evaluate("() => [...new Set([...document.querySelectorAll('a[href*=\"/file/\"], audio[src*=\"/file/\"], source[src*=\"/file/\"], img[src*=\"/file/\"]')].map((e) => e.href || e.src))]")
        controle("la page porte des liens de fichier", len(liens) > 0, str(len(liens)))
        for url in liens[:6]:
            r = page.evaluate(VERIFIER, url)
            hote = urlparse(url).netloc
            court = re.sub(r"token=[^&]+", "token=…", url)[:110]
            controle(f"hôte du fichier = hôte de la page ({hote})", hote == urlparse(origine).netloc, court)
            controle(f"téléchargement par fetch : 200 ({r.get('type')}, {r.get('octets')} octets)", r.get("statut") == 200, r.get("fetch", ""))
            if "son" in r:
                s = r["son"]
                controle(f"son lu : durée {s.get('duree')} s, lu jusqu'à {s.get('lu')} s",
                         (s.get("duree") or 0) > 0 and (s.get("lu") or 0) > 0, s.get("erreur", ""))
            if "image" in r:
                controle(f"image décodée : {r['image'].get('largeur')} px", (r["image"].get("largeur") or 0) > 0, r["image"].get("erreur", ""))
        lecteur = page.locator("audio").first
        if lecteur.count():
            page.evaluate("() => { const a = document.querySelector('audio'); if (a) { a.muted = true; a.play().catch(() => {}); } }")
            page.wait_for_timeout(3000)
        page.screenshot(path=str(dossier / "fiche-apres-lecture.png"), full_page=False)
        controle("aucune violation de CSP dans la console", not csp, re.sub(r"token=[^&'\" ]+", "token=…", " | ".join(csp))[:300])
        navigateur.close()
    print("VRAI : fichiers lus, vus, téléchargés" + (" et envoyés" if envoi else "") + " sur l'hôte de la page" if not echecs
          else f"FAUX : {', '.join(echecs)}")
    return 1 if echecs else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        if PAGES:
            try:
                PAGES[0].screenshot(path=str(dossier / "echec.png"))
            except Exception:  # noqa: BLE001
                pass
        print(f"NON ABOUTI : {type(e).__name__} {str(e)[:300]}")
        sys.exit(2)
