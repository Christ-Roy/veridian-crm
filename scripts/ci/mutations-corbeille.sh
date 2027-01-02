#!/usr/bin/env bash
# mutations-corbeille.sh : éprouve corbeille-trente-jours.veridian.spec.ts (02/01/2027). Chaque sabotage
# (effacement immédiat par un programme, durée raccourcie) doit faire tomber la spec.
# Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

B=packages/twenty-server/src
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-corbeille.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-corbeille-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'corbeille-trente-jours' >"$LOG" 2>&1)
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

U=$B/engine/core-modules/veridian-corbeille/utils/is-automated-caller.util.ts
D=$B/engine/api/common/common-query-runners/common-destroy-many-query-runner.service.ts
M=$B/engine/core-modules/veridian-hub-mcp/middlewares/veridian-hub-rest-auth.middleware.ts
C=$B/engine/core-modules/auth/utils/build-workspace-auth-context-from-request.util.ts
T=$B/engine/trash-cleanup/services/trash-cleanup.service.ts
J=$B/engine/trash-cleanup/crons/trash-cleanup.cron.job.ts
saboter "un programme efface pour de bon" "$D" "isAutomatedCaller(authContext) ? 'soft-delete' : 'delete'" "'delete'"
saboter "une personne ne peut plus effacer pour de bon" "$D" "isAutomatedCaller(authContext) ? 'soft-delete' : 'delete'" "'soft-delete'"
saboter "clé d'API prise pour une personne" "$U" "kind === 'apiKey' || " ""
saboter "client OAuth pris pour une personne" "$U" " || kind === 'oauthClient'" ""
saboter "appel du Hub non marqué" "$M" "    markRequestAsAutomated(req);" ""
saboter "marque perdue en route" "$C" "      isAutomated: isRequestAutomated(req)," ""
saboter "corbeille raccourcie par un réglage" "$T" "Math.max(trashRetentionDays, VERIDIAN_MIN_TRASH_RETENTION_DAYS)" "trashRetentionDays"
saboter "réglage court laissé en base" "$J" "{ trashRetentionDays: VERIDIAN_MIN_TRASH_RETENTION_DAYS }," "{},"

echo "$detectes/$total sabotages détectés"
exit "$rate"
