#!/usr/bin/env bash
# mutations-cles-api-hub.sh : éprouve cles-api-hub.veridian.spec.ts (VER-276) : chaque garde retirée des clés API créées depuis le Hub doit la faire échouer.
# Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

K=packages/twenty-server/src/engine/core-modules/veridian-hub-sso/services/veridian-hub-api-key.service.ts
C=packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts
A=packages/twenty-server/src/engine/core-modules/veridian-hub-sso/services/veridian-hub-member-access.service.ts
LOG=$(mktemp /tmp/mutation-cles-api-hub.XXXXXX)
SAUVE=$(mktemp /tmp/mutation-cles-api-hub-sauve.XXXXXX)
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern '(cles-api-hub|compte-service|retrait-acces)' >"$LOG" 2>&1)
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

saboter "simple membre admis" "$K" "?.[0]?.canUpdateAllSettings === true" "?.[0] !== undefined"
saboter "administrateur d'une autre organisation admis" "$K" "where: { userId: hubUser.userId, workspaceId }," "where: { userId: hubUser.userId, workspaceId: hubUser.userId.replace('admin-', 'ws-') },"
saboter "clé d'un autre espace coupée" "$K" "      access.workspaceId,
    );

    if (!apiKey) {" "      'ws-a',
    );

    if (!apiKey) {"
saboter "réglages ouverts à la clé" "$K" "canUpdateAllSettings: false," "canUpdateAllSettings: true,"
saboter "suppression définitive ouverte à la clé" "$K" "canDestroyAllObjectRecords: false," "canDestroyAllObjectRecords: true,"
saboter "rôle recréé à chaque clé" "$K" "    if (existing) {" "    if (false as boolean) {"
saboter "nombre de clés sans borne" "$K" ".length >= MAX_ACTIVE_API_KEYS" ".length >= Infinity"
saboter "compte de service admis aux clés" "$C" "    if (
      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: false,
      }))
    ) {
      return null;" "    if (
      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: true,
      }))
    ) {
      return null;"

saboter "clé créée sur un espace suspendu" "$K" "    if (suspended) {" "    if (false as boolean) {"
saboter "auteur perdu" "$K" "authors.get(apiKey.id) ?? null" "null"
saboter "clé sans auteur laissée active" "$K" "        await this.apiKeyService.revoke(apiKey.id, workspaceId);
        throw error;" "        throw error;"
saboter "départ : clés des autres coupées" "$K" "        workspaceId,
        userId,
      },
    });" "        workspaceId,
      },
    });"
saboter "départ : clés gardées" "$A" "      await this.veridianHubApiKeyService.revokeAllOf(userId, workspaceId);
" ""

echo "$detectes sabotages détectés sur $total"
[ "$rate" -eq 0 ] && { echo "CONFORME"; exit 0; }
exit 1
