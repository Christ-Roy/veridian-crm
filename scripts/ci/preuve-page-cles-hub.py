"""Un client crée, utilise puis coupe une clé API du CRM depuis la page « Clés API » du Hub (VER-276), en prod.
Lancé par `PARCOURS=cles preuve-integrations-neuf.sh <dossier>` : session d'épreuve du Hub sur stdin, arguments <url du CRM> <dossier>.
La valeur de la clé n'est ni affichée, ni capturée. Codes : 0 vrai, 1 faux, 2 non abouti."""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

CRM, OUT = sys.argv[1], sys.argv[2]
PAGE = os.environ.get("HUB_URL", "https://app.veridian.site") + "/dashboard/cles-api"
NOM = "Essai ERP"
rates = 0


def controle(nom, ok, detail=""):
    global rates
    rates += 0 if ok else 1
    print(f"{'OK   ' if ok else 'ECHEC'} {nom}" + (f" · {detail}" if detail else ""), flush=True)


def non_abouti(raison):
    print(f"NON ABOUTI : {raison}", flush=True)
    sys.exit(2)


def rest(cle, base, corps=None):
    req = urllib.request.Request(f"{base}/companies", data=json.dumps(corps).encode() if corps else None,
                                 headers={"Authorization": f"Bearer {cle}", "Content-Type": "application/json", "User-Agent": "preuve-cles"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


cookie = json.loads(sys.stdin.readline() or "null")
if not cookie:
    non_abouti("cookie de la session d'épreuve absent")

with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)
    ctx = nav.new_context(viewport={"width": 1300, "height": 900}, locale="fr-FR")
    ctx.add_cookies(cookie if isinstance(cookie, list) else [cookie])
    page = ctx.new_page()
    page.set_default_timeout(60000)
    try:
        r = page.goto(PAGE, wait_until="domcontentloaded", timeout=120000)
        if r.status == 404:
            non_abouti("la page « Clés API » n'est pas en ligne")
        page.get_by_label("Nom de l'outil à relier").fill(NOM)
        page.screenshot(path=f"{OUT}/1-avant.png")
        page.get_by_role("button", name=re.compile("Créer une clé")).click()
        champ = page.get_by_label("Votre nouvelle clé")
        champ.wait_for()
        cle = champ.input_value()
        base = page.locator("span.font-mono").first.inner_text().strip()
        champ.evaluate("e => { e.type = 'password' }")
        page.screenshot(path=f"{OUT}/2-cle-creee.png")
    except Exception as e:  # noqa: BLE001
        page.screenshot(path=f"{OUT}/non-abouti.png")
        non_abouti(f"{type(e).__name__} sur {page.url.split('?')[0]}")
    controle("la clé se crée sur la page du Hub, avec l'adresse à donner à l'outil", len(cle) > 20 and base.startswith("https://"), base)
    controle("la clé lit les sociétés", rest(cle, base) == 200)
    controle("la clé crée une société", rest(cle, base, {"name": "Société par l'ERP"}) == 201)
    controle("une clé faussée est refusée", rest(cle[:-4] + "abcd", base) in (401, 403))
    page.reload(wait_until="domcontentloaded")
    page.get_by_text(NOM, exact=True).first.wait_for()
    page.wait_for_timeout(3000)
    controle("après rechargement : la clé est listée, sa valeur a disparu", cle not in page.content())
    page.screenshot(path=f"{OUT}/3-liste.png")
    page.get_by_role("button", name=f"Couper la clé {NOM}").click()
    page.get_by_role("button", name="Couper la clé", exact=True).click()
    page.get_by_text(NOM, exact=True).first.wait_for(state="detached")
    debut = time.time()
    while (code := rest(cle, base)) == 200 and time.time() - debut < 60:
        time.sleep(0.5)
    controle("la clé coupée est refusée", code in (401, 403), f"HTTP {code}, {time.time() - debut:.1f} s")
    page.screenshot(path=f"{OUT}/4-coupee.png")
    nav.close()

print("VERDICT : CONFORME" if rates == 0 else f"VERDICT : {rates} échec(s)")
sys.exit(0 if rates == 0 else 1)
