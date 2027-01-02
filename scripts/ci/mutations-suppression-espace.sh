#!/usr/bin/env bash
# mutations-suppression-espace.sh : éprouve suppression-pendant-installation.veridian.spec.ts (02/01/2027). Chaque sabotage
# (verrou non pris, attente ignorée, échec avalé, 409 perdu) doit faire tomber la spec.
# Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

B=packages/twenty-server/src
M=$B/engine/workspace-manager/workspace-migration/workspace-migration-runner/services
R=$M/workspace-migration-runner.service.ts
D=$M/deferred-workspace-migration-action-runner.service.ts
W=$B/engine/core-modules/workspace/services/workspace.service.ts
V=$B/engine/core-modules/veridian-suppression
L=$V/utils/workspace-metadata-lock.util.ts
G=$V/services/veridian-workspace-deletion-guard.service.ts
F=$V/utils/retry-on-deadlock.util.ts
P=$B/database/typeorm/postgres-advisory-lock.service.ts
H=$B/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-suppression.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-suppression-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'suppression-pendant-installation' >"$LOG" 2>&1)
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

saboter "la migration ne prend plus le verrou" "$R" "!(await tryShareWorkspaceMetadataLockInTransaction(" "!(await (async (..._: unknown[]) => true)("
saboter "la migration ignore la suppression qui attend" "$R" "if (await isWorkspaceDeletionWaiting(queryRunner, workspaceId)) {" "if (false) {"
saboter "la suppression n'attend plus les migrations" "$W" "            !(await lockSession.waitForLock(" "            !(await (async (..._: unknown[]) => true)("
saboter "la suppression passe outre un verrou refusé" "$P" "      return false;
    } finally {" "      return true;
    } finally {"
saboter "attente d'un bloc, impasse avec un index" "$P" "LOCK_WAIT_SLICE_MS = 500" "LOCK_WAIT_SLICE_MS = 8000"
saboter "une tranche refusée met fin à l'attente" "$P" "slice < slices; slice++" "slice < 1; slice++"
saboter "impasse prise pour une panne" "$P" "['55P03', '40P01']" "['55P03']"
saboter "les actions différées ignorent la suppression" "$D" "await withSharedWorkspaceMetadataLock(" "await (async (_a: unknown, _b: string, f: () => Promise<boolean>): Promise<boolean | string> => f())("
saboter "espace disparu pris pour vivant" "$L" ")) && (await doesWorkspaceExist(executor, workspaceId));" "));"
saboter "verrou de session non rendu" "$L" "'SELECT pg_advisory_unlock_shared(hashtextextended(\$1, 0))'," "'SELECT \$1',"
saboter "une vraie panne est avalée" "$G" "      if (!(await this.isBeingDeletedOrGone(workspaceId))) {" "      if (false) {"
saboter "une tâche démarre sur un espace qui se supprime" "$G" "    if (await this.isBeingDeletedOrGone(workspaceId)) {" "    if (false) {"
saboter "toute erreur de base rejouée" "$F" "if (!isDeadlock(error) || attempt >= maxAttempts) {" "if (attempt >= maxAttempts) {"
saboter "interblocage jamais rejoué" "$F" "if (!isDeadlock(error) || attempt >= maxAttempts) {" "if (true) {"
saboter "500 au Hub au lieu de 409" "$H" "          .status(409)
          .json({ error: 'workspace_busy' });" "          .status(500)
          .json({ error: 'workspace_busy' });"

echo "$detectes/$total sabotages détectés"
exit "$rate"
