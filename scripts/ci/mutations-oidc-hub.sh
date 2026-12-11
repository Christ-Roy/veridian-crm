#!/usr/bin/env bash
# mutations-oidc-hub.sh : éprouve le fournisseur OIDC du Hub côté CRM (VER-275, CONTRAT-HUB §6bis.8). Retire ou fausse
# chaque garde (state, nonce, PKCE, signature, émetteur, audience, expiration, événement et rejeu du logout_token,
# page login_required) et exige qu'au moins une spec *.veridian.spec.ts de veridian-hub-oidc échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

S=packages/twenty-server/src/engine/core-modules/veridian-hub-oidc
CTRL=$S/controllers/veridian-hub-oidc.controller.ts
CLI=$S/services/veridian-hub-oidc-client.service.ts
LOGOUT=$S/utils/verifier-logout-token.util.ts
COOKIE=$S/utils/signed-cookie.util.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-hub-oidc/__tests__' >"$TMPD/log" 2>&1)
}

jouer || { tail -40 "$TMPD/log"; echo "NON ABOUTI : specs rouges sans sabotage"; exit 2; }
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

# Deux gardes retirées ensemble : le contrôleur et la bibliothèque (openid-client refuse un state faux de lui-même).
cp "$CTRL" "$TMPD/ctrl.sauve"; cp "$CLI" "$TMPD/cli.sauve"
node -e 'const fs=require("fs");const f=process.argv[1];const s=fs.readFileSync(f,"utf8");const a="if (query.state !== transaction.state) {";if(!s.includes(a))process.exit(1);fs.writeFileSync(f,s.replace(a,()=>"if (false) {"));' "$CTRL" || { echo "NON ABOUTI : motif absent (1)"; exit 2; }
node -e 'const fs=require("fs");const f=process.argv[1];const s=fs.readFileSync(f,"utf8");const a="        state: params.state,";if(!s.includes(a))process.exit(1);fs.writeFileSync(f,s.replace(a,()=>"        state: undefined,"));' "$CLI" || { echo "NON ABOUTI : motif absent (1bis)"; exit 2; }
if jouer; then echo "NON DÉTECTÉ : 1. state non vérifié (contrôleur et bibliothèque)"; rate=1; else echo "détecté : 1. state non vérifié (contrôleur et bibliothèque) ($(grep -E '^Tests:' "$TMPD/log"))"; fi
cp "$TMPD/ctrl.sauve" "$CTRL"; cp "$TMPD/cli.sauve" "$CLI"
saboter "1bis. state non vérifié, bibliothèque seule" "$CLI" "        state: params.state," "        state: undefined,"
saboter "2. nonce non vérifié à l'échange" "$CLI" "        nonce: params.nonce," "        nonce: undefined,"
saboter "3. PKCE : vérifieur non envoyé au jeton" "$CLI" "        code_verifier: params.verifier," "        code_verifier: undefined,"
saboter "4. signature de l'id_token acceptée sans contrôle (alg libre)" "$CLI" "      id_token_signed_response_alg: 'ES256'," "      id_token_signed_response_alg: 'RS256'," 
saboter "5. signature du logout_token non vérifiée" "$LOGOUT" "  if (!signed) {" "  if (false) {"
saboter "6. algorithme du logout_token non contrôlé" "$LOGOUT" "  if (header.alg !== 'ES256') {" "  if (false) {"
saboter "7. audience du logout_token non contrôlée" "$LOGOUT" "  if (!audiences.includes(audience)) {" "  if (false) {"
saboter "8. émetteur du logout_token non contrôlé" "$LOGOUT" "  if (payload.iss !== issuer) {" "  if (false) {"
saboter "9. logout_token sans événement accepté" "$LOGOUT" "  if (!events || typeof events !== 'object' || !(HUB_OIDC_LOGOUT_EVENT in events)) {" "  if (false) {"
saboter "10. nonce accepté dans un logout_token" "$LOGOUT" "  if (payload.nonce !== undefined) {" "  if (false) {"
saboter "11. logout_token expiré accepté" "$LOGOUT" "    now - payload.iat > HUB_OIDC_LOGOUT_MAX_AGE_S" "    false"
saboter "12. rejeu du logout_token accepté" "$CTRL" "    if (!firstUse) {" "    if (false) {"
saboter "13. cookie de transaction non signé" "$COOKIE" "  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {" "  if (false) {"
saboter "14. login_required relancé sans page locale" "$CTRL" "      if (query.error === 'login_required') {" "      if (false) {"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque garde OIDC du CRM est vue échouer"; exit 0; }
exit 1
