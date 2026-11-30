#!/usr/bin/env bash
# mutations-initiative-ia.sh : éprouve l'initiative IA (VER-278) : retire ou fausse chaque garde de l'assertion
# « utilisateur » / « automatique » et exige que la spec initiative-ia.veridian.spec.ts échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable

set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

U=packages/twenty-server/src/engine/core-modules/veridian-ia/utils/identite-ia.util.ts
M=packages/twenty-server/src/engine/core-modules/veridian-ia/utils/identite-ia.middleware.ts
T=packages/twenty-server/src/engine/metadata-modules/ai/ai-models/utils/build-ai-telemetry.util.ts
R=packages/twenty-server/src/modules/workflow/workflow-executor/workflow-actions/ai-agent/utils/resolve-workflow-ai-agent-initiative.util.ts
H=packages/twenty-server/src/engine/metadata-modules/ai/ai-history/utils/map-error-to-stream-error.util.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-ia/__tests__/initiative-ia' >"$TMPD/log" 2>&1)
}

jouer || { tail -30 "$TMPD/log"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
echo "base verte"

rate=0
saboter() {
  local nom="$1" fichier="$2" avant="$3" apres="$4"
  cp "$fichier" "$TMPD/sauve"
  node -e '
    const fs = require("fs");
    const [p, a, b] = process.argv.slice(1);
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes(a)) process.exit(1);
    fs.writeFileSync(p, s.replace(a, () => b));
  ' "$fichier" "$avant" "$apres" || { echo "NON ABOUTI : motif absent ($nom)"; cp "$TMPD/sauve" "$fichier"; exit 2; }
  if jouer; then
    echo "NON DÉTECTÉ : $nom"; rate=1
  else
    echo "détecté : $nom ($(grep -cE '^\s+●' "$TMPD/log") signalements)"
  fi
  cp "$TMPD/sauve" "$fichier"
}

saboter "1. initiative forcée à utilisateur" "$U" "valeur === 'utilisateur' ? 'utilisateur' : 'automatique';" "'utilisateur';"
saboter "2. initiative inconnue comptée comme utilisateur" "$U" "valeur === 'utilisateur' ? 'utilisateur' : 'automatique';" "valeur !== 'automatique' ? 'utilisateur' : 'automatique';"
saboter "3. claim initiative retiré de l'assertion signée" "$U" "fil: c.fil,
    initiative: decoderInitiativeIa(c.initiative)," "fil: c.fil,"
saboter "4. vérificateur n'exige pas le claim" "$U" "if (!INITIATIVES_IA.includes(claims.initiative)) return" "if (false) return"
saboter "5. middleware ne transmet pas l'initiative" "$M" "initiative: contexte.initiative," ""
saboter "6. appel de tour sans initiative" "$T" "headers: encoderContexteIa({ ...identifiers, initiative })," "headers: encoderContexteIa(identifiers),"
saboter "7. workflow MANUEL inversé" "$R" "triggerType === WorkflowTriggerType.MANUAL" "triggerType !== WorkflowTriggerType.MANUAL"
saboter "8. refus 403 du Hub non reconnu" "$H" "statusCode === 403 &&" "false &&"
saboter "9. corps de réponse du Hub ignoré" "$H" "[responseBody, message].some(" "[message].some("
saboter "10. pas_de_branchement non reconnu" "$H" "if (contientCodeDuHub(error, PAS_DE_BRANCHEMENT_CODE)) {" "if (false) {"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque garde de l'initiative IA est vue échouer"; exit 0; }
exit 1
