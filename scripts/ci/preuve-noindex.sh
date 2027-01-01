#!/usr/bin/env bash
# Le CRM ne s'indexe pas : X-Robots-Tag noindex sur l'hôte de prod et sur les sous-domaines des espaces. Posé le 21/12/2026 dans
# le job Nomad, perdu le 23/12 au passage à k3s (la route ne reprenait pas ce middleware), revu absent le 01/01/2027.
# Usage : preuve-noindex.sh --statique (les valeurs k8s, pre-push) | preuve-noindex.sh [hôte…] (ce qui est servi)
# Codes : 0 vrai, 1 faux, 2 non abouti.
set -u
if [ "${1:-}" = --statique ]; then
  cd "$(dirname "$0")/../.." || exit 2
  python3 - "${2:-deploy/k8s/valeurs-prod.yaml}" <<'PY'
import re, sys
lignes = open(sys.argv[1]).read().split("\n")
try:
    debut = next(i for i, l in enumerate(lignes) if re.match(r"\s+routes:\s*$", l))
except StopIteration:
    print("NON ABOUTI : aucune route lue"); sys.exit(2)
marge = len(lignes[debut]) - len(lignes[debut].lstrip())
bloc = []
for l in lignes[debut + 1:]:
    if l.strip() and not l.lstrip().startswith("#") and len(l) - len(l.lstrip()) <= marge and not l.lstrip().startswith("- "):
        break
    bloc.append(l)
routes = [r for r in re.split(r"(?m)^\s*- nom:", "\n".join(bloc))[1:]]
if not routes:
    print("NON ABOUTI : aucune route lue"); sys.exit(2)
nues = [r.split("\n")[0].strip() for r in routes
        if "PathPrefix(`/assets/`)" not in r and not re.search(r"(?m)^\s*middlewares:.*\bnoindex\b", r)]
print("ECHEC route(s) sans noindex : " + ", ".join(nues) if nues else f"NOINDEX_OK {len(routes)} route(s) lue(s)")
sys.exit(1 if nues else 0)
PY
  exit $?
fi
[ $# -gt 0 ] || set -- crm.app.veridian.site veridian-4.crm.app.veridian.site
FAUX=0
for hote in "$@"; do
  entetes=$(curl -sS -o /dev/null -D - --max-time 20 "https://$hote/" 2>/dev/null | tr -d '\r')
  [ -n "$entetes" ] || { echo "NON ABOUTI : $hote ne répond pas"; exit 2; }
  if grep -qi '^x-robots-tag:.*noindex' <<<"$entetes"; then echo "OK    $hote"; else echo "ECHEC $hote sans X-Robots-Tag noindex"; FAUX=1; fi
done
exit "$FAUX"
