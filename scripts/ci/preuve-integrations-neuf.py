"""Un client neuf se sert des intégrations de son espace (lancé par preuve-integrations-neuf.sh) : clé d'API créée à l'écran
puis utilisée en REST, recherche Prospection et listes Mail ouvertes depuis le CRM par la délégation du Hub.
Entrée : session d'épreuve du Hub sur stdin (JSON des cookies). Arguments : <url du CRM> <dossier>.
Codes : 0 vrai, 1 faux, 2 non abouti."""
import json
import os
import re
import sys
import time
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

URL, OUT = sys.argv[1], sys.argv[2]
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


def cliquer_visible(page, motif, roles=("button", "menuitem", "option"), attente=45):
    for _ in range(attente):
        for candidats in [page.get_by_role(r, name=motif) for r in roles]:
            for i in range(candidats.count()):
                if candidats.nth(i).is_visible() and candidats.nth(i).is_enabled():
                    candidats.nth(i).click(timeout=10000)
                    return True
        page.wait_for_timeout(1000)
    return False


def champs_visibles(page):
    champs = page.locator("input:not([type=checkbox]):not([type=file]):not([type=hidden])")
    return [champs.nth(i) for i in range(champs.count()) if champs.nth(i).is_visible()]


sys.excepthook = panne
cookie = json.loads(sys.stdin.readline() or "null")
if not cookie:
    print("NON ABOUTI : cookie de la session d'épreuve absent")
    sys.exit(2)

with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)
    ctx = nav.new_context(viewport={"width": 1500, "height": 950}, locale="fr-FR")
    ctx.add_cookies(cookie if isinstance(cookie, list) else [cookie])
    page = ctx.new_page()
    page.set_default_navigation_timeout(120000)
    delegations = []

    def noter(reponse):
        if "/apps/veridian/actions/" not in reponse.url or reponse.request.method == "OPTIONS":
            return
        try:
            corps = reponse.json()
        except Exception:
            corps = None
        delegations.append((reponse.url.split("/apps/veridian/actions/")[1], reponse.status, corps))

    ctx.on("response", noter)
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
    try:
        depart = time.time()
        # Une entrée du menu de gauche, jamais le titre de la page : tant que le menu charge, une absence ne prouve rien.
        page.get_by_text(re.compile(r"^(Personnes|People)$")).first.wait_for(state="visible", timeout=300000)
        print(f"      menu affiché en {time.time() - depart:.0f} s")
    except Exception:
        non_abouti(page, "l'accueil de l'espace ne s'affiche pas")
    page.screenshot(path=f"{OUT}/1-accueil.png")
    racine = "{0.scheme}://{0.netloc}".format(urlparse(page.url))
    controle("le menu ne montre pas « Liaisons »", page.get_by_text("Liaisons", exact=True).count() == 0)
    page.goto(f"{racine}/settings/applications", wait_until="domcontentloaded")
    try:
        page.get_by_text(re.compile(r"^(Développeurs|Developers)$")).first.wait_for(state="visible", timeout=60000)
    except Exception:
        non_abouti(page, "les réglages ne s'affichent pas")
    page.wait_for_timeout(5000)
    page.screenshot(path=f"{OUT}/1b-reglages.png")
    controle("le catalogue d'apps mène à « MCP et intégrations »", not page.url.rstrip("/").endswith("/settings/applications"), urlparse(page.url).path)
    controle("les réglages ne montrent pas « Applications »", page.get_by_role("link", name=re.compile(r"^(Applications|Apps)$")).count() == 0 and page.get_by_text("Applications", exact=True).count() == 0)

    page.goto(f"{racine}/settings/developers/apis/new", wait_until="domcontentloaded")
    page.wait_for_timeout(10000)
    page.screenshot(path=f"{OUT}/2-nouvelle-cle.png")
    jeton = None
    if champs_visibles(page):
        champs_visibles(page)[0].fill("Mon intégration")
        page.wait_for_timeout(500)
        if cliquer_visible(page, re.compile(r"^(Enregistrer|Save|Créer|Create)$"), ("button",)):
            page.wait_for_timeout(8000)
            for valeur in page.evaluate("() => [...document.querySelectorAll('input,textarea')].map(e => e.value)"):
                if re.match(r"^ey[\w-]+\.[\w-]+\.[\w-]+$", valeur or ""):
                    jeton = valeur
    controle("le client crée sa clé d'API à l'écran", bool(jeton))
    if jeton:
        sans_session = p.request.new_context()
        for chemin in ("/rest/companies", "/rest/people"):
            r = sans_session.get(f"{racine}{chemin}?limit=1", headers={"Authorization": f"Bearer {jeton}"})
            controle(f"sa clé lit {chemin}", r.status == 200, str(r.status))
        r = sans_session.get(f"{racine}/rest/companies?limit=1", headers={"Authorization": f"Bearer {jeton[:-6]}AAAAAA"})
        controle("une clé faussée est refusée", r.status in (401, 403), str(r.status))

    fiche = page.evaluate(API, ["/graphql", "mutation($d:PersonCreateInput!){createPerson(data:$d){id}}",
                                {"d": {"name": {"firstName": "TEST", "lastName": "Integrations"},
                                       "emails": {"primaryEmail": "e2e-contact@essai-veridian.invalid"}}}])
    personne = ((fiche.get("data") or {}).get("createPerson") or {}).get("id")
    if not personne:
        non_abouti(page, "fiche d'épreuve non créée")

    page.goto(f"{racine}/object/person/{personne}", wait_until="domcontentloaded")
    page.wait_for_timeout(12000)
    controle("« Ajouter à une liste Mail » s'ouvre", cliquer_visible(page, re.compile(r"liste Mail", re.I)))
    page.wait_for_timeout(15000)
    page.screenshot(path=f"{OUT}/3-liste-mail.png")
    # L'écriture, celle que fait un client : une liste neuve, une personne en .invalid, puis relue. Un import n'envoie aucun mail.
    try:
        page.get_by_placeholder("Nom de la liste").fill("Essai CRM")
        for geste, attente in ((r"^Créer la liste$", 6000), (r"^Voir ce qui sera ajouté$", 8000), (r"^(Ajouter|Confirmer).*", 12000)):
            if not cliquer_visible(page, re.compile(geste), ("button",), 20):
                controle(f"ajout à une liste : bouton {geste}", False)
                break
            page.wait_for_timeout(attente)
        page.screenshot(path=f"{OUT}/3b-ajout.png")
        controle("la personne entre dans la liste, sans mail envoyé", page.get_by_text(re.compile("Aucun mail n.est parti")).count() > 0)
        print(f"      ajout joué à {time.strftime('%H:%M:%S', time.gmtime())} UTC")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(12000)
        cliquer_visible(page, re.compile(r"liste Mail", re.I))
        page.wait_for_timeout(15000)
        page.screenshot(path=f"{OUT}/3c-relecture.png")
        controle("Mail relit la personne dans la liste « Essai CRM »", page.get_by_text("Pas encore dans Mail.").count() == 0 and page.get_by_text(re.compile("Essai CRM")).count() > 0)
    except Exception as e:
        controle("l'ajout à une liste se joue jusqu'au bout", False, type(e).__name__)

    page.goto(f"{racine}/objects/companies", wait_until="domcontentloaded")
    page.wait_for_timeout(12000)
    controle("« Chercher dans Prospection » s'ouvre", cliquer_visible(page, re.compile(r"^(Chercher dans )?Prospection$")))
    recherche = page.get_by_placeholder("SIREN, nom ou site")
    try:
        recherche.wait_for(state="visible", timeout=30000)
        recherche.fill("552032534")
        cliquer_visible(page, re.compile(r"^Chercher$"), ("button",), 10)
        page.wait_for_timeout(15000)
    except Exception:
        controle("le champ de recherche Prospection s'affiche", False)
    page.screenshot(path=f"{OUT}/4-prospection.png")

    for chemin, statut, corps in delegations:
        erreur = (corps.get("error") or corps.get("code")) if isinstance(corps, dict) else None
        print(f"      délégation {chemin} : {statut}" + (f" ({erreur})" if erreur else ""))
    for cible, nom in (("notifuse", "Mail"), ("prospection", "Prospection")):
        codes = [s for chemin, s, _ in delegations if chemin.startswith(cible + "/")]
        controle(f"{nom} répond au CRM sans clé à copier", 200 in codes, ", ".join(map(str, codes)) or "aucun appel")
    nav.close()

print("VERDICT : " + ("CONFORME" if not rates else f"{rates} échec(s)"))
sys.exit(1 if rates else 0)
