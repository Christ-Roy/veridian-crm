#!/usr/bin/env bash
# mutations-suspension-cache.sh — éprouve la suspension entre deux processus (vrai cache, temps réel) : à part, la spec attend pour de vrai.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

SERVICE=packages/twenty-server/src/engine/core-modules/veridian-hub-sso/utils/settle-core-entity-cache.util.ts
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'suspension-cache' >"$TMP/jest.log" 2>&1)
}
jouer || { tail -40 "$TMP/jest.log"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
echo "base verte"

rate=0
saboter() {
  local nom="$1" fichier="$2" avant="$3" apres="$4"
  cp "$fichier" "$TMP/sauve"
  node -e '
    const fs = require("fs");
    const [p, a, b] = process.argv.slice(1);
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes(a)) process.exit(1);
    fs.writeFileSync(p, s.replace(a, () => b));
  ' "$fichier" "$avant" "$apres" || { cp "$TMP/sauve" "$fichier"; echo "NON ABOUTI : motif absent ($nom)"; exit 2; }
  if jouer; then
    echo "NON DÉTECTÉ : $nom"
    rate=1
  elif grep -q 'Test suite failed to run' "$TMP/jest.log"; then
    cp "$TMP/sauve" "$fichier"; echo "NON ABOUTI : la spec n'a pas tourné ($nom)"; exit 2
  else
    echo "détecté : $nom"
  fi
  cp "$TMP/sauve" "$fichier"
}

saboter "lecture en vol : cache vidé une seule fois" "$SERVICE" "    await coreEntityCacheService.invalidate(cacheKeyName, entityId);" ""
saboter "lecture en vol : second vidage trop tôt" "$SERVICE" "  await setTimeout(IN_FLIGHT_READ_MS);" ""
# Retiré le 06/12/2026 : MEMOIZER_TTL_MS vaut 0 (mémoire résolue supprimée, version relue à chaque lecture) ;
# retirer ce délai ne change plus rien. La vérification de version est éprouvée par core-entity-cache-revocation.veridian.spec.ts.

[ "$rate" -eq 0 ] && echo "CONFORME"
exit "$rate"
