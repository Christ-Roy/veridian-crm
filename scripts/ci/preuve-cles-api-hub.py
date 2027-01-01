#!/usr/bin/env python3
"""Preuve des clés API créées depuis le Hub (VER-276), sur deux espaces jetables : A et son voisin B.

  preuve-cles-api-hub.py <espace jetable A> <espace jetable B> [--env staging] [--sabotage]

La clé lit et écrit dans A, jamais dans B ; l'administrateur de B ne voit ni ne crée rien dans A ; refusée pendant la suspension,
rendue à la reprise, morte une fois coupée. --sabotage : la suspension n'est pas envoyée, l'épreuve doit sortir en 1.
Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

CREER = "mutation($d:CompanyCreateInput!){createCompany(data:$d){id}}"


class Epreuve:
    def __init__(self, a):
        self.a, self.c, self.echecs, self.cle_id = a, ta.Client(a.env), [], None
        acces = ta.lire_creds()
        self.A, self.B = (self.espace(acces, nom) for nom in (a.espace, a.voisin))

    def espace(self, acces, nom):
        p = ta.prefixe(self.a.env, nom)
        tenant, hub = acces.get(f"{p}_JETABLE_TENANT_ID"), acces.get(f"{p}_JETABLE_HUB_USER_ID")
        if not tenant or not hub:
            raise ta.Echec(f"{nom} n'est pas un espace jetable", 2)
        origine, jeton, _ = self.c.session(acces[f"{p}_EMAIL"], nom)
        return {"tenant_id": tenant, "hub_user_id": hub, "origine": origine, "jeton": jeton}

    def controle(self, nom, ok, detail=""):
        print(f"{'OK   ' if ok else 'ECHEC'} {nom} : {detail}"[:230], flush=True)
        if not ok:
            self.echecs.append(nom)

    def hub(self, geste, tenant, auteur, **plus):
        code, texte, entetes = self.c.signe(f"/api/hub/api-keys/{geste}",
                                            {"tenant_id": tenant["tenant_id"], "hub_user_id": auteur["hub_user_id"], **plus}, hmac_seul=True)
        try:
            return code, json.loads(texte), entetes
        except ValueError:
            raise ta.Echec(f"{geste} {code} : réponse illisible", 2) from None

    def rest(self, origine, methode="GET", corps=None):
        code, texte, _ = self.c.http(f"{origine}/rest/companies", json.dumps(corps).encode() if corps else None,
                                     {"Authorization": f"Bearer {self.cle}", "Content-Type": "application/json"}, methode)
        return code, texte

    def attendre(self, nom, attendu, borne=60):
        debut = time.time()
        while True:
            code, _ = self.rest(self.A["origine"])
            if (code == 200) == attendu or time.time() - debut > borne:
                return self.controle(nom, (code == 200) == attendu, f"HTTP {code}, {time.time() - debut:.1f} s")
            time.sleep(0.5)

    def jouer(self):
        marque = f"Voisin {int(time.time())}"
        self.c.gql(self.B["origine"], CREER, {"d": {"name": marque}}, self.B["jeton"], "/graphql")

        code, d, entetes = self.hub("create", self.A, self.A, name="Preuve clé du Hub")
        if code == 404 and str(d.get("message", "")).startswith("Cannot"):
            raise ta.Echec("route absente de cette version", 2)
        self.cle, self.cle_id = d.get("token"), (d.get("key") or {}).get("id")
        self.controle("création : 201, clé rendue, réponse jamais gardée en cache",
                      code == 201 and bool(self.cle) and entetes.get("Cache-Control") == "no-store", f"HTTP {code}")
        if not self.cle:
            return
        code, d, _ = self.hub("list", self.A, self.A)
        siennes = [k for k in d.get("keys", []) if k["id"] == self.cle_id]
        self.controle("liste : la clé, son auteur, jamais sa valeur",
                      len(siennes) == 1 and siennes[0]["created_by"] == self.A["hub_user_id"] and self.cle not in json.dumps(d), f"HTTP {code}")

        code, _ = self.rest(self.A["origine"])
        self.controle("la clé lit son espace", code == 200, f"HTTP {code}")
        code, _ = self.rest(self.A["origine"], "POST", {"name": "Fiche par clé du Hub"})
        self.controle("la clé écrit dans son espace", code == 201, f"HTTP {code}")
        code, texte = self.rest(self.B["origine"])
        self.controle("la clé ne lit pas l'espace voisin", code != 200 or marque not in texte, f"HTTP {code}")

        # La clé décide de l'espace, pas l'adresse : à celle du voisin, elle écrit chez elle ou pas du tout.
        intrus = f"Intrus {int(time.time())}"
        code, _ = self.rest(self.B["origine"], "POST", {"name": intrus})
        vus = self.c.gql(self.B["origine"], "query($f:CompanyFilterInput){companies(filter:$f){totalCount}}",
                         {"f": {"name": {"eq": intrus}}}, self.B["jeton"], "/graphql")["companies"]["totalCount"]
        temoin = self.c.gql(self.B["origine"], "query($f:CompanyFilterInput){companies(filter:$f){totalCount}}",
                            {"f": {"name": {"eq": marque}}}, self.B["jeton"], "/graphql")["companies"]["totalCount"]
        self.controle("la clé n'écrit rien dans l'espace voisin", vus == 0 and temoin == 1, f"HTTP {code}, {vus} fiche(s) chez le voisin")

        for geste, plus in (("list", {}), ("create", {"name": "intrus"}), ("revoke", {"key_id": self.cle_id})):
            code, d, _ = self.hub(geste, self.A, self.B, **plus)
            self.controle(f"l'administrateur voisin : {geste} refusé", code in (403, 404) and "token" not in d and "keys" not in d,
                          f"HTTP {code} {d.get('error')}")

        code = 200 if self.a.sabotage else self.c.signe("/api/tenants/suspend", {"tenant_id": self.A["tenant_id"], "reason": "admin_action"})[0]
        if code != 200:
            raise ta.Echec(f"suspension {code}", 2)
        self.attendre("espace suspendu : la clé est refusée", False, 10 if self.a.sabotage else 60)
        code, d, _ = self.hub("create", self.A, self.A, name="pendant")
        self.controle("espace suspendu : aucune clé ne se crée", code == 423 and "token" not in d, f"HTTP {code} {d.get('error')}")
        code = self.c.signe("/api/tenants/resume", {"tenant_id": self.A["tenant_id"]})[0]
        if code != 200:
            raise ta.Echec(f"reprise {code}", 2)
        self.attendre("espace repris : la clé sert de nouveau", True)
        code, d, _ = self.hub("list", self.A, self.A)
        noms = [k["name"] for k in d.get("keys", [])]
        self.controle("espace repris : la création refusée n'a laissé aucune clé", "Preuve clé du Hub" in noms and "pendant" not in noms, f"{len(noms)} clé(s)")

        code, _, _ = self.hub("revoke", self.A, self.A, key_id=self.cle_id)
        self.controle("coupure : 200", code == 200, f"HTTP {code}")
        self.attendre("clé coupée : refusée", False)

    def nettoyer(self):
        self.c.signe("/api/tenants/resume", {"tenant_id": self.A["tenant_id"]})
        if self.cle_id:
            self.hub("revoke", self.A, self.A, key_id=self.cle_id)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("espace")
    p.add_argument("voisin")
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    p.add_argument("--sabotage", action="store_true")
    a = p.parse_args()
    e = None
    try:
        e = Epreuve(a)
        e.jouer()
    except ta.Echec as err:
        print(f"NON ABOUTI : {err}")
        return 2
    finally:
        if e is not None:
            e.nettoyer()
    print(f"FAUX : {len(e.echecs)} contrôle(s) en échec" if e.echecs else "VRAI : une clé du Hub n'ouvre que son espace, et s'éteint avec lui")
    return 1 if e.echecs else 0


if __name__ == "__main__":
    sys.exit(main())
