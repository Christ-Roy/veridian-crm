#!/usr/bin/env python3
"""Recrée l'espace éditeur de la préproduction, propriétaire des apps publiées (Liaisons, Dossiers, Téléphonie).

  preparer-editeur-preprod.py --email <compte permanent, sans préfixe e2e- : un ménage d'essais l'emporterait>

À lancer quand la base de préproduction est repartie de zéro : sans lui, les espaces neufs naissent sans apps de base et
aucune épreuve n'y vaut pour la production (constaté le 02/01/2027, base recréée le 25/12/2026). Crée l'espace par la route
signée du Hub, sa clé Admin et son jeton d'éditeur, rangés sans être affichés, puis donne les deux identifiants à poser dans
deploy/k8s/valeurs-staging.yaml. Ensuite : app:construire, app:publier, puis preuve-apps-de-base.py.
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

ENV = "staging"


def jeton_editeur(c, espace, email):
    origine, jeton, ws = c.session(email, espace)
    roles = c.gql(origine, "{getApiKeyRoles{id label}}", jeton=jeton)["getApiKeyRoles"]
    admin = next(r["id"] for r in roles if r["label"] == "Admin")
    expire = (datetime.now(timezone.utc) + timedelta(days=730)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    cle = c.gql(origine, "mutation($i:CreateApiKeyInput!){createApiKey(input:$i){id}}",
                {"i": {"name": "editeur", "expiresAt": expire, "roleId": admin}}, jeton)["createApiKey"]["id"]
    secret = c.gql(origine, "mutation($a:UUID!,$e:String!){generateApiKeyToken(apiKeyId:$a,expiresAt:$e){token}}",
                   {"a": cle, "e": expire}, jeton)["generateApiKeyToken"]["token"]
    p = ta.prefixe(ENV, espace)
    ta.ecrire_creds({f"{p}_EDITEUR_API_URL": origine, f"{p}_EDITEUR_API_KEY": secret, f"{p}_EDITEUR_API_KEY_ID": cle})
    return cle, ws["id"]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--email", required=True)
    email = p.parse_args().email.lower()
    c = ta.Client(ENV)
    if any((u.get("email") or "").lower() == email for u in c.utilisateurs()):
        print("ECHEC ce compte existe déjà en préproduction : l'espace éditeur est en place")
        return 1
    code, texte, _ = c.signe("/api/tenants/provision", {
        "tenant_id": str(uuid.uuid4()), "owner_email": email, "workspace_name": "Editeur d'apps (permanent)",
        "plan": "free", "acces": "offert", "metadata": {"hub_user_id": str(uuid.uuid4())}})
    if code != 200:
        print(f"NON ABOUTI provision {code} {texte[:200]}")
        return 2
    a = argparse.Namespace(env=ENV, email=email, workspace=None, nom="agent", jours=730, remplacer=False,
                           webhook_url=None, operations=["*.*"])
    ta.cmd_grant(a)
    cle, espace_id = jeton_editeur(c, a.workspace, email)
    print(f"espace editeur : {a.workspace} {espace_id}")
    print(f"jeton d'editeur (identifiant) : {cle}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        sys.exit(2)
