#!/usr/bin/env bash
# mutations-modules-natifs.sh : le test du cloisonnement des fonctions LOCAL doit échouer quand on rouvre
# --allow-addons, --allow-child-process ou --allow-worker (30/11/2026). Codes : 0 conforme, 1 sabotage non vu, 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
F=packages/twenty-server/src/engine/core-modules/logic-function/logic-function-drivers/drivers/local/utils/build-local-child-process-node-flags.util.ts
SPEC='local/utils/__tests__/(sans-modules-natifs.veridian|build-local-child-process-node-flags.util)'
jouer() { (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern "$SPEC" >/tmp/mutation-natifs.log 2>&1); }
jouer || { echo "NON ABOUTI : le test est rouge sans sabotage"; tail -30 /tmp/mutation-natifs.log; exit 2; }
cp "$F" /tmp/natifs.orig; vus=0; total=0
for drapeau in --allow-addons --allow-child-process --allow-worker; do
  total=$((total+1))
  sed -i "s|  '--permission',|  '--permission',\n  '$drapeau',|" "$F"
  if jouer; then echo "SABOTAGE NON VU : $drapeau"; else echo "vu échouer : $drapeau"; vus=$((vus+1)); fi
  cp /tmp/natifs.orig "$F"
done
echo "$vus/$total sabotages vus"
[ "$vus" = "$total" ] && exit 0 || exit 1
