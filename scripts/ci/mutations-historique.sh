#!/usr/bin/env bash
# mutations-historique.sh : éprouve les specs de veridian-historique (28/12/2026). Le son ou le texte d'un appel, effacé
# de sa fiche, doit quitter aussi l'historique de cette fiche, et d'elle seule. Chaque sabotage doit faire tomber la spec.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

U=packages/twenty-server/src/engine/core-modules/veridian-historique/effacer-copies-historique.util.ts
S=packages/twenty-server/src/modules/timeline/services/timeline-activity.service.ts
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-historique.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-historique-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-historique/__tests__' >"$LOG" 2>&1)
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

saboter "1. non branché dans le service natif" "$S" "    await effacerCopiesHistorique({" "    if (false) await effacerCopiesHistorique({"
saboter "2. fiche supprimée oubliée" "$U" "  if (action === 'deleted') return [...champsHorsHistorique];" ""
saboter "3. un texte corrigé efface l'historique" "$U" "!vide(d?.before) && vide(d?.after)" "!vide(d?.before)"
saboter "4. champ gardé dans l'historique effacé quand même" "$U" "champsHorsHistorique.has(champ) && " ""
saboter "5. fichier retiré non reconnu (liste vide)" "$U" "  (Array.isArray(valeur) && valeur.length === 0);" "  false;"
saboter "6. toutes les fiches du lot, au lieu de celle qui est vidée" "$U" "    if (champs.length === 0) continue;" ""
saboter "7. copies sur la chronologie de la personne oubliées" "$U" '("linkedRecordId" = ANY($2::uuid[]) AND "linkedObjectMetadataId" = $3::uuid)' 'false'
saboter "8. colonne inexistante pour un objet sans chronologie" "$U" "  const propre = historiquePropre" "  const propre = true"
saboter "9. transaction ouverte à chaque modification" "$U" "  if (fichesParChamps.size === 0) return;" ""

L=packages/twenty-server/src/engine/core-modules/veridian-historique/fichiers-retires.listener.ts
M=packages/twenty-server/src/engine/core-modules/file/files-field/files-field.module.ts
saboter "10. détecteur de fichiers retirés non branché" "$M" "    FichiersRetiresListener,
" ""
saboter "11. pièce d'un champ historisé détruite" "$L" "            champ.type === FieldMetadataType.FILES &&
            champ.isAuditLogged === false," "            champ.type === FieldMetadataType.FILES,"
saboter "12. fichier encore porté détruit" "$L" "champsHorsHistorique.has(champ) && !encorePortes.has(fileId)," "champsHorsHistorique.has(champ),"
saboter "13. champs lus à chaque modification" "$L" "    if (retires.length === 0) return;" ""

echo "$detectes sabotages détectés sur $total"
[ "$rate" -eq 0 ] && { echo "CONFORME"; exit 0; }
exit 1
