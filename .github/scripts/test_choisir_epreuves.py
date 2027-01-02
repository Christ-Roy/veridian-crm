#!/usr/bin/env python3
"""Le choix des épreuves ne doit jamais en oublier une. Joué par garde-legale à chaque CI."""
import importlib.util
import subprocess
import unittest
from pathlib import Path

ICI = Path(__file__).parent
spec = importlib.util.spec_from_file_location("choisir", ICI / "choisir-epreuves.py")
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
SRV = "packages/twenty-server/src/"


class Choix(unittest.TestCase):
    def test_toutes_au_moindre_doute(self):
        for changes in (None, ["yarn.lock"], ["packages/twenty-shared/src/x.ts"], [".github/workflows/veridian-crm-ci.yaml"], ["packages/twenty-server/package.json"]):
            self.assertEqual(c.choisir(changes), c.toutes(), changes)

    def test_une_epreuve_modifiee_se_rejoue(self):
        for nom in c.toutes():
            self.assertIn(nom, c.choisir([f"scripts/ci/{nom}.sh"]), nom)

    def test_chaque_fichier_sabote_ou_cite_rejoue_son_epreuve(self):
        suivis = subprocess.run(["git", "ls-files", "packages/twenty-server/src", "packages/twenty-front/src"], cwd=c.RACINE, capture_output=True, text=True).stdout.split()
        for nom in c.toutes():
            ds = c.dossiers(nom)
            touches = [f for f in suivis if any(f"/{d}/" in f"/{f}" for d in ds)]
            self.assertTrue(touches, f"{nom} : aucun fichier du dépôt sous {sorted(ds)}")

    def test_cas_connus(self):
        self.assertIn("mutations-historique", c.choisir([SRV + "engine/core-modules/file/files-field/files-field.module.ts"]))
        self.assertIn("mutations-gmail-hub", c.choisir([SRV + "engine/core-modules/veridian-mail-tri/expediteur-automatique.util.ts"]))
        self.assertIn("mutations-emprunt-borne", c.choisir([SRV + "engine/core-modules/veridian-emprunt/services/x.ts"]))
        self.assertIn("mutations-webhook-champs", c.choisir([SRV + "engine/metadata-modules/webhook/jobs/x.ts"]))

    def test_tout_fichier_du_serveur_rejoue_les_types(self):
        self.assertIn("mutations-types-serveur", c.choisir([SRV + "modules/x/y.ts"]))

    def test_un_document_ne_rejoue_rien_d_autre_que_la_survie(self):
        self.assertEqual(c.choisir(["docs/claude/clean-room.md"]), ["patch-survival"])

    def test_prod_refusee_tant_qu_une_epreuve_manque(self):
        verts = [{"name": f"patch-survival ({n})", "conclusion": "success"} for n in c.toutes()]
        self.assertEqual(c.manquantes(verts), [])
        self.assertEqual(c.manquantes(verts[1:]), [c.toutes()[0]])
        self.assertEqual(c.manquantes([dict(verts[0], conclusion="failure"), *verts[1:]]), [c.toutes()[0]])


if __name__ == "__main__":
    unittest.main()
