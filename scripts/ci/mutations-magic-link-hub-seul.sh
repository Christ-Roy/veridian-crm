#!/usr/bin/env bash
# mutations-magic-link-hub-seul.sh : seule la signature du Hub émet un lien de connexion (CONTRAT-HUB §6bis.8.3, faille
# trouvée chez Mail le 12/12/2026). Retire la garde de issue-magic-link, puis fait accepter une session d'administrateur
# local, et exige que magic-link-hub-seul.veridian.spec.ts échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

CTRL=packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-hub-sso/__tests__/magic-link-hub-seul' >"$TMPD/log" 2>&1)
}

jouer || { tail -40 "$TMPD/log"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
echo "base verte"

rate=0
saboter() {
  local nom="$1" avant="$2" apres="$3"
  cp "$CTRL" "$TMPD/sauve"
  node -e '
    const fs = require("fs");
    const [p, a, b] = process.argv.slice(1);
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes(a)) process.exit(1);
    fs.writeFileSync(p, s.replace(a, () => b));
  ' "$CTRL" "$avant" "$apres" || { echo "NON ABOUTI : motif absent ($nom)"; cp "$TMPD/sauve" "$CTRL"; exit 2; }
  if jouer; then
    echo "NON DÉTECTÉ : $nom"; rate=1
  else
    echo "détecté : $nom ($(grep -E '^Tests:' "$TMPD/log"))"
  fi
  cp "$TMPD/sauve" "$CTRL"
}

saboter "1. garde de issue-magic-link retirée" "      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: false,
      }))" "      false"
saboter "2. session d'administrateur local acceptée" "    const secrets = [" "    if (readHeader(request, 'cookie')) {
      return true;
    }

    const secrets = ["

[ "$rate" -eq 0 ] && { echo "CONFORME : seule la signature du Hub émet un lien"; exit 0; }
exit 1
