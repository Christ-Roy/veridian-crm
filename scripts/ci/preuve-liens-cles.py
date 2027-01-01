"""Les écrans de clés de Mail et d'Analytics s'ouvrent pour l'administrateur d'un espace neuf (lien posé sur la page « Clés API » du Hub).
Lancé par `PARCOURS=liens preuve-integrations-neuf.sh <dossier>` : session d'épreuve du Hub sur stdin, arguments <url du CRM> <dossier>.
Chaque app s'ouvre d'abord depuis le Hub, comme un client. Codes : 0 vrai, 1 faux, 2 non abouti."""
import json
import os
import re
import sys

from playwright.sync_api import sync_playwright

OUT = sys.argv[2]
MAIL, ANALYTICS = "https://notifuse.app.veridian.site", "https://analytics.app.veridian.site"
cookie = json.loads(sys.stdin.readline() or "null")
if not cookie:
    print("NON ABOUTI : cookie de la session d'épreuve absent")
    sys.exit(2)
rates = 0


def attendre(page, prete, tours=60):
    """Passe par « Se connecter » (vers le Hub) s'il le faut ; rend ce que `prete` a trouvé."""
    for _ in range(tours):
        trouve = prete(page)
        if trouve:
            return trouve
        bouton = page.get_by_role("button", name=CONNEXION).or_(page.get_by_role("link", name=CONNEXION))
        if bouton.count() and bouton.first.is_visible():
            bouton.first.click()
        page.wait_for_timeout(1500)
    return None


def espace_mail(page):
    m = re.search(r"/console/workspace/([a-z0-9]+)", page.url) or re.search(r"ID\s*:\s*([a-z0-9]{10,})", page.inner_text("body"))
    return m.group(1) if m else None


def ecran_des_cles(page):
    if not re.search(r"cl[ée]s?\s+(d['’])?API|API keys?|API et agents", page.inner_text("body"), re.I):
        return None
    bouton = page.get_by_role("button", name=CREER)
    return bouton.first.inner_text().strip() if bouton.count() and bouton.first.is_visible() else None


CONNEXION = re.compile("se connecter|sign in|log in", re.I)
CREER = re.compile(r"(créer|ajouter|nouvelle|générer|create|new|add|generate).{0,30}(clé|key)|^(créer|create)$", re.I)

with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)

    def contexte():
        """Un navigateur neuf : connecté au Hub seul, jamais encore venu dans l'app."""
        ctx = nav.new_context(viewport={"width": 1400, "height": 950}, locale="fr-FR")
        ctx.add_cookies(cookie if isinstance(cookie, list) else [cookie])
        return ctx.new_page()

    decouverte = contexte()
    decouverte.goto(MAIL + "/console", wait_until="domcontentloaded", timeout=120000)
    espace = attendre(decouverte, espace_mail)
    if not espace:
        decouverte.screenshot(path=f"{OUT}/mail-non-abouti.png")
        print("NON ABOUTI : l'espace Mail ne se lit pas", flush=True)
        os._exit(2)
    for app, lien in (("mail", f"{MAIL}/console/workspace/{espace}/settings/api-agents"), ("analytics", f"{ANALYTICS}/settings/organization")):
        page = contexte()
        page.goto(lien, wait_until="domcontentloaded", timeout=120000)
        bouton = attendre(page, ecran_des_cles)
        page.wait_for_timeout(2000)
        page.screenshot(path=f"{OUT}/{app}-cles.png", full_page=True)
        rates += 0 if bouton else 1
        print(f"{'OK   ' if bouton else 'ECHEC'} {app} : le lien ouvert à froid mène à l'écran des clés · bouton « {bouton} » · "
              f"{page.url.split('?')[0].replace(espace, '…')}", flush=True)
    nav.close()
print("VERDICT : CONFORME" if rates == 0 else f"VERDICT : {rates} échec(s)")
sys.exit(0 if rates == 0 else 1)
