#!/usr/bin/env bash
# files-bullmq.sh : files BullMQ du CRM vides ? Sert à la bascule Nomad -> k3s (deploy/k8s/RECETTE.md).
# Usage :
#   files-bullmq.sh nomad <job>  [--crons N]   Redis du job Nomad (crm, crm-staging), jeton : nomad-v acl mint exec
#   files-bullmq.sh k8s <namespace> [--crons N]  Redis du namespace (deploy/crm-redis)
# En attente = wait + paused + active + prioritized + waiting-children + (delayed - repeat) : un cron répété garde
# toujours un job différé, il ne compte pas. --crons N : exige aussi au moins N crons répétés (cron-queue).
# Codes : 0 files vides (et crons présents), 1 travail en attente ou crons manquants, 2 mesure non aboutie.
set -uo pipefail
MODE="${1:-}"; CIBLE="${2:-}"; CRONS=""
[ "${3:-}" = "--crons" ] && CRONS="${4:?--crons N}"
[ -n "$MODE" ] && [ -n "$CIBLE" ] || { sed -n 2,7p "$0"; exit 2; }

INTERNE='R="redis-cli -a $REDIS_PASSWORD --no-auth-warning"
[ "$($R ping 2>/dev/null)" = PONG ] || { echo "NON_ABOUTI redis sans reponse"; exit 0; }
n=0
for q in $($R --scan --pattern "bull:*:meta" | sed "s/^bull://;s/:meta\$//" | sort); do
  n=$((n+1))
  echo "$q $($R llen bull:$q:wait) $($R llen bull:$q:paused) $($R llen bull:$q:active) $($R zcard bull:$q:prioritized) $($R zcard bull:$q:waiting-children) $($R zcard bull:$q:delayed) $($R zcard bull:$q:repeat)"
done
echo "FILES $n"'

case "$MODE" in
  nomad)
    [ -n "${NOMAD_EXEC_TOKEN:-}" ] || export NOMAD_EXEC_TOKEN="$(nomad-v acl mint exec 2>/dev/null)"
    ALLOC=$(nomad-v raw job allocs "$CIBLE" 2>/dev/null | awk '$3=="redis" && $6=="running" {print $1; exit}')
    [ -n "$ALLOC" ] || { echo "NON ABOUTI : aucune allocation redis en marche pour le job $CIBLE"; exit 2; }
    SORTIE=$(timeout 90 nomad-v raw alloc exec -task "$CIBLE-redis" "$ALLOC" sh -c "$INTERNE" 2>&1) ;;
  k8s)
    SORTIE=$(timeout 90 kubectl -n "$CIBLE" exec deploy/crm-redis -- sh -c "$INTERNE" 2>&1) ;;
  *) echo "NON ABOUTI : mode $MODE inconnu (nomad ou k8s)"; exit 2 ;;
esac

grep -q '^FILES ' <<<"$SORTIE" || { echo "NON ABOUTI : $(tail -3 <<<"$SORTIE" | tr '\n' ' ')"; exit 2; }
grep -q '^NON_ABOUTI' <<<"$SORTIE" && { echo "NON ABOUTI : $(grep '^NON_ABOUTI' <<<"$SORTIE")"; exit 2; }

awk -v exige="$CRONS" '
  $1=="FILES" { files=$2; next }
  NF==8 {
    attente = $2 + $3 + $4 + $5 + $6 + ($7 - $8 > 0 ? $7 - $8 : 0)
    total += attente; if ($1 == "cron-queue") crons = $8
    if (attente > 0) printf "  %-40s %d en attente (wait %d, actifs %d, différés hors crons %d)\n", $1, attente, $2 + $3 + $5 + $6, $4, $7 - $8
  }
  END {
    crons += 0
    if (files == 0) { print "NON ABOUTI : aucune file BullMQ dans ce Redis (mauvaise cible ?)"; exit 2 }
    verdict = (total == 0) ? 0 : 1
    if (exige != "" && crons < exige) verdict = 1
    printf "%s : %d file(s), %d job(s) en attente, %d cron(s) répété(s)%s\n", (verdict == 0 ? "VIDE" : "PAS VIDE"), files, total, crons,
      (exige != "" ? sprintf(" (au moins %d exigés)", exige) : "")
    exit verdict
  }' <<<"$SORTIE"
