#!/usr/bin/env bash
# mutations-retrait-differe.sh : éprouve retrait-differe.veridian.spec.ts (02/01/2027). Chaque sabotage
# (signal mal lu, état perdu, délai faux, espace remplacé écrasé) doit faire tomber la spec.
# Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

B=packages/twenty-server/src
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-retrait.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-retrait-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'retrait-differe' >"$LOG" 2>&1)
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

V=$B/engine/core-modules/veridian-retrait
K=$V/veridian-retrait.constant.ts
S=$V/services/veridian-retrait.service.ts
H=$B/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts
saboter "corps vide pris pour un différé" "$K" "  if (body === undefined || body === null) {
    return { effacement: 'immediat'" "  if (body === undefined || body === null) {
    return { effacement: 'differe'"
saboter "corps inattendu deviné" "$K" "  if (effacement !== 'immediat' && effacement !== 'differe') {" "  if (false) {"
saboter "délai raccourci" "$K" "30 * 24 * 60" "3 * 24 * 60"
saboter "espace laissé ouvert" "$H" "    const cut = await this.veridianHubSuspensionService.suspend(
      tenantId,
      'admin_action',
    );" "    const cut: { status: string } = { status: 'ok' };"
saboter "espace laissé visible" "$H" "    await this.veridianRetraitService.masquer(tenantId);" ""
saboter "le différé efface tout de suite" "$H" "      if (demande.effacement === 'differe') {" "      if (false) {"
saboter "l'immédiat oublie l'espace déjà retiré" "$S" "    return retired.length > 0;
  }" "    return false;
  }"
saboter "état d'avant perdu" "$S" "workspace.activationStatus === WorkspaceActivationStatus.SUSPENDED,
    };" "true,
    };"
saboter "restauration par-dessus un nouvel espace" "$S" "    if (link && !halfway) {" "    if (false) {"
saboter "marque de retrait laissée après retour" "$H" "    await this.veridianRetraitService.oublier(tenantId);" ""

echo "$detectes/$total sabotages détectés"
exit "$rate"
