#!/usr/bin/env python3
"""Garde : un port `static` d'un job Nomad doit déclarer `host_network` (sinon il s'ouvre sur toutes les adresses).

Usage : garde-ports-statiques.py [fichier.hcl ...]   (sans argument : deploy/*.nomad.hcl)
Sortie : 0 conforme · 1 port statique sans host_network · 2 fichier illisible (non abouti).
Veridian (11/12/2026) : crm-staging/db a été déclaré sans host_network dans 76548e1 (exposition PORT-PUBLIC).
"""
import glob
import re
import sys


def ports_sans_host_network(texte):
    trouves = []
    for m in re.finditer(r'port\s+"([^"]+)"\s*\{', texte):
        i = m.end()
        profondeur = 1
        j = i
        while j < len(texte) and profondeur:
            if texte[j] == "{":
                profondeur += 1
            elif texte[j] == "}":
                profondeur -= 1
            j += 1
        corps = texte[i:j - 1]
        if re.search(r'^\s*static\s*=', corps, re.M) and not re.search(r'^\s*host_network\s*=', corps, re.M):
            trouves.append(m.group(1))
    return trouves


def main(args):
    fichiers = args or sorted(glob.glob("deploy/*.nomad.hcl"))
    if not fichiers:
        print("garde-ports : aucun fichier à lire : NON ABOUTI")
        return 2
    rc = 0
    for f in fichiers:
        try:
            texte = open(f, encoding="utf-8").read()
        except OSError as e:
            print(f"garde-ports : {f} illisible ({e}) : NON ABOUTI")
            return 2
        for nom in ports_sans_host_network(texte):
            print(f"REFUS {f} : port statique « {nom} » sans host_network (exposé sur toutes les adresses)")
            rc = 1
    if rc == 0:
        print(f"CONFORME : {len(fichiers)} fichier(s), tout port statique a host_network")
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
