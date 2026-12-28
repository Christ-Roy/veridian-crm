#!/usr/bin/env python3
"""Le garde api-reference.py vu ROUGE sur chaque violation, puis vert sur le dépôt réel, et le CLI client qui refuse
l'administration avant tout appel. `python3 scripts/ci/test_api_reference.py`. Copie par liens durs (rapide) : un sabotage
remplace le fichier (os.replace), il n'écrit jamais dans le fichier lié, donc jamais dans le dépôt."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SERVEUR = "packages/twenty-server/src"
SSO = f"{SERVEUR}/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts"


def copie():
    # Dans le dépôt : un lien dur ne traverse pas deux systèmes de fichiers (nœud de lourd : /lourd et /tmp, 15/12/2026).
    d = tempfile.mkdtemp(prefix=".apiref-", dir=RACINE)
    for x in ("cli", "scripts/ci", "docs/API.md", "packages/twenty-shared/src/types"):
        s, t = os.path.join(RACINE, x), os.path.join(d, x)
        os.makedirs(os.path.dirname(t), exist_ok=True)
        (shutil.copytree(s, t, symlinks=True) if os.path.isdir(s) else shutil.copy(s, t))
    os.makedirs(os.path.join(d, os.path.dirname(SERVEUR)))
    if subprocess.run(["cp", "-al", os.path.join(RACINE, SERVEUR), os.path.join(d, SERVEUR)], capture_output=True).returncode:
        shutil.rmtree(os.path.join(d, SERVEUR), ignore_errors=True)
        subprocess.run(["cp", "-a", os.path.join(RACINE, SERVEUR), os.path.join(d, SERVEUR)], check=True)
    return d


def jouer(d):
    p = subprocess.run([sys.executable, os.path.join(d, "scripts/ci/api-reference.py")], capture_output=True, text=True,
                       env={**os.environ, "API_REF_GIT": RACINE})
    return p.returncode, p.stdout + p.stderr


def ecrire(d, fichier, contenu):
    f = os.path.join(d, fichier)
    os.makedirs(os.path.dirname(f), exist_ok=True)
    t = f + ".tmp"
    with open(t, "w", encoding="utf-8") as h:
        h.write(contenu)
    os.replace(t, f)


def remplacer(d, fichier, avant, apres):
    with open(os.path.join(d, fichier), encoding="utf-8") as h:
        s = h.read()
    assert avant in s, (fichier, avant)
    ecrire(d, fichier, s.replace(avant, apres, 1))


def env_client(d, **plus):
    env = {k: v for k, v in os.environ.items() if k not in ("TWENTY_API_KEY", "VERIDIAN_CRM_MODE", "VERIDIAN_JETON")}
    env.update({"HOME": d, "TWENTY_API_URL": "http://127.0.0.1:9", **plus})
    return env


class Garde(unittest.TestCase):
    def setUp(self):
        self.d = copie()

    def tearDown(self):
        shutil.rmtree(self.d)

    def rouge(self, attendu):
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn(attendu, out)

    def test_vert_sur_le_depot(self):
        rc, out = jouer(self.d)
        self.assertEqual(rc, 0, out)

    def test_route_veridian_neuve_sans_commande(self):
        ecrire(self.d, f"{SERVEUR}/engine/core-modules/veridian-essai/essai.controller.ts",
               "@Controller('api/hub')\nexport class E {\n  @Post('essai')\n  async e() {}\n}\n")
        self.rouge("POST /api/hub/essai")

    def test_methode_neuve_sur_route_couverte(self):
        remplacer(self.d, SSO, "  @Post('api/tenants/resume')",
                  "  @Get('api/tenants/resume')\n  async x() {}\n\n  @Post('api/tenants/resume')")
        self.rouge("GET /api/tenants/resume")

    def test_route_native_neuve_hors_prefixe(self):
        ecrire(self.d, f"{SERVEUR}/engine/core-modules/essai/essai.controller.ts",
               "@Controller('nouveau')\nexport class E {\n  @Get()\n  async e() {}\n}\n")
        self.rouge("GET /nouveau")

    def test_un_prefixe_ne_couvre_pas_une_route_veridian(self):
        ecrire(self.d, f"{SERVEUR}/engine/core-modules/veridian-essai/essai.controller.ts",
               "@Controller(`${ApiPath.Rest}/veridian-essai`)\nexport class E {\n  @Get()\n  async e() {}\n}\n")
        self.rouge("GET /rest/veridian-essai")

    def test_fuite_admin_vers_client(self):
        remplacer(self.d, "cli/twenty_admin.py", '[("POST", "/metadata")]),\n    Commande("rest"',
                  '[("POST", "/metadata"), ("POST", "/api/tenants/suspend")]),\n    Commande("rest"')
        self.rouge("FUITE")

    def test_doc_en_retard(self):
        remplacer(self.d, "cli/twenty_admin.py", "Lève la suspension d'un espace.", "Lève la suspension (aide changée).")
        self.rouge("docs/API.md")

    def test_route_disparue(self):
        remplacer(self.d, SSO, "@Post('api/tenants/resume')", "@Post('api/tenants/reprise')")
        self.rouge("la route POST /api/tenants/resume n'existe pas")

    def test_outil_mcp_sans_description(self):
        f = f"{SERVEUR}/engine/core-modules/veridian-mcp-tools/tools/get-my-permissions.tool.ts"
        remplacer(self.d, f, "description:\n    'List the role ids", "x:\n    'List the role ids")
        self.rouge("outil MCP sans description : get_my_permissions")

    def test_exemption_sans_raison(self):
        remplacer(self.d, "cli/twenty_admin.py",
                  '"machine : rapports CSP envoyés par le navigateur (report-uri), lus dans les journaux"', '" "')
        self.rouge("POST /api/csp")

    def test_extraction_vide_non_abouti(self):
        shutil.rmtree(os.path.join(self.d, SERVEUR, "engine"))
        rc, out = jouer(self.d)
        self.assertEqual(rc, 2, out)

    def test_client_refuse_admin_avant_reseau(self):
        p = subprocess.run([os.path.join(self.d, "cli/veridian-crm"), "espace:suspendre", "x", "--raison", "y"],
                           capture_output=True, text=True, env=env_client(self.d))
        self.assertEqual(p.returncode, 1, p.stderr)
        self.assertIn("réservée à Veridian", p.stderr)

    def test_client_sans_cle_ne_lit_pas_le_coffre(self):
        coffre = os.path.join(self.d, "credentials")
        os.makedirs(coffre)
        with open(os.path.join(coffre, ".all-creds.env"), "w") as h:
            h.write('TWENTY_PROD_X_API_KEY="leurre"\nTWENTY_API_KEY="leurre"\n')
        p = subprocess.run([os.path.join(self.d, "cli/veridian-crm"), "moi"], capture_output=True, text=True, env=env_client(self.d))
        self.assertEqual(p.returncode, 2, p.stderr)
        self.assertIn("TWENTY_API_KEY absent", p.stderr)

    def test_appliquer_refuse_un_fichier_faux_avant_reseau(self):
        f = os.path.join(self.d, "espace.json")
        with open(f, "w", encoding="utf-8") as h:
            h.write('{"espace": "x-y", "champs": [{"objet": "company", "nom": "a1", "libelle": "A", "type": "INCONNU"}], "inconnue": 1}')
        p = subprocess.run([sys.executable, os.path.join(self.d, "cli/twenty_admin.py"), "--env", "staging", "appliquer", f, "--a-blanc"],
                           capture_output=True, text=True, env={**os.environ, "HOME": self.d, "PATH": "/usr/bin:/bin"})
        self.assertEqual(p.returncode, 1, p.stderr)
        self.assertIn("refusée avant tout appel", p.stderr)
        for attendu in ("clés inconnues", "type 'INCONNU'", "responsable requis"):
            self.assertIn(attendu, p.stderr)

    def test_exemple_d_espace_valide(self):
        sys.path.insert(0, os.path.join(self.d, "cli"))
        import twenty_admin
        with open(os.path.join(RACINE, "cli/exemples/espace.exemple.json"), encoding="utf-8") as h:
            self.assertEqual(twenty_admin.valider_description(json.load(h)), [])


class LienDEmprunt(unittest.TestCase):
    """La page d'emprunt du Hub ne consomme son jeton qu'au POST (CASA C13) : l'outil le poste, et ne le met jamais dans une URL."""

    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, os.path.join(RACINE, "cli"))
        import twenty_admin
        cls.requete = staticmethod(twenty_admin._requete_du_lien)

    def test_le_jeton_du_fragment_est_poste(self):
        r = self.requete("https://hub.test/api/auth/impersonate-callback#t=abc&vers=crm")
        self.assertEqual((r.get_method(), r.full_url), ("POST", "https://hub.test/api/auth/impersonate-callback"))
        self.assertEqual(r.data, b"token=abc&vers=crm")
        self.assertEqual(r.get_header("Origin"), "https://hub.test")

    def test_une_etape_ordinaire_reste_un_get(self):
        r = self.requete("https://hub.test/suite?code=1")
        self.assertEqual((r.get_method(), r.data), ("GET", None))


if __name__ == "__main__":
    unittest.main(verbosity=1)
