#!/usr/bin/env bash
# mutations-compte-service.sh : éprouve la porte « compte de service du Hub » du CRM (VER-283, CONTRAT-CLI §6.5).
# Retire ou fausse chaque garde (signature, algorithme, émetteur, audience, expiration, durée, sujet, portée, email,
# compte d'organisation, cohérence du compte, porte fermée, route HMAC seul) et exige qu'au moins une spec
# compte-service.veridian.spec.ts échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

S=packages/twenty-server/src/engine/core-modules/veridian-hub-sso
UTIL=$S/utils/verify-hub-service-call.util.ts
CTRL=$S/controllers/veridian-hub-sso.controller.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-hub-sso/__tests__/compte-service' >"$TMPD/log" 2>&1)
}

jouer || { tail -40 "$TMPD/log"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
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
    echo "détecté : $nom ($(grep -E '^Tests:' "$TMPD/log"))"
  fi
  cp "$TMPD/sauve" "$fichier"
}

saboter "1. signature non vérifiée" "$UTIL" "  if (!signee) {" "  if (false) {"
saboter "2. algorithme libre (alg non contrôlé)" "$UTIL" "  if (header.alg !== 'ES256') {" "  if (false) {"
saboter "3. émetteur non contrôlé" "$UTIL" "  if (payload.iss !== issuer) {" "  if (false) {"
saboter "4. audience non contrôlée" "$UTIL" "  if (!audiences.includes(audience)) {" "  if (false) {"
saboter "5. expiration non contrôlée" "$UTIL" "    now / 1000 - CLOCK_TOLERANCE_S >= payload.exp" "    false"
saboter "6. durée supérieure à 15 min acceptée" "$UTIL" "    claims.exp - claims.iat > MAX_LIFETIME_S" "    false"
saboter "7. sujet personne accepté" "$UTIL" "  if (claims.veridian_sujet !== 'service') {" "  if (false) {"
saboter "8. portée non contrôlée" "$UTIL" "  if (!scopesAcceptes(method).some((scope) => scopes.includes(scope))) {" "  if (false) {"
saboter "9. portée de lecture acceptée en écriture" "$UTIL" "    : ['apps:ecriture:crm'];" "    : ['apps:lecture:crm', 'apps:ecriture:crm'];"
saboter "10. email accepté dans un jeton de service" "$UTIL" "  if (claims.email !== undefined) {" "  if (false) {"
saboter "11. compte d'organisation accepté" "$UTIL" "  if (claims.veridian_org !== undefined && claims.veridian_org !== null) {" "  if (false) {"
saboter "12. veridian_compte non relié au sub" "$UTIL" "    claims.veridian_compte !== claims.sub" "    false"
saboter "13. porte fermée ignorée" "$CTRL" "    if (!config.enabled) {" "    if (false) {"
saboter "14. jeton de service accepté sur issue-magic-link" "$CTRL" "      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: false," "      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: true,"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque garde de la porte compte de service est vue échouer"; exit 0; }
exit 1
