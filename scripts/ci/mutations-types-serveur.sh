#!/usr/bin/env bash
# mutations-types-serveur.sh : aucune erreur de types dans twenty-server (02/01/2027 : la construction ne les vérifie pas, et
# huit erreurs sont parties sur staging). Une erreur posée exprès doit être vue, sinon le contrôle ne vaut rien.
# Seules erreurs admises : trois modules que l'installation partielle de la CI n'apporte pas, nommés un par un.
# Sortie : 0 aucune erreur, sabotage détecté · 1 erreurs listées ou sabotage non détecté · 2 le compilateur n'a pas tourné
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../packages/twenty-server"

LOG=$(mktemp "${TMPDIR:-/tmp}/types-serveur.XXXXXX")
TEMOIN=src/engine/core-modules/veridian-corbeille/temoin-types.ts
trap 'rm -f "$LOG" "$TEMOIN"' EXIT

jouer() {
  local code=0
  npx tsgo -p tsconfig.json >"$LOG" 2>&1 || code=$?
  if [ "$code" -ne 0 ] && ! grep -q 'error TS' "$LOG"; then
    tail -20 "$LOG"; echo "NON ABOUTI : le compilateur n'a pas tourné (code $code)"; exit 2
  fi
  ! grep 'error TS' "$LOG" | grep -vE "(TS2307|TS7016): .*module '(twenty-sdk/front-component-renderer/build|semver|graphql-sse)'"
}

jouer || { echo "ROUGE : erreurs de types ci-dessus"; exit 1; }
echo "base verte"

echo "export const temoin: number = 'texte';" >"$TEMOIN"
if jouer; then
  echo "NON DÉTECTÉ : erreur de types posée exprès"; exit 1
fi
echo "détecté : erreur de types posée exprès"
echo "1/1 sabotages détectés"
