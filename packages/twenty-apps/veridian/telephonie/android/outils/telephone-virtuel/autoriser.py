import json, re, sys, time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
cookie = json.loads(sys.stdin.readline()); adresse = sys.stdin.readline().strip()
u = urlparse(adresse); base = f"{u.scheme}://{u.hostname}"
retour = []
with sync_playwright() as p:
    n = p.chromium.launch(); c = n.new_context(viewport={"width": 412, "height": 915}, locale="fr-FR")
    c.add_cookies(cookie if isinstance(cookie, list) else [cookie])
    pg = c.new_page(); pg.set_default_navigation_timeout(120000)
    c.on("request", lambda q: retour.append(q.url) if re.match(r"http://(127\.0\.0\.1|localhost):\d+/retour", q.url) else None)
    pg.goto(base + "/", wait_until="domcontentloaded")
    for _ in range(60):
        h = urlparse(pg.url).hostname or ""
        if h == u.hostname and "/welcome" not in pg.url and "/auth/" not in pg.url and "/verify" not in pg.url: break
        b = pg.get_by_role("link", name=re.compile(r"^Se connecter$"))
        try:
            if b.count() and b.first.is_visible(): b.first.click(timeout=8000)
        except Exception: pass
        pg.wait_for_timeout(1000)
    for _ in range(90):
        if re.match(r"/(objects?|settings|create|invite|plan|sync)", urlparse(pg.url).path): break
        pg.wait_for_timeout(1000)
    print("connecté sur", urlparse(pg.url).path, file=sys.stderr)
    pg.goto(adresse, wait_until="domcontentloaded")
    for _ in range(60):
        if pg.get_by_role("button", name=re.compile(r"^(Autoriser|Authorize|Allow)$")).count() or retour: break
        pg.wait_for_timeout(1000)
    pg.screenshot(path="/tmp/autoriser.png")
    print("page", urlparse(pg.url).path, "|", pg.inner_text("body")[:300].replace("\n", " / "), file=sys.stderr)
    for nom in (r"^(Autoriser|Authorize|Allow)$",):
        b = pg.get_by_role("button", name=re.compile(nom))
        if b.count(): b.first.click()
    for _ in range(30):
        if retour: break
        pg.wait_for_timeout(500)
    n.close()
print(retour[0] if retour else "")
