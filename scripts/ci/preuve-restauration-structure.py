#!/usr/bin/env python3
"""Ce qu'une clé d'API supprime ou fusionne (champ, vue, objet, sociétés) revient à l'identique, lu par l'API (02/01/2027).

  preuve-restauration-structure.py [--env staging|prod]

Sur un espace d'essai : un objet relié aux sociétés, deux champs, deux fiches, une vue. Le champ part et revient, la vue part et
revient, puis l'objet part et revient ; deux sociétés fusionnent et se séparent ; une automatisation part et revient ; l'app
Téléphonie se désinstalle, et ses fiches reviennent une fois l'app réinstallée. Après chaque retour, les fiches et les
définitions relues par l'API sont celles d'avant, et une fiche neuve se crée encore. Témoin : la chose est vraiment partie.
En prod : hub compte-service run --variable OPERATEUR_BASTION --audience crm -- python3 <ce script> --env prod
Codes : 0 vrai, 1 faux, 2 non abouti.
"""
import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path.home() / ".claude/skills/twenty-cli/bin"))
import twenty_admin as ta  # noqa: E402

OBJET = "query($i:UUID!){object(id:$i){id nameSingular fields(paging:{first:200}){edges{node{id name type}}}}}"
FICHES = "{essaiRetours(orderBy:{name:AscNullsFirst}){edges{node{id name couleur taille societe{id name}}}}}"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--env", default="staging", choices=("staging", "prod"))
    env = p.parse_args().env
    args = argparse.Namespace(env=env, motif=f"retour {datetime.now():%H%M}")
    ta.cmd_jetable_creer(args)
    ok = True
    try:
        v, pf = ta.lire_creds(), ta.prefixe(env, args.workspace)
        c, url, cle = ta.Client(env), v[f"{pf}_API_URL"], v[f"{pf}_API_KEY"]

        def appel(chemin, q, var=None):
            for _ in range(12):
                try:
                    return ta._gql_cle(c, url, cle, q, var, chemin)
                except ta.Echec as e:
                    if "deferred schema action" not in str(e):
                        raise
                    time.sleep(5)
            raise ta.Echec("les apps de l'espace d'essai s'installent encore", 2)

        meta = lambda q, var=None: appel("/metadata", q, var)
        donnees = lambda q, var=None: appel("/graphql", q, var)

        def constat(nom, vrai, lu=""):
            nonlocal ok
            ok &= bool(vrai)
            print(f"{'OK    ' if vrai else 'ECHEC '}{nom} {'' if vrai else str(lu)[:300]}", flush=True)

        def parti(lecture):
            for _ in range(10):
                try:
                    if not lecture():
                        return True
                except ta.Echec:
                    return True
                time.sleep(2)
            return False

        def revenu(lecture, attendu):
            lu = None
            for _ in range(10):
                try:
                    lu = lecture()
                    if lu == attendu:
                        return True
                except ta.Echec as e:
                    lu = e
                time.sleep(2)
            print(f"  lu : {str(lu)[:300]}")
            return False

        code, texte, _ = c.signe(f"/api/users/by-email?email={quote(v[f'{pf}_EMAIL'])}", None, "GET")
        espaces = json.loads(texte).get("workspaces") if code == 200 else None
        if not espaces or len(espaces) != 1:
            raise ta.Echec(f"identifiant de l'espace d'essai introuvable ({code})", 2)
        corbeille = f"/api/veridian/workspaces/{espaces[0].get('workspace_id') or espaces[0].get('id')}/corbeille"

        def rendre():
            code, texte, _ = c.signe(corbeille, None, "GET")
            if code != 200 or not texte.startswith("{"):
                raise ta.Echec(f"la corbeille de structure ne répond pas ({code})", 1)
            gestes = json.loads(texte)["gestes"]
            if not gestes:
                return code, {"gestes": gestes}
            code, texte, _ = c.signe(f"{corbeille}/{gestes[0]['geste']}/restore", {}, "POST")
            return code, json.loads(texte or "{}")

        APP = "e3df4b02-559e-4624-b985-3fd49cfd1725"
        BASE = {APP, "1a1ab23e-60e5-4eca-be1f-718c96055c79", "dccc9944-ddb7-4019-a95d-ec27679f70ba"}
        installees = lambda: {a["universalIdentifier"] for a in meta("{findManyApplications{universalIdentifier}}")["findManyApplications"]}
        for _ in range(36):
            if BASE <= installees():
                break
            time.sleep(5)
        else:
            raise ta.Echec("les apps de base ne se sont pas installées sur l'espace d'essai", 2)

        trier = lambda o: sorted((f["node"]["name"], f["node"]["id"], f["node"]["type"]) for f in o["object"]["fields"]["edges"])
        societe = donnees('mutation{createCompany(data:{name:"Société essai"}){id}}')["createCompany"]["id"]
        modele = meta('{objects(paging:{first:200}){edges{node{id nameSingular}}}}')["objects"]["edges"]
        id_societe = next(o["node"]["id"] for o in modele if o["node"]["nameSingular"] == "company")
        objet = meta("mutation($i:CreateOneObjectInput!){createOneObject(input:$i){id}}", {"i": {"object": {
            "nameSingular": "essaiRetour", "namePlural": "essaiRetours", "labelSingular": "Essai retour", "labelPlural": "Essai retours",
            "icon": "IconBox"}}})["createOneObject"]["id"]
        champ = lambda d: meta("mutation($i:CreateOneFieldMetadataInput!){createOneField(input:$i){id}}",
                               {"i": {"field": {"objectMetadataId": objet, **d}}})["createOneField"]["id"]
        couleur = champ({"name": "couleur", "label": "couleur", "type": "SELECT", "options": [
            {"value": "ROUGE", "label": "Rouge", "color": "red", "position": 0}, {"value": "BLEU", "label": "Bleu", "color": "blue", "position": 1}]})
        champ({"name": "taille", "label": "taille", "type": "TEXT"})
        champ({"name": "societe", "label": "societe", "type": "RELATION", "relationCreationPayload": {
            "type": "MANY_TO_ONE", "targetObjectMetadataId": id_societe, "targetFieldLabel": "Essais", "targetFieldIcon": "IconBox"}})
        for n, teinte in ((1, "ROUGE"), (2, "BLEU")):
            donnees("mutation($d:EssaiRetourCreateInput!){createEssaiRetour(data:$d){id}}",
                    {"d": {"name": f"fiche {n}", "couleur": teinte, "taille": f"grande {n}", "societeId": societe if n == 1 else None}})
        vue = meta("mutation($i:CreateViewInput!){createView(input:$i){id}}", {"i": {
            "name": "Vue essai", "objectMetadataId": objet, "icon": "IconList"}})["createView"]["id"]
        lire_vue = lambda: meta("query($i:String!){getView(id:$i){id name}}", {"i": vue})["getView"]
        avant_fiches, avant_champs, avant_vue = donnees(FICHES), trier(meta(OBJET, {"i": objet})), lire_vue()

        meta("mutation($i:DeleteOneFieldInput!){deleteOneField(input:$i){id}}", {"i": {"id": couleur}})
        constat("témoin : le champ est parti", parti(lambda: donnees(FICHES) == avant_fiches))
        code, d = rendre()
        constat("champ rendu, 2 valeurs", code == 200 and d.get("valeurs") == 2, f"{code} {d}")
        constat("champ : fiches et définitions identiques", revenu(lambda: donnees(FICHES), avant_fiches) and trier(meta(OBJET, {"i": objet})) == avant_champs)

        meta("mutation($i:String!){destroyView(id:$i)}", {"i": vue})
        constat("témoin : la vue est partie", parti(lire_vue))
        code, d = rendre()
        constat("vue rendue identique", code == 200 and revenu(lire_vue, avant_vue), f"{code} {d}")

        meta("mutation($i:UpdateOneObjectInput!){updateOneObject(input:$i){id}}", {"i": {"id": objet, "update": {"isActive": False}}})
        meta("mutation($i:DeleteOneObjectInput!){deleteOneObject(input:$i){id}}", {"i": {"id": objet}})
        constat("témoin : l'objet est parti", parti(lambda: donnees(FICHES)))
        code, d = rendre()
        constat("objet rendu, 2 fiches", code == 200 and d.get("fiches") == 2, f"{code} {d}")
        meta("mutation($i:UpdateOneObjectInput!){updateOneObject(input:$i){id}}", {"i": {"id": objet, "update": {"isActive": True}}})
        constat("objet : fiches, lien et définitions identiques", revenu(lambda: donnees(FICHES), avant_fiches) and trier(meta(OBJET, {"i": objet})) == avant_champs)
        constat("objet : sa vue est revenue", revenu(lire_vue, avant_vue))
        neuve = donnees("mutation($d:EssaiRetourCreateInput!){createEssaiRetour(data:$d){id couleur}}", {"d": {"name": "fiche 3", "couleur": "BLEU"}})
        constat("une fiche neuve se crée", neuve["createEssaiRetour"]["couleur"] == "BLEU")

        SOCIETES = "{companies(orderBy:{name:AscNullsFirst},filter:{name:{like:\"Fusion%\"}}){edges{node{id name address{addressCity} people{edges{node{id}}}}}}}"
        a, b = (donnees("mutation($d:CompanyCreateInput!){createCompany(data:$d){id}}", {"d": d})["createCompany"]["id"]
                for d in ({"name": "Fusion A"}, {"name": "Fusion B", "address": {"addressCity": "Lyon"}}))
        donnees("mutation($d:PersonCreateInput!){createPerson(data:$d){id}}", {"d": {"jobTitle": "essai", "companyId": b}})
        avant = donnees(SOCIETES)
        donnees("mutation($i:[UUID!]!){mergeCompanies(ids:$i,conflictPriorityIndex:0){id}}", {"i": [a, b]})
        constat("témoin : une seule société après la fusion", len(donnees(SOCIETES)["companies"]["edges"]) == 1)
        code, d = rendre()
        constat("fusion défaite : sociétés et contact identiques", code == 200 and revenu(lambda: donnees(SOCIETES), avant), f"{code} {d}")

        _, session, _ = c.session(v[f"{pf}_EMAIL"], args.workspace)

        def membre(chemin, q, var=None):
            for _ in range(24):
                try:
                    return ta._gql_cle(c, url, session, q, var, chemin)
                except ta.Echec as e:
                    if "deferred schema action" not in str(e):
                        raise
                    time.sleep(5)
            raise ta.Echec("les actions différées de l'espace d'essai ne finissent pas", 2)

        flux = membre("/graphql", 'mutation{createCoreWorkflow(input:{name:"Essai flux"}){id}}')["createCoreWorkflow"]["id"]
        versions = lambda: membre("/graphql", "query($i:UUID!){coreWorkflowVersionsByCoreWorkflowId(coreWorkflowId:$i){id}}",
                                  {"i": flux})["coreWorkflowVersionsByCoreWorkflowId"]
        avant = versions()
        membre("/graphql", "mutation($i:[UUID!]!){deleteCoreWorkflows(input:{coreWorkflowIds:$i}){__typename}}", {"i": [flux]})
        constat("témoin : l'automatisation est partie", bool(avant) and parti(versions))
        code, d = rendre()
        constat("automatisation rendue avec sa version", code == 200 and revenu(versions, avant), f"{code} {d}")

        membre("/graphql", "mutation{createAppel(data:{}){id}}")
        APPELS = "{appels{edges{node{id createdAt}}}}"
        avant = membre("/graphql", APPELS)
        membre("/metadata", "mutation($u:String!){uninstallApplication(universalIdentifier:$u)}", {"u": APP})
        constat("témoin : l'app est désinstallée", APP not in installees())
        code, d = rendre()
        constat("app absente : refus qui la nomme", code == 409 and d.get("error") == "app_a_reinstaller" and "Téléphonie" in d.get("detail", ""), f"{code} {d}")
        membre("/metadata", "mutation($u:String!){installApplication(universalIdentifier:$u){id}}", {"u": APP})
        for _ in range(36):
            if APP in installees():
                break
            time.sleep(5)
        code, d = rendre()
        constat("app réinstallée : ses fiches reviennent", code == 200 and d.get("fiches", 0) >= 1, f"{code} {d}")
        constat("app : l'appel est identique", revenu(lambda: membre("/graphql", APPELS), avant))
        constat("la corbeille est vide", json.loads(c.signe(corbeille, None, "GET")[1]).get("gestes") == [])
        print("PREUVE CONFORME" if ok else "PREUVE ROUGE")
        return 0 if ok else 1
    finally:
        ta.cmd_jetable_retirer(argparse.Namespace(env=env, workspace=args.workspace))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ta.Echec as e:
        print(f"{'NON ABOUTI' if e.code == 2 else 'ECHEC'} {e}")
        sys.exit(e.code)
