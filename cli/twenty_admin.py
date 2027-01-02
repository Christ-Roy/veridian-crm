#!/usr/bin/env python3
"""CLI du CRM Veridian (Twenty) : deux commandes, un seul code.

  twenty-admin   Veridian, sur le bastion : routes signées du Hub (jeton du compte de service en prod, HMAC en staging),
                 sessions par l'emprunt du Hub, clés rangées dans ~/credentials (jamais affichées), plugins, espaces jetables.
  veridian-crm   un client, un script ou son IA : SA clé API Twenty (TWENTY_API_KEY), l'API native et les outils MCP.
                 Refuse toute commande d'administration AVANT le moindre appel réseau, ne lit jamais le coffre de Veridian.

Registre : COMMANDES (fin du fichier). Chaque commande déclare son mode et les routes qu'elle couvre ; le garde
scripts/ci/api-reference.py le compare aux routes du code et génère docs/API.md.

Codes de sortie : 0 vrai · 1 faux · 2 mesure non aboutie.
"""
import argparse, fcntl, hashlib, hmac, json, os, re, secrets, shutil, subprocess, sys, threading, time
import urllib.error, urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlparse

CREDS = Path.home() / "credentials" / ".all-creds.env"
ENVS = {
    "staging": ("https://crm.staging.veridian.site", "CRM_HUB_API_SECRET_STAGING"),
    "prod": ("https://crm.app.veridian.site", "CRM_HUB_API_SECRET_PROD"),
}
SUFFIXES = ("API_URL", "API_KEY", "API_KEY_ID", "EMAIL", "WEBHOOK_ID", "WEBHOOK_SECRET", "WEBHOOK_URL")
CLOUDFLARED = Path.home() / ".local" / "bin" / "cloudflared"


class Echec(Exception):
    def __init__(self, message, code=1):
        super().__init__(message)
        self.code = code


def lire_creds():
    valeurs = {}
    if CREDS.exists():
        for ligne in CREDS.read_text().splitlines():
            m = re.match(r"^(?:export\s+)?([A-Z0-9_]+)=(.*)$", ligne.strip())
            if m:
                valeurs[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return valeurs


def ecrire_creds(maj, retirer=()):
    """Remplace ou ajoute des variables sous verrou ; jamais d'écho de valeur."""
    CREDS.parent.mkdir(parents=True, exist_ok=True)
    CREDS.touch(mode=0o600, exist_ok=True)
    with open(CREDS, "r+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        lignes = f.read().splitlines()
        noms = set(maj) | set(retirer)
        garde = [l for l in lignes if not any(re.match(rf"^(?:export\s+)?{n}=", l.strip()) for n in noms)]
        garde += [f'{k}="{v}"' for k, v in maj.items()]
        f.seek(0)
        f.write("\n".join(garde) + "\n")
        f.truncate()
    os.chmod(CREDS, 0o600)


def prefixe(env, sous_domaine):
    return f"TWENTY_{env.upper()}_{re.sub(r'[^A-Z0-9]', '_', sous_domaine.upper())}"


class Client:
    def __init__(self, env):
        self.env = env
        self.base, nom_secret = ENVS[env]
        # VER-283 : jeton de compte de service (hub compte-service run ... -- <commande>, JWT dans VERIDIAN_JETON).
        # Sans jeton, repli sur la super-clé HMAC, utilisée seulement là où la route l'exige (issue-magic-link).
        self.jeton = os.environ.get("VERIDIAN_JETON") or None
        self.nom_secret = nom_secret
        self._secret = None
        if not self.jeton and not self.secret:
            raise Echec(f"{nom_secret} absent de l'environnement et de {CREDS}", 2)
        self.ouvreur = urllib.request.build_opener(_SansRedirection)

    @property
    def secret(self):
        # Super-clé HMAC lue seulement quand une route l'exige (issue-magic-link) : sous jeton de service, rien d'autre.
        if self._secret is None:
            self._secret = os.environ.get(self.nom_secret) or lire_creds().get(self.nom_secret)
        return self._secret

    def http(self, url, corps=None, entetes=None, methode=None, jamais_2=False):
        req = urllib.request.Request(url, data=corps, headers=entetes or {},
                                     method=methode or ("POST" if corps is not None else "GET"))
        try:
            r = self.ouvreur.open(req, timeout=120)
            return r.status, r.read().decode(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode(), e.headers
        except (urllib.error.URLError, TimeoutError) as e:
            raise Echec(f"{urlparse(url).netloc} injoignable : {e}", 2)

    def signe(self, chemin, charge=None, methode=None, hmac_seul=False):
        """Signature v2 du Hub (CONTRAT-HUB §6.1, 26/11/2026) : ts, méthode, chemin, requête, empreinte du corps ; usage unique."""
        corps = json.dumps(charge).encode() if charge is not None else b""
        methode = methode or ("POST" if charge is not None else "GET")
        if self.jeton and not hmac_seul:
            # VER-283, CONTRAT-CLI §6.5 : jeton ES256 du compte de service, portée apps:ecriture:crm (lecture sur les GET).
            return self.http(self.base + chemin, corps if charge is not None else None,
                             {"Content-Type": "application/json", "Authorization": f"Bearer {self.jeton}"}, methode)
        if not self.secret:
            raise Echec(f"{chemin} exige la super-clé HMAC (absente)", 2)
        t = str(int(time.time() * 1000))
        u = urlparse(self.base + chemin)
        canon = "\n".join([t, methode.upper(), u.path, u.query, hashlib.sha256(corps).hexdigest()])
        s = hmac.new(self.secret.encode(), canon.encode(), hashlib.sha256).hexdigest()
        return self.http(self.base + chemin, corps if charge is not None else None,
                         {"Content-Type": "application/json", "X-Veridian-Timestamp": t, "X-Veridian-Hub-Signature": s,
                          "X-Veridian-Sig-Version": "2"}, methode)

    def gql(self, origine, requete, variables=None, jeton=None, chemin="/metadata"):
        entetes = {"Content-Type": "application/json", "Origin": origine}
        if jeton:
            entetes["Authorization"] = f"Bearer {jeton}"
        code, texte, _ = self.http(origine + chemin, json.dumps({"query": requete, "variables": variables or {}}).encode(), entetes)
        try:
            donnees = json.loads(texte)
        except ValueError:
            raise Echec(f"{chemin} {code} : réponse illisible {texte[:120]!r}", 2)
        if donnees.get("errors"):
            raise Echec(f"{chemin} : {donnees['errors'][0].get('message', '')[:200]}")
        return donnees["data"]

    def utilisateurs(self):
        code, texte, _ = self.signe("/api/hub/users", None, "GET")
        if code != 200:
            raise Echec(f"/api/hub/users {code} {texte[:120]}", 2)
        return json.loads(texte)["users"]

    def session(self, email, sous_domaine):
        """Ouvre une session de l'utilisateur sur le workspace, par le rebond signé. Rend (origine, jeton)."""
        email = email.lower()
        hub = next((u for u in self.utilisateurs() if (u.get("email") or "").lower() == email), None)
        if not hub or not hub.get("hub_user_id"):
            raise Echec(f"{email} n'a pas de compte relié au Hub dans le CRM {self.env}")
        domaine = urlparse(self.base).hostname
        if self.env == "prod" and os.environ.get("TWENTY_ADMIN_HMAC") != "1":
            # Parente, 12/12/2026 : le Hub reste le seul signataire de issue-magic-link. En prod, la session s'ouvre par un
            # emprunt du Hub (hub open : POST /api/admin/impersonate), journalisé au Hub et au CRM, borné à 1 h.
            # Le lien est suivi ici, jamais affiché : c'est une entrée chez le client.
            code, cible = self._session_par_emprunt(email)
        else:
            charge = {"hub_user_id": hub["hub_user_id"], "email": email}
            if sous_domaine:
                charge["next"] = f"https://{sous_domaine}.{domaine}/"
            code, texte, _ = self.signe("/api/sso/issue-magic-link", charge, hmac_seul=True)
            if code != 200:
                raise Echec(f"issue-magic-link {code} {texte[:120]}")
            code, _, entetes = self.http(json.loads(texte)["magic_link_url"])
            cible = urlparse(entetes.get("Location") or "")
        jeton_connexion = parse_qs(cible.query).get("loginToken", [None])[0]
        if not jeton_connexion:
            raise Echec(f"le lien n'a pas rebondi vers un workspace ({code})", 2)
        origine = f"{cible.scheme}://{cible.netloc}"
        d = self.gql(origine, "mutation($l:String!,$o:String!){getAuthTokensFromLoginToken(loginToken:$l,origin:$o)"
                              "{tokens{accessOrWorkspaceAgnosticToken{token}}}}", {"l": jeton_connexion, "o": origine})
        jeton = d["getAuthTokensFromLoginToken"]["tokens"]["accessOrWorkspaceAgnosticToken"]["token"]
        ws = self.gql(origine, "{currentWorkspace{id subdomain displayName}}", jeton=jeton)["currentWorkspace"]
        if sous_domaine and ws["subdomain"] != sous_domaine:
            raise Echec(f"{email} n'est pas membre de {sous_domaine} (session ouverte sur {ws['subdomain']})")
        return origine, jeton, ws


def _hub_cli():
    from importlib.machinery import SourceFileLoader
    return SourceFileLoader("hub_cli", str(Path.home() / ".claude/skills/hub-admin/bin/hub")).load_module()


def _requete_du_lien(url):
    """Une étape du lien. La page d'emprunt du Hub (CASA C13) ne consomme rien au GET : son jeton est dans le fragment, que son
    formulaire poste au même chemin, depuis la même origine. Le jeton ne passe donc jamais dans une URL."""
    cible = urlparse(url)
    fragment = parse_qs(cible.fragment)
    entetes = {"User-Agent": "twenty-admin"}
    if not fragment.get("t"):
        return urllib.request.Request(url, headers=entetes)
    champs = {"token": fragment["t"][0]} | ({"vers": fragment["vers"][0]} if fragment.get("vers") else {})
    return urllib.request.Request(cible._replace(fragment="").geturl(), data=urlencode(champs).encode(), method="POST",
                                  headers=entetes | {"Origin": f"{cible.scheme}://{cible.netloc}"})


def _session_par_emprunt(self, email):
    """Suit le lien d'emprunt du Hub, redirection par redirection, jusqu'au loginToken du CRM. Rend (code, cible)."""
    hub = _hub_cli()
    statut, corps = hub.call(self.env, "POST", "impersonate",
                             {"email": email, "raison": f"twenty-admin {' '.join(sys.argv[1:3])}"[:200]}, timeout=45)
    if statut not in (200, 201):
        raise Echec(f"emprunt refusé par le Hub ({statut})", 2)
    lien = (corps.get("links") or {}).get("crm")
    if not lien:
        raise Echec("le Hub n'ouvre pas le CRM pour ce compte (pas de lien crm)", 2)
    pot = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(), _SansRedirection)
    url, code = lien, 0
    for _ in range(12):
        try:
            with pot.open(_requete_du_lien(url), timeout=45) as r:
                code, suivant = r.status, None
        except urllib.error.HTTPError as e:
            code, suivant = e.code, e.headers.get("Location")
        if not suivant:
            break
        url = urljoin(url, suivant)
        cible = urlparse(url)
        if parse_qs(cible.query).get("loginToken"):
            return code, cible
    raise Echec(f"le lien d'emprunt n'a pas abouti à une session CRM ({code})", 2)


class _SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


Client._session_par_emprunt = _session_par_emprunt


def info(message):
    print(message, flush=True)


def cmd_workspaces(a):
    c = Client(a.env)
    emails = [a.email] if a.email else [u["email"] for u in c.utilisateurs() if u.get("hub_user_id")]
    for email in emails:
        code, texte, _ = c.signe(f"/api/users/by-email?email={quote(email, safe='')}", None, "GET")
        for w in json.loads(texte).get("workspaces", []) if code == 200 else []:
            info("\t".join(str(w.get(k)) for k in ("subdomain", "workspace_name", "role", "plan", "status", "tenant_id")) + f"\t{email}")
    return 0


def cmd_grant(a):
    c = Client(a.env)
    origine, jeton, ws = c.session(a.email, a.workspace)
    a.workspace = ws["subdomain"]
    p = prefixe(a.env, ws["subdomain"])
    deja = lire_creds()
    if deja.get(f"{p}_API_KEY") and not a.remplacer:
        raise Echec(f"{p}_API_KEY existe déjà : --remplacer pour révoquer l'ancienne et en créer une neuve")
    roles = c.gql(origine, "{getApiKeyRoles{id label}}", jeton=jeton)["getApiKeyRoles"]
    admin = next((r for r in roles if r["label"] == "Admin"), None)
    if not admin:
        raise Echec(f"aucun rôle Admin assignable ({[r['label'] for r in roles]})")
    expire = (datetime.now(timezone.utc) + timedelta(days=a.jours)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    cle = c.gql(origine, "mutation($i:CreateApiKeyInput!){createApiKey(input:$i){id}}",
                {"i": {"name": a.nom, "expiresAt": expire, "roleId": admin["id"]}}, jeton)["createApiKey"]
    secret_cle = c.gql(origine, "mutation($a:UUID!,$e:String!){generateApiKeyToken(apiKeyId:$a,expiresAt:$e){token}}",
                       {"a": cle["id"], "e": expire}, jeton)["generateApiKeyToken"]["token"]
    maj = {f"{p}_API_URL": origine, f"{p}_API_KEY": secret_cle, f"{p}_API_KEY_ID": cle["id"], f"{p}_EMAIL": a.email.lower()}
    if a.webhook_url:
        secret_hook = secrets.token_hex(32)
        hook = c.gql(origine, "mutation($i:CreateWebhookInput!){createWebhook(input:$i){id}}",
                     {"i": {"targetUrl": a.webhook_url, "operations": a.operations, "roleId": admin["id"],
                            "secret": secret_hook, "description": f"agent {a.nom}"}}, secret_cle)["createWebhook"]
        maj.update({f"{p}_WEBHOOK_ID": hook["id"], f"{p}_WEBHOOK_SECRET": secret_hook, f"{p}_WEBHOOK_URL": a.webhook_url})
    ancien = {s: deja.get(f"{p}_{s}") for s in ("API_KEY_ID", "WEBHOOK_ID")}
    ecrire_creds(maj, retirer=[f"{p}_{s}" for s in SUFFIXES if f"{p}_{s}" not in maj])
    if a.remplacer:
        _revoquer(c, origine, jeton, ancien["API_KEY_ID"], ancien["WEBHOOK_ID"])
    info(f"workspace {ws['subdomain']} ({ws['displayName']}) : clé {cle['id']}, rôle Admin, expire {expire[:10]}")
    if a.webhook_url:
        info(f"webhook {maj[f'{p}_WEBHOOK_ID']} -> {a.webhook_url} ({', '.join(a.operations)})")
    info(f"rangé dans {CREDS} : {', '.join(sorted(maj))}")
    return 0


def _revoquer(c, origine, jeton, cle_id, hook_id):
    if hook_id:
        try:
            c.gql(origine, "mutation($i:UUID!){deleteWebhook(id:$i){id}}", {"i": hook_id}, jeton)
        except Echec as e:
            info(f"webhook {hook_id} non retiré : {e}")
    if cle_id:
        c.gql(origine, "mutation($i:RevokeApiKeyInput!){revokeApiKey(input:$i){id}}", {"i": {"id": cle_id}}, jeton)


def _rangement(a):
    p = prefixe(a.env, a.workspace)
    v = lire_creds()
    if not v.get(f"{p}_API_KEY"):
        raise Echec(f"{p}_API_KEY absent : lance d'abord agent:grant", 2)
    return p, v


def _espace_reel_confirme(a, p, v):
    """Un espace qui n'est pas un jetable rangé (veridian-4, un client) ne se touche que nommé deux fois."""
    if v.get(f"{p}_JETABLE_TENANT_ID"):
        return
    if getattr(a, "confirm_espace", None) != a.workspace:
        raise Echec(f"{a.workspace} n'est pas un espace jetable : relancer avec --confirm-espace {a.workspace} si c'est voulu", 2)


def cmd_revoke(a):
    """Une clé API ne peut pas révoquer de clé : la révocation passe par une session du membre rangé."""
    p, v = _rangement(a)
    _espace_reel_confirme(a, p, v)
    c = Client(a.env)
    origine, jeton, _ = c.session(v[f"{p}_EMAIL"], a.workspace)
    _revoquer(c, origine, jeton, v[f"{p}_API_KEY_ID"], v.get(f"{p}_WEBHOOK_ID"))
    code, _, _ = c.http(v[f"{p}_API_URL"] + "/rest/companies?limit=1", None, {"Authorization": f"Bearer {v[f'{p}_API_KEY']}"})
    ecrire_creds({}, retirer=[f"{p}_{s}" for s in SUFFIXES])
    info(f"clé {v[f'{p}_API_KEY_ID']} révoquée (appel suivant : {code}), variables {p}_* retirées")
    return 0 if code in (401, 403) else 1


def cmd_creds_retirer(a):
    """Retire du coffre les seules variables nommées d'un espace (jamais par préfixe : veridian est un préfixe de veridian-4)."""
    p, v = prefixe(a.env, a.workspace), lire_creds()
    _espace_reel_confirme(a, p, v)
    noms = [f"{p}_{s}" for s in SUFFIXES + ("JETABLE_TENANT_ID", "JETABLE_HUB_USER_ID")]
    presents = [n for n in noms if n in v]
    ecrire_creds({}, retirer=noms)
    autres = sorted(k for k in v if k.startswith(p + "_") and k not in noms)
    info(f"{len(presents)} variable(s) {p}_* retirée(s) ; gardées car d'un autre espace ou d'un autre usage : {len(autres)}")
    return 0


def cmd_test(a):
    p, v = _rangement(a)
    c = Client(a.env)
    origine, h = v[f"{p}_API_URL"], {"Authorization": f"Bearer {v[f'{p}_API_KEY']}", "Content-Type": "application/json"}
    code, texte, _ = c.http(origine + "/rest/companies?limit=1", None, h)
    ok_rest = code == 200
    info(f"REST /rest/companies : {code}")
    code, texte, _ = c.http(origine + "/mcp", json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).encode(),
                            {**h, "Accept": "application/json, text/event-stream"})
    outils = 0
    for ligne in texte.splitlines() if code == 200 else []:
        if ligne.startswith("data:"):
            outils = len(json.loads(ligne[5:]).get("result", {}).get("tools", []))
    info(f"MCP tools/list : {code}, {outils} outils")
    return 0 if ok_rest and outils else 1


class _Recepteur(BaseHTTPRequestHandler):
    secret = ""
    recus = []

    def do_POST(self):
        evenement, valide = None, False
        try:
            longueur = int(self.headers.get("Content-Length") or 0)
            corps = self.rfile.read(longueur) if longueur else b""
            t = self.headers.get("X-Twenty-Webhook-Timestamp", "")
            attendu = hmac.new(self.secret.encode(), f"{t}:".encode() + corps, hashlib.sha256).hexdigest()
            valide = hmac.compare_digest(attendu, self.headers.get("X-Twenty-Webhook-Signature", ""))
            charge = json.loads(corps) if corps else None
            evenement = charge.get("eventName") if isinstance(charge, dict) else f"corps {type(charge).__name__}"
        except Exception as e:
            evenement = f"illisible ({type(e).__name__})"
        self.recus.append((evenement, valide))
        self.send_response(200 if valide else 401)
        self.end_headers()

    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"recepteur-twenty-admin")

    def log_message(self, *args):
        pass


def _tunnel(port):
    """Tunnel public éphémère (trycloudflare, sans compte) : aucune exception SSRF à ouvrir dans Twenty."""
    binaire = shutil.which("cloudflared") or (str(CLOUDFLARED) if CLOUDFLARED.exists() else None)
    if not binaire:
        raise Echec(f"cloudflared absent (attendu dans le PATH ou {CLOUDFLARED})", 2)
    proc = subprocess.Popen([binaire, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    fin = time.time() + 60
    while time.time() < fin:
        ligne = proc.stdout.readline()
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", ligne)
        if m:
            threading.Thread(target=lambda: [None for _ in proc.stdout], daemon=True).start()
            return proc, m.group(0)
    proc.kill()
    raise Echec("le tunnel n'a pas donné d'URL en 60 s", 2)


def _attendre_dns(hote, ms=180_000):
    fin = time.time() + ms / 1000
    while time.time() < fin:
        vus = [subprocess.run(["dig", "+short", "A", hote, f"@{r}"], capture_output=True, text=True, timeout=10).stdout.strip()
               for r in ("1.1.1.1", "8.8.8.8", "9.9.9.9")]
        if sum(map(bool, vus)) >= 2:  # Quad9 ne résout pas trycloudflare (25/11/2026) ; le témoin positif tranche
            time.sleep(20)
            return
        time.sleep(5)
    raise Echec(f"{hote} non résolu par les résolveurs publics en {ms // 1000} s", 2)


def cmd_preuve(a):
    """Parcours complet : récepteur + tunnel, grant avec webhook, appel REST qui crée une société,
    réception signée du webhook, puis révocation (sauf --garder)."""
    serveur = ThreadingHTTPServer(("127.0.0.1", 0), _Recepteur)
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    proc, url = _tunnel(serveur.server_address[1])
    try:
        # Prêt seulement quand NOTRE récepteur répond à travers le tunnel : avant l'enregistrement,
        # Cloudflare répond lui-même (530) et un webhook envoyé à ce moment se perd.
        pret = False
        for _ in range(45):
            try:
                with urllib.request.urlopen(url, timeout=10) as r:
                    pret = r.read() == b"recepteur-twenty-admin"
            except Exception:
                pass
            if pret:
                break
            time.sleep(2)
        if not pret:
            raise Echec("le tunnel ne joint pas le récepteur en 90 s", 2)
        # Mesuré le 08/11/2026 : le CRM résout le nom neuf du tunnel par d'autres résolveurs que le bastion ;
        # un webhook envoyé avant leur propagation échoue en 20 ms, sans nouvel essai.
        _attendre_dns(urlparse(url).hostname)
        _Recepteur.recus.clear()
        a.webhook_url, a.remplacer = url + "/twenty", True
        cmd_grant(a)
        _Recepteur.recus.clear()
        c = Client(a.env)
        p = prefixe(a.env, a.workspace)
        v = lire_creds()
        _Recepteur.secret = v[f"{p}_WEBHOOK_SECRET"]
        h = {"Authorization": f"Bearer {v[f'{p}_API_KEY']}", "Content-Type": "application/json"}
        nom = f"Preuve agent {int(time.time())}"
        code, texte, _ = c.http(v[f"{p}_API_URL"] + "/rest/companies", json.dumps({"name": nom}).encode(), h)
        info(f"REST création « {nom} » : {code}")
        fin = time.time() + a.attente
        while time.time() < fin and not any(e == "company.created" for e, _ in _Recepteur.recus):
            time.sleep(1)
        recu = [(e, ok) for e, ok in _Recepteur.recus if e == "company.created"]
        info(f"webhook company.created reçu : {bool(recu)}, signature valide : {bool(recu) and all(ok for _, ok in recu)}"
             f" ({len(_Recepteur.recus)} appel(s) en {a.attente} s max : {sorted({e or '?' for e, _ in _Recepteur.recus})})")
        societe = json.loads(texte).get("data", {}).get("createCompany", {}).get("id") if code == 201 else None
        if societe:
            c.http(v[f"{p}_API_URL"] + f"/rest/companies/{societe}", None, h, "DELETE")
        resultat = 0 if code == 201 and recu and all(ok for _, ok in recu) else 1
        if not a.garder:
            resultat = max(resultat, cmd_revoke(a))
        return resultat
    finally:
        proc.terminate()
        serveur.shutdown()


def cmd_run(a):
    p, v = _rangement(a)
    lanceur = shutil.which("twenty")
    if not lanceur:
        raise Echec("CLI natif `twenty` introuvable (~/bin/twenty)", 2)
    env = {k: val for k, val in os.environ.items() if k not in ("TWENTY_REMOTE",)}
    env.update({"TWENTY_API_URL": v[f"{p}_API_URL"], "TWENTY_API_KEY": v[f"{p}_API_KEY"]})
    commande = a.commande[1:] if a.commande[:1] == ["--"] else a.commande
    return subprocess.call([lanceur, *commande], env=env)


def _hote_port(valeur, port_defaut):
    hote, _, port = valeur.partition(":")
    return hote, int(port or port_defaut)


def cmd_compte_mail(a):
    """Profil mail et agenda d'un membre (IMAP/SMTP/CalDAV, natif). Twenty teste la connexion avant d'enregistrer.
    Le mot de passe est lu dans une variable (~/credentials), jamais en argument ni affiché."""
    def lire(nom):
        valeur = os.environ.get(nom) or lire_creds().get(nom)
        if not valeur:
            raise Echec(f"{nom} absent de l'environnement et de {CREDS}", 2)
        return valeur

    secret = lire(a.mot_de_passe_var)
    utilisateur = a.utilisateur or a.adresse
    params = {"name": a.nom or a.adresse}
    for cle, valeur, port, securite in (("IMAP", a.imap, 993, a.securite_imap), ("SMTP", a.smtp, 465, a.securite_smtp)):
        if valeur:
            hote, port = _hote_port(valeur, port)
            params[cle] = {"host": hote, "port": port, "username": utilisateur, "password": secret, "connectionSecurity": securite}
    if a.caldav:
        # Twenty passe `host` tel quel au client DAV comme URL du serveur : on garde l'URL entière.
        url = a.caldav if a.caldav.startswith("http") else f"https://{a.caldav}"
        params["CALDAV"] = {"host": url, "port": 443, "username": a.caldav_utilisateur or utilisateur,
                            "password": lire(a.caldav_mot_de_passe_var) if a.caldav_mot_de_passe_var else secret,
                            "connectionSecurity": "SSL_TLS"}
    if "IMAP" not in params and "CALDAV" not in params:
        raise Echec("au moins --imap ou --caldav", 2)
    c = Client(a.env)
    origine, jeton, ws = c.session(a.email, a.workspace)
    r = c.gql(origine, "mutation($h:String!,$p:EmailAccountConnectionParameters!){saveImapSmtpCaldavAccount(handle:$h,connectionParameters:$p){success connectedAccountId}}",
              {"h": a.adresse, "p": params}, jeton)["saveImapSmtpCaldavAccount"]
    info(f"compte {a.adresse} ({'+'.join(k for k in ('IMAP', 'SMTP', 'CALDAV') if k in params)}) ajouté à {a.email} sur {ws['subdomain']} : {r['connectedAccountId']}")
    if not r.get("success"):
        return 1
    if not a.demarrer:
        info("synchronisation pas encore lancée : régler les canaux (Paramètres > Comptes), ou --demarrer")
        return 0
    d = c.gql(origine, "mutation($i:UUID!){startChannelSync(connectedAccountId:$i){success}}", {"i": r["connectedAccountId"]}, jeton)
    info("synchronisation lancée" if d["startChannelSync"]["success"] else "synchronisation REFUSÉE")
    return 0 if d["startChannelSync"]["success"] else 1


def _lignes(fichier):
    if fichier.endswith(".csv"):
        import csv
        with open(fichier, newline="") as f:
            return [{k: v for k, v in ligne.items() if v not in (None, "")} for ligne in csv.DictReader(f)]
    with open(fichier) as f:
        return [json.loads(l) for l in f if l.strip()]


def cmd_import(a):
    """Création en masse par l'API native (POST /rest/batch/<objet>), par lots, avec la clé rangée par agent:grant.
    JSONL : un objet par ligne, champs au format REST de Twenty (ex. {"name": "ACME", "domainName": {"primaryLinkUrl": "acme.fr"}})."""
    p, v = _rangement(a)
    c = Client(a.env)
    h = {"Authorization": f"Bearer {v[f'{p}_API_KEY']}", "Content-Type": "application/json"}
    lignes = _lignes(a.fichier)
    crees, echecs = 0, []
    for i in range(0, len(lignes), a.lot):
        lot = lignes[i:i + a.lot]
        code, texte, _ = c.http(f"{v[f'{p}_API_URL']}/rest/batch/{a.objet}", json.dumps(lot).encode(), h)
        if code in (200, 201):
            crees += len(lot)
        else:
            echecs.append(f"lignes {i + 1}-{i + len(lot)} : {code} {texte[:160]}")
            if not a.continuer:
                break
    info(f"{crees}/{len(lignes)} {a.objet} créés sur {a.workspace}" + (f" ; {len(echecs)} lot(s) refusé(s)" if echecs else ""))
    for e in echecs[:5]:
        info("  " + e)
    return 0 if not echecs else 1


# ---------------------------------------------------------------------------------------------------------------
# Espaces jetables et plugins (apps Twenty) : tout par le natif (registre privé `twenty app publish --private`,
# `twenty app install`), rien de réécrit. Contrat des plugins : CLAUDE.md du dépôt Veridian-site/veridian-crm-apps.
# ---------------------------------------------------------------------------------------------------------------
APPS_DEPOT = Path(os.environ.get("VERIDIAN_CRM_APPS", Path.home() / "Bureau" / "veridian-platform" / "veridian-crm-apps"))
EDITEUR = {"prod": "veridian-4", "staging": "editeur-d-apps-permanent"}   # workspace propriétaire des enregistrements d'apps
ETAT = Path.home() / ".local" / "state" / "twenty-admin"
CHAMPS_CHOIX = ("SELECT", "MULTI_SELECT")


def _cle_editeur(env, ws):
    """Jeton d'éditeur (30/11/2026) : seul à pouvoir déposer du code d'app (VERIDIAN_APP_EDITOR_API_KEY_IDS côté serveur)."""
    p = prefixe(env, ws)
    v = lire_creds()
    if not v.get(f"{p}_EDITEUR_API_KEY"):
        raise Echec(f"{p}_EDITEUR_API_KEY absent : le jeton d'éditeur se crée par une session de membre, rôle Admin", 2)
    return v.get(f"{p}_EDITEUR_API_URL") or v[f"{p}_API_URL"], v[f"{p}_EDITEUR_API_KEY"]


def _cle(env, ws):
    p = prefixe(env, ws)
    v = lire_creds()
    if not v.get(f"{p}_API_KEY"):
        raise Echec(f"{p}_API_KEY absent : twenty-admin --env {env} agent:grant {ws} --email <membre>", 2)
    return v[f"{p}_API_URL"], v[f"{p}_API_KEY"]


def _gql_cle(c, url, cle, requete, variables=None, chemin="/metadata"):
    code, texte, _ = c.http(url + chemin, json.dumps({"query": requete, "variables": variables or {}}).encode(),
                            {"Authorization": f"Bearer {cle}", "Content-Type": "application/json"})
    try:
        d = json.loads(texte)
    except ValueError:
        raise Echec(f"{chemin} {code} : réponse illisible", 2)
    if d.get("errors"):
        raise Echec(f"{chemin} : {d['errors'][0].get('message', '')[:240]}")
    return d["data"]


def _cli_twenty(url, cle, args, cwd=None):
    """CLI natif avec la clé en variable d'environnement (jamais en argument, jamais affichée)."""
    env = {k: val for k, val in os.environ.items() if k != "TWENTY_REMOTE"}
    env.update({"TWENTY_API_URL": url, "TWENTY_API_KEY": cle, "COREPACK_ENABLE_DOWNLOAD_PROMPT": "0",
                "PATH": f"{Path.home()}/.local/twenty-cli/node/bin:" + env.get("PATH", "")})
    if cwd:   # dans une app : la version épinglée du dépôt (package.json), pas le lanceur global
        commande = ["nice", "-n", "19", "corepack", "yarn", "twenty", *args]
    else:
        commande = [shutil.which("twenty") or str(Path.home() / "bin" / "twenty"), *args]
    r = subprocess.run(commande, cwd=cwd, env=env, capture_output=True, text=True, timeout=1800)
    return r.returncode, r.stdout, r.stderr


def _json_de(texte):
    i = texte.find("{")
    if i < 0:
        raise Echec("sortie JSON introuvable", 2)
    return json.JSONDecoder().raw_decode(texte[i:])[0]


def _raison(sortie, erreur):
    """Raison lisible d'un échec du CLI natif : le JSON de stdout (error.message) prime ; stderr ne porte souvent qu'une
    barre de progression (« Installing… 0% »), qui masquait le refus de la garde le 26/11."""
    try:
        e = _json_de(sortie or "").get("error") or {}
        if e.get("message"):
            return f"{e.get('code', '')} {e['message']}".strip()
    except Exception:
        pass
    return (erreur or sortie or "")[-600:]


def _app(nom):
    dossier = APPS_DEPOT / nom
    if not (dossier / "package.json").exists():
        connues = sorted(d.name for d in APPS_DEPOT.iterdir() if (d / "package.json").exists()) if APPS_DEPOT.exists() else []
        raise Echec(f"app {nom} introuvable dans {APPS_DEPOT} (connues : {', '.join(connues)})", 2)
    pkg = json.loads((dossier / "package.json").read_text())
    return dossier, pkg["version"]


def _manifeste(dossier):
    # Robert, 27/11 : rien ne calcule sur le bastion sans raison. Un dossier propre au même commit a le même manifeste.
    sha = subprocess.run(["git", "-C", str(dossier), "log", "-1", "--format=%H", "--", "."], capture_output=True, text=True).stdout.strip()
    sale = subprocess.run(["git", "-C", str(dossier), "status", "--porcelain", "--", "."], capture_output=True, text=True).stdout.strip()
    cache = ETAT / f"manifeste-{dossier.name}-{sha}.json" if sha and not sale else None
    if cache and cache.exists():
        return json.loads(cache.read_text())
    code, sortie, erreur = _cli_twenty("", "", ["app", "build", "--json"], cwd=dossier)
    if code != 0:
        raise Echec(f"build de {dossier.name} en échec : {_raison(sortie, erreur)}", 1)
    d = _json_de(sortie)
    manifeste = d.get("manifest") or d.get("data", {}).get("manifest") or d
    if cache:
        ETAT.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(manifeste))
    return manifeste


def _uid(manifeste):
    uid = (manifeste.get("application") or {}).get("universalIdentifier")
    if not uid:
        raise Echec("universalIdentifier de l'application absent du manifeste", 2)
    return uid


def _uid_source(dossier):
    """Identifiant de l'app lu dans ses sources (aucun build : Robert, 27/11, rien ne calcule sur le bastion)."""
    config = dossier / "src" / "application.config.ts"
    if config.exists():
        m = re.search(r"universalIdentifier:\s*'([0-9a-f-]{36})'", config.read_text())
        if m:
            return m.group(1)
    for f in sorted((dossier / "src").rglob("*.ts")):
        m = re.search(r"export const APPLICATION_UNIVERSAL_IDENTIFIER\s*=\s*'([0-9a-f-]{36})'", f.read_text())
        if m:
            return m.group(1)
    raise Echec(f"identifiant de {dossier.name} introuvable dans ses sources", 2)


def _registre(c, url, cle, uid):
    return _gql_cle(c, url, cle, "query($u:String!){findApplicationRegistrationByUniversalIdentifier(universalIdentifier:$u)"
                                 "{id name sourceType latestAvailableVersion ownerWorkspaceId}}",
                    {"u": uid})["findApplicationRegistrationByUniversalIdentifier"]


def _installees(c, url, cle):
    return {a["universalIdentifier"]: a for a in
            _gql_cle(c, url, cle, "{findManyApplications{id name universalIdentifier version autoUpgrade}}")["findManyApplications"]}


def _photo_choix(c, url, cle, application_id):
    """Distribution de chaque champ SELECT de l'app : {objet.champ: {valeur: nombre, None: nombre}}.
    Garde-fou du 14/11 (129 valeurs vidées par un changement d'options) : comparée avant et après installation."""
    objets = _gql_cle(c, url, cle, "{objects(paging:{first:300},filter:{}){edges{node{namePlural "
                                  "fields(paging:{first:400},filter:{}){edges{node{name type applicationId options isActive}}}}}}}")
    photo, h = {}, {"Authorization": f"Bearer {cle}"}
    for e in objets["objects"]["edges"]:
        o = e["node"]
        for f in (x["node"] for x in o["fields"]["edges"]):
            if f["applicationId"] != application_id or f["type"] not in CHAMPS_CHOIX or not f["isActive"]:
                continue
            compte = {}
            for valeur in [opt["value"] for opt in (f.get("options") or [])] + [None]:
                if f["type"] == "SELECT":
                    filtre = f'{f["name"]}[is]:NULL' if valeur is None else f'{f["name"]}[eq]:"{valeur}"'
                else:
                    filtre = f'{f["name"]}[is]:NULL' if valeur is None else f'{f["name"]}[containsAny]:["{valeur}"]'
                for essai in range(8):
                    code, texte, _ = c.http(f"{url}/rest/{o['namePlural']}?limit=1&filter={quote(filtre)}", None, h)
                    if code == 429:
                        time.sleep(15)
                        continue
                    # juste après une installation, l'API REST ne connaît pas encore un objet neuf (mesuré le 22/11)
                    if code == 400 and "not found" in texte:
                        time.sleep(5)
                        continue
                    break
                if code == 400 and "invalid input value for enum" in texte:
                    compte[str(valeur)] = 0   # option retirée de la base : plus aucune fiche ne la porte
                    continue
                if code != 200:
                    raise Echec(f"comptage {o['namePlural']}.{f['name']}={valeur} : {code} {texte[:160]}", 2)
                compte[str(valeur)] = json.loads(texte).get("totalCount", 0)
                time.sleep(0.7)
            photo[f"{o['namePlural']}.{f['name']}"] = compte
    return photo


def _pertes(avant, apres):
    pertes = []
    for champ, valeurs in avant.items():
        for valeur, n in valeurs.items():
            if valeur == "None" or n == 0:
                continue
            m = apres.get(champ, {}).get(valeur, 0)
            if m < n:
                pertes.append(f"{champ} = {valeur} : {n} -> {m}")
    return pertes


VERROU = Path.home() / "Bureau" / "veridian-platform" / "veridian-crm-apps" / "scripts" / "verrou-options.mjs"


def _verrou_options(dossier, manifeste, assumer=False):
    """Délègue au script du dépôt (source unique, aussi lancé par la CI) : refuse le retrait d'une option SELECT."""
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as t:
        json.dump({"manifest": manifeste}, t)
    env = dict(os.environ, PATH=f"{Path.home()}/.local/twenty-cli/node/bin:" + os.environ.get("PATH", ""))
    r = subprocess.run(["node", str(VERROU), str(dossier), "--ecrire", "--manifeste", t.name]
                       + (["--retrait-assume"] if assumer else []), capture_output=True, text=True, env=env)
    os.unlink(t.name)
    if r.returncode != 0:
        raise Echec(re.sub(r"^(ECHEC|NON ABOUTI) : ", "", (r.stderr or r.stdout).strip()), r.returncode)
    info(r.stdout.strip())


# VER-273 (27/11, décision coordination) : faux registre local du build lourd. Le CLI `twenty app publish --private` construit
# l'app puis la téléverse en trois temps ; ce faux serveur répond à ces trois temps sur 127.0.0.1 et garde le .tgz fabriqué par le CLI.
FAUX_REGISTRE_PY = r"""
import http.server, json, sys
SORTIE, PORT, UID, NOM = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a):
        pass
    def lire(self):
        if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():
            corps = b""
            while True:
                taille = int(self.rfile.readline().strip() or b"0", 16)
                if taille == 0:
                    self.rfile.readline()
                    return corps
                corps += self.rfile.read(taille)
                self.rfile.readline()
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))
    def envoyer(self, code, corps, ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)
    def do_POST(self):
        q = json.loads(self.lire() or b"{}").get("query", "")
        if "createFileUpload" in q:
            r = {"fileId": "faux-" + NOM, "uploadUrl": f"http://127.0.0.1:{PORT}/depot", "contentType": "application/gzip"}
            self.envoyer(200, json.dumps({"data": {"createFileUpload": r}}).encode())
        elif "completeAppTarballUpload" in q:
            r = {"id": "00000000-0000-4000-8000-000000000000", "name": NOM, "universalIdentifier": UID}
            self.envoyer(200, json.dumps({"data": {"completeAppTarballUpload": r}}).encode())
        else:
            self.envoyer(200, b'{"data":{}}')
    def do_PUT(self):
        corps = self.lire()
        open(SORTIE, "wb").write(corps)
        self.envoyer(200, b"", "text/plain")
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
"""


def cmd_app_construire(a):
    """Construit une app par lourd (Node 24). Le CLI publie vers le faux registre local du nœud ; le .tgz et le manifeste
    reviennent par la sortie standard, empreinte vérifiée (lourd ne rapatrie rien). Rien ne se construit sur le bastion, aucun identifiant n'entre au nœud."""
    import base64, tarfile
    dossier, version = _app(a.app)
    nom = json.loads((dossier / "package.json").read_text())["name"]
    uid = _uid_source(dossier)
    tgz_nom = f"{nom}-{version}.tgz"
    b64 = base64.b64encode(FAUX_REGISTRE_PY.encode()).decode()
    cmd = (
        'N24=$(npx -y -p node@24 -c \'dirname "$(command -v node)"\') && export PATH="$N24:$PATH" && '
        'yarn install --immutable >/dev/null 2>&1 && mkdir -p .twenty-out && '
        f'echo {b64} | base64 -d > .twenty-out/faux.py; '
        f'python3 .twenty-out/faux.py ".twenty-out/{tgz_nom}" 8765 {uid} {nom} > .twenty-out/faux.log 2>&1 & FAUX=$!; sleep 2; '
        'TWENTY_API_URL=http://127.0.0.1:8765 TWENTY_API_KEY=construction-locale yarn twenty app publish --private --no-input '
        '> .twenty-out/publish.out 2>&1; R=$?; kill $FAUX 2>/dev/null; '
        'yarn twenty app build --json > .twenty-out/build.json 2>/dev/null && '
        "python3 -c \"import json;json.dump(json.load(open('.twenty-out/build.json'))['data']['manifest'],open('.twenty-out/manifest.json','w'))\"; "
        'echo PUB=$R; tail -c 600 .twenty-out/publish.out; echo; '
        f'echo ==TGZ==; base64 -w 4000 ".twenty-out/{tgz_nom}"; echo ==MANIFESTE==; base64 -w 4000 .twenty-out/manifest.json; echo ==FIN==; '
        f'sha256sum ".twenty-out/{tgz_nom}" .twenty-out/manifest.json'
    )
    r = subprocess.run(["lourd", "--sans-deps", "sh", "-c", cmd], cwd=str(dossier), capture_output=True, text=True, timeout=3600)
    recu = re.search(r"==TGZ==\n(.*?)==MANIFESTE==\n(.*?)==FIN==\n([0-9a-f]{64})\s.*?\n([0-9a-f]{64})\s", r.stdout, re.S)
    if "PUB=0" not in r.stdout or not recu:
        raise Echec(f"construction de {nom} {version} en échec : {r.stdout.split('==TGZ==')[0][-600:]} {r.stderr[-300:]}", 1)
    dest = _tarball_dossier()
    for cible, contenu, empreinte in ((tgz_nom, recu[1], recu[3]), (f"{nom}-{version}.manifest.json", recu[2], recu[4])):
        octets = base64.b64decode("".join(contenu.split()))
        if hashlib.sha256(octets).hexdigest() != empreinte:
            raise Echec(f"{cible} : empreinte reçue différente de celle du nœud", 2)
        (dest / cible).write_bytes(octets)
    chemin = dest / tgz_nom
    with tarfile.open(chemin) as t:
        pkg = next((json.loads(t.extractfile(x).read()) for x in t.getmembers()
                    if x.name.endswith("package.json") and x.name.count("/") <= 1), None)
    if not pkg or pkg.get("name") != nom or pkg.get("version") != version:
        raise Echec(f"tarball {chemin} : package.json ne dit pas {nom} {version}", 1)
    info(f"construit : {chemin} ({chemin.stat().st_size} o) ; manifeste : {dest / f'{nom}-{version}.manifest.json'}")
    return 0


def _tarball_dossier():
    d = ETAT / "tarballs"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _televerser(c, url, cle, tgz):
    """Même flux que `twenty app publish --private` (dépôt puis enregistrement), avec la clé du bastion seulement."""
    taille = tgz.stat().st_size
    d = _gql_cle(c, url, cle, f'mutation{{createFileUpload(filename:"{tgz.name}",size:{taille},fileFolder:AppTarball)'
                              '{fileId uploadUrl contentType}}')["createFileUpload"]
    req = urllib.request.Request(d["uploadUrl"], data=tgz.read_bytes(), method="PUT", headers={"Content-Type": d["contentType"]})
    try:
        with urllib.request.urlopen(req, timeout=600) as rep:
            code = rep.status
    except urllib.error.HTTPError as e:
        code = e.code
    if not 200 <= code < 300:
        raise Echec(f"dépôt du tarball refusé : {code}", 2)
    return _gql_cle(c, url, cle, f'mutation{{completeAppTarballUpload(fileId:"{d["fileId"]}")'
                                 '{id name universalIdentifier}}')["completeAppTarballUpload"]


def cmd_app_publier(a):
    """Publie la version du package.json dans le registre privé de l'instance, depuis le workspace éditeur."""
    c = Client(a.env)
    dossier, version = _app(a.app)
    editeur = a.editeur or EDITEUR[a.env]
    url, cle = _cle_editeur(a.env, editeur)
    # VER-273 (décision coordination) : aucun build sur le bastion. Tarball et manifeste viennent de `app:construire` (lourd).
    if not a.tarball:
        raise Echec(f"app:publier {a.app} : --tarball requis (construire d'abord : app:construire {a.app})", 2)
    tgz = Path(a.tarball)
    nom = json.loads((dossier / "package.json").read_text())["name"]
    fichier_manifeste = tgz.parent / f"{nom}-{version}.manifest.json"
    if not tgz.exists() or not fichier_manifeste.exists():
        raise Echec(f"{tgz} ou son manifeste absent : app:construire {a.app}", 2)
    manifeste = json.loads(fichier_manifeste.read_text())
    uid = _uid_source(dossier)
    if _uid(manifeste) != uid:
        raise Echec("manifeste construit pour une autre app que ses sources", 1)
    _verrou_options(dossier, manifeste, a.retrait_assume)
    reg = _registre(c, url, cle, uid)
    if reg and reg["sourceType"] == "TARBALL" and reg["latestAvailableVersion"] == version:
        info(f"{a.app} {version} déjà publiée ({uid}) : rien à faire")
        return 0
    publie = _televerser(c, url, cle, tgz)
    if publie.get("universalIdentifier") != uid:
        raise Echec("le serveur enregistre une autre app que celle du tarball", 1)
    reg = _registre(c, url, cle, uid)
    ok = reg and reg["sourceType"] == "TARBALL" and reg["latestAvailableVersion"] == version
    info(f"{a.app} {version} publiée depuis {editeur} : registre {reg and reg['sourceType']} {reg and reg['latestAvailableVersion']}")
    return 0 if ok else 1


def cmd_app_install(a):
    """Installe (ou met à jour) un plugin publié sur un workspace, avec photo des SELECT avant/après."""
    c = Client(a.env)
    dossier, version = _app(a.app)
    url, cle = _cle(a.env, a.workspace)
    uid = _uid_source(dossier)
    reg = _registre(c, url, cle, uid)
    if not reg:
        raise Echec(f"{a.app} n'est pas enregistrée sur l'instance {a.env} : app:publier d'abord")
    if reg["sourceType"] != "TARBALL":
        # un `twenty app apply` depuis l'éditeur repasse l'enregistrement en LOCAL : Twenty « installe » alors sans rien
        # installer (application-install.service, sourceType LOCAL) ; on refuse plutôt que de mentir.
        raise Echec(f"registre {a.app} en {reg['sourceType']} (un apply l'a repassé en dev) : app:publier --env {a.env} {a.app}")
    if reg["latestAvailableVersion"] != version:
        raise Echec(f"registre {a.app} en {reg['latestAvailableVersion']}, dépôt en {version} : app:publier d'abord")
    avant_app = _installees(c, url, cle).get(uid)
    ETAT.mkdir(parents=True, exist_ok=True)
    trace = ETAT / f"{a.env}-{a.workspace}-{a.app.replace('/', '_')}-{datetime.now():%Y%m%d-%H%M%S}.json"
    avant = _photo_choix(c, url, cle, avant_app["id"]) if avant_app else {}
    trace.write_text(json.dumps({"avant_version": avant_app and avant_app["version"], "avant": avant}, ensure_ascii=False, indent=1))
    info(f"{a.workspace} : {a.app} {avant_app['version'] if avant_app else 'absente'} -> {version} ; "
         f"{sum(sum(v.values()) for v in avant.values())} valeurs SELECT photographiées ({trace})")
    code, sortie, erreur = _cli_twenty(url, cle, ["app", "install", "--universal-identifier", uid, "--no-input", "--json"])
    if code != 0:
        # L'espace éditeur est monté par la publication elle-même (30/11/2026) : Twenty répond alors « already installed ».
        deja = _installees(c, url, cle).get(uid)
        if not ("already installed" in _raison(sortie, erreur) and deja and deja["version"] == version):
            raise Echec(f"installation refusée : {_raison(sortie, erreur)}", 1)
        info(f"{a.workspace} : {a.app} {version} déjà en place (montée par la publication)")
    fin, apres_app = time.time() + 300, None
    while time.time() < fin:
        apres_app = _installees(c, url, cle).get(uid)
        if apres_app and apres_app["version"] == version:
            break
        time.sleep(5)
    if not apres_app or apres_app["version"] != version:
        raise Echec(f"après 300 s, {a.workspace} porte {apres_app and apres_app['version']} au lieu de {version}", 1)
    # Juste après une mise à niveau, le cache de métadonnées se reconstruit : /metadata répond « Could not find flat
    # entity in maps » quelques secondes (veridian-4 et innovative-mint-penguin, 27/11). L'installation, elle, a réussi.
    fin = time.time() + 120
    while True:
        try:
            apres = _photo_choix(c, url, cle, apres_app["id"])
            break
        except Echec as e:
            if "flat entity" not in str(e) or time.time() > fin:
                raise Echec(f"{a.app} {version} installée, mais photo d'après impossible : {e}", 2)
            time.sleep(10)
    pertes = _pertes(avant, apres)
    trace.write_text(json.dumps({"avant_version": avant_app and avant_app["version"], "avant": avant,
                                 "apres_version": version, "apres": apres, "pertes": pertes}, ensure_ascii=False, indent=1))
    info(f"{a.workspace} : {a.app} {version} installée ; {len(apres)} champ(s) SELECT relus, {len(pertes)} perte(s)")
    for p in pertes:
        info(f"  PERTE {p}  (comptes dans {trace} ; fiches à restaurer depuis la sauvegarde de la base)")
    return 1 if pertes else 0


def cmd_app_etat(a):
    """Matrice plugins × workspaces rangés : version installée, version du dépôt, état du registre."""
    c = Client(a.env)
    apps = sorted(d.name for d in APPS_DEPOT.iterdir() if (d / "src").is_dir() and (d / "package.json").exists())
    url_e, cle_e = _cle(a.env, a.editeur or EDITEUR[a.env])
    lignes, uids = [], {}
    for nom in apps:
        dossier, version = _app(nom)
        uids[nom] = (_uid(_manifeste(dossier)), version)
    for ws in a.workspaces or [a.editeur or EDITEUR[a.env]]:
        url, cle = _cle(a.env, ws)
        inst = _installees(c, url, cle)
        for nom, (uid, version) in uids.items():
            reg = _registre(c, url_e, cle_e, uid) or {}
            lignes.append("\t".join([ws, nom, (inst.get(uid) or {}).get("version") or "-", version,
                                     f"{reg.get('sourceType', '-')} {reg.get('latestAvailableVersion') or ''}".strip()]))
    info("workspace\tapp\tinstallée\tdépôt\tregistre")
    for l in lignes:
        info(l)
    return 0


def cmd_app_auto(a):
    """Mise à niveau automatique native (`autoUpgrade`) d'un plugin installé : chaque publication l'y porte."""
    c = Client(a.env)
    url, cle = _cle(a.env, a.workspace)
    # Par le nom installé ou l'identifiant, sans build du plugin (un build bloquait 2 min sur un bastion saturé).
    import unicodedata
    plat = lambda t: unicodedata.normalize("NFKD", t or "").encode("ascii", "ignore").decode().lower()
    trouves = [x for x in _installees(c, url, cle).values()
               if a.app in (x["universalIdentifier"], x["id"]) or plat(a.app) in plat(x["name"])]
    if len(trouves) != 1:
        raise Echec(f"{a.app} : {len(trouves)} installation(s) correspondante(s) sur {a.workspace}")
    inst = trouves[0]
    voulu = not a.off
    d = _gql_cle(c, url, cle, "mutation($id:UUID!,$i:UpdateApplicationInput!){updateApplication(id:$id,input:$i){id autoUpgrade}}",
                 {"id": inst["id"], "i": {"autoUpgrade": voulu}})["updateApplication"]
    info(f"{a.workspace} : {a.app} {inst['version']} mise à niveau automatique {'activée' if d['autoUpgrade'] else 'coupée'}")
    return 0 if d["autoUpgrade"] == voulu else 1


def cmd_app_retard(a):
    """Détecteur (27/11) : une publication ne met à niveau que les installations en autoUpgrade. Compare chaque
    installation des apps de l'éditeur à la dernière version publiée. 0 aucune en retard, 1 au moins une, 2 non abouti."""
    c = Client(a.env)
    url, cle = _cle(a.env, a.editeur or EDITEUR[a.env])
    regs = _gql_cle(c, url, cle, "{findManyApplicationRegistrations{id name latestAvailableVersion sourceType}}")[
        "findManyApplicationRegistrations"]
    if not regs:
        raise Echec("aucun enregistrement lu chez l'éditeur : mesure impossible", 2)
    retards, total = [], 0
    for r in regs:
        s = _gql_cle(c, url, cle, "query($id:String!){findApplicationRegistrationStats(id:$id){activeInstalls autoUpdateEnabled "
                                  "versionDistribution{version count}}}", {"id": r["id"]})["findApplicationRegistrationStats"]
        total += s["activeInstalls"]
        derniere = r["latestAvailableVersion"]
        for v in s["versionDistribution"]:
            if derniere and v["version"] != derniere:
                retards.append(f"RETARD {r['name']} : {v['count']} installation(s) en {v['version']}, publiée {derniere}")
        if s["activeInstalls"] > s["autoUpdateEnabled"]:
            info(f"  {r['name']} : {s['activeInstalls'] - s['autoUpdateEnabled']}/{s['activeInstalls']} installation(s) hors mise à niveau automatique")
    for l in retards:
        info(l)
    info(f"{'VERSIONS_EN_RETARD' if retards else 'VERSIONS_A_JOUR'} {len(retards)} écart(s) sur {total} installation(s), "
         f"{len(regs)} app(s) ; corriger : twenty-admin --env {a.env} app:install <espace> <app>, puis app:auto")
    return 1 if retards else 0


def _hub_cmd(*args):
    r = subprocess.run(["hub", *args], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise Echec(f"hub {args[0]} : code {r.returncode} {(r.stderr or r.stdout)[-200:]}", 2)
    return r.stdout


def _jetable_creer_par_le_hub(a):
    """Prod (VER-283, 12/12/2026) : le jetable naît au Hub (compte e2e prouvé + organisation, espace CRM par app-access),
    la session s'ouvre par l'emprunt du Hub. Aucun HMAC au bastion, aucun compte créé hors du Hub."""
    email = f"e2e-jetable-{datetime.now().strftime('%Y%m%d%H%M%S')}@test.veridian.site"
    _hub_cmd("users:create", email, "--organisation", "--adresse-de-test-prouvee", "--name", f"jetable {a.motif}"[:40])
    # app-access fait naître l'espace CRM : plus long que les 20 s du CLI hub (mesuré 12/12, deux expirations côté client
    # alors que le serveur aboutissait). Appel direct, même authentification, délai de 180 s ; l'opération est idempotente.
    try:
        statut, corps = _hub_cli().call(a.env, "POST", "tenants/app-access",
                                        {"user_email": email, "app": "twenty", "enabled": True}, timeout=180)
    except (SystemExit, Exception):
        statut = 0
    if statut not in (200, 201):
        _hub_cmd("delete-tenant", email, "--confirm", "--motif", "jetable:creer interrompu")
        raise Echec(f"app-access {statut} : compte {email} retiré, rien ne reste", 2)
    a.email, a.workspace, a.nom, a.jours, a.remplacer, a.webhook_url, a.operations = email, None, "jetable", 2, False, None, ["*.*"]
    cmd_grant(a)
    p = prefixe(a.env, a.workspace)
    ecrire_creds({f"{p}_JETABLE_HUB_EMAIL": email})
    info(f"JETABLE {a.workspace} (compte Hub {email}) : à retirer par jetable:retirer {a.workspace}")
    return 0


def _attendre_cle(a):
    """Une clé neuve est refusée moins d'une seconde par le serveur qui ne l'a pas créée (mesuré en production, 02/01/2027)."""
    url, cle = _cle(a.env, a.workspace)
    c, suite, fin = Client(a.env), 0, time.time() + 30
    while suite < 10 and time.time() < fin:
        try:
            _gql_cle(c, url, cle, "{companies(first:1){edges{node{id}}}}", None, "/graphql")
            suite += 1
        except Echec:
            suite = 0
        time.sleep(0.1)
    if suite < 10:
        raise Echec(f"la clé de {a.workspace} n'est pas acceptée après 30 s", 2)


def cmd_jetable_creer(a):
    """Workspace jetable : en prod par le Hub (compte de test prouvé), en staging par la route signée."""
    if a.env == "prod" and os.environ.get("TWENTY_ADMIN_HMAC") != "1":
        fait = _jetable_creer_par_le_hub(a)
        _attendre_cle(a)
        return fait
    c = Client(a.env)
    import uuid
    horodatage = datetime.now().strftime("%Y%m%d%H%M%S")
    email = f"e2e-jetable-{horodatage}@test.veridian.site"
    tenant, hub_user = str(uuid.uuid4()), str(uuid.uuid4())
    code, texte, _ = c.signe("/api/tenants/provision", {"tenant_id": tenant, "owner_email": email,
                                                         "workspace_name": f"e2e jetable {a.motif}"[:32], "plan": "free", "acces": "offert",
                                                         "metadata": {"hub_user_id": hub_user}})
    if code != 200:
        raise Echec(f"provision {code} {texte[:200]}")
    a.email, a.workspace, a.nom, a.jours, a.remplacer, a.webhook_url, a.operations = email, None, "jetable", 2, False, None, ["*.*"]
    cmd_grant(a)
    p = prefixe(a.env, a.workspace)
    ecrire_creds({f"{p}_JETABLE_TENANT_ID": tenant, f"{p}_JETABLE_HUB_USER_ID": hub_user})
    info(f"JETABLE {a.workspace} (tenant {tenant}, {email}) : à retirer par jetable:retirer {a.workspace}")
    _attendre_cle(a)
    return 0


def cmd_jetable_retirer(a):
    c = Client(a.env)
    p = prefixe(a.env, a.workspace)
    v = lire_creds()
    email_hub = v.get(f"{p}_JETABLE_HUB_EMAIL")
    if email_hub:
        if not email_hub.endswith("@test.veridian.site") or not email_hub.startswith("e2e-jetable-"):
            raise Echec(f"{email_hub} n'est pas un compte jetable : refus", 2)
        code, texte, _ = c.signe(f"/api/users/by-email?email={quote(email_hub, safe='')}", None, "GET")
        tenants = [w["tenant_id"] for w in json.loads(texte).get("workspaces", []) if w.get("tenant_id")] if code == 200 else []
        _hub_cmd("delete-tenant", email_hub, "--confirm", "--motif", f"jetable:retirer {a.workspace}")
        # Un second retrait doit répondre 404 : 200 dit que l'espace avait survécu à son compte (production, 02/01/2027).
        survivants = [t for t in tenants if c.signe(f"/api/tenants/{quote(t, safe='')}", None, "DELETE")[0] != 404]
        ecrire_creds({}, retirer=[f"{p}_{s}" for s in SUFFIXES + ("JETABLE_HUB_EMAIL",)])
        reste = [u for u in c.utilisateurs() if (u.get("email") or "").lower() == email_hub]
        info(f"compte Hub {email_hub} retiré ; encore listé au CRM : {bool(reste)} ; espaces vérifiés : {len(tenants)}")
        if survivants or not tenants:
            raise Echec(f"l'espace avait survécu au retrait du compte : {survivants}" if survivants else "espace d'essai non vérifié", 1 if survivants else 2)
        return 0 if not reste else 1
    tenant, hub_user = v.get(f"{p}_JETABLE_TENANT_ID"), v.get(f"{p}_JETABLE_HUB_USER_ID")
    if not tenant:
        raise Echec(f"{a.workspace} n'est pas un espace jetable rangé ({p}_JETABLE_TENANT_ID absent) : refus")
    code, texte, _ = c.signe(f"/api/tenants/{tenant}", None, "DELETE")
    info(f"DELETE tenant {tenant} : {code}")
    code_u, _, _ = c.signe("/api/hub/users/sync", {"hub_user_id": hub_user, "deleted": True})
    info(f"utilisateur {hub_user} retiré : {code_u}")
    if code not in (200, 404) or code_u not in (200, 404):
        raise Echec("retrait non abouti, variables gardées : relancer jetable:retirer", 2)
    ecrire_creds({}, retirer=[f"{p}_{s}" for s in SUFFIXES + ("JETABLE_TENANT_ID", "JETABLE_HUB_USER_ID")])
    restants = [w for u in c.utilisateurs() for w in [u] if (u.get("email") or "").startswith(v.get(f"{p}_EMAIL", "?"))]
    info(f"variables {p}_* retirées ; utilisateur encore listé : {bool(restants)}")
    return 0 if code in (200, 404) and code_u in (200, 404) and not restants else 1


# ---------------------------------------------------------------------------------------------------------------
# Routes Veridian du serveur (veridian-hub-sso, veridian-pg, veridian-ia) : une commande d'opérateur par route.
# En prod, signées par le jeton du compte de service du Hub ; en staging, par HMAC v2.
# ---------------------------------------------------------------------------------------------------------------
def _json_arg(valeur):
    """--json : du JSON en ligne, ou @fichier."""
    if valeur is None:
        return None
    try:
        return json.loads(Path(valeur[1:]).read_text() if valeur.startswith("@") else valeur)
    except (OSError, ValueError) as e:
        raise Echec(f"--json illisible : {e}", 1)


def _rendre(code, texte):
    info(texte.strip() if texte and texte.strip() else f"HTTP {code}")
    return 0 if 200 <= code < 300 else (2 if code >= 500 else 1)


def _route_hub(a, methode, chemin, corps=None):
    code, texte, _ = Client(a.env).signe(chemin, corps, methode)
    return _rendre(code, texte)


def _exiger(a, *noms):
    corps = _json_arg(a.json)
    if corps is None:
        raise Echec(f"--json requis ({', '.join(noms)})", 1)
    return corps


def cmd_lien(a):
    return _route_hub(a, "POST", "/api/sso/issue-magic-link", _exiger(a, "hub_user_id", "email", "next"))


def cmd_espace_provisionner(a):
    return _route_hub(a, "POST", "/api/tenants/provision", _exiger(a, "tenant_id", "owner_email", "workspace_name", "plan", "owner_hub_user_id"))


def cmd_espace_plan(a):
    return _route_hub(a, "POST", "/api/tenants/update-plan", _exiger(a, "tenant_id", "plan"))


def cmd_espace_suspendre(a):
    return _route_hub(a, "POST", "/api/tenants/suspend", {"tenant_id": a.tenant, "reason": a.raison})


def cmd_espace_reprendre(a):
    return _route_hub(a, "POST", "/api/tenants/resume", {"tenant_id": a.tenant})


def cmd_espace_supprimer(a):
    if a.confirm != a.tenant:
        raise Echec("irréversible sans --differe : relancer avec --confirm <le même tenant>", 1)
    corps = {"cause": "espace_supprime", "effacement": "differe", "hub_user_id": None} if a.differe else None
    return _route_hub(a, "DELETE", f"/api/tenants/{quote(a.tenant, safe='')}", corps)


def cmd_espace_restaurer(a):
    return _route_hub(a, "POST", f"/api/tenants/{quote(a.tenant, safe='')}/restore", {})


def cmd_corbeille_lister(a):
    return _route_hub(a, "GET", f"/api/veridian/workspaces/{quote(a.workspace_id, safe='')}/corbeille")


def cmd_corbeille_restaurer(a):
    return _route_hub(a, "POST", f"/api/veridian/workspaces/{quote(a.workspace_id, safe='')}/corbeille/{quote(a.geste, safe='')}/restore", {})


def cmd_membre_synchroniser(a):
    return _route_hub(a, "POST", f"/api/tenants/{quote(a.tenant, safe='')}/sync-member", _exiger(a, "hub_user_id", "email"))


def cmd_membre_rattacher(a):
    return _route_hub(a, "POST", f"/api/veridian/workspaces/{quote(a.workspace_id, safe='')}/attach-member",
                      _exiger(a, "hub_user_id", "email"))


def cmd_membre_retirer(a):
    return _route_hub(a, "POST", f"/api/tenants/{quote(a.tenant, safe='')}/remove-member", {"hub_user_id": a.hub_user_id})


def cmd_membre_role(a):
    return _route_hub(a, "POST", "/api/hub/members/role", _exiger(a, "hub_tenant_id", "hub_user_id", "role", "version"))


def cmd_admins_plateforme(a):
    corps = _json_arg(a.json)
    if corps is None:
        return _route_hub(a, "GET", f"/api/hub/workspace-admins?workspace_id={quote(a.workspace_id, safe='')}")
    return _route_hub(a, "POST", "/api/hub/workspace-admins", {"workspace_id": a.workspace_id, **corps})


def cmd_utilisateur_synchroniser(a):
    return _route_hub(a, "POST", "/api/hub/users/sync", _exiger(a, "hub_user_id"))


def cmd_org_synchroniser(a):
    corps = _json_arg(a.json)
    if corps is None:
        return _route_hub(a, "GET", "/api/hub/organisations/sync")
    return _route_hub(a, "POST", "/api/hub/organisations/sync", corps)


def cmd_utilisateurs(a):
    for u in Client(a.env).utilisateurs():
        info("\t".join(str(u.get(k) or "") for k in ("email", "hub_user_id")))
    return 0


def cmd_utilisateur(a):
    return _route_hub(a, "GET", f"/api/users/by-email?email={quote(a.email, safe='')}")


# ---------------------------------------------------------------------------------------------------------------
# Commandes communes : la clé API d'un espace. Client : TWENTY_API_KEY (et TWENTY_API_URL), rien d'autre.
# Opérateur : --espace <sous-domaine>, la clé rangée par agent:grant.
# ---------------------------------------------------------------------------------------------------------------
MODE = "admin"
URL_PAR_DEFAUT = "https://crm.app.veridian.site"


def _http(url, corps=None, entetes=None, methode=None):
    req = urllib.request.Request(url, data=corps, headers=entetes or {}, method=methode or ("POST" if corps is not None else "GET"))
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
    except (urllib.error.URLError, TimeoutError) as e:
        raise Echec(f"{urlparse(url).netloc} injoignable : {e}", 2)


def _cible(a):
    if MODE == "admin":
        if not getattr(a, "espace", None):
            raise Echec("--espace <sous-domaine> requis (clé rangée par agent:grant)", 2)
        return _cle(a.env, a.espace)
    cle = os.environ.get("TWENTY_API_KEY")
    if not cle:
        raise Echec("TWENTY_API_KEY absent : la clé API de votre espace (Paramètres > API et webhooks)", 2)
    return (os.environ.get("TWENTY_API_URL") or URL_PAR_DEFAUT).rstrip("/"), cle


def _entetes(cle):
    return {"Authorization": f"Bearer {cle}", "Content-Type": "application/json"}


def cmd_rest(a):
    if not a.chemin.startswith("/rest/"):
        raise Echec("le chemin commence par /rest/ (ex. /rest/companies?limit=5)", 1)
    url, cle = _cible(a)
    corps = _json_arg(a.json)
    code, texte = _http(url + a.chemin, json.dumps(corps).encode() if corps is not None else None, _entetes(cle), a.methode.upper())
    return _rendre(code, texte)


def _gql_commune(a, chemin):
    url, cle = _cible(a)
    code, texte = _http(url + chemin, json.dumps({"query": a.query, "variables": _json_arg(a.variables) or {}}).encode(), _entetes(cle))
    rc = _rendre(code, texte)
    try:
        return 1 if json.loads(texte).get("errors") else rc
    except ValueError:
        return rc or 2


def cmd_graphql(a):
    return _gql_commune(a, "/graphql")


def cmd_metadata(a):
    return _gql_commune(a, "/metadata")


def _mcp(a, methode, params=None):
    url, cle = _cible(a)
    code, texte = _http(url + "/mcp", json.dumps({"jsonrpc": "2.0", "id": 1, "method": methode, "params": params or {}}).encode(),
                        {**_entetes(cle), "Accept": "application/json, text/event-stream"})
    if code != 200:
        raise Echec(f"/mcp {code} {texte[:200]}", 1 if code < 500 else 2)
    for ligne in [l[5:] for l in texte.splitlines() if l.startswith("data:")] or [texte]:
        try:
            d = json.loads(ligne)
        except ValueError:
            continue
        if d.get("error"):
            raise Echec(f"/mcp : {d['error'].get('message', '')[:240]}", 1)
        return d.get("result") or {}
    raise Echec("/mcp : réponse illisible", 2)


def cmd_outils(a):
    outils = _mcp(a, "tools/list").get("tools", [])
    for o in sorted(outils, key=lambda o: o["name"]):
        info(f"{o['name']}\t{(o.get('description') or '').splitlines()[0][:140] if o.get('description') else ''}")
    return 0 if outils else 1


def cmd_outil(a):
    r = _mcp(a, "tools/call", {"name": a.nom, "arguments": _json_arg(a.json) or {}})
    refus = bool(r.get("isError"))
    for bloc in r.get("content", []):
        texte = bloc.get("text", json.dumps(bloc, ensure_ascii=False))
        info(texte)
        try:   # les outils de Twenty signalent un refus par {"success": false} sans isError (mesuré le 15/12/2026)
            refus = refus or json.loads(texte).get("success") is False
        except (ValueError, AttributeError):
            pass
    return 1 if refus else 0


def cmd_moi(a):
    url, cle = _cible(a)
    code, texte = _http(url + "/metadata", json.dumps({"query": "{currentWorkspace{id subdomain displayName}}"}).encode(), _entetes(cle))
    return _rendre(code, texte)


def cmd_import(a):
    """Création en masse par l'API native (POST /rest/batch/<objet>), par lots.
    JSONL : un objet par ligne, champs au format REST de Twenty (ex. {"name": "ACME", "domainName": {"primaryLinkUrl": "acme.fr"}})."""
    url, cle = _cible(a)
    lignes = _lignes(a.fichier)
    crees, echecs = 0, []
    for i in range(0, len(lignes), a.lot):
        lot = lignes[i:i + a.lot]
        code, texte = _http(f"{url}/rest/batch/{quote(a.objet, safe='')}", json.dumps(lot).encode(), _entetes(cle))
        if code in (200, 201):
            crees += len(lot)
        else:
            echecs.append(f"lignes {i + 1}-{i + len(lot)} : {code} {texte[:160]}")
            if not a.continuer:
                break
    info(f"{crees}/{len(lignes)} {a.objet} créés" + (f" ; {len(echecs)} lot(s) refusé(s)" if echecs else ""))
    for e in echecs[:5]:
        info("  " + e)
    return 0 if not echecs else 1


def _base_publique(a):
    if MODE == "admin":
        return ENVS[a.env][0]
    return (os.environ.get("TWENTY_API_URL") or URL_PAR_DEFAUT).rstrip("/")


def cmd_sante(a):
    base, rc = _base_publique(a), 0
    for chemin in ("/healthz", "/healthz/base"):
        code, texte = _http(base + chemin)
        info(f"{chemin} : {code} {texte.strip()[:160]}")
        rc = max(rc, 0 if code == 200 else (2 if code >= 500 else 1))
    return rc


def cmd_liens_ia(a):
    code, texte = _http(_base_publique(a) + "/veridian/ia/liens")
    return _rendre(code, texte)


# ---------------------------------------------------------------------------------------------------------------
# Espace as code : `twenty-admin appliquer <fichier>`. Rejouable ; chaque étape rend fait, deja, a_faire, en_attente
# ou echec. Un fichier faux est refusé avant le premier appel. L'identité reste au Hub : un membre absent est en attente.
# Format : docs/ESPACE-AS-CODE.md, exemple : cli/exemples/espace.exemple.yaml.
# ---------------------------------------------------------------------------------------------------------------
CLES_DESCRIPTION = {"espace", "env", "responsable", "membres", "apps", "objets", "champs", "donnees"}
TYPES_CHAMP = {"TEXT", "NUMBER", "BOOLEAN", "DATE", "DATE_TIME", "SELECT", "MULTI_SELECT", "CURRENCY", "LINKS", "EMAILS",
               "PHONES", "RATING", "RICH_TEXT"}
NOM_META = re.compile(r"^[a-z][a-zA-Z0-9]{1,62}$")


def lire_description(fichier):
    texte = Path(fichier).read_text(encoding="utf-8")
    if fichier.endswith((".yaml", ".yml")):
        try:
            import yaml
        except ImportError:
            raise Echec("PyYAML absent : fichier en JSON, ou pip install pyyaml", 2)
        d = yaml.safe_load(texte)
    else:
        d = json.loads(texte)
    fautes = valider_description(d)
    if fautes:
        raise Echec("description refusée avant tout appel :\n  - " + "\n  - ".join(fautes), 1)
    return d


def valider_description(d):
    if not isinstance(d, dict):
        return ["la description est un objet (clés : " + ", ".join(sorted(CLES_DESCRIPTION)) + ")"]
    f = []
    inconnues = set(d) - CLES_DESCRIPTION
    if inconnues:
        f.append(f"clés inconnues : {', '.join(sorted(inconnues))}")
    if not isinstance(d.get("espace"), str) or not re.match(r"^[a-z0-9][a-z0-9-]{1,62}$", d.get("espace") or ""):
        f.append("espace : le sous-domaine de l'espace (né au Hub), requis")
    if d.get("env") not in (None, "prod", "staging"):
        f.append("env : prod ou staging")
    if d.get("responsable") is not None and "@" not in str(d["responsable"]):
        f.append("responsable : une adresse de membre de l'espace")
    for m in d.get("membres") or []:
        if not isinstance(m, dict) or "@" not in str(m.get("email", "")) or set(m) - {"email", "role"}:
            f.append(f"membre {m!r} : {{email, role?}}")
    for x in d.get("apps") or []:
        nom = x if isinstance(x, str) else (x.get("nom") if isinstance(x, dict) else None)
        if not nom or (isinstance(x, dict) and set(x) - {"nom", "auto"}):
            f.append(f"app {x!r} : un nom, ou {{nom, auto?}}")
    for o in d.get("objets") or []:
        if not isinstance(o, dict) or not all(NOM_META.match(str(o.get(k, ""))) for k in ("nom", "pluriel")) \
                or not o.get("libelle") or set(o) - {"nom", "pluriel", "libelle", "libelle_pluriel", "icone", "description"}:
            f.append(f"objet {o!r} : {{nom, pluriel (camelCase), libelle, libelle_pluriel?, icone?, description?}}")
    for c in d.get("champs") or []:
        if not isinstance(c, dict) or set(c) - {"objet", "nom", "libelle", "type", "options", "description", "icone"}:
            f.append(f"champ {c!r} : {{objet, nom, libelle, type, options?, description?, icone?}}")
            continue
        if not NOM_META.match(str(c.get("objet", ""))) or not NOM_META.match(str(c.get("nom", ""))) or not c.get("libelle"):
            f.append(f"champ {c.get('objet')}.{c.get('nom')} : objet et nom en camelCase, libelle requis")
        if c.get("type") not in TYPES_CHAMP:
            f.append(f"champ {c.get('objet')}.{c.get('nom')} : type {c.get('type')!r} inconnu ({', '.join(sorted(TYPES_CHAMP))})")
        if c.get("type") in CHAMPS_CHOIX and not all(isinstance(o, dict) and o.get("value") and o.get("label") for o in c.get("options") or [None]):
            f.append(f"champ {c.get('objet')}.{c.get('nom')} : options [{{value, label, color?}}] requises")
    for b in d.get("donnees") or []:
        if not isinstance(b, dict) or not re.match(r"^[a-zA-Z][a-zA-Z0-9]+$", str(b.get("objet", ""))) or not b.get("cle") \
                or not isinstance(b.get("lignes"), list) or set(b) - {"objet", "cle", "lignes"}:
            f.append(f"données {b!r} : {{objet (pluriel REST), cle (champ unique), lignes: [...]}}")
        elif any(not isinstance(l, dict) or l.get(b["cle"]) in (None, "") for l in b["lignes"]):
            f.append(f"données {b['objet']} : chaque ligne porte la clé {b['cle']}")
    if (d.get("objets") or d.get("champs") or d.get("donnees") or d.get("apps")) and not d.get("responsable"):
        f.append("responsable requis dès qu'il y a apps, objets, champs ou données (la clé de l'espace s'ouvre par sa session)")
    return f


class _Rapport:
    def __init__(self):
        self.lignes = []

    def __call__(self, statut, etape, detail=""):
        self.lignes.append(statut)
        info(f"{statut:<10}\t{etape}\t{detail}")


def _objets_meta(c, url, cle):
    d = _gql_cle(c, url, cle, "{objects(paging:{first:300},filter:{}){edges{node{id nameSingular namePlural "
                              "fields(paging:{first:400},filter:{}){edges{node{id name}}}}}}}")
    return {e["node"]["nameSingular"]: {"id": e["node"]["id"],
                                        "champs": {f["node"]["name"]: f["node"]["id"] for f in e["node"]["fields"]["edges"]}}
            for e in d["objects"]["edges"]}


def _colonnes(c, url, cle, objet_id, champ_id, a_blanc):
    """Pose le champ dans CHAQUE vue tableau de l'objet. Mesuré le 15/12/2026 : createOneField ne le pose que dans la vue
    INDEX, alors que l'écran d'un objet affiche une autre vue tableau (sans clé, créée par l'app de l'espace) : le champ
    existait mais personne ne le voyait. Rend le nombre de vues complétées (ou à compléter, à blanc)."""
    vues = [v for v in _gql_cle(c, url, cle, "{getViews{id type objectMetadataId viewFields{fieldMetadataId position}}}")["getViews"]
            if v["objectMetadataId"] == objet_id and v["type"] == "TABLE"]
    manquantes = [v for v in vues if champ_id not in {f["fieldMetadataId"] for f in v["viewFields"]}]
    if not a_blanc:
        for v in manquantes:
            position = max([f["position"] for f in v["viewFields"]] or [0]) + 1
            _gql_cle(c, url, cle, "mutation($i:CreateViewFieldInput!){createViewField(input:$i){id}}",
                     {"i": {"viewId": v["id"], "fieldMetadataId": champ_id, "isVisible": True, "position": position, "size": 160}})
    return len(manquantes), len(vues)


def cmd_appliquer(a):
    d = lire_description(a.fichier)
    env = a.env if a.env_explicite else (d.get("env") or a.env)
    a.env, ws = env, d["espace"]
    r = _Rapport()
    c = Client(env)
    info(f"espace {ws} ({env}){' : à blanc, rien n écrit' if a.a_blanc else ''}")

    for m in d.get("membres") or []:
        code, texte, _ = c.signe(f"/api/users/by-email?email={quote(m['email'].lower(), safe='')}", None, "GET")
        espaces = json.loads(texte).get("workspaces", []) if code == 200 else []
        if any(w.get("subdomain") == ws for w in espaces):
            r("deja", f"membre {m['email']}")
        else:
            r("en_attente", f"membre {m['email']}", "l'identité naît au Hub : hub app-access <email> --app twenty (organisation de l'espace)")

    besoin_cle = any(d.get(k) for k in ("apps", "objets", "champs", "donnees"))
    p = prefixe(env, ws)
    if besoin_cle and not lire_creds().get(f"{p}_API_KEY"):
        if a.a_blanc:
            r("a_faire", "clé de l'espace", f"agent:grant {ws} --email {d['responsable']}")
            return 0
        ga = argparse.Namespace(env=env, email=d["responsable"], workspace=ws, nom="espace-as-code", jours=3650,
                                operations=["*.*"], remplacer=False, webhook_url=None)
        try:
            cmd_grant(ga)
            r("fait", "clé de l'espace", "rangée dans le coffre, jamais affichée")
        except Echec as e:
            r("echec", "clé de l'espace", str(e))
            return 1
    elif besoin_cle:
        r("deja", "clé de l'espace")
    if not besoin_cle:
        return 1 if "echec" in r.lignes else 0
    url, cle = _cle(env, ws)

    for x in d.get("apps") or []:
        nom, auto = (x, None) if isinstance(x, str) else (x["nom"], x.get("auto"))
        try:
            dossier, version = _app(nom)
            uid = _uid_source(dossier)
            inst = _installees(c, url, cle).get(uid)
            if inst and inst["version"] == version:
                r("deja", f"app {nom}", version)
            elif a.a_blanc:
                r("a_faire", f"app {nom}", f"{inst['version'] if inst else 'absente'} -> {version}")
            else:
                rc = cmd_app_install(argparse.Namespace(env=env, workspace=ws, app=nom))
                r("fait" if rc == 0 else "echec", f"app {nom}", version)
            if auto is not None:
                etat = (_installees(c, url, cle).get(uid) or {}).get("autoUpgrade")
                etape = f"app {nom} mise à niveau automatique"
                if etat == auto:
                    r("deja", etape, "activée" if auto else "coupée")
                elif a.a_blanc:
                    r("a_faire", etape, "activée" if auto else "coupée")
                else:
                    rc = cmd_app_auto(argparse.Namespace(env=env, workspace=ws, app=uid, off=not auto))
                    r("fait" if rc == 0 else "echec", etape, "activée" if auto else "coupée")
        except Echec as e:
            r("echec", f"app {nom}", str(e))

    meta = _objets_meta(c, url, cle) if (d.get("objets") or d.get("champs")) else {}
    for o in d.get("objets") or []:
        if o["nom"] in meta:
            r("deja", f"objet {o['nom']}")
            continue
        if a.a_blanc:
            r("a_faire", f"objet {o['nom']}")
            continue
        try:
            entree = {"nameSingular": o["nom"], "namePlural": o["pluriel"], "labelSingular": o["libelle"],
                      "labelPlural": o.get("libelle_pluriel") or o["libelle"], "icon": o.get("icone") or "IconBox"}
            if o.get("description"):
                entree["description"] = o["description"]
            cree = _gql_cle(c, url, cle, "mutation($i:CreateOneObjectInput!){createOneObject(input:$i){id}}", {"i": {"object": entree}})
            meta[o["nom"]] = {"id": cree["createOneObject"]["id"], "champs": {}}
            r("fait", f"objet {o['nom']}")
        except Echec as e:
            r("echec", f"objet {o['nom']}", str(e))

    for ch in d.get("champs") or []:
        etape = f"champ {ch['objet']}.{ch['nom']}"
        objet = meta.get(ch["objet"])
        if not objet:
            r("a_faire" if a.a_blanc else "echec", etape, f"objet {ch['objet']} absent de l'espace")
            continue
        if ch["nom"] not in objet["champs"] and a.a_blanc:
            r("a_faire", etape, ch["type"])
            r("a_faire", f"colonnes {ch['objet']}.{ch['nom']}", "toutes les vues tableau de l'objet")
            continue
        entree = {"objectMetadataId": objet["id"], "name": ch["nom"], "label": ch["libelle"], "type": ch["type"]}
        for k_src, k_dst in (("description", "description"), ("icone", "icon")):
            if ch.get(k_src):
                entree[k_dst] = ch[k_src]
        if ch.get("options"):
            entree["options"] = [{"value": o["value"], "label": o["label"], "color": o.get("color", "gray"), "position": i}
                                 for i, o in enumerate(ch["options"])]
        if ch["nom"] in objet["champs"]:
            r("deja", etape)
        else:
            try:
                cree = _gql_cle(c, url, cle, "mutation($i:CreateOneFieldMetadataInput!){createOneField(input:$i){id}}", {"i": {"field": entree}})
                objet["champs"][ch["nom"]] = cree["createOneField"]["id"]
                r("fait", etape, ch["type"])
            except Echec as e:
                r("echec", etape, str(e))
                continue
        try:
            manquantes, vues = _colonnes(c, url, cle, objet["id"], objet["champs"][ch["nom"]], a.a_blanc)
            r("deja" if not manquantes else ("a_faire" if a.a_blanc else "fait"), f"colonnes {ch['objet']}.{ch['nom']}",
              f"{vues}/{vues} vue(s) tableau, {manquantes} ajoutée(s)" if manquantes and not a.a_blanc
              else f"{vues - manquantes}/{vues} vue(s) tableau" + (f", {manquantes} à compléter" if manquantes else ""))
        except Echec as e:
            r("echec", f"colonnes {ch['objet']}.{ch['nom']}", str(e))

    for b in d.get("donnees") or []:
        nouvelles, vues = [], 0
        for l in b["lignes"]:
            filtre = f'{b["cle"]}[eq]:{json.dumps(l[b["cle"]], ensure_ascii=False)}'
            for _ in range(6):
                code, texte = _http(f"{url}/rest/{b['objet']}?limit=1&filter={quote(filtre)}", None, _entetes(cle))
                if code not in (429,) and not (code == 400 and "not found" in texte):
                    break
                time.sleep(5)
            if code != 200:
                r("echec", f"données {b['objet']}", f"lecture {code} {texte[:160]}")
                break
            if json.loads(texte).get("totalCount", 0):
                vues += 1
            else:
                nouvelles.append(l)
        else:
            if not nouvelles:
                r("deja", f"données {b['objet']}", f"{vues} ligne(s)")
            elif a.a_blanc:
                r("a_faire", f"données {b['objet']}", f"{len(nouvelles)} à créer, {vues} déjà là")
            else:
                code, texte = _http(f"{url}/rest/batch/{b['objet']}", json.dumps(nouvelles).encode(), _entetes(cle))
                r("fait" if code in (200, 201) else "echec", f"données {b['objet']}",
                  f"{len(nouvelles)} créée(s), {vues} déjà là" if code in (200, 201) else f"{code} {texte[:160]}")

    bilan = {s: r.lignes.count(s) for s in ("fait", "deja", "a_faire", "en_attente", "echec") if s in r.lignes}
    info("bilan : " + ", ".join(f"{k} {v}" for k, v in bilan.items()))
    return 1 if "echec" in r.lignes else 0


# ---------------------------------------------------------------------------------------------------------------
# Registre unique. mode : admin (twenty-admin seul), client (veridian-crm seul), commun (les deux).
# routes : (MÉTHODE, chemin du code) couverts ; prefixes : routes natives couvertes par un accès générique.
# Le garde scripts/ci/api-reference.py le compare aux contrôleurs du serveur et génère docs/API.md.
# ---------------------------------------------------------------------------------------------------------------
class Commande:
    def __init__(self, nom, mode, aide, f, args=None, routes=(), prefixes=()):
        self.nom, self.mode, self.aide, self.f, self.args = nom, mode, aide, f, args
        self.routes, self.prefixes = tuple(routes), tuple(prefixes)


def _a(*specs):
    """specs : (nom, {kwargs argparse}) ; rend une fonction qui pose les arguments."""
    def poser(s):
        for nom, kw in specs:
            s.add_argument(*([nom] if isinstance(nom, str) else nom), **kw)
    return poser


JSON = ("--json", {"help": "corps JSON, en ligne ou @fichier"})
ESPACE_ADMIN = ("--espace", {"help": "opérateur : sous-domaine de l'espace (clé rangée par agent:grant)"})
GQL = _a(("--query", {"required": True}), ("--variables", {"help": "JSON en ligne ou @fichier"}))
HUB_USERS = ("GET", "/api/hub/users")
SESSION = (("POST", "/api/sso/issue-magic-link"), HUB_USERS, ("POST", "/metadata"))
PREFIXES_ADMIN = ("/api/tenants", "/api/hub", "/api/sso", "/api/users", "/api/veridian")


def _grant_args(avec_hook):
    def poser(s):
        s.add_argument("workspace", nargs="?", help="sous-domaine ; absent : le dernier workspace actif de --email")
        s.add_argument("--email", required=True, help="membre du workspace relié au Hub (son propriétaire)")
        s.add_argument("--nom", default="agent")
        s.add_argument("--jours", type=int, default=3650)
        s.add_argument("--operations", nargs="+", default=["*.*"])
        s.add_argument("--remplacer", action="store_true", help="révoque la clé et le webhook rangés, en crée des neufs")
        if avec_hook:
            s.add_argument("--webhook-url")
        else:
            s.add_argument("--attente", type=int, default=300)
            s.add_argument("--garder", action="store_true")
    return poser


def _compte_mail_args(s):
    s.add_argument("workspace")
    s.add_argument("--email", required=True, help="membre du workspace (relié au Hub)")
    s.add_argument("--adresse", required=True, help="adresse de la boîte, sert d'identifiant")
    s.add_argument("--mot-de-passe-var", required=True, help="nom de la variable qui porte le mot de passe (~/credentials)")
    s.add_argument("--imap", help="hôte[:port], défaut 993")
    s.add_argument("--smtp", help="hôte[:port], défaut 465")
    s.add_argument("--caldav", help="URL du serveur CalDAV (https:// ajouté si absent)")
    s.add_argument("--caldav-utilisateur", help="identifiant CalDAV s'il diffère")
    s.add_argument("--caldav-mot-de-passe-var", help="variable du mot de passe CalDAV s'il diffère")
    s.add_argument("--utilisateur", help="identifiant de connexion, défaut : --adresse")
    s.add_argument("--nom")
    s.add_argument("--securite-imap", default="SSL_TLS", choices=["SSL_TLS", "STARTTLS", "NONE"])
    s.add_argument("--securite-smtp", default="SSL_TLS", choices=["SSL_TLS", "STARTTLS", "NONE"])
    s.add_argument("--demarrer", action="store_true", help="lance la synchronisation tout de suite")


COMMANDES = [
    # --- opérateur : routes du Hub --------------------------------------------------------------------------------
    Commande("workspaces", "admin", "Espaces reliés au Hub d'un compte (ou de tous) : sous-domaine, nom, rôle, plan, statut, tenant.",
             cmd_workspaces, _a(("--email", {})), [("GET", "/api/users/by-email"), HUB_USERS]),
    Commande("utilisateur", "admin", "Un compte du CRM par son adresse et ses espaces.", cmd_utilisateur, _a(("email", {})),
             [("GET", "/api/users/by-email")]),
    Commande("utilisateurs", "admin", "Les comptes du CRM reliés au Hub (adresse, hub_user_id).", cmd_utilisateurs, None, [HUB_USERS]),
    Commande("utilisateur:synchroniser", "admin", "Pousse un compte du Hub (nom, adresse, suppression) : --json.",
             cmd_utilisateur_synchroniser, _a(JSON), [("POST", "/api/hub/users/sync")]),
    Commande("lien", "admin", "Lien de connexion signé pour un compte (diagnostic ; en prod, l'entrée passe par l'emprunt du Hub).",
             cmd_lien, _a(JSON), [("POST", "/api/sso/issue-magic-link")]),
    Commande("espace:provisionner", "admin", "Crée l'espace d'un compte à adresse prouvée (ce que fait le Hub à la première ouverture).",
             cmd_espace_provisionner, _a(JSON), [("POST", "/api/tenants/provision")]),
    Commande("espace:plan", "admin", "Pose le plan d'un espace (normalement poussé par le Hub, CONTRAT-BILLING v2).",
             cmd_espace_plan, _a(JSON), [("POST", "/api/tenants/update-plan")]),
    Commande("espace:suspendre", "admin", "Suspend un espace : plus aucun accès.", cmd_espace_suspendre,
             _a(("tenant", {}), ("--raison", {"required": True, "help": "raison admise par le serveur (ex. non_paiement, demande_client)"})),
             [("POST", "/api/tenants/suspend")]),
    Commande("espace:reprendre", "admin", "Lève la suspension d'un espace.", cmd_espace_reprendre, _a(("tenant", {})),
             [("POST", "/api/tenants/resume")]),
    Commande("espace:supprimer", "admin", "Supprime un espace : irréversible, ou récupérable avec --differe ; --confirm <tenant> une seconde fois.",
             cmd_espace_supprimer, _a(("tenant", {}), ("--confirm", {"required": True}), ("--differe", {"action": "store_true"})),
             [("DELETE", "/api/tenants/:tenantId")]),
    Commande("espace:restaurer", "admin", "Rend un espace supprimé en différé, dans son état d'avant.", cmd_espace_restaurer,
             _a(("tenant", {})), [("POST", "/api/tenants/:tenantId/restore")]),
    Commande("corbeille:lister", "admin", "Objets, champs, vues, automatisations et apps supprimés d'un espace, fiches fusionnées, encore récupérables.",
             cmd_corbeille_lister, _a(("workspace_id", {})), [("GET", "/api/veridian/workspaces/:workspaceId/corbeille")]),
    Commande("corbeille:restaurer", "admin", "Rend tout ce qu'un geste de suppression ou de fusion a emporté, données comprises.",
             cmd_corbeille_restaurer, _a(("workspace_id", {}), ("geste", {})),
             [("POST", "/api/veridian/workspaces/:workspaceId/corbeille/:geste/restore")]),
    Commande("membre:synchroniser", "admin", "Ajoute ou met à jour un membre d'un espace par son tenant (adresse prouvée) : --json.",
             cmd_membre_synchroniser, _a(("tenant", {}), JSON), [("POST", "/api/tenants/:tenantId/sync-member")]),
    Commande("membre:rattacher", "admin", "Rattache un compte du Hub à un espace par son identifiant : --json.",
             cmd_membre_rattacher, _a(("workspace_id", {}), JSON), [("POST", "/api/veridian/workspaces/:workspaceId/attach-member")]),
    Commande("membre:retirer", "admin", "Retire un membre d'un espace.", cmd_membre_retirer,
             _a(("tenant", {}), ("--hub-user-id", {"required": True})), [("POST", "/api/tenants/:tenantId/remove-member")]),
    Commande("membre:role", "admin", "Applique le rôle d'un membre porté par le Hub (owner, admin, member) : --json.",
             cmd_membre_role, _a(JSON), [("POST", "/api/hub/members/role")]),
    Commande("admins-plateforme", "admin", "Administrateurs de plateforme d'un espace : lire (sans --json) ou accorder/retirer (--json).",
             cmd_admins_plateforme, _a(("workspace_id", {}), JSON),
             [("GET", "/api/hub/workspace-admins"), ("POST", "/api/hub/workspace-admins")]),
    Commande("org:synchroniser", "admin", "Applique le document d'organisation du Hub (--json) ou lit sa version (sans --json).",
             cmd_org_synchroniser, _a(JSON), [("POST", "/api/hub/organisations/sync"), ("GET", "/api/hub/organisations/sync")]),
    Commande("jetable:creer", "admin", "Espace jetable (en prod par le Hub, compte de test prouvé) et sa clé Admin rangée.",
             cmd_jetable_creer, _a(("--motif", {"default": "plugins"})), [("POST", "/api/tenants/provision"), *SESSION]),
    Commande("jetable:retirer", "admin", "Supprime un espace créé par jetable:creer (refuse tout autre).", cmd_jetable_retirer,
             _a(("workspace", {})), [("DELETE", "/api/tenants/:tenantId"), ("POST", "/api/hub/users/sync"), HUB_USERS]),
    # --- opérateur : accès agent et coffre -----------------------------------------------------------------------
    Commande("agent:grant", "admin", "Clé API rôle Admin (et webhook signé) d'un espace, rangées dans le coffre, jamais affichées.",
             cmd_grant, _grant_args(True), SESSION),
    Commande("agent:preuve", "admin", "Parcours réel : clé, appel REST, webhook signé reçu, révocation.", cmd_preuve,
             _grant_args(False), SESSION, ("/rest/",)),
    Commande("agent:test", "admin", "La clé rangée d'un espace répond en REST et en MCP.", cmd_test, _a(("workspace", {})),
             [("POST", "/mcp")], ("/rest/",)),
    Commande("agent:revoke", "admin", "Révoque la clé et le webhook rangés, retire leurs variables.", cmd_revoke,
             _a(("workspace", {}), ("--confirm-espace", {"help": "espace réel : son sous-domaine, une seconde fois"})), SESSION, ("/rest/",)),
    Commande("creds:retirer", "admin", "Retire du coffre les seules variables nommées d'un espace (aucun appel).", cmd_creds_retirer,
             _a(("workspace", {}), ("--confirm-espace", {"help": "espace réel : son sous-domaine, une seconde fois"}))),
    Commande("compte:mail", "admin", "Profil mail et agenda IMAP, SMTP, CalDAV d'un membre (testé par Twenty avant d'être gardé).",
             cmd_compte_mail, _compte_mail_args, SESSION),
    Commande("run", "admin", "Lance le CLI natif `twenty` avec la clé rangée : run <espace> -- api rest /rest/companies.",
             cmd_run, _a(("workspace", {}), ("commande", {"nargs": argparse.REMAINDER})), [("POST", "/graphql"), ("POST", "/metadata")],
             ("/rest/",)),
    # --- opérateur : plugins et espace as code ------------------------------------------------------------------
    Commande("app:construire", "admin", "Construit un plugin par lourd (Node 24) et rapatrie tarball et manifeste (aucun appel au CRM).",
             cmd_app_construire, _a(("app", {}))),
    Commande("app:publier", "admin", "Publie la version du package.json d'un plugin au registre privé de l'instance.", cmd_app_publier,
             _a(("app", {}), ("--editeur", {"help": "espace propriétaire des enregistrements (défaut veridian-4)"}),
                ("--retrait-assume", {"action": "store_true", "help": "accepte le retrait d'une option SELECT"}),
                ("--tarball", {"help": "tarball de app:construire (obligatoire)"})), [("POST", "/metadata")]),
    Commande("app:install", "admin", "Installe ou met à jour un plugin publié ; valeurs SELECT photographiées avant et après.",
             cmd_app_install, _a(("workspace", {}), ("app", {})), [("POST", "/metadata")], ("/rest/",)),
    Commande("app:auto", "admin", "Mise à niveau automatique native d'un plugin installé (--off pour couper).", cmd_app_auto,
             _a(("workspace", {}), ("app", {}), ("--off", {"action": "store_true"})), [("POST", "/metadata")]),
    Commande("app:retard", "admin", "Détecteur : installations en retard sur la version publiée (0 / 1 / 2).", cmd_app_retard,
             _a(("--editeur", {})), [("POST", "/metadata")]),
    Commande("app:etat", "admin", "Versions installées des plugins par espace rangé.", cmd_app_etat,
             _a(("workspaces", {"nargs": "*"}), ("--editeur", {})), [("POST", "/metadata")]),
    Commande("appliquer", "admin", "Espace as code : applique un fichier YAML ou JSON (membres attendus, plugins, objets, champs, "
             "données d'amorce). Rejouable : ne refait que ce qui manque. --a-blanc : le plan seul.", cmd_appliquer,
             _a(("fichier", {}), ("--a-blanc", {"action": "store_true"})),
             [("GET", "/api/users/by-email"), *SESSION], ("/rest/",)),
    # --- communes : la clé d'un espace --------------------------------------------------------------------------
    Commande("moi", "commun", "L'espace de la clé (identifiant, sous-domaine, nom).", cmd_moi, _a(ESPACE_ADMIN), [("POST", "/metadata")]),
    Commande("rest", "commun", "Appel REST natif : rest GET /rest/companies?limit=5, rest POST /rest/people --json '{...}'.", cmd_rest,
             _a(("methode", {"choices": ["GET", "POST", "PUT", "PATCH", "DELETE", "get", "post", "put", "patch", "delete"]}),
                ("chemin", {}), JSON, ESPACE_ADMIN), (), ("/rest/",)),
    Commande("graphql", "commun", "Requête GraphQL sur les données de l'espace (/graphql).", cmd_graphql,
             lambda s: (GQL(s), _a(ESPACE_ADMIN)(s)), [("POST", "/graphql")]),
    Commande("metadata", "commun", "Requête GraphQL sur le modèle de l'espace : objets, champs, vues, rôles (/metadata).", cmd_metadata,
             lambda s: (GQL(s), _a(ESPACE_ADMIN)(s)), [("POST", "/metadata")]),
    Commande("outils", "commun", "Outils MCP ouverts à la clé (nom et description).", cmd_outils, _a(ESPACE_ADMIN), [("POST", "/mcp")]),
    Commande("outil", "commun", "Exécute un outil MCP : outil search_records --json '{\"query\": \"ACME\"}'.", cmd_outil,
             _a(("nom", {}), JSON, ESPACE_ADMIN), [("POST", "/mcp")]),
    Commande("import", "commun", "Création en masse (JSONL ou CSV) par lots : import companies fichier.jsonl.", cmd_import,
             _a(("objet", {"help": "nom pluriel de l'API REST : companies, people, opportunities…"}), ("fichier", {}),
                ("--lot", {"type": int, "default": 60, "help": "enregistrements par appel (Twenty plafonne à 100)"}),
                ("--continuer", {"action": "store_true", "help": "poursuivre après un lot refusé"}), ESPACE_ADMIN), (), ("/rest/",)),
    Commande("sante", "commun", "Le serveur et sa base répondent (contrôles de santé publics).", cmd_sante, None,
             [("GET", "/healthz"), ("GET", "/healthz/base")]),
    Commande("liens-ia", "commun", "Liens d'installation de l'assistant IA (Claude, MCP) servis par le CRM.", cmd_liens_ia, None,
             [("GET", "/veridian/ia/liens")]),
]

# Routes sans commande : écran (navigateur) ou machine (appelées par un autre système), avec l'équivalent CLI.
EXEMPTIONS = {
    ("POST", "/api/csp"): "machine : rapports CSP envoyés par le navigateur (report-uri), lus dans les journaux",
    ("POST", "/api/hub/api-keys/list"): "machine : page « Clés API » du Hub (VER-276), personne relue à chaque appel ; CLI : agent:grant, agent:revoke",
    ("POST", "/api/hub/api-keys/create"): "machine : page « Clés API » du Hub (VER-276), personne relue à chaque appel ; CLI : agent:grant, agent:revoke",
    ("POST", "/api/hub/api-keys/revoke"): "machine : page « Clés API » du Hub (VER-276), personne relue à chaque appel ; CLI : agent:grant, agent:revoke",
    ("POST", "/apps/veridian/actions/state"): "machine : composants front des apps déléguées, avec la session du membre ; CLI : outil MCP de l'app",
    ("POST", "/apps/veridian/actions/:target/:action"): "machine : action déléguée d'un composant front ; CLI : outil MCP de l'app ou `rest`",
    ("GET", "/auth/hub/connexion"): "écran : connexion par le Hub (OIDC, code + PKCE) dans le navigateur",
    ("GET", "/auth/hub/retour"): "écran : retour OIDC du Hub dans le navigateur",
    ("GET", "/auth/hub/deconnexion"): "écran : déconnexion par le Hub dans le navigateur",
    ("POST", "/auth/hub/deconnexion-canal"): "machine : déconnexion back-channel envoyée par le Hub (jeton signé)",
    ("GET", "/auth/token"): "écran : rebond de connexion du navigateur (jeton à usage unique) ; CLI : `lien`",
    ("GET", "/welcome"): "écran : page d'arrivée du rebond du Hub dans le navigateur",
    ("POST", "/rest/veridian-gmail/synchroniser"): "écran : boîtes Gmail du Hub en comptes d'envoi, session réelle seule (ni clé ni emprunt), chaque message validé à la main (VER-296)",
    ("GET", "/veridian/gmail/retour"): "écran : retour de la fenêtre « Connecter Gmail » du Hub, prévient la page puis se ferme",
}

# API native de Twenty, par préfixe : couverte par un accès générique (commande à préfixe) ou exemptée avec sa raison.
EXEMPTIONS_PREFIXES = {
    "/auth/": "écran : connexions Google, Microsoft et apps tierces dans le navigateur (OAuth)",
    "/apps/": "machine : connexions OAuth des apps installées, appelées par le navigateur ou le fournisseur",
    "/oauth/": "machine : serveur OAuth natif pour clients MCP (enregistrement dynamique, jeton)",
    "/.well-known/": "machine : découverte OAuth et MCP lue par les clients",
    "/webhooks/": "machine : déclencheurs de workflow et routes serveur appelés par des tiers",
    "/s/": "machine : déclencheurs HTTP des workflows (route-trigger), appelés par des tiers",
    "/emailing/": "machine : suivi et désinscription des campagnes (coupées chez Veridian, Notifuse fait foi)",
    "/client-config": "machine : configuration lue par l'interface au chargement",
    "/files/": "écran : fichiers servis à l'interface ; CLI : champs fichier lus par `rest`",
    "/file/": "écran : fichiers servis à l'interface (ancien chemin)",
    "/file-upload/": "écran : téléversement depuis l'interface",
    "/public-assets/": "écran : ressources publiques des apps",
    "/open-api/": "machine : schéma OpenAPI natif (lu par les générateurs)",
    "/application-registration-claim": "écran : revendication d'un enregistrement d'app par son éditeur",
}


def construire_parseur(mode):
    titre = "twenty-admin" if mode == "admin" else "veridian-crm"
    ap = argparse.ArgumentParser(prog=titre, description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    if mode == "admin":
        ap.add_argument("--env", choices=sorted(ENVS), default=None)
    sp = ap.add_subparsers(dest="cmd", required=True)
    for c in COMMANDES:
        if c.mode not in (mode, "commun"):
            continue
        s = sp.add_parser(c.nom, help=c.aide, description=c.aide)
        if c.args:
            c.args(s)
        s.set_defaults(f=c.f, commande=c)
    return ap


def main():
    global MODE
    import signal
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)   # `| head` coupe la sortie sans trace de pile
    nom = os.path.basename(sys.argv[0])
    MODE = os.environ.get("VERIDIAN_CRM_MODE") or ("client" if nom.startswith("veridian-crm") else "admin")
    if MODE == "client":
        admin_seul = {c.nom for c in COMMANDES if c.mode == "admin"}
        premier = next((x for x in sys.argv[1:] if not x.startswith("-")), None)
        if premier in admin_seul:
            print(f"ECHEC : « {premier} » est réservée à Veridian (twenty-admin) ; aucun appel n'a été fait", file=sys.stderr)
            sys.exit(1)
    a = construire_parseur(MODE).parse_args()
    if MODE == "admin":
        a.env_explicite = a.env is not None
        a.env = a.env or "staging"
    # VER-283 : en prod, l'administration passe par le jeton du compte de service « opérateur bastion » du Hub, pas par la
    # super-clé. Le lanceur se relance sous `hub compte-service run` (jeton de 15 min dans VERIDIAN_JETON, jamais écrit).
    # TWENTY_ADMIN_HMAC=1 force l'ancien chemin (dépannage). Staging : pas de compte de service, HMAC. Les commandes
    # communes n'utilisent que la clé de l'espace : pas de jeton.
    # `run <espace> -- …` range ses arguments dans a.commande (une liste) : elle écrase l'objet de commande, d'où getattr.
    cmd = a.commande if not isinstance(a.commande, list) else None
    prod = MODE == "admin" and (a.env == "prod" or (getattr(cmd, "nom", None) == "appliquer" and not a.env_explicite and _env_du_fichier(a) == "prod"))
    if (prod and getattr(cmd, "mode", None) == "admin" and not os.environ.get("VERIDIAN_JETON")
            and os.environ.get("TWENTY_ADMIN_HMAC") != "1" and shutil.which("hub")):
        os.execvp("hub", ["hub", "compte-service", "run", "--variable", "OPERATEUR_BASTION", "--audience", "crm", "--",
                          sys.executable, os.path.abspath(__file__), *sys.argv[1:]])
    try:
        sys.exit(a.f(a))
    except Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} : {e}", file=sys.stderr)
        sys.exit(e.code)


def _env_du_fichier(a):
    try:
        return lire_description(a.fichier).get("env")
    except Echec:
        return None


if __name__ == "__main__":
    main()
