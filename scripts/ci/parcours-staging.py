#!/usr/bin/env python3
"""Parcours réel du staging : limite levée, rebond Hub signé, objet créé dans un navigateur.

1. vérifie qu'on ne peut ni s'inscrire ni se connecter sans le Hub ;
2. provisionne N workspaces (au-delà de l'ancienne limite de 5) ;
3. contrôle les refus du contrat et l'identité par hub_user_id ;
4. suit un lien signé HMAC dans un navigateur, crée une personne, la relit après rechargement ;
5. liste les hôtes contactés par le navigateur.

Usage : HUB_API_SECRET=... parcours-staging.py <url> <dossier-sortie> <nb-workspaces> <coupee|allumee>
<coupee|allumee> : état attendu de l'IA dans cet environnement (staging : VERIDIAN_AI_DISABLED=true, prod : false).
Sortie : 0 parcours réussi · 1 échec · 2 mesure non aboutie
"""
import atexit, hashlib, hmac, json, os, re, signal, sys, time, urllib.error, urllib.parse, urllib.request, uuid
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE, OUT = sys.argv[1], sys.argv[2]
NB = int(sys.argv[3]) if len(sys.argv) > 3 else 7
# L'état de l'IA se déclare, il n'est jamais deviné : sans lui, la mesure n'est pas abouti (2).
ETAT_IA = sys.argv[4] if len(sys.argv) > 4 else ''
if ETAT_IA not in ('coupee', 'allumee'):
    print('NON ABOUTI : état IA attendu absent (coupee|allumee)', flush=True)
    sys.exit(2)
SECRET = os.environ.get("HUB_API_SECRET", "")
DOMAINE = urlparse(BASE).hostname
# Mode emprunt (prod, OIDC, 23/12/2026) : le compte e2e-…@test.veridian.site est créé et retiré par parcours-node02.sh,
# le lien d'emprunt du Hub arrive sur stdin ; les contrôles du rebond HMAC (coupé en prod, 410) sont sautés.
# Mode session (23/12/2026, Hub cd57e4f) : vraie session d'épreuve du Hub (cookie, sans emprunt), le navigateur clique
# « Se connecter » sur le CRM et passe par /oidc/auth (code + PKCE) puis /auth/hub/retour, comme un client.
SESSION = os.environ.get("PARCOURS_ENTREE") == "session"
EMPRUNT = os.environ.get("PARCOURS_ENTREE") == "emprunt" or SESSION
EMAIL = os.environ["PARCOURS_EMAIL"] if EMPRUNT else f"e2e-parcours+{int(time.time())}@veridian.site"
MDP = "Parcours-Staging-2026!x"
echecs = []


def controle(nom, ok, detail=""):
    print(("OK    " if ok else "ECHEC ") + nom + (f" : {detail}" if detail else ""), flush=True)
    if not ok:
        echecs.append(nom)


def http(url, corps=None, entetes=None):
    req = urllib.request.Request(url, data=corps, headers=entetes or {}, method="POST" if corps is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def gql(requete, variables, jeton=None, origine=None):
    entetes = {"Content-Type": "application/json", "Origin": origine or BASE}
    if jeton:
        entetes["Authorization"] = f"Bearer {jeton}"
    code, texte = http(BASE + "/metadata", json.dumps({"query": requete, "variables": variables}).encode(), entetes)
    donnees = json.loads(texte)
    if donnees.get("errors"):
        raise RuntimeError(json.dumps(donnees["errors"])[:400])
    return donnees["data"]


def entetes_v2(methode, url, corps=b""):
    """Signature v2 du Hub (CONTRAT-HUB §6.1) : ts, méthode, chemin, requête, empreinte du corps ; seule acceptée sous REQUIRE_V2."""
    t = str(int(time.time() * 1000))
    u = urllib.parse.urlparse(url)
    canon = "\n".join([t, methode.upper(), u.path, u.query, hashlib.sha256(corps).hexdigest()])
    return {"X-Veridian-Timestamp": t, "X-Veridian-Sig-Version": "2",
            "X-Veridian-Hub-Signature": hmac.new(SECRET.encode(), canon.encode(), hashlib.sha256).hexdigest()}


def signe(chemin, charge, signer=True):
    corps = json.dumps(charge).encode()
    entetes = {"Content-Type": "application/json"}
    if signer:
        entetes.update(entetes_v2("POST", BASE + chemin, corps))
    else:
        entetes["X-Veridian-Timestamp"] = str(int(time.time() * 1000))
    return http(BASE + chemin, corps, entetes)


def rebond(hub_id, email, signer=True):
    return signe("/api/sso/issue-magic-link", {"hub_user_id": hub_id, "email": email}, signer)


def refus(requete, variables):
    try:
        gql(requete, variables)
        return False
    except RuntimeError as e:
        return "Identity is managed" in str(e) or "FORBIDDEN" in str(e)


if not SECRET and not EMPRUNT:
    print("NON ABOUTI : HUB_API_SECRET absent")
    sys.exit(2)

HUB_ID = str(uuid.uuid4())
# Compte de test retiré quoi qu'il arrive, sinon il pollue la dérive du Hub.
locataires = []


nettoye = []


def nettoyer():
    if nettoye or EMPRUNT:
        return
    nettoye.append(True)
    for locataire, _ in locataires:
        url = f"{BASE}/api/tenants/{locataire}"
        req = urllib.request.Request(url, headers=entetes_v2("DELETE", url), method="DELETE")
        try:
            with urllib.request.urlopen(req, timeout=240) as r:
                print("espace retiré", locataire, r.status, flush=True)
        except urllib.error.HTTPError as e:
            print("ECHEC retrait espace", locataire, e.code, flush=True)
    signe("/api/hub/users/sync", {"hub_user_id": HUB_ID, "deleted": True})


def arret(*_):
    # Playwright bloque le fil principal : un sys.exit levé ici n'atteignait jamais atexit (restes du 10/11/2026).
    nettoyer()
    os._exit(2)


atexit.register(nettoyer)


def plantage(t, v, tb):
    # Un plantage n'est pas un « faux » : non abouti (2), compte retiré quand même.
    import traceback
    traceback.print_exception(t, v, tb)
    print(f"NON ABOUTI : exception {t.__name__}", flush=True)
    nettoyer()
    os._exit(2)


sys.excepthook = plantage
signal.signal(signal.SIGTERM, arret)

# ── 1. identité fermée : le Hub seul
controle("inscription directe refusée", refus("mutation($e:String!,$p:String!){signUp(email:$e,password:$p){tokens{accessOrWorkspaceAgnosticToken{token}}}}", {"e": EMAIL, "p": MDP}))
controle("connexion par mot de passe refusée", refus("mutation($e:String!,$p:String!){getLoginTokenFromCredentials(email:$e,password:$p,origin:\"x\"){loginToken{token}}}", {"e": EMAIL, "p": MDP}))
code, _ = signe("/api/tenants/provision", {"tenant_id": str(uuid.uuid4())}, signer=False)
controle("provisioning sans signature : 401", code == 401, str(code))

if not EMPRUNT:
    # ── 2. workspaces provisionnés par le Hub. Le compte naît en anglais (« locale »), langue des textes que le parcours lit ;
    # la langue du Hub elle-même est prouvée par preuve-locale-hub.py (25/12/2026).
    for i in range(1, NB + 1):
        debut = time.time()
        locataire = str(uuid.uuid4())
        code, texte = signe("/api/tenants/provision", {"tenant_id": locataire, "owner_email": EMAIL, "workspace_name": f"Parcours {i}", "plan": "free", "acces": "offert", "metadata": {"hub_user_id": HUB_ID}, "locale": "en"})
        if code != 200:
            controle(f"workspace {i}/{NB}", False, f"{code} {texte[:300]}")
            print("VERDICT : échec du provisioning")
            sys.exit(1)
        locataires.append((locataire, json.loads(texte)))
        print(f"workspace {i}/{NB} actif en {time.time() - debut:.0f}s : {locataires[-1][1]['workspace_id']}", flush=True)
    if NB > 5:
        controle(f"{NB} workspaces d'un coup, au-delà de l'ancienne limite de 5", True)
    code, texte = signe("/api/tenants/provision", {"tenant_id": locataires[0][0], "owner_email": EMAIL, "workspace_name": "Parcours 1", "plan": "free", "acces": "offert", "metadata": {"hub_user_id": HUB_ID}, "locale": "en"})
    controle("provisioning idempotent", code == 200 and json.loads(texte)["created"] is False, f"{code}")
    code, _ = signe("/api/tenants/provision", {"tenant_id": locataires[0][0], "owner_email": "e2e-autre@veridian.site", "workspace_name": "x", "plan": "free", "acces": "offert", "metadata": {"hub_user_id": str(uuid.uuid4())}})
    controle("autre propriétaire : 409", code == 409, str(code))

    # ── 3. refus du contrat
    code, _ = rebond(HUB_ID, EMAIL, signer=False)
    controle("rebond sans signature : 401", code == 401, str(code))
    code, texte = rebond(str(uuid.uuid4()), f"e2e-inconnu+{int(time.time())}@veridian.site")
    controle("inconnu : 400 user_not_in_app", code == 400 and "user_not_in_app" in texte, f"{code} {texte[:80]}")
    code, texte = rebond(str(uuid.uuid4()), EMAIL)
    controle("email connu lié à un autre hub_user_id : refusé", code == 400, f"{code} {texte[:80]}")
    code, texte = rebond(HUB_ID, "e2e-email-change@veridian.site")
    controle("hub_user_id prime sur l'email", code == 200, str(code))
    code, texte = signe("/api/hub/users/sync", {"hub_user_id": HUB_ID, "name": "Parcours Hub"})
    controle("nom poussé par le Hub", code == 200, f"{code} {texte[:80]}")
    code, texte = signe("/api/hub/users/sync", {"hub_user_id": str(uuid.uuid4()), "name": "Personne"})
    controle("sync inconnu : 404 user_not_in_app", code == 404 and "user_not_in_app" in texte, f"{code} {texte[:80]}")


    def lecture(chemin, charge_signee=None):
        return http(BASE + chemin, None, entetes_v2("GET", BASE + chemin))


    code, _ = http(BASE + "/api/hub/users")
    controle("GET /api/hub/users sans signature : 401", code == 401, str(code))
    code, texte = lecture("/api/hub/users", "")
    vu = next((u for u in json.loads(texte).get("users", []) if u["hub_user_id"] == HUB_ID), None) if code == 200 else None
    controle("GET /api/hub/users liste le compte", bool(vu) and vu["name"] == "Parcours Hub", f"{code} {vu}")
    requete = "/api/users/by-email?email=" + urllib.parse.quote(EMAIL, safe="")
    code, texte = lecture(requete, "")
    controle("GET /api/users/by-email", code == 200 and json.loads(texte).get("found") is True and len(json.loads(texte)["workspaces"]) == NB, f"{code} {texte[:120]}")

    # ── 2bis. plan posé par le Hub (CONTRAT-BILLING v2 §3) : stocké, relu, rien de limité
    t0 = locataires[0][0]
    def plan_hub(plan, source="stripe", cle=None, **extra):
        corps = {"contract_version": "2.0", "tenant_id": t0, "plan": plan, "plan_source": source,
                 "effective_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "stripe_subscription_id": None,
                 "idempotency_key": cle or str(uuid.uuid4()), "reason": "parcours"}
        corps.update(extra)
        return signe("/api/tenants/update-plan", corps)
    def plan_lu():
        c, t = lecture(requete, "")
        w = [x for x in json.loads(t).get("workspaces", []) if x.get("tenant_id") == t0] if c == 200 else []
        return (w[0].get("plan"), w[0].get("plan_source")) if w else (None, None)
    code, _ = signe("/api/tenants/update-plan", {"tenant_id": t0}, signer=False)
    controle("update-plan sans signature : 401", code == 401, str(code))
    cle = str(uuid.uuid4())
    code, texte = plan_hub("pro", cle=cle)
    controle("update-plan pro : 200 et previous_plan", code == 200 and json.loads(texte).get("previous_plan") == "free", f"{code} {texte[:140]}")
    controle("plan relu par le Hub : pro", plan_lu() == ("pro", "stripe"), str(plan_lu()))
    code2, texte2 = plan_hub("pro", cle=cle)
    controle("rejeu de la même clé : même réponse", code2 == 200 and json.loads(texte2) == json.loads(texte), f"{code2} {texte2[:80]}")
    controle("plan hors enum : 400 invalid_plan", plan_hub("freemium")[0] == 400)
    controle("version majeure inconnue : 400", plan_hub("pro", contract_version="3.0")[0] == 400)
    controle("tenant inconnu : 404", signe("/api/tenants/update-plan", {"contract_version": "2.0", "tenant_id": str(uuid.uuid4()), "plan": "pro", "plan_source": "stripe", "effective_at": "2026-11-08T00:00:00Z", "idempotency_key": str(uuid.uuid4())})[0] == 404)
    code, _ = plan_hub("business", "grant_manual")
    code2, texte2 = plan_hub("free", "downgrade_auto")
    controle("plan offert immunisé : 409 plan_source_immutable", code == 200 and code2 == 409 and "plan_source_immutable" in texte2, f"{code} {code2}")
    controle("plan offert conservé", plan_lu() == ("business", "grant_manual"), str(plan_lu()))
    controle("retour free par grant_manual", plan_hub("free", "grant_manual")[0] == 200 and plan_lu()[0] == "free", str(plan_lu()))

    # ── 3. lien signé, navigateur
    cible = BASE + "/objects/people"
    code, texte = signe("/api/sso/issue-magic-link", {"hub_user_id": HUB_ID, "email": EMAIL, "next": "https://evil.example/x"})
    controle("next hors origine ignoré", code == 200 and "evil" not in texte and "next=" not in texte, texte[:100])
    code, texte = signe("/api/sso/issue-magic-link", {"hub_user_id": HUB_ID, "email": EMAIL, "next": cible})
    controle("next sur l'origine conservé", code == 200 and "next=%2Fobjects%2Fpeople" in texte, texte[-60:])
    code, texte = rebond(HUB_ID, EMAIL)
    lien = json.loads(texte).get("magic_link_url", "") if code == 200 else ""
    controle("signature valide : 200 et lien /auth/token", code == 200 and "/auth/token?t=" in lien, f"{code} {lien[:60]}")
    if not lien:
        print("NON ABOUTI : aucun lien")
        sys.exit(2)

else:
    lien = BASE + "/objects/people" if SESSION else (os.environ.pop("PARCOURS_LIEN", "") or sys.stdin.readline().strip())
    if not lien.startswith("https://"):
        print("NON ABOUTI : lien d'emprunt absent (PARCOURS_LIEN ou stdin)")
        sys.exit(2)

hotes = {}


def attendre_rendu(page, seuil=200, delai=60):
    """Attend que la page affiche plus de `seuil` caractères, sans évaluer de texte dans la page : la CSP en enforce
    interdit l'évaluation d'une chaîne, et wait_for_function échouait en 2 s (lectures « vides » du 29/11/2026)."""
    fin = time.time() + delai
    while time.time() < fin:
        try:
            if len(page.locator("body").inner_text(timeout=5000)) > seuil:
                return True
        except Exception:
            pass
        page.wait_for_timeout(500)
    raise TimeoutError(f"moins de {seuil} caractères après {delai} s")


tiers_par_page, hub_tiers = {}, {}


def note(req):
    h = urlparse(req.url).hostname or ""
    hotes[h] = hotes.get(h, 0) + 1
    if h and not h.endswith(".veridian.site"):
        try:
            origine = req.frame.url.split("?")[0][:90]
        except Exception:
            origine = "?"
        # Le silence réseau est celui du CRM : la page de connexion du Hub (bouton Google) relève du Hub, notée à part.
        if (urlparse(origine).hostname or "") == os.environ.get("HUB_HOTE", "app.veridian.site"):
            hub_tiers[f"{h} depuis {origine}"] = hub_tiers.get(f"{h} depuis {origine}", 0) + 1
            return
        tiers_par_page.setdefault(f"{h} depuis {origine}", 0)
        tiers_par_page[f"{h} depuis {origine}"] += 1


with sync_playwright() as p:
    nav = p.chromium.launch(headless=True)
    ctx = nav.new_context(viewport={"width": 1400, "height": 900})
    ctx.on("request", note)
    # Console et exceptions de page (infra, 23/12/2026) : relevées sur tout le parcours, par page.
    console_erreurs, exceptions_page = [], []
    ctx.on("console", lambda m: console_erreurs.append(f"{urlparse(m.page.url).path if m.page else '?'} {m.text[:160]}") if m.type == "error" else None)
    ctx.on("weberror", lambda e: exceptions_page.append(f"{urlparse(e.page.url).path if e.page else '?'} : {str(e.error)[:200]}"))
    graphql = []
    ctx.on("request", lambda q: graphql.append(q.headers) if q.url.endswith("/graphql") and q.method == "POST" else None)
    if SESSION:
        cookie = json.loads(os.environ.pop("PARCOURS_COOKIE", "") or "null")
        if not cookie:
            print("NON ABOUTI : cookie de la session d'épreuve absent", flush=True)
            sys.exit(2)
        ctx.add_cookies(cookie if isinstance(cookie, list) else [cookie])
    page = ctx.new_page()
    page.set_default_navigation_timeout(180000)
    passage_oidc = []
    page.on("request", lambda q: passage_oidc.append(q.url.split("?")[0]) if q.is_navigation_request() and re.search(r"/oidc/auth|/auth/hub/retour", q.url) else None)
    page.goto(lien, wait_until="domcontentloaded")
    if SESSION:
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
        controle("connexion d'un client : passage par /oidc/auth et /auth/hub/retour",
                 any("/oidc/auth" in u for u in passage_oidc) and any("/auth/hub/retour" in u for u in passage_oidc), str(sorted(set(passage_oidc)))[:200])
    page.wait_for_timeout(15000)
    page.screenshot(path=f"{OUT}/1-apres-rebond.png")
    corps = page.inner_text("body")
    # Sur le domaine de l'app : une page de connexion du Hub n'est pas une arrivée (faux OK du 08/11/2026 en prod).
    hote_final = urlparse(page.url).hostname or ""
    connecte = (hote_final == DOMAINE or hote_final.endswith("." + DOMAINE)) and "/welcome" not in page.url and "/verify" not in page.url and "Continue with" not in corps
    controle("le lien connecte l'utilisateur", connecte, f"{page.url[:70]} | {corps[:90]!r}")
    if SESSION and connecte:
        # Le Hub fait naître ses comptes en français (25/12/2026) ; la suite lit des textes anglais, choisis comme dans Profil.
        langue = page.evaluate("""async () => {
          const api = async (chemin, query, variables) => (await (await fetch(chemin, {method: 'POST', credentials: 'include',
            headers: {'content-type': 'application/json', 'x-twenty-session-cookie': '1'}, body: JSON.stringify({query, variables})})).json());
          const moi = await api('/metadata', '{ currentUser { workspaceMember { id } } }');
          const r = await api('/metadata', 'mutation($i: UpdateWorkspaceMemberSettingsInput!){ updateWorkspaceMemberSettings(input: $i) }',
            {i: {workspaceMemberId: moi.data.currentUser.workspaceMember.id, update: {locale: 'en'}}});
          localStorage.setItem('locale', 'en');
          return r;
        }""")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(12000)
        controle("langue du parcours : anglais, choisie par le membre", "Settings" in page.inner_text("body"), json.dumps(langue)[:160])

    if not SESSION:  # lien à usage unique (rebond, emprunt) ; en session, le contrôle OIDC sans session le couvre
        autre = nav.new_context(viewport={"width": 1400, "height": 900})
        autre.on("request", note)
        page2 = autre.new_page()
        page2.set_default_navigation_timeout(180000)
        page2.goto(lien, wait_until="domcontentloaded")
        page2.wait_for_timeout(12000)
        corps2 = page2.inner_text("body")
        controle("le lien ne sert qu'une fois", "Settings" not in corps2, page2.url[:90])
        controle("sans session : renvoi vers le Hub", (urlparse(page2.url).hostname.startswith("hub.") or urlparse(page2.url).hostname == os.environ.get("HUB_HOTE", "app.veridian.site")), page2.url[:90])
        autre.close()

    racine = f"{urlparse(page.url).scheme}://{urlparse(page.url).netloc}"
    controle("aucune étape d'accueil à franchir", "/invite-team" not in page.url and "/create" not in page.url, page.url[:80])
    for i in range(8):
        texte_page = page.inner_text("body")
        if "Create profile" in texte_page:
            champs = page.locator("input:visible")
            champs.nth(0).fill("Parcours")
            champs.nth(1).fill("Staging")
            page.wait_for_timeout(500)
        cliques = False
        for motif in ["^Continue$", "^Skip", "Continue without", "^Finish", "Get started"]:
            b = page.get_by_role("button", name=re.compile(motif, re.I)).first
            if b.count() and b.is_visible() and b.is_enabled():
                b.click()
                cliques = True
                break
        page.wait_for_timeout(6000)
        if not cliques or "/objects" in page.url:
            break

    textes = {}
    # Le menu latéral seul dépasse 200 caractères : sur /settings/ai on attend le contenu de la page, pas le menu
    # (lu « Home Settings … » sans le bloc MCP, 09/11/2026, nœud chargé).
    contenu = {"/settings/ai#mcp": "MCP client configuration", "/settings/ai#models": "Choose automatically", "/settings/connect-ai": "MCP et intégrations"}
    for chemin in ["/objects/companies", "/objects/opportunities", "/settings/applications", "/settings/ai#mcp", "/settings/ai#models", "/objects/dashboards", "/settings/general", "/settings/connect-ai"]:
        page.goto(racine + chemin, wait_until="domcontentloaded")
        try:
            attendre_rendu(page)
            if chemin in contenu:
                page.get_by_text(contenu[chemin]).first.wait_for(timeout=60000)
        except Exception:
            pass
        page.wait_for_timeout(3000)
        textes[chemin] = re.sub(r"\s+", " ", page.inner_text("body"))
        if chemin == "/settings/ai#models":
            page.screenshot(path=f"{OUT}/3-ia-modeles.png")
        if chemin == "/settings/connect-ai":
            page.screenshot(path=f"{OUT}/reglages-mcp-integrations.png")
    # Un seul libellé « Connecter Claude » (parente, lot « MCP et intégrations ») : jamais dans un réglage, jamais « Connect your AI ».
    for chemin in ["/settings/general", "/settings/connect-ai", "/settings/applications"]:
        controle(f"aucun « Connecter Claude » sur {chemin}", "Connecter Claude" not in textes[chemin], textes[chemin][:80])
    for chemin in ["/settings/general", "/settings/ai#mcp", "/settings/connect-ai", "/settings/applications"]:
        controle(f"aucun « Connect your AI » visible sur {chemin}", "Connect your AI" not in textes[chemin], textes[chemin][:80])
    # IA allumée par le seul fournisseur Veridian (Hub, abonnement ou clé de l'utilisateur), MCP dans son onglet (29/11/2026).
    _, brut = http(BASE + "/client-config")
    config = json.loads(brut) if brut.startswith("{") else {}
    evaluation = [m.get("modelId") for m in config.get("aiEvaluationModels", []) if m.get("isAvailable")]
    controle("aucun modèle d'évaluation tiers disponible", not evaluation, str(evaluation)[:120])
    modeles = textes["/settings/ai#models"]
    if ETAT_IA == 'allumee':
        # IA allumée (prod) : entrée de navigation, fournisseur seul, modes du chat et des agents présents.
        controle("navigation avec l'entrée IA", re.search(r"Home AI Settings", textes["/objects/companies"]) is not None, textes["/objects/companies"][:60])
        fournisseurs = sorted({str(m.get("providerName")) for m in config.get("aiModels", [])})
        controle("modèles servis par le seul fournisseur Veridian", fournisseurs == ["veridian"] and len(config.get("aiModels", [])) >= 2, f"{len(config.get('aiModels', []))} modèle(s), fournisseurs {fournisseurs}")
        # L'onglet présente des modes (Fast, Smart…) pour le chat et les agents ; les modèles eux-mêmes sont lus par l'API ci-dessus.
        controle("Paramètres > AI > Models : modes du chat et des agents", "AI chat" in modeles and "Agents" in modeles and "Choose automatically" in modeles, (modeles[modeles.find("Models"):] if "Models" in modeles else modeles)[:160])
    else:
        # IA coupée (staging, VERIDIAN_AI_DISABLED=true) : aucun écran IA ni modes du chat ; le connecteur MCP reste (contrôlé plus bas).
        controle("IA coupée : aucune entrée IA dans la navigation", re.search(r"Home AI Settings", textes["/objects/companies"]) is None, textes["/objects/companies"][:60])
        controle("IA coupée : aucun mode du chat ni des agents", "AI chat" not in modeles and "Choose automatically" not in modeles, modeles[:160])
    ia = textes["/settings/ai#mcp"]
    controle("Paramètres > AI > MCP : configuration du client", "MCP client configuration" in ia, (ia[ia.find("MCP"):] if "MCP" in ia else ia)[:160])
    # ChatGPT se branche sur notre MCP (connecteur), jamais sur l'app officielle du cloud Twenty (Robert, 09/11/2026).
    controle("carte ChatGPT vers notre MCP, pas l'app du cloud Twenty", "ChatGPT" in ia and "Official app" not in ia and "Developer mode" in ia, (ia[ia.find("ChatGPT"):] if "ChatGPT" in ia else ia)[:160].replace("\n", " "))
    # « Brancher mon IA » (Robert, 09/11/2026) : page ouverte à tout membre, boutons tirés des liens du Hub,
    # et rien de cliquable quand le Hub ne les sert pas.
    _, brut = http(BASE + "/veridian/ia/liens")
    liens = json.loads(brut) if brut.startswith("{") else {}
    page.goto(racine + "/settings/connect-ai", wait_until="domcontentloaded")
    attendu = "Brancher un client MCP à Veridian" if liens.get("disponible") else "not reachable right now"
    try:
        page.get_by_text(attendu).first.wait_for(timeout=60000)
    except Exception:
        pass
    hrefs = page.evaluate("() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))")
    if liens.get("disponible"):
        attendu_claude = next((a["installation"] for a in liens.get("assistants", []) if a.get("cle") == "claude"), None)
        controle("Brancher mon IA : bouton Claude vers l'ajout du connecteur", attendu_claude is not None and hrefs.count(attendu_claude) == 1, f"{hrefs.count(attendu_claude)} {str(attendu_claude)[:60]}")
    else:
        controle("Brancher mon IA : Hub muet, aucun bouton, message clair", page.get_by_text("Brancher un client MCP à Veridian").count() == 0 and page.get_by_text(attendu).count() > 0, page.inner_text("body")[-120:].replace("\n", " "))
    # Menus morts retirés : e-mailing de Twenty (Notifuse fait foi), console de logs sans ClickHouse.
    controle("navigation sans Campaigns", "Campaigns" not in textes["/objects/companies"], textes["/objects/companies"][:120])
    controle("réglages sans interrupteur Logs", not re.search(r"\bLogs\b", textes["/settings/applications"]), textes["/settings/applications"][-80:])
    ligne = page.get_by_text(re.compile("My First Dashboard", re.I)).first
    if ligne.count():
        ligne.click(timeout=10000)
        page.wait_for_timeout(10000)
    h = {k: v for k, v in (graphql[-1] if graphql else {}).items() if not k.startswith(":") and k not in ("content-length", "host", "cookie")}
    essais = page.evaluate("""async (h) => {
      const f = async (c, q, v) => (await fetch(c, {method: 'POST', credentials: 'include', headers: h, body: JSON.stringify({query: q, variables: v})})).text();
      const m = await f('/graphql', '{workspaceMembers(first:1){edges{node{id}}}}', {});
      const id = JSON.parse(m).data.workspaceMembers.edges[0].node.id;
      return [
        await f('/graphql', 'mutation($i:UUID!){updateWorkspaceMember(id:$i,data:{name:{firstName:"Pirate"}}){id name{firstName}}}', {i: id}),
        await f('/metadata', 'mutation($i:UpdateWorkspaceMemberSettingsInput!){updateWorkspaceMemberSettings(input:$i)}', {i: {workspaceMemberId: id, update: {name: {firstName: 'Pirate2'}}}}),
        await f('/metadata', '{findManyAgents{id}}', {}),
        await f('/metadata', '{skills{id}}', {}),
      ];
    }""", h)
    controle("renommage par /graphql refusé", '"Pirate"' not in essais[0], essais[0][:120])
    controle("renommage par /metadata refusé", "Identity is managed" in essais[1], essais[1][:120])
    # IA allumée côté serveur : l'Admin lit agents et compétences natifs.
    for i, nom in ((2, "agents"), (3, "compétences")):
        if ETAT_IA == 'allumee':
            controle(f"IA ouverte à l'Admin par l'API ({nom})", '"errors"' not in essais[i] and '"data"' in essais[i], essais[i][:140])
        else:
            controle(f"IA coupée : {nom} refusés par l'API", '"errors"' in essais[i], essais[i][:140])
    tiers = [f.url for f in page.frames if urlparse(f.url).hostname and DOMAINE not in f.url]
    controle("tableau de bord sans iframe tiers", not tiers, str(tiers)[:100])

    # Ce qui appartient au Hub : refusé par le serveur, absent de l'interface. Chaque absence a un témoin présent à côté.
    reserve = page.evaluate("""async (h) => {
      const f = async (q) => (await fetch('/metadata', {method: 'POST', credentials: 'include', headers: h, body: JSON.stringify({query: q})})).text();
      return {
        deleteUser: await f('mutation{deleteUser{id}}'),
        deleteUserFromWorkspace: await f('mutation{deleteUserFromWorkspace(workspaceMemberIdToDelete:"00000000-0000-4000-8000-000000000000"){id}}'),
        deleteCurrentWorkspace: await f('mutation{deleteCurrentWorkspace{id}}'),
        lienInvitation: await f('mutation{updateWorkspace(data:{isPublicInviteLinkEnabled:true}){id}}'),
        motDePasse: await f('mutation{updateWorkspace(data:{isPasswordAuthEnabled:true}){id}}'),
        double: await f('mutation{updateWorkspace(data:{isTwoFactorAuthenticationEnforced:true}){id}}'),
        doubleOtp: await f('mutation{initiateOTPProvisioningForAuthenticatedUser{uri}}'),
        temoin: await f('{currentWorkspace{id isPasswordAuthEnabled isPublicInviteLinkEnabled editableProfileFields}}'),
      };
    }""", h)
    temoin = json.loads(reserve.pop("temoin"))["data"]["currentWorkspace"]
    for nom, reponse in reserve.items():
        controle(f"{nom} refusé par le serveur", "Identity is managed" in reponse, reponse[:120])
    controle("provisioning : mot de passe, lien d'invitation et identité fermés",
             temoin["isPasswordAuthEnabled"] is False and temoin["isPublicInviteLinkEnabled"] is False and temoin["editableProfileFields"] == ["profilePicture"], str(temoin)[:160])

    def visible(texte):
        return page.get_by_text(texte, exact=True).locator("visible=true").count() > 0

    page.goto(racine + "/settings/profile", wait_until="domcontentloaded")
    page.get_by_text("Your name as it will be displayed").locator("visible=true").first.wait_for(timeout=60000)
    controle("profil : pas de suppression de compte ni de 2FA locale", not visible("Delete account") and not visible("Leave workspace") and not visible("Authenticator App"))
    controle("profil : nom et email en lecture seule, mot de passe absent",
             page.locator("input:visible:not([disabled]):not([type=checkbox])").count() == 0 and not visible("Change Password") and not visible("Set Password"),
             f"{page.locator('input:visible:not([disabled]):not([type=checkbox])').count()} champ(s) actif(s)")

    page.goto(racine + "/settings/members", wait_until="domcontentloaded")
    page.get_by_text("Team", exact=True).locator("visible=true").first.wait_for(timeout=60000)
    controle("membres : pas d'onglet Invite", not visible("Invite"))

    page.goto(racine + "/settings/general", wait_until="domcontentloaded")
    page.get_by_text("Workspace domain").locator("visible=true").first.wait_for(timeout=60000)
    mention = page.get_by_text("Basé sur Twenty, AGPL", exact=True).first
    controle("marque : mention amont et lien vers le code", mention.get_attribute("href") == "https://github.com/Christ-Roy/veridian-crm-source", str(mention.get_attribute("href")))
    controle("marque : titre du navigateur", "Twenty" not in page.title() and page.locator("link[rel=manifest]").count() > 0, page.title())
    # Sans facturation (IS_BILLING_ENABLED=false), /settings/billing rendait un écran blanc (0 caractère lu le 29/11/2026) : il renvoie à Général.
    controle("réglages sans entrée Billing", not re.search(r"\bBilling\b", textes["/settings/applications"]), textes["/settings/applications"][:120])
    # « Connecter Claude » (VER-278, CONTRAT-HUB §5.24.2) : marque et lien dans la barre latérale, sur une page principale
    # (la barre principale n'est pas rendue sur les réglages). Le lien vient du Hub (HUB_URL) : prod et staging seulement.
    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    bouton_connecter = page.locator('[data-veridian-ia="connecter-claude"] a').first
    lien_connecter, libelle_connecter = "", ""
    try:
        bouton_connecter.wait_for(state="visible", timeout=60000)
        lien_connecter = bouton_connecter.get_attribute("href") or ""
        libelle_connecter = bouton_connecter.inner_text().strip()
    except Exception:
        pass
    page.screenshot(path=f"{OUT}/connecter-claude.png")
    nb_connecter = page.get_by_text("Connecter Claude", exact=True).locator("visible=true").count()
    controle("« Connecter Claude » : exactement 1 élément visible sur une page principale", nb_connecter == 1, str(nb_connecter))
    controle("connecter Claude : marque et lien du Hub dans la barre latérale",
             re.match(r"^https://(app|hub\.staging)\.veridian\.site/dashboard/ia\?connecter=claude&app=crm&retour=", lien_connecter) is not None and "Connecter Claude" in libelle_connecter,
             f"{libelle_connecter!r} {lien_connecter[:120]}")
    page.goto(racine + "/settings/billing", wait_until="domcontentloaded")
    try:
        page.wait_for_url(re.compile(r"/settings/general"), timeout=60000)
    except Exception:
        pass
    controle("facturation coupée : /settings/billing renvoie à Général", urlparse(page.url).path == "/settings/general", page.url[:90])
    for chemin in ["/settings/general", "/settings/profile", "/settings/members", "/settings/ai", "/settings/applications", "/objects/people", "/objects/companies", "/getting-started"]:
        # Un rendu réel, pas un délai fixe ; un second chargement si le premier reste vide (29 caractères lus le 29/11/2026).
        for essai in range(2):
            page.goto(racine + chemin, wait_until="domcontentloaded")
            debut_lecture = time.time()
            try:
                attendre_rendu(page)
                break
            except Exception as e:
                page.screenshot(path=f"{OUT}/vide-{chemin.strip('/').replace('/', '-')}-{essai}.png")
                print(f"LECTURE VIDE {chemin} essai {essai} après {time.time() - debut_lecture:.1f} s ({type(e).__name__}: {str(e)[:80]}) : {len(page.locator('body').inner_text())} caractères, url {page.url[:90]}")
        page.wait_for_timeout(1500)
        reste = [l.strip() for l in page.locator("body").inner_text().splitlines() if "Twenty" in l and "Basé sur Twenty" not in l]
        controle(f"marque : {chemin} sans le nom amont, {len(page.locator('body').inner_text())} caractères lus", not reste and len(page.locator("body").inner_text()) > 40, str(reste)[:200])
    controle("général : pas de suppression du workspace", not visible("Delete workspace"))

    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    page.get_by_text(re.compile(r"^Parcours (\d+|prod)$")).locator("visible=true").first.wait_for(timeout=60000)
    page.get_by_text(re.compile(r"^Parcours (\d+|prod)$")).locator("visible=true").first.click(timeout=15000)
    page.get_by_role("button", name="More options").first.wait_for(timeout=15000)
    page.wait_for_timeout(1500)
    lignes = page.locator("body").inner_text().splitlines()
    controle("menu : pas d'Invite user, Theme à côté", "Invite user" not in lignes and "Theme" in lignes, str([l for l in lignes if l in ("Invite user", "Theme")]))
    page.get_by_role("button", name="More options").first.click(timeout=15000)
    page.wait_for_timeout(2000)
    lignes = page.locator("body").inner_text().splitlines()
    controle("menu : pas de Create Workspace, Log out à côté", "Create Workspace" not in lignes and "Log out" in lignes, str([l for l in lignes if l in ("Create Workspace", "Log out")]))
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    # Attentes sur le rendu, pas des délais fixes : staging sur un bastion saturé dépassait les 8 s (09/11/2026).
    creer = page.locator("button:visible").filter(has_text=re.compile(r"^Create$")).first
    creer.wait_for(timeout=60000)
    page.wait_for_timeout(1500)
    avant = page.get_by_text("PersonneParcours").count()
    creer.click(timeout=15000)
    page.wait_for_timeout(4000)
    page.mouse.click(1180, 98)
    page.wait_for_timeout(1500)
    page.keyboard.type("PersonneParcours")
    page.keyboard.press("Enter")
    page.wait_for_timeout(1500)
    page.keyboard.press("Control+Enter")
    page.wait_for_timeout(6000)
    page.goto(racine + "/objects/people", wait_until="domcontentloaded")
    try:
        page.get_by_text("PersonneParcours").nth(avant).wait_for(timeout=60000)
    except Exception:
        pass
    page.screenshot(path=f"{OUT}/2-personnes.png")
    controle("personne créée et relue après rechargement", page.get_by_text("PersonneParcours").count() > avant)
    # Kanban (infra, 23/12/2026) : la vue « By Stage » des opportunités s'ouvre et montre ses colonnes.
    colonnes = []
    try:
        page.goto(racine + "/objects/opportunities", wait_until="domcontentloaded")
        attendre_rendu(page)
        page.wait_for_timeout(3000)
        corps_kanban = page.inner_text("body")
        # « By Stage » est la vue par défaut d'un espace neuf (mesuré le 23/12/2026) ; sinon on la choisit.
        if not re.search(r"^By Stage", corps_kanban, re.M):
            page.get_by_text(re.compile(r"^All Opportunities")).first.click(timeout=30000)
            page.get_by_text(re.compile(r"^By Stage$")).first.click(timeout=30000)
            page.wait_for_timeout(4000)
            corps_kanban = page.inner_text("body")
        colonnes = [c for c in ("New", "Screening", "Meeting", "Proposal", "Customer") if re.search(rf"\b{c}\b", corps_kanban)]
    except Exception as e:
        colonnes = [f"erreur : {e}"[:120]]
    page.screenshot(path=f"{OUT}/2b-kanban.png")
    controle("kanban des opportunités : colonnes d'étape affichées", len([c for c in colonnes if not c.startswith("erreur")]) >= 3, str(colonnes))
    # Lecture de session, celle que la batterie du Hub utilise.
    lire = """async () => (await fetch('/metadata', {method: 'POST', credentials: 'include',
      headers: {'content-type': 'application/json', 'x-twenty-session-cookie': '1'},
      body: JSON.stringify({query: '{currentUser{email}}'})})).text()"""
    controle("lecture de session : connecté", EMAIL in page.evaluate(lire), page.evaluate(lire)[:80])
    if SESSION:
        # Relais SMTP de Google (24/12/2026) : il reconnaît nos IP de sortie sans identifiant ; un compte d'utilisateur
        # réglé dessus en sécurité NONE enverrait au nom de veridian.site. L'enregistrement doit être refusé. L'essai
        # ne fait qu'un EHLO (test de connexion), aucun mail ne part ; le compte vit dans l'espace d'épreuve, retiré.
        relais = page.evaluate("""async () => {
          const q = 'mutation($h:String!,$c:EmailAccountConnectionParameters!){saveImapSmtpCaldavAccount(handle:$h,connectionParameters:$c){success}}';
          const v = {h: 'e2e-relais@test.veridian.site', c: {SMTP: {host: 'smtp-relay.gmail.com', port: 587, password: 'x', connectionSecurity: 'NONE'}}};
          const sorties = [];
          for (const chemin of ['/metadata']) {
            const r = await fetch(chemin, {method: 'POST', credentials: 'include',
              headers: {'content-type': 'application/json', 'x-twenty-session-cookie': '1'}, body: JSON.stringify({query: q, variables: v})});
            sorties.push(chemin + ' ' + r.status + ' ' + (await r.text()).slice(0, 300));
          }
          return sorties.join(' || ');
        }""")
        accepte = '"success":true' in relais
        refuse = re.search(r"cannot be used from the CRM|SMTP relay of Google", relais) is not None
        controle("relais SMTP de Google refusé à l'enregistrement d'un compte", refuse and not accepte, relais[:300])

        # VER-267 (24/12/2026) : le dossier Mail d'une fiche montre une ligne par message, objet seul, jamais de corps.
        # Deux lignes posées par l'API de l'espace d'épreuve (le flux réel Notifuse → Hub → liaisons est mesuré en prod à
        # part), puis lues dans l'onglet Mail de la fiche, dans le navigateur.
        # Sabotage (PARCOURS_SABOTAGE_MAIL=1) : une ligne en moins, le contrôle doit tomber.
        cree = page.evaluate("""async (SABOTAGE) => {
          const g = async (query, variables) => (await (await fetch('/graphql', {method: 'POST', credentials: 'include',
            headers: {'content-type': 'application/json', 'x-twenty-session-cookie': '1'},
            body: JSON.stringify({query, variables})})).json());
          const p = await g('mutation($d:PersonCreateInput!){createPerson(data:$d){id}}',
            {d: {name: {firstName: 'TEST', lastName: 'Dossier Mail'}, emails: {primaryEmail: 'e2e-mail@test.veridian.site'}}});
          const id = p?.data?.createPerson?.id;
          if (!id) return {erreur: JSON.stringify(p).slice(0, 300)};
          const t = new Date().toISOString();
          const m = await g('mutation($d:[EchangeMailCreateInput!]!){createEchangeMails(data:$d){id}}', {d: [
            {objet: 'TEST VER-267 envoi', sens: 'ENVOYE', statut: 'OUVERT', survenuLe: t, personId: id, hubExtId: 'e2e:ver267:1'},
            {objet: 'TEST VER-267 réponse', sens: 'RECU', survenuLe: t, personId: id, hubExtId: 'e2e:ver267:2'}].slice(0, SABOTAGE ? 1 : 2)});
          const champs = await g('{__type(name:"EchangeMail"){fields{name}}}', {});
          return {id, mails: (m?.data?.createEchangeMails || []).length, erreur: m?.errors ? JSON.stringify(m.errors).slice(0, 300) : null,
            champs: (champs?.data?.__type?.fields || []).map(f => f.name)};
        }""", os.environ.get("PARCOURS_SABOTAGE_MAIL") == "1")
        sans_corps = not any(c in (cree.get("champs") or []) for c in ("corps", "body", "texte", "html", "contenu"))
        lignes = []
        onglet_visible = False
        if cree.get("id") and cree.get("mails"):
            page.goto(racine + "/object/person/" + cree["id"], wait_until="domcontentloaded")
            attendre_rendu(page, 300)
            page.wait_for_timeout(3000)
            # L'onglet se lit dans la barre d'onglets (au-dessus de la zone de droite), jamais le champ « Mail » du panneau
            # de gauche, qui montre lui aussi les objets en pastilles (faux vert du 24/12/2026).
            def a_droite(loc, y_max=None):
                # Zone de droite de la fiche (x > 560 sur 1400) ; la barre d'onglets est en haut (y < 110).
                vus = []
                for i in range(loc.count()):
                    boite = loc.nth(i).bounding_box()
                    if boite and boite["x"] > 560 and (y_max is None or boite["y"] < y_max) and loc.nth(i).is_visible():
                        vus.append(loc.nth(i))
                return vus
            onglets = a_droite(page.get_by_text("Mail", exact=True), y_max=110)
            onglet_visible = bool(onglets)
            if onglet_visible:
                onglets[0].click(timeout=15000)
                page.wait_for_timeout(4000)
            page.screenshot(path=f"{OUT}/2c-dossier-mail.png")
            entetes = a_droite(page.get_by_text("Sens", exact=True))
            lignes = [o for o in ("TEST VER-267 envoi", "TEST VER-267 réponse") if a_droite(page.get_by_text(o, exact=True))] if entetes else []
        controle("dossier Mail : onglet visible à côté d'Appels et SMS, sans le menu More", onglet_visible)
        controle("dossier Mail de la fiche : une ligne par message dans l'onglet, objet sans corps",
                 len(lignes) == 2 and sans_corps, f"{lignes} · sans corps : {sans_corps} · {cree.get('erreur') or ''}"[:300])

    if not EMPRUNT:  # rebond HMAC (staging) : révocation, déconnexion, domaine nu
        code, _ = signe("/api/hub/users/sync", {"hub_user_id": HUB_ID, "revoke_sessions": True})
        page.goto(racine + "/objects/people", wait_until="domcontentloaded")
        # Jusqu'à 90 s pour le renvoi au Hub (15 s fixes ne suffisaient pas sur un bastion à 17 de charge, 10/11/2026).
        hote_hub = os.environ.get("HUB_HOTE", "app.veridian.site")
        for _ in range(90):
            hote = urlparse(page.url).hostname or ""
            if hote.startswith("hub.") or hote == hote_hub:
                break
            page.wait_for_timeout(1000)
        controle("revoke_sessions : session coupée", code == 200 and (urlparse(page.url).hostname.startswith("hub.") or urlparse(page.url).hostname == os.environ.get("HUB_HOTE", "app.veridian.site")), f"{code} {page.url[:80]}")

        # Reconnexion, puis déconnexion explicite.
        ctx.clear_cookies()
        _, texte = rebond(HUB_ID, EMAIL)
        page.goto(json.loads(texte)["magic_link_url"], wait_until="domcontentloaded")
        # Reconnexion attendue sur son résultat (la session lue), pas sur 12 s fixes.
        def reconnecte():
            try:
                return "crm." in (urlparse(page.url).hostname or "") and EMAIL in page.evaluate(lire)
            except Exception:
                return False

        for _ in range(90):
            if reconnecte():
                break
            page.wait_for_timeout(1000)
        page.goto(racine + "/settings/profile", wait_until="domcontentloaded")
        # L'élément lui-même, pas un délai fixe : 9 s n'ont pas suffi en prod le 09/11/2026.
        page.locator("#nav-item-logout").click(timeout=60000)
        page.wait_for_timeout(9000)
        corps = page.inner_text("body")
        controle("déconnexion : page locale, pas de rebond", "Continuer" in corps and urlparse(page.url).hostname == urlparse(racine).hostname, page.url[:90])
        href = page.get_by_role("link", name="Continuer").get_attribute("href")
        controle("Continuer : rebond sans auto", "bounce/prepare" in href and "auto=1" not in href, href[:110])
        page.goto(racine + "/objects/people", wait_until="domcontentloaded")
        page.wait_for_timeout(9000)
        controle("après déconnexion : toujours pas de rebond", "Continuer" in page.inner_text("body") and urlparse(page.url).hostname != "hub.staging.veridian.site", page.url[:90])

        # Domaine nu, navigateur vierge : le chemin d'un utilisateur qui ne connaît pas son espace.
        nu = nav.new_context(viewport={"width": 1400, "height": 900})
        nu.on("request", note)
        pn = nu.new_page()
        navs = []
        pn.on("request", lambda q: navs.append(q.url) if q.is_navigation_request() else None)
        pn.goto(BASE + "/settings/profile", wait_until="commit", timeout=120000)
        # Jusqu'à 90 s pour le rebond (25 s fixes ne suffisaient pas sur un bastion saturé, 09/11/2026),
        # puis 10 s de plus pour qu'une boucle éventuelle ait le temps de se montrer.
        for _ in range(90):
            if any("bounce/prepare" in u for u in navs):
                break
            pn.wait_for_timeout(1000)
        pn.wait_for_timeout(10000)
        vers_hub = [u for u in navs if "bounce/prepare" in u]
        controle("domaine nu : pas de boucle", len(navs) < 12, f"{len(navs)} navigations")
        controle("domaine nu : rebond auto vers la page demandée", bool(vers_hub) and "auto=1" in vers_hub[0] and "settings%2Fprofile" in vers_hub[0], (vers_hub or [pn.url])[0][:150])
        nu.close()

        # Domaine nu jusqu'à la page demandée : le Hub est simulé par l'appel signé qu'il ferait.
        arrivee = nav.new_context(viewport={"width": 1400, "height": 900})
        arrivee.on("request", note)

        def hub_simule(route):
            rep = route.fetch(max_redirects=0)
            cible = rep.headers.get("location", "")
            if "bounce/prepare" not in cible:
                route.fulfill(response=rep)
                return
            demande = urllib.parse.parse_qs(urlparse(cible).query).get("next", [""])[0]
            _, corps_lien = signe("/api/sso/issue-magic-link", {"hub_user_id": HUB_ID, "email": EMAIL, "next": demande})
            route.fulfill(status=302, headers={**rep.headers, "location": json.loads(corps_lien)["magic_link_url"]})

        arrivee.route("**/welcome*", hub_simule)
        pa = arrivee.new_page()
        pa.goto(BASE + "/settings/profile", wait_until="commit", timeout=120000)
        for _ in range(45):
            pa.wait_for_timeout(2000)
            if urlparse(pa.url).path == "/settings/profile" and urlparse(pa.url).hostname != urlparse(BASE).hostname:
                break
        controle("domaine nu : arrivée connectée sur la page demandée", urlparse(pa.url).path == "/settings/profile" and EMAIL in pa.evaluate(lire), pa.url[:90])
        arrivee.close()

        # Un seul essai automatique : navigateur vierge, deux passages.
        neuf = nav.new_context(viewport={"width": 1400, "height": 900})
        neuf.on("request", note)
        p3 = neuf.new_page()
        p3.set_default_navigation_timeout(180000)
        rebonds = []
        p3.on("request", lambda q: rebonds.append(q.url) if "bounce/prepare" in q.url else None)
        p3.goto(racine + "/objects/people", wait_until="domcontentloaded")
        p3.wait_for_timeout(12000)
        controle("sans session : rebond auto vers la page demandée", bool(rebonds) and "auto=1" in rebonds[0] and "objects%2Fpeople" in rebonds[0], (rebonds or [p3.url])[0][:150])
        p3.goto(racine + "/objects/people", wait_until="domcontentloaded")
        p3.wait_for_timeout(12000)
        controle("second passage : page locale", "Continuer" in p3.inner_text("body"), p3.url[:90])
        neuf.close()
    else:
        # OIDC (prod depuis le 23/12/2026) : un navigateur sans session part se connecter au Hub.
        neuf = nav.new_context(viewport={"width": 1400, "height": 900})
        neuf.on("request", note)
        p3 = neuf.new_page()
        p3.set_default_navigation_timeout(180000)
        vers_hub = []
        p3.on("request", lambda q: vers_hub.append(q.url) if q.is_navigation_request() and re.search(r"/oidc/auth|/authorize", q.url) else None)
        p3.goto(racine + "/objects/people", wait_until="domcontentloaded")
        for _ in range(60):
            if vers_hub or (urlparse(p3.url).hostname or "") == os.environ.get("HUB_HOTE", "app.veridian.site"):
                break
            p3.wait_for_timeout(1000)
        controle("sans session : connexion par le Hub (OIDC)", bool(vers_hub) or (urlparse(p3.url).hostname or "") == os.environ.get("HUB_HOTE", "app.veridian.site"), (vers_hub or [p3.url])[0].split("?")[0][:110])
        neuf.close()
    nav.close()

print(f"CONSOLE {len(console_erreurs)} erreur(s)", json.dumps(sorted(set(console_erreurs))[:15], ensure_ascii=False))
controle("navigateur : aucune exception de page non attrapée", not exceptions_page, str(exceptions_page[:3]))
externes = {h: n for h, n in hotes.items() if h and not h.endswith(".veridian.site")}
print("HOTES NAVIGATEUR", json.dumps(hotes))
print("HOTES TIERS DES PAGES DU HUB (hors périmètre CRM)", json.dumps(hub_tiers, ensure_ascii=False))
controle("navigateur : aucun hôte tiers depuis le CRM", not tiers_par_page, str(tiers_par_page)[:400])
if not EMPRUNT:  # en mode emprunt, le compte e2e est retiré par parcours-node02.sh (hub delete-tenant)
    code, _ = signe("/api/hub/users/sync", {"hub_user_id": HUB_ID, "deleted": True})
    code2, _ = rebond(HUB_ID, EMAIL)
    controle("compte supprimé par le Hub : plus de lien", code == 200 and code2 == 400, f"{code} {code2}")
    code, texte = lecture("/api/hub/users", "")
    controle("compte de test retiré de la liste", code == 200 and EMAIL not in texte, str(code))
    # Contrôle d'absence (parente, 09/11/2026) : aucun compte de parcours ne survit, ni celui-ci ni un d'un passage tué.
    restes = sorted(set(re.findall(r"parcours\+\d+@veridian\.site", texte)))
    controle("aucun compte parcours+* restant", code == 200 and not restes, str(restes)[:200])
print(f"EMAIL {EMAIL}")
print(f"VERDICT : {'ÉCHEC ' + str(echecs) if echecs else 'parcours réussi'}")
sys.exit(1 if echecs else 0)
