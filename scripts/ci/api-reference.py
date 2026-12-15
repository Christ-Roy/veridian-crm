#!/usr/bin/env python3
"""Référence d'API du CRM Veridian et garde de couverture (Robert, 15/12/2026 : « si l'API est mise à jour, le CLI et la doc
doivent l'être aussi, avec le même système de blocage que les tests », « bien distinguer le CLI admin Veridian du CLI des clients »).

Sources de vérité, jamais recopiées : les contrôleurs NestJS du serveur (fichiers `@license Enterprise` exclus sans être ouverts),
les outils MCP Veridian (`@DefineTool` sous veridian-mcp-*), le registre du CLI (cli/twenty_admin.py : COMMANDES, EXEMPTIONS,
EXEMPTIONS_PREFIXES).

  python3 scripts/ci/api-reference.py            vérifie (pre-push et CI) ; 0 vert, 1 rouge, 2 non abouti
  python3 scripts/ci/api-reference.py --ecrire   régénère docs/API.md

Route VERIDIAN : déclarée dans un module veridian-*, ou sous /api/ ou /veridian/. Elle exige une commande qui la cite, ou une
exemption exacte motivée ; un préfixe ne la couvre jamais. Route NATIVE : une commande, une commande à préfixe (accès générique)
ou une exemption de préfixe motivée.
Rouge quand : une route n'a rien de tout cela ; une commande cite une route absente du code ; une commande client cite une route
d'administration (fuite) ; une exemption vise une route couverte ou disparue ; un préfixe exempté ne vise plus rien ; un outil MCP
Veridian n'a pas de description ; docs/API.md n'est pas celui que l'on régénère.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SERVEUR = os.environ.get("API_REF_SERVEUR", os.path.join(RACINE, "packages", "twenty-server", "src"))
API_PATH = os.environ.get("API_REF_APIPATH", os.path.join(RACINE, "packages", "twenty-shared", "src", "types", "ApiPath.ts"))
DOC = os.path.join(RACINE, "docs", "API.md")
METHODES = {"Get": "GET", "Post": "POST", "Put": "PUT", "Patch": "PATCH", "Delete": "DELETE", "All": "ALL"}
PLANCHER_ROUTES, PLANCHER_VERIDIAN, PLANCHER_OUTILS = 60, 25, 10


def non_abouti(msg):
    print(f"NON ABOUTI : {msg}")
    sys.exit(2)


def fichiers_enterprise() -> set[str]:
    """Chemins absolus des fichiers Enterprise : ils ne sont jamais lus au-delà de leur en-tête. Par git grep ; sans dépôt git
    (copie de lourd sur un nœud, 15/12/2026), par l'en-tête seul (300 premiers octets), comme le pre-push (`head -3`).
    API_REF_GIT : le dépôt où chercher quand le garde tourne sur une copie (épreuves) ; chemins reportés sur RACINE."""
    depot = os.environ.get("API_REF_GIT", RACINE)
    r = subprocess.run(["git", "-C", depot, "grep", "-l", "@license Enterprise", "--", "packages/twenty-server/src"],
                       capture_output=True, text=True)
    if r.returncode in (0, 1):
        ee = {os.path.join(RACINE, l) for l in r.stdout.splitlines() if l}
    else:
        ee = set()
        for dossier, _, fichiers in os.walk(SERVEUR):
            for f in fichiers:
                if f.endswith(".ts"):
                    chemin = os.path.join(dossier, f)
                    with open(chemin, "rb") as h:
                        if b"@license Enterprise" in h.read(300):
                            ee.add(chemin)
    if len(ee) < 300:
        non_abouti(f"liste des fichiers Enterprise suspecte ({len(ee)}, plancher 300) : ils seraient lus")
    return ee


def lire_api_path() -> dict[str, str]:
    with open(API_PATH, encoding="utf-8") as h:
        return dict(re.findall(r"(\w+)\s*=\s*'([^']*)'", h.read()))


ENUMS: dict[str, dict[str, str]] = {}


def constantes(sources: dict[str, str], api: dict[str, str]) -> dict[str, str]:
    """export const NOM = '…' | `…${ApiPath.X}…` ; résolues en chaîne. Les enums de chaînes vont dans ENUMS."""
    brutes = {}
    for src in sources.values():
        for nom, corps in re.findall(r"export enum (\w+)\s*\{([^}]*)\}", src):
            ENUMS.setdefault(nom, dict(re.findall(r"(\w+)\s*=\s*'([^']*)'", corps)))
        for nom, val in re.findall(r"export const ([A-Z][A-Z0-9_]+)\s*=\s*(`[^`]*`|'[^']*')\s*;", src):
            brutes[nom] = val
    resolues: dict[str, str] = {}
    for nom, val in brutes.items():
        resolues[nom] = evaluer(val, api, brutes)
    return resolues


def evaluer(expr: str, api: dict[str, str], consts: dict[str, str]) -> str | None:
    expr = expr.strip()
    m = re.fullmatch(r"(.+)\.slice\(1\)", expr)
    if m:
        v = evaluer(m.group(1), api, consts)
        return v[1:] if v is not None else None
    if expr.startswith("'") and expr.endswith("'"):
        return expr[1:-1]
    if expr.startswith("`") and expr.endswith("`"):
        def remplacer(m):
            v = evaluer(m.group(1), api, consts)
            return "\x00" if v is None else v
        r = re.sub(r"\$\{([^}]+)\}", remplacer, expr[1:-1])
        return None if "\x00" in r else r
    m = re.fullmatch(r"(\w+)\.(\w+)", expr)
    if m:
        return (api if m.group(1) == "ApiPath" else ENUMS.get(m.group(1), {})).get(m.group(2))
    if expr in consts:
        return evaluer(consts[expr], api, consts) if consts[expr][0] in "'`" else consts[expr]
    return None


def arguments(expr: str) -> list[str]:
    expr = expr.strip().rstrip(",").strip()
    if expr.startswith("[") and expr.endswith("]"):
        return [x.strip() for x in re.findall(r"`[^`]*`|'[^']*'|[\w.()]+", expr[1:-1]) if x.strip()]
    return [expr] if expr else [""]


def joindre(*parts: str) -> str:
    return "/" + "/".join(p.strip("/") for p in parts if p and p.strip("/"))


def routes_du_code():
    """{(MÉTHODE, chemin): (fichier relatif, veridian: bool)} et la liste des expressions non résolues."""
    ee = fichiers_enterprise()
    api = lire_api_path()
    sources: dict[str, str] = {}
    for dossier, _, fichiers in os.walk(SERVEUR):
        for f in fichiers:
            chemin = os.path.join(dossier, f)
            if f.endswith(".ts") and not f.endswith((".spec.ts", ".test.ts", ".test-util.ts")) and chemin not in ee:
                with open(chemin, encoding="utf-8") as h:
                    sources[chemin] = h.read()
    partages = os.path.dirname(API_PATH)
    for f in os.listdir(partages):
        if f.endswith(".ts"):
            with open(os.path.join(partages, f), encoding="utf-8") as h:
                for nom, corps in re.findall(r"export enum (\w+)\s*\{([^}]*)\}", h.read()):
                    ENUMS.setdefault(nom, dict(re.findall(r"(\w+)\s*=\s*'([^']*)'", corps)))
    consts = constantes(sources, api)
    routes, inconnues = {}, []
    for chemin, src in sources.items():
        if "@Controller(" not in src:
            continue
        rel = os.path.relpath(chemin, RACINE)
        veridian_fichier = bool(re.search(r"/veridian[-/]", "/" + os.path.relpath(chemin, SERVEUR).replace(os.sep, "/")))
        for bloc in re.split(r"(?=@Controller\()", src)[1:]:
            m = re.match(r"@Controller\(([^)]*(?:\([^)]*\))?[^)]*)\)", bloc)
            prefixes = []
            for e in arguments(m.group(1) if m else ""):
                v = "" if e == "" else evaluer(e, api, consts)
                (prefixes.append(v) if v is not None else inconnues.append(f"{rel} : @Controller({e})"))
            for meth, arg in re.findall(r"@(Get|Post|Put|Patch|Delete|All)\(((?:[^()]|\([^()]*\))*)\)", bloc):
                for e in arguments(arg):
                    v = "" if e == "" else evaluer(e, api, consts)
                    if v is None:
                        inconnues.append(f"{rel} : @{meth}({e})")
                        continue
                    for p in prefixes:
                        route = joindre(p, v)
                        veridian = veridian_fichier or route.startswith(("/api/", "/veridian/"))
                        routes[(METHODES[meth], route)] = (rel, veridian)
    for nom, valeur in api.items():
        if nom in ("GraphQL", "Metadata"):   # points GraphQL : servis par le module GraphQL, pas par un contrôleur
            routes[("POST", "/" + valeur)] = (os.path.relpath(API_PATH, RACINE), False)
    return routes, inconnues


def outils_mcp():
    outils = []
    for sous in ("veridian-mcp-tools/tools", "veridian-mcp-api/tools"):
        d = os.path.join(SERVEUR, "engine", "core-modules", sous)
        for f in sorted(os.listdir(d)) if os.path.isdir(d) else []:
            if not f.endswith(".tool.ts"):
                continue
            with open(os.path.join(d, f), encoding="utf-8") as h:
                src = h.read()
            bloc = re.search(r"@DefineTool\(\{(.*?)\n\}\)", src, re.S)
            if not bloc:
                continue
            nom = re.search(r"name:\s*'([a-z_]+)'", bloc.group(1))
            desc = re.search(r"description:\s*((?:'(?:[^'\\]|\\.)*'\s*\+?\s*)+)", bloc.group(1))
            texte = "".join(re.findall(r"'((?:[^'\\]|\\.)*)'", desc.group(1))) if desc else ""
            outils.append({"nom": nom.group(1) if nom else f, "description": texte.replace("\\'", "'"), "fichier": f})
    return outils


def charger_cli():
    sys.path.insert(0, os.path.join(RACINE, "cli"))
    try:
        import twenty_admin  # noqa: E402
    except Exception as e:
        non_abouti(f"registre du CLI illisible ({e})")
    return twenty_admin


def couverture(routes, cli):
    """{route: [« twenty-admin x », …]} par citation exacte ; {route: préfixe} par commande à préfixe."""
    exactes, par_prefixe = {}, {}
    for c in cli.COMMANDES:
        nom = {"admin": "twenty-admin ", "client": "veridian-crm ", "commun": "veridian-crm / twenty-admin "}[c.mode] + c.nom
        for k in c.routes:
            exactes.setdefault(k, []).append(nom)
    prefixes_cmd = sorted({p for c in cli.COMMANDES for p in c.prefixes}, key=len, reverse=True)
    for k, (_, veridian) in routes.items():
        if k in exactes or veridian:
            continue
        p = next((p for p in prefixes_cmd if k[1].startswith(p)), None)
        if p:
            par_prefixe[k] = p
    return exactes, par_prefixe


def prefixe_exempte(chemin, cli):
    return next((p for p in sorted(cli.EXEMPTIONS_PREFIXES, key=len, reverse=True) if chemin.startswith(p)), None)


def generer(routes, outils, cli) -> str:
    exactes, par_prefixe = couverture(routes, cli)
    L = ["# CRM Veridian : référence d'API et des deux CLI", "",
         "> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (contrôleurs du serveur, outils MCP Veridian,",
         "> registre `cli/twenty_admin.py`). Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.", "",
         "## Deux CLI, un seul code (`cli/twenty_admin.py`)", "",
         "| | `twenty-admin` (Veridian) | `veridian-crm` (client) |", "|---|---|---|",
         "| Qui | l'opérateur, sur le bastion | un client, un script, son IA |",
         "| Authentification | routes du Hub signées (jeton du compte de service en prod, HMAC en staging), emprunt du Hub, clés rangées au coffre | sa clé API Twenty : `TWENTY_API_KEY` (et `TWENTY_API_URL`, défaut `https://crm.app.veridian.site`) |",
         "| Portée | toute l'instance | son espace, selon le rôle de sa clé |",
         "| Refus | — | toute commande d'administration, AVANT tout appel réseau ; ne lit jamais le coffre de Veridian |", "",
         "Installation : `ln -s $PWD/cli/twenty-admin ~/bin/twenty-admin` (bastion), `ln -s $PWD/cli/veridian-crm ~/bin/veridian-crm` (client).",
         "Les commandes communes prennent, côté opérateur, `--espace <sous-domaine>` (clé rangée par `agent:grant`).",
         "Codes de sortie : 0 fait, 1 refusé ou faux, 2 erreur ou non abouti. Côté Hub, `veridian crm <outil>` passe par la porte MCP.", "",
         "Espace as code : `twenty-admin appliquer <fichier> [--a-blanc]`, format dans `docs/ESPACE-AS-CODE.md`.", ""]
    for titre, mode in (("Commandes `twenty-admin`", "admin"), ("Commandes `veridian-crm`", "client"),
                        ("Commandes communes aux deux", "commun")):
        cmds = sorted((c for c in cli.COMMANDES if c.mode == mode), key=lambda c: c.nom)
        if not cmds:
            continue
        L += [f"## {titre}", "", "| Commande | Ce qu'elle fait | Routes |", "|---|---|---|"]
        for c in cmds:
            r = [f"`{m} {ch}`" for m, ch in c.routes] + [f"`{p}*`" for p in c.prefixes]
            L.append(f"| `{c.nom}` | {c.aide.replace('|', '/')} | {'<br>'.join(r) or 'aucun appel au CRM'} |")
        L.append("")
    L += ["## Routes Veridian", "", "| Méthode | Route | Fichier | Couverte par |", "|---|---|---|---|"]
    for k in sorted((k for k, v in routes.items() if v[1]), key=lambda k: (k[1], k[0])):
        couv = ", ".join(f"`{x}`" for x in sorted(exactes.get(k, []))) or f"{cli.EXEMPTIONS.get(k, '?')}"
        L.append(f"| {k[0]} | `{k[1]}` | `{routes[k][0]}` | {couv} |")
    L += ["", "## API native de Twenty (AGPL), par préfixe", "",
          "| Préfixe | Routes | Couverture |", "|---|---|---|"]
    groupes: dict[str, list] = {}
    for k, (_, veridian) in routes.items():
        if veridian:
            continue
        if k in exactes:
            cle = f"{k[1]} ({k[0]})"
            groupes.setdefault(cle, []).append(("commande", ", ".join(f"`{x}`" for x in sorted(exactes[k]))))
        elif k in par_prefixe:
            groupes.setdefault(par_prefixe[k] + "*", []).append(("prefixe", ", ".join(
                f"`{c.nom}`" for c in sorted(cli.COMMANDES, key=lambda c: c.nom) if par_prefixe[k] in c.prefixes)))
        else:
            p = prefixe_exempte(k[1], cli)
            groupes.setdefault((p or k[1]) + ("*" if p else ""), []).append(("exemption", cli.EXEMPTIONS_PREFIXES.get(p, "?")))
    for cle in sorted(groupes):
        sorte, quoi = groupes[cle][0]
        L.append(f"| `{cle}` | {len(groupes[cle])} | {quoi if sorte != 'exemption' else 'sans commande : ' + quoi} |")
    L += ["", "## Outils MCP Veridian (`veridian-crm outil <nom>`, ou `veridian crm <nom>` par le Hub)", "",
          "Servis par `POST /mcp` avec les outils natifs de Twenty (`veridian-crm outils` les liste tous, selon le rôle de la clé).", "",
          "| Outil | Description |", "|---|---|"]
    for o in sorted(outils, key=lambda o: o["nom"]):
        L.append(f"| `{o['nom']}` | {o['description'].replace('|', '/')} |")
    return "\n".join(L) + "\n"


def main():
    ecrire = "--ecrire" in sys.argv
    routes, inconnues = routes_du_code()
    if inconnues:
        non_abouti("expressions de route non résolues :\n  " + "\n  ".join(inconnues))
    nv = sum(1 for v in routes.values() if v[1])
    if len(routes) < PLANCHER_ROUTES or nv < PLANCHER_VERIDIAN:
        non_abouti(f"extraction des routes suspecte ({len(routes)} dont {nv} Veridian, planchers {PLANCHER_ROUTES} et {PLANCHER_VERIDIAN})")
    outils = outils_mcp()
    if len(outils) < PLANCHER_OUTILS:
        non_abouti(f"extraction des outils MCP suspecte ({len(outils)}, plancher {PLANCHER_OUTILS})")
    cli = charger_cli()
    fautes = []
    exactes, par_prefixe = couverture(routes, cli)
    noms = [(c.nom, c.mode) for c in cli.COMMANDES]
    for n in {x for x in noms if noms.count(x) > 1}:
        fautes.append(f"commande en double : {n[0]} ({n[1]})")
    for c in cli.COMMANDES:
        if c.mode not in ("admin", "client", "commun"):
            fautes.append(f"commande {c.nom} : mode {c.mode!r} inconnu")
        if not c.aide.strip():
            fautes.append(f"commande {c.nom} sans aide")
        for m, ch in c.routes:
            if (m, ch) not in routes:
                fautes.append(f"commande {c.nom} : la route {m} {ch} n'existe pas dans le code")
            if c.mode != "admin" and ch.startswith(cli.PREFIXES_ADMIN):
                fautes.append(f"FUITE : la commande {c.mode} « {c.nom} » cite une route d'administration ({m} {ch})")
        for p in c.prefixes:
            if c.mode != "admin" and p.startswith(cli.PREFIXES_ADMIN):
                fautes.append(f"FUITE : la commande {c.mode} « {c.nom} » couvre un préfixe d'administration ({p})")
            if not any(k[1].startswith(p) for k in routes):
                fautes.append(f"commande {c.nom} : le préfixe {p} ne vise aucune route du code")
    for k, (fichier, veridian) in sorted(routes.items(), key=lambda x: x[0][1]):
        if k in exactes or (veridian and cli.EXEMPTIONS.get(k, "").strip()):
            continue
        if not veridian and (k in par_prefixe or prefixe_exempte(k[1], cli)):
            continue
        quoi = "route Veridian sans commande ni exemption exacte motivée" if veridian else "route native sans commande ni préfixe couvert ou exempté"
        fautes.append(f"{quoi} : {k[0]} {k[1]} ({fichier}) — ajouter une commande dans cli/twenty_admin.py")
    for k in cli.EXEMPTIONS:
        if k not in routes:
            fautes.append(f"exemption d'une route qui n'existe plus : {k[0]} {k[1]}")
        elif k in exactes:
            fautes.append(f"exemption inutile, la route est couverte : {k[0]} {k[1]}")
        elif not cli.EXEMPTIONS[k].strip():
            fautes.append(f"exemption sans raison : {k[0]} {k[1]}")
    for p, raison in cli.EXEMPTIONS_PREFIXES.items():
        vises = [k for k, v in routes.items() if not v[1] and k[1].startswith(p) and k not in exactes and k not in par_prefixe]
        if not vises:
            fautes.append(f"exemption de préfixe qui ne vise plus aucune route native : {p}")
        if not raison.strip():
            fautes.append(f"exemption de préfixe sans raison : {p}")
    for o in outils:
        if not o["description"].strip():
            fautes.append(f"outil MCP sans description : {o['nom']} ({o['fichier']})")
    attendu = generer(routes, outils, cli)
    if ecrire:
        with open(DOC, "w", encoding="utf-8") as h:
            h.write(attendu)
        print(f"écrit {os.path.relpath(DOC, RACINE)}")
    else:
        try:
            with open(DOC, encoding="utf-8") as h:
                actuel = h.read()
        except OSError:
            actuel = ""
        if actuel != attendu:
            fautes.append("docs/API.md n'est pas à jour : python3 scripts/ci/api-reference.py --ecrire")
    if fautes:
        print("ROUGE : API, CLI et doc divergent")
        for f in fautes:
            print("  - " + f)
        sys.exit(1)
    nc = sum(1 for k in routes if k in exactes)
    print(f"VERT : {len(routes)} routes ({nv} Veridian), {nc} par une commande, {len(par_prefixe)} par un accès générique, "
          f"{len(routes) - nc - len(par_prefixe)} exemptées avec raison ; {len(outils)} outils MCP Veridian ; "
          f"{len(cli.COMMANDES)} commandes ; aucune fuite admin vers client ; docs/API.md à jour")


if __name__ == "__main__":
    main()
