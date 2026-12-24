#!/usr/bin/env bash
# Recopie deploy/k8s de main (prod/) et de staging (staging/) sur la branche `deploiement`, la seule que lit Argo CD.
# Pourquoi (infra, 24/12/2026) : Argo CD photographiait tout le dépôt à chaque commit (383 Mio, 59 commits en 24 h) ;
# la branche légère ne porte qu'une vingtaine de fichiers, sans l'historique du produit.
# On modifie TOUJOURS deploy/k8s sur main ou staging, jamais la branche `deploiement` à la main. Jamais de --force :
# un historique divergent doit échouer. Modèle : asd-ecommerce-demo, .github/workflows/deploiement-k8s.yml.
# Entrées : DEPOT (owner/nom), GH_TOKEN. Sortie 0 = branche conforme, 1 = écart ou échec.
set -euo pipefail
: "${DEPOT:?}" "${GH_TOKEN:?}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT; cd "$T"; git init -q .
git remote add origin "${ORIGINE:-https://github.com/$DEPOT.git}"   # ORIGINE : dépôt local des essais
git config http.https://github.com/.extraheader "AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)"
git config user.name "veridian-crm-ci"
git config user.email "veridian-crm-ci@users.noreply.github.com"

voulu() {
  git fetch -q --depth 1 --filter=blob:none origin main; PROD="$(git rev-parse FETCH_HEAD)"
  git fetch -q --depth 1 --filter=blob:none origin staging; STAGING="$(git rev-parse FETCH_HEAD)"
  local a b
  a="$(git rev-parse "$PROD:deploy/k8s")"; b="$(git rev-parse "$STAGING:deploy/k8s")"
  ARBRE="$(printf '040000 tree %s\tprod\n040000 tree %s\tstaging\n' "$a" "$b" | git mktree)"
}

for essai in 1 2 3 4 5; do
  voulu
  PARENT=""
  if git ls-remote --exit-code -q origin refs/heads/deploiement >/dev/null; then
    git fetch -q --depth 1 origin deploiement; PARENT="$(git rev-parse FETCH_HEAD)"
  fi
  if [ -n "$PARENT" ] && [ "$(git rev-parse "$PARENT^{tree}")" = "$ARBRE" ]; then echo "déjà à jour"; break; fi
  C="$(git commit-tree "$ARBRE" ${PARENT:+-p "$PARENT"} -m "deploy/k8s de main ${PROD:0:12} et de staging ${STAGING:0:12} [skip ci]")"
  if git push -q origin "$C:refs/heads/deploiement"; then echo "poussé : ${C:0:12}"; break; fi
  [ "$essai" = 5 ] && { echo "::error::push de la branche deploiement refusé 5 fois"; exit 1; }
  sleep $((essai * 5))
done

voulu; git fetch -q --depth 1 origin deploiement
[ "$(git rev-parse 'FETCH_HEAD^{tree}')" = "$ARBRE" ] || { echo "::error::la branche deploiement ne reflète pas deploy/k8s de main et de staging"; exit 1; }
echo "VERT : deploiement = prod/ de main ${PROD:0:12}, staging/ de staging ${STAGING:0:12}"
