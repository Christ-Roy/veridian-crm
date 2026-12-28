#!/usr/bin/env bash
# Résout le commit à déployer pour une branche (main = prod, staging = staging), garde anti-recul comprise.
# Usage : resoudre-deploiement.sh <main|staging> [tag demandé] [sha du run CI]   (GH_TOKEN et DEPOT dans l'environnement)
# Règle : le commit déployé est la tête de la branche, ou un ancêtre suivi UNIQUEMENT de commits hors produit
# (.github/scripts/hors-produit.regex : rien de tout ça n'entre dans l'image), et il a une CI verte sur staging (donc une image staging-<sha7>).
# Sans demande : le plus récent commit de la branche qui remplit les deux conditions.
# Sortie : lignes tag=, sha7=, tete=, sha= (commit déployé, complet) sur stdout. Codes : 0 résolu, 1 refusé (recul ou pas d'image), 2 mesure non aboutie.
set -uo pipefail
BR=${1:?branche}; DEMANDE=${2:-}; RUN=${3:-}
: "${DEPOT:?DEPOT}"
# Chemins hors produit : une seule source, partagée avec promotion-dependances.py (rien de tout ça n'entre dans l'image).
MOTIF=$(tr -d '\n' < "${HORS_PRODUIT_REGEX:-$(dirname "$0")/hors-produit.regex}") || { echo "motif hors produit illisible : MESURE NON ABOUTIE" >&2; exit 2; }
tete=$(gh api "repos/$DEPOT/commits/$BR" -q .sha) || { echo "tête de $BR illisible : MESURE NON ABOUTIE" >&2; exit 2; }
[ "${#tete}" -eq 40 ] || { echo "tête de $BR illisible : MESURE NON ABOUTIE" >&2; exit 2; }

complet() { gh api "repos/$DEPOT/commits/$1" -q .sha 2>/dev/null; }

# 0 : seuls des commits hors produit séparent $1 de la tête ; 1 : produit touché ou pas un ancêtre ; 2 : non abouti.
hors_produit() {
  [ "$1" = "$tete" ] && return 0
  local r st n prod
  r=$(gh api "repos/$DEPOT/compare/$1...$tete" --jq "[.status, (.files|length), ([.files[].filename|select(test(\"${MOTIF//\\/\\\\}\")|not)]|length)]|@tsv") || return 2
  read -r st n prod <<<"$r"
  [ "$st" = ahead ] || [ "$st" = identical ] || return 1
  [ "$n" -lt 300 ] || return 2
  [ "$prod" -eq 0 ]
}

# 0 : une CI veridian-crm-ci verte sur staging pour ce commit (l'image staging-<sha7> existe).
ci_verte() {
  local n
  n=$(gh api "repos/$DEPOT/actions/workflows/veridian-crm-ci.yaml/runs?head_sha=$1&branch=staging&status=success&per_page=1" -q .total_count) || return 2
  [ "${n:-0}" -gt 0 ]
}

if [ -n "$DEMANDE" ] || [ -n "$RUN" ]; then
  s="${DEMANDE#staging-}"; s="${s#main-}"; [ -n "$s" ] || s="$RUN"
  case "$s" in [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) : ;; *) echo "sha mal formé : « $s »" >&2; exit 1 ;; esac
  cand=$(complet "$s") || { echo "commit $s introuvable" >&2; exit 1; }
else
  cand=""
  for c in $(gh api "repos/$DEPOT/commits?sha=$BR&per_page=15" -q '.[].sha'); do
    hors_produit "$c"; rc=$?
    [ $rc -eq 2 ] && { echo "comparaison non aboutie : MESURE NON ABOUTIE" >&2; exit 2; }
    [ $rc -eq 0 ] || continue   # un commit posé à part puis fusionné ne cache pas les suivants (28/12)
    if ci_verte "$c"; then cand=$c; break; fi
  done
  [ -n "$cand" ] || { echo "aucun commit de $BR avec CI verte et seulement du hors produit après lui" >&2; exit 1; }
fi

hors_produit "$cand"; rc=$?
[ $rc -eq 2 ] && { echo "comparaison non aboutie : MESURE NON ABOUTIE" >&2; exit 2; }
[ $rc -eq 0 ] || { echo "RECUL REFUSÉ : ${cand:0:7} n'est pas la tête de $BR (${tete:0:7}) ni suivi seulement de hors produit" >&2; exit 1; }
ci_verte "$cand"; rc=$?
[ $rc -eq 2 ] && { echo "CI illisible : MESURE NON ABOUTIE" >&2; exit 2; }
[ $rc -eq 0 ] || { echo "IMAGE ABSENTE : aucune CI verte sur staging pour ${cand:0:7}" >&2; exit 1; }
echo "tag=staging-${cand:0:7}"
echo "sha7=${cand:0:7}"
echo "tete=$tete"
echo "sha=$cand"
