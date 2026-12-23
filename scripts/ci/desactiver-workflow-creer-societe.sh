#!/usr/bin/env bash
# desactiver-workflow-creer-societe.sh [--essai] : désactive, dans chaque espace de la prod, le workflow natif
# « Create company when adding a new person » encore ACTIF, puis invalide ses caches comme le fait le
# deactivateCoreWorkflowVersion natif (nouvelle empreinte, données retirées, recalcul au prochain accès).
# Pourquoi (parente, 23/12/2026) : sa première étape est du code, refusé chez nous (VERIDIAN_LOGIC_FUNCTION_ALLOW,
# ROB-235) ; il ne peut jamais réussir et produit un échec à chaque personne créée (17 dans veridian-4).
# Passage unique : un client qui le rallume ensuite en décide seul, ce script ne se planifie pas.
# Les espaces neufs naissent avec ce workflow désactivé (prefill-workflows.util.ts, VERIDIAN-PATCHES.md).
# Sortie : 0 fait (ou rien à faire) · 2 non abouti
set -uo pipefail
ESSAI=0; [ "${1:-}" = --essai ] && ESSAI=1
export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/veridian.yaml}
K=${KUBECTL:-$HOME/.local/opt/k8s/kubectl}
PG=$($K -n bases get pods -l cnpg.io/cluster=pg-saas,cnpg.io/instanceRole=primary -o name 2>/dev/null | head -1)
[ -n "$PG" ] || { echo "NON ABOUTI : primaire pg-saas introuvable"; exit 2; }
REDIS=$($K -n crm get pods -l app.kubernetes.io/name=crm-redis -o name 2>/dev/null | head -1)
[ -n "$REDIS" ] || REDIS=$($K -n crm get pods -o name | grep -m1 'crm-redis')
[ -n "$REDIS" ] || { echo "NON ABOUTI : Redis du CRM introuvable"; exit 2; }

q() { $K -n bases exec -i "$PG" -c postgres -- psql -X -q -d twenty -At -v ON_ERROR_STOP=1 -c "$1"; }
CIBLE="from core.\"workflowVersion\" v join core.workflow w on w.id = v.\"coreWorkflowId\"
  where w.name = 'Create company when adding a new person' and v.status = 'ACTIVE'"

ESPACES=$(q "select distinct v.\"workspaceId\" $CIBLE") || { echo "NON ABOUTI : lecture de la base"; exit 2; }
N=$(printf '%s\n' "$ESPACES" | grep -c . || true)
echo "versions actives à désactiver : $N espace(s)"
[ "$N" -gt 0 ] || exit 0
[ "$ESSAI" = 1 ] && { printf '%s\n' "$ESPACES"; exit 0; }

FAITS=$(q "update core.\"workflowVersion\" set status = 'DEACTIVATED', \"updatedAt\" = now()
  where id in (select v.id $CIBLE) returning \"workspaceId\"") || { echo "NON ABOUTI : écriture refusée"; exit 2; }
echo "désactivées : $(printf '%s\n' "$FAITS" | grep -c .)"

for W in $ESPACES; do
  sortie=$($K -n crm exec "${REDIS#pod/}" -- sh -c '
    r() { if [ -n "${REDIS_PASSWORD:-}" ]; then REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli "$@"; else redis-cli "$@"; fi; }
    for c in workflowAutomatedTriggerMaps flatWorkflowVersionMaps flatWorkflowMaps; do
      b="engine:workspace:$c:'"$W"'"
      r set "$b:hash" "$(cat /proc/sys/kernel/random/uuid)" EX 604800 >/dev/null && r del "$b:data" >/dev/null || exit 1
    done; echo INVALIDE' 2>&1)
  [ "$sortie" = INVALIDE ] || { echo "NON ABOUTI : cache de $W non invalidé ($sortie)"; exit 2; }
done
RESTE=$(q "select count(*) $CIBLE")
echo "caches invalidés pour $N espace(s) ; versions encore actives : $RESTE"
[ "$RESTE" = 0 ] || exit 2
