#!/usr/bin/env python3
"""Recette d'écran d'un espace existant, connecté par un lien d'emprunt du Hub (OIDC, sans rebond HMAC).

Lien lu sur stdin (jamais en argument), obtenu par `hub impersonate <adresse du membre de test>` (champ links.crm).
Parcours : liste des personnes, fiche, kanban « By Stage » des opportunités, création d'une personne relue après
rechargement. Relève les erreurs de console, les exceptions de page et les hôtes tiers. La personne créée porte
le préfixe TEST ; son nom est imprimé (ligne CREE) pour être supprimée ensuite par l'API de l'espace.

Usage : recette-ecrans.py <dossier-sortie> < lien
Codes : 0 tout vrai, 1 un écran faux, 2 non abouti (pas de connexion).
"""
import json, re, sys, time
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
LIEN = sys.stdin.readline().strip()
if not LIEN.startswith("https://"):
    print("NON ABOUTI : lien d'emprunt absent sur stdin", flush=True)
    sys.exit(2)
NOM = f"TEST INFRA {time.strftime('%d%m %H%M')}"
echecs, console_erreurs, exceptions, hotes = [], [], [], {}


def controle(nom, ok, detail=""):
    print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
    if not ok:
        echecs.append(nom)


def attendre_rendu(page, seuil=200, delai=60):
    fin = time.time() + delai
    while time.time() < fin:
        try:
            if len(page.locator("body").inner_text(timeout=5000)) > seuil:
                return True
        except Exception:
            pass
        page.wait_for_timeout(500)
    return False


with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)
    ctx = nav.new_context(viewport={"width": 1400, "height": 900}, locale="fr-FR")
    ctx.on("request", lambda r: hotes.__setitem__(urlparse(r.url).hostname or "", hotes.get(urlparse(r.url).hostname or "", 0) + 1))
    ctx.on("console", lambda m: console_erreurs.append(f"{urlparse(m.page.url).path if m.page else '?'} {m.text[:160]}") if m.type == "error" else None)
    ctx.on("weberror", lambda e: exceptions.append(str(e.error)[:200]))
    page = ctx.new_page()
    page.set_default_navigation_timeout(180000)
    page.goto(LIEN, wait_until="domcontentloaded")
    fin = time.time() + 90
    while time.time() < fin and ".crm." not in (urlparse(page.url).hostname or ""):
        page.wait_for_timeout(1000)
    attendre_rendu(page)
    page.screenshot(path=f"{OUT}/0-arrivee.png")
    racine = f"https://{urlparse(page.url).hostname}"
    if ".crm." not in racine:
        print(f"NON ABOUTI : arrivée hors du CRM ({racine})", flush=True)
        sys.exit(2)
    print(f"ESPACE {racine}", flush=True)

    t0 = time.time()
    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    rendu = attendre_rendu(page, 300)
    page.wait_for_timeout(2000)
    page.screenshot(path=f"{OUT}/1-liste.png")
    controle("liste des personnes affichée", rendu and "People" in page.inner_text("body"), f"{time.time() - t0:.1f} s")

    t0 = time.time()
    try:
        page.goto(racine + "/objects/companies", wait_until="domcontentloaded")
        attendre_rendu(page, 300)
        lien_fiche = page.locator("a[href*='/object/company/']").first
        lien_fiche.wait_for(timeout=30000)
        nom_fiche = lien_fiche.inner_text()[:40]
        lien_fiche.click()
        # La fiche s'ouvre en panneau latéral, sans changer d'URL (mesuré le 23/12/2026).
        page.get_by_text(re.compile(r"^Timeline$")).first.wait_for(timeout=30000)
        page.wait_for_timeout(2000)
        corps = page.inner_text("body")
        ok_fiche = corps.count(nom_fiche.strip()) >= 2 and "Fields" in corps
    except Exception as e:
        ok_fiche, nom_fiche = False, f"erreur : {e}"[:120]
    page.screenshot(path=f"{OUT}/2-fiche.png")
    controle("fiche d'une société ouverte", ok_fiche, f"{nom_fiche} · {time.time() - t0:.1f} s")

    colonnes = []
    try:
        page.goto(racine + "/objects/opportunities", wait_until="domcontentloaded")
        attendre_rendu(page, 300)
        page.wait_for_timeout(3000)
        corps = page.inner_text("body")
        # « By Stage » est la vue par défaut d'un espace neuf ; sinon on la choisit dans le sélecteur de vues.
        if not re.search(r"^By Stage", corps, re.M):
            page.get_by_text(re.compile(r"^All Opportunities")).first.click(timeout=30000)
            page.get_by_text(re.compile(r"^By Stage$")).first.click(timeout=30000)
            page.wait_for_timeout(4000)
            corps = page.inner_text("body")
        colonnes = [c for c in ("New", "Screening", "Meeting", "Proposal", "Customer") if re.search(rf"\b{c}\b", corps, re.I)]
    except Exception as e:
        colonnes = [f"erreur : {e}"[:120]]
    page.screenshot(path=f"{OUT}/3-kanban.png")
    controle("kanban des opportunités : colonnes d'étape", len([c for c in colonnes if not c.startswith("erreur")]) >= 3, str(colonnes))

    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    creer = page.locator("button:visible").filter(has_text=re.compile(r"^(Create|Créer)$")).first
    creer.wait_for(timeout=60000)
    page.wait_for_timeout(1500)
    creer.click(timeout=15000)
    page.wait_for_timeout(4000)
    page.mouse.click(1180, 98)
    page.wait_for_timeout(1500)
    page.keyboard.type(NOM)
    page.keyboard.press("Enter")
    page.wait_for_timeout(1500)
    page.keyboard.press("Control+Enter")
    page.wait_for_timeout(6000)
    page.screenshot(path=f"{OUT}/4-creation.png")
    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    try:
        page.get_by_text(NOM).first.wait_for(timeout=60000)
        relue = True
    except Exception:
        relue = False
    page.screenshot(path=f"{OUT}/5-relue.png")
    controle("personne créée à l'écran et relue après rechargement", relue, NOM)
    print(f"CREE {NOM}", flush=True)
    nav.close()

externes = {h: n for h, n in hotes.items() if h and not h.endswith(".veridian.site")}
print(f"CONSOLE {len(console_erreurs)} erreur(s) " + json.dumps(sorted(set(console_erreurs))[:15], ensure_ascii=False), flush=True)
controle("aucune exception de page non attrapée", not exceptions, str(exceptions[:3]))
controle("aucun hôte tiers", not externes, str(externes))
print(f"VERDICT : {'ÉCHEC ' + str(echecs) if echecs else 'recette réussie'}", flush=True)
sys.exit(1 if echecs else 0)
