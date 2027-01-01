"""Lit les cartes du tableau de bord du Hub dans un vrai navigateur. Lancé par preuve-carte-crm-hub.py sur un nœud qui a Playwright.
Session d'épreuve du Hub sur stdin, dossier de capture en argument. Sortie : une ligne « LU {json} »."""
import json
import sys

from playwright.sync_api import sync_playwright

session = json.loads(sys.stdin.readline())
with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)
    ctx = nav.new_context(viewport={"width": 1300, "height": 1000}, locale="fr-FR")
    ctx.add_cookies(session if isinstance(session, list) else [session])
    page = ctx.new_page()
    page.goto("https://app.veridian.site/dashboard", wait_until="domcontentloaded", timeout=120000)
    page.wait_for_selector("[data-testid^=carte-]", timeout=60000)
    page.wait_for_function("() => !document.querySelector('[aria-busy=true]')", timeout=30000)
    page.wait_for_timeout(1500)
    cartes = page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('[data-testid^=carte-]')].map(c => [c.dataset.testid, {
        chiffres: Object.fromEntries([...c.querySelectorAll('dl > div')].map(d => [d.querySelector('dt').innerText.trim(), d.querySelector('dd').innerText.trim()])),
        repli: !!c.querySelector('[data-testid=sans-chiffres]')}]))""")
    page.screenshot(path=f"{sys.argv[1]}/tableau-de-bord.png", full_page=True)
    print("LU " + json.dumps({"cartes": cartes, "texte": page.inner_text("main")}, ensure_ascii=False))
    nav.close()
