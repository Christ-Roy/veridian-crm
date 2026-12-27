#!/usr/bin/env python3
"""Preuve que la langue du Hub se pose à la naissance d'un espace et à la poussée du compte, sur la préprod.

  preuve-locale-hub.py [--ns crm-staging] [--pg bases/crm-staging-1]

Trois comptes de test provisionnés par la route signée du Hub (CONTRAT-HUB §5) : sans langue, avec « en », avec « fr-FR ».
Attendu en base : compte et membre en fr-FR, en, fr-FR. Puis la poussée du compte (users/sync) passe le compte né en « en » à « fr » :
compte, appartenance et membre suivent. Tout est retiré à la fin. Codes : 0 vrai, 1 faux, 2 mesure non aboutie.
"""
import argparse
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

KUBECTL = os.environ.get("KUBECTL", str(Path.home() / ".local/opt/k8s/kubectl"))
os.environ.setdefault("KUBECONFIG", str(Path.home() / ".kube/veridian.yaml"))


def sql(pg, requete):
    ns, pod = pg.split("/")
    r = subprocess.run([KUBECTL, "-n", ns, "exec", pod, "-c", "postgres", "--", "psql", "-U", "postgres", "-d", "twenty", "-At",
                        "-F", "\t", "-c", requete], capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        raise ta.Echec(f"psql : {r.stderr.strip()[:160]}", 2)
    return [l.split("\t") for l in r.stdout.splitlines()]


def langues(pg, workspace_id, email):
    schema = sql(pg, f"select \"databaseSchema\" from core.workspace where id='{workspace_id}'")
    if not schema or not schema[0][0]:
        raise ta.Echec(f"schéma de l'espace {workspace_id} introuvable", 2)
    compte = sql(pg, f"select u.locale, uw.locale from core.\"user\" u join core.\"userWorkspace\" uw on uw.\"userId\"=u.id"
                     f" where u.email='{email}' and uw.\"workspaceId\"='{workspace_id}'")
    membre = sql(pg, f"select locale from {schema[0][0]}.\"workspaceMember\" where \"userEmail\"='{email}'")
    return (compte[0][0] if compte else None, compte[0][1] if compte else None, membre[0][0] if membre else None)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--ns", default="crm-staging")
    p.add_argument("--pg", default="bases/crm-staging-1")
    a = p.parse_args()
    c, crees, echecs = ta.Client("staging"), [], []
    try:
        cas = [("sans", None, "fr-FR"), ("en", "en", "en"), ("frfr", "fr-FR", "fr-FR")]
        for nom, locale, attendu in cas:
            tenant, hub = str(uuid.uuid4()), str(uuid.uuid4())
            email = f"e2e-locale-{nom}-{int(time.time())}@test.veridian.site"
            corps = {"tenant_id": tenant, "owner_email": email, "workspace_name": f"e2e locale {nom}", "plan": "free", "acces": "offert",
                     "metadata": {"hub_user_id": hub}, "email_proven": True}
            if locale:
                corps["locale"] = locale
            code, texte, _ = c.signe("/api/tenants/provision", corps)
            if code != 200:
                raise ta.Echec(f"provision {nom} : {code} {texte[:160]}", 2)
            ws = __import__("json").loads(texte)["workspace_id"]
            crees.append(tenant)
            vu = langues(a.pg, ws, email)
            ok = vu == (attendu, attendu, attendu)
            print(("OK    " if ok else "ECHEC ") + f"naissance {nom} : compte, appartenance, membre = {vu}, attendu {attendu}", flush=True)
            if not ok:
                echecs.append(f"naissance {nom}")
            if nom == "en":
                premier = (hub, ws, email)
        hub, ws, email = premier
        code, texte, _ = c.signe("/api/hub/users/sync", {"hub_user_id": hub, "locale": "fr"})
        if code != 200:
            raise ta.Echec(f"users/sync : {code} {texte[:160]}", 2)
        vu = langues(a.pg, ws, email)
        ok = vu == ("fr-FR", "fr-FR", "fr-FR")
        print(("OK    " if ok else "ECHEC ") + f"poussée du compte né en « en » vers « fr » : {vu}", flush=True)
        if not ok:
            echecs.append("poussée")
    except ta.Echec as e:
        print(f"NON ABOUTI {e}")
        return 2
    finally:
        for tenant in crees:
            code, _, _ = c.signe(f"/api/tenants/{tenant}", None, "DELETE")
            print(f"retrait {tenant} : {code}", flush=True)
    print("VRAI : la langue du Hub se pose à la naissance et à la poussée" if not echecs else f"FAUX : {', '.join(echecs)}")
    return 1 if echecs else 0


if __name__ == "__main__":
    sys.exit(main())
