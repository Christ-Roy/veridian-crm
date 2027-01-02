#!/usr/bin/env bash
# mutations-copie-structure.sh : éprouve copie-structure.veridian.spec.ts (02/01/2027). Chaque sabotage
# (définitions, dépendances, fiches ou valeurs oubliées) doit faire tomber la spec.
# Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

B=packages/twenty-server/src
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-copie-structure.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-copie-structure-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'copie-structure' >"$LOG" 2>&1)
}
jouer || { tail -40 "$LOG"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
echo "base verte"

total=0
detectes=0
rate=0
saboter() {
  local nom="$1" fichier="$2" avant="$3" apres="$4"
  total=$((total + 1))
  cp "$fichier" "$SAUVE"
  FICHIER_EN_COURS="$fichier"
  node -e '
    const fs = require("fs");
    const [p, a, b] = process.argv.slice(1);
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes(a)) process.exit(1);
    fs.writeFileSync(p, s.replace(a, () => b));
  ' "$fichier" "$avant" "$apres" || { cp "$SAUVE" "$fichier"; echo "NON ABOUTI : motif absent ($nom)"; exit 2; }
  if jouer; then
    echo "NON DÉTECTÉ : $nom"; rate=1
  elif grep -q 'Test suite failed to run' "$LOG"; then
    cp "$SAUVE" "$fichier"; echo "NON ABOUTI : la spec n'a pas tourné ($nom)"; exit 2
  else
    echo "détecté : $nom"; detectes=$((detectes + 1))
  fi
  cp "$SAUVE" "$fichier"
  FICHIER_EN_COURS=""
}

K=$B/engine/core-modules/veridian-corbeille/utils/keep-deleted-structure.util.ts
Q=$B/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util.ts
saboter "les dépendances oubliées" "$Q" "      visit(
        child," "      void (
        child,"
saboter "boucle sans fin ou doublons" "$Q" "const fresh = ids.filter((id) => !known.has(id));" "const fresh = ids.filter((id) => known.size < 3 || !known.has(id));"
saboter "les fiches d'un objet oubliées" "$K" "  for (const flatObjectMetadata of objects) {" "  for (const flatObjectMetadata of [] as FlatObjectMetadata[]) {"
saboter "les valeurs d'un champ oubliées" "$K" "    if (isDefined(flatObjectMetadata)) {" "    if (false) {"
saboter "les valeurs copiées deux fois avec l'objet" "$K" "    if (deletedObjectIds.has(flatFieldMetadata.objectMetadataId)) {" "    if (false) {"
saboter "toute la ligne copiée pour un champ" "$Q" "columnNames?.includes(name) ?? true" "true"
saboter "copie lancée sans suppression" "$K" "    if (action.type !== 'delete') {" "    if (false) {"

echo "$detectes/$total sabotages détectés"
exit "$rate"
