"""Un client crée, utilise puis coupe une clé API du CRM depuis la page « Clés API » du Hub (VER-276), en prod.
Lancé par `PARCOURS=cles preuve-integrations-neuf.sh <dossier>` : session d'épreuve du Hub sur stdin, arguments <url du CRM> <dossier>.
PARCOURS=cles-et-liens ouvre aussi Mail et Analytics, et suit leurs deux liens depuis la page.
La valeur de la clé n'est ni affichée, ni capturée. Codes : 0 vrai, 1 faux, 2 non abouti."""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

CRM, OUT, LIENS = sys.argv[1], sys.argv[2], "--liens" in sys.argv
PAGE = os.environ.get("HUB_URL", "https://app.veridian.site") + "/dashboard/cles-api"
NOM = "Essai ERP"
VOISIN = os.environ["VOISIN"]   # sous-domaine d'un espace de TEST : si l'étanchéité cédait, la fiche n'irait jamais chez un client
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


def fiches(cle, base):
    """Identifiants des sociétés rendues, `None` si l'appel est refusé."""
    req = urllib.request.Request(f"{base}/companies?limit=60", headers={"Authorization": f"Bearer {cle}", "User-Agent": "preuve-cles"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return {c["id"] for c in json.load(r)["data"]["companies"]}
    except urllib.error.HTTPError:
        return None


def noms(cle, base):
    req = urllib.request.Request(f"{base}/companies?limit=60", headers={"Authorization": f"Bearer {cle}", "User-Agent": "preuve-cles"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return [c["name"] for c in json.load(r)["data"]["companies"]]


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
    # La clé décide de l'espace, pas l'adresse : à celle d'un autre espace, elle ne rend que les fiches du sien.
    voisin = re.sub(r"^https://", f"https://{VOISIN}.", base)
    siennes, chez_voisin = fiches(cle, base), fiches(cle, voisin)
    controle("à l'adresse d'un autre espace, la clé ne lit que le sien", bool(siennes) and chez_voisin in (None, siennes),
             "refusée" if chez_voisin is None else f"{len(chez_voisin)} fiche(s), les siennes")
    marque = f"Étanchéité {int(time.time())}"
    code = rest(cle, voisin, {"name": marque})
    chez_elle = sum(1 for n in noms(cle, base) if n == marque)
    controle("à l'adresse d'un autre espace, la clé n'y écrit rien", code in (401, 403, 404) and chez_elle == 0 or code == 201 and chez_elle == 1,
             f"HTTP {code}, {chez_elle} fiche dans son propre espace")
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
    for app, motif in (("Mail", "a[href*='/settings/api-agents']"), ("Analytics", "a[href$='/settings/organization']")):
        lien = page.locator(motif)
        if not LIENS:
            controle(f"{app} fermé : aucun lien montré", lien.count() == 0)
            continue
        if not lien.count():
            controle(f"{app} : le lien est sur la page", False)
            continue
        with ctx.expect_page() as ouverte:
            lien.first.click()
        onglet, bouton = ouverte.value, None
        for _ in range(60):
            creer = onglet.get_by_role("button", name=re.compile(r"(créer|create).{0,20}(clé|key)", re.I))
            entrer = onglet.get_by_role("button", name=re.compile("se connecter|sign in", re.I))
            if creer.count() and creer.first.is_visible():
                bouton = creer.first.inner_text().strip()
                break
            if entrer.count() and entrer.first.is_visible():
                entrer.first.click()
            onglet.wait_for_timeout(1500)
        onglet.screenshot(path=f"{OUT}/5-{app.lower()}.png")
        controle(f"{app} : le lien de la page mène à l'écran de ses clés", bool(bouton), f"bouton « {bouton} »")
    nav.close()

print("VERDICT : CONFORME" if rates == 0 else f"VERDICT : {rates} échec(s)")
sys.exit(0 if rates == 0 else 1)
