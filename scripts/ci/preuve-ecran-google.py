"""Clic réel sur « Relier une boîte Gmail » jusqu'à l'écran Google, sans saisie ni consentement (lancé par preuve-ecran-google.sh).
Entrée : session d'épreuve du Hub sur stdin (JSON des cookies). Arguments : <url du CRM> <dossier> <langue attendue fr|en>.
Codes : 0 vrai, 1 faux, 2 non abouti."""
import json
import os
import re
import sys
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

URL, OUT, ATTENDU = sys.argv[1], sys.argv[2], sys.argv[3]
DOMAINE = urlparse(URL).hostname
API = """async ([chemin, query, variables]) => (await (await fetch(chemin, {method: 'POST', credentials: 'include',
  headers: {'content-type': 'application/json', 'x-twenty-session-cookie': '1'}, body: JSON.stringify({query, variables})})).json())"""
rates = 0


def controle(nom, ok, detail=""):
    global rates
    rates += 0 if ok else 1
    print(f"{'OK   ' if ok else 'ECHEC'} {nom}" + (f" · {detail}" if detail else ""), flush=True)


def non_abouti(page, raison):
    page.screenshot(path=f"{OUT}/non-abouti.png")
    print(f"NON ABOUTI : {raison} · {page.url.split('?')[0]}", flush=True)
    sys.exit(2)


def panne(genre, valeur, trace):
    sys.__excepthook__(genre, valeur, trace)
    print("NON ABOUTI : panne du parcours, rien n'est prouvé", flush=True)
    sys.stderr.flush()
    os._exit(2)


sys.excepthook = panne

cookie = json.loads(sys.stdin.readline() or "null")
if not cookie:
    print("NON ABOUTI : cookie de la session d'épreuve absent")
    sys.exit(2)

with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)
    ctx = nav.new_context(viewport={"width": 1400, "height": 900}, locale="fr-FR")
    ctx.add_cookies(cookie if isinstance(cookie, list) else [cookie])
    page = ctx.new_page()
    page.set_default_navigation_timeout(120000)
    page.goto(URL, wait_until="domcontentloaded")
    for _ in range(90):
        hote = urlparse(page.url).hostname or ""
        if hote.endswith("." + DOMAINE) and "/welcome" not in page.url and "/auth/" not in page.url:
            break
        bouton = page.get_by_role("link", name=re.compile(r"^Se connecter$"))
        try:
            if bouton.count() and bouton.first.is_visible():
                bouton.first.click(timeout=10000)
        except Exception:
            pass
        page.wait_for_timeout(1000)
    else:
        non_abouti(page, "connexion au CRM")
    page.wait_for_timeout(12000)
    langue = page.evaluate(API, ["/metadata", "{ currentUser { workspaceMember { id locale } } }", {}])
    membre = langue["data"]["currentUser"]["workspaceMember"]
    if ATTENDU == "en":
        page.evaluate(API, ["/metadata", "mutation($i: UpdateWorkspaceMemberSettingsInput!){ updateWorkspaceMemberSettings(input: $i) }",
                            {"i": {"workspaceMemberId": membre["id"], "update": {"locale": "en"}}}])
        page.evaluate("() => localStorage.setItem('locale', 'en')")
    cree = page.evaluate(API, ["/graphql", "mutation($d:PersonCreateInput!){createPerson(data:$d){id}}",
                               {"d": {"name": {"firstName": "TEST", "lastName": "Ecran Google"},
                                      "emails": {"primaryEmail": "e2e-google@test.veridian.site"}}}])
    fiche = ((cree.get("data") or {}).get("createPerson") or {}).get("id")
    if not fiche:
        non_abouti(page, "fiche d'épreuve non créée")
    racine = "{0.scheme}://{0.netloc}".format(urlparse(page.url))
    page.goto(f"{racine}/object/person/{fiche}", wait_until="domcontentloaded")
    page.wait_for_timeout(12000)
    nouveau = page.get_by_role("button", name=re.compile(r"^(Nouveau message|New message)$"))
    if not nouveau.count():
        for nom in ("Messages", "E-mails", "Emails"):
            onglet = page.get_by_text(nom, exact=True)
            boites = [(onglet.nth(i), onglet.nth(i).bounding_box()) for i in range(onglet.count()) if onglet.nth(i).is_visible()]
            vus = [o for o, b in boites if b and b["x"] > 560 and b["y"] < 110]
            if vus:
                vus[0].click(timeout=10000)
                page.wait_for_timeout(5000)
                break
    if not nouveau.count():
        non_abouti(page, "bouton « Nouveau message » absent de la fiche")
    interface = "fr" if page.get_by_role("button", name="Nouveau message", exact=True).count() else "en"
    controle(f"interface en « {ATTENDU} »", interface == ATTENDU, interface)
    nouveau.first.click()
    page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/1-menu.png")
    demandes = []
    ctx.on("request", lambda q: demandes.append(q.url) if q.is_navigation_request() else None)
    with page.expect_popup(timeout=20000) as surgie:
        page.get_by_text("Relier une boîte Gmail", exact=True).click()
    google = surgie.value
    for _ in range(40):
        if urlparse(google.url).hostname == "accounts.google.com":
            break
        google.wait_for_timeout(1000)
    google.wait_for_timeout(5000)
    google.screenshot(path=f"{OUT}/2-ecran-google.png")
    controle("la fenêtre arrive sur Google", urlparse(google.url).hostname == "accounts.google.com", google.url.split("?")[0])
    depart = [parse_qs(urlparse(u).query) for u in demandes if "/api/gmail/connect" in u]
    controle("adresse du Hub : langue demandée", bool(depart) and depart[0].get("hl") == (["fr"] if ATTENDU == "fr" else None),
             str(depart[0].get("hl") if depart else "aucune demande"))
    consentement = [parse_qs(urlparse(u).query) for u in demandes if urlparse(u).hostname == "accounts.google.com" and "scope=" in u]
    portees = consentement[0].get("scope", [""])[0].split() if consentement else []
    controle("portée d'envoi demandée", any(x.endswith("/auth/gmail.send") for x in portees), " ".join(portees))
    lue = google.evaluate("() => document.documentElement.lang")
    controle(f"écran Google en « {ATTENDU} »", lue.split("-")[0] == ATTENDU, f"lang={lue}")
    corps = google.inner_text("body")
    controle("aucune erreur affichée par Google", not re.search(r"Erreur 4\d\d|Error 4\d\d|Accès bloqué|Access blocked", corps))
    google.close()
    nav.close()

print("VERDICT : " + ("CONFORME" if not rates else f"{rates} échec(s)"))
sys.exit(1 if rates else 0)
