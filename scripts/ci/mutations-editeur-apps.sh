#!/usr/bin/env bash
# mutations-editeur-apps.sh : le test du jeton d'éditeur (30/11/2026) doit échouer sur chaque sabotage.
# Codes : 0 conforme, 1 sabotage non vu, 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
S=packages/twenty-server/src/engine/core-modules
U=$S/veridian-coupures/is-app-editor-request-allowed-by-veridian.util.ts
D=$S/application/application-development/application-development.resolver.ts
R=$S/application/application-registration/application-registration.resolver.ts
jouer() { (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-coupures/__tests__/editeur-apps' >/tmp/mutation-editeur.log 2>&1); }
jouer || { echo "NON ABOUTI : le test est rouge sans sabotage"; tail -40 /tmp/mutation-editeur.log; exit 2; }
vus=0; total=0
saboter() { # fichier, motif python, remplacement, nom
  total=$((total+1)); cp "$1" /tmp/editeur.orig
  python3 -c "import sys;p,a,b=sys.argv[1:4];s=open(p).read();assert a in s,a;open(p,'w').write(s.replace(a,b,1))" "$1" "$2" "$3" || { echo "NON ABOUTI : motif absent ($4)"; exit 2; }
  if jouer; then echo "SABOTAGE NON VU : $4"; else echo "vu échouer : $4"; vus=$((vus+1)); fi
  cp /tmp/editeur.orig "$1"
}
saboter "$U" "!== 'apiKey'" "=== 'oauthClient'" "toute clé, session ou OAuth acceptée"
saboter "$U" "isDefined(apiKeyId) &&" "isDefined(apiKeyId) || " "toute clé d'API acceptée"
saboter "$U" "(raw ?? '')" "(raw ?? '$(printf '%s' 11111111-1111-4111-8111-111111111111)')" "variable absente : ouvert"
saboter "$D" "    ApplicationTargetGuard,
    VeridianAppEditorGuard,
  )
  async syncApplication(" "    ApplicationTargetGuard,
  )
  async syncApplication(" "garde retirée de syncApplication"
saboter "$R" "    VeridianAppEditorGuard,
  )
  @Mutation(() => ApplicationRegistrationEntity)
  async completeAppTarballUpload(" "  )
  @Mutation(() => ApplicationRegistrationEntity)
  async completeAppTarballUpload(" "garde retirée du dépôt de tarball"
echo "$vus/$total sabotages vus"
[ "$vus" = "$total" ] && exit 0 || exit 1
