#!/usr/bin/env bash
# mutations-connecter-claude.sh : éprouve « Connecter Claude » (VER-278, CONTRAT-HUB §5.24.2) : retire ou fausse chaque
# garde (marque, lien du Hub, clé d'API repliée, routage de l'erreur) et exige que la spec
# AiChatConnectClaudeMessage.veridian.spec.tsx échoue à chaque fois. Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

C=packages/twenty-front/src/modules/ai/components/AiChatConnectClaudeMessage.tsx
U=packages/twenty-front/src/modules/veridian-ia/utils/buildVeridianHubConnectUrl.ts
R=packages/twenty-front/src/modules/ai/components/AiChatErrorRenderer.tsx

jouer() {
  (cd packages/twenty-front && npx jest --config jest.config.mjs --testPathPattern 'AiChatConnectClaudeMessage.veridian' >"$TMPD/log" 2>&1)
}

jouer || { tail -30 "$TMPD/log"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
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
    echo "détecté : $nom ($(grep -cE '^\s+●' "$TMPD/log") signalements)"
  fi
  cp "$TMPD/sauve" "$fichier"
}

saboter "1. bouton sans marque data-veridian-ia" "$C" 'data-veridian-ia="connecter-claude"
            href' 'href'
saboter "2. lien « connecter » sans le paramètre du Hub" "$U" "query: 'connecter=claude'" "query: 'cle=1'"
saboter "3. lien de clé d'API pointant vers le parcours connecter" "$U" "buildHubIaUrl({ ...args, query: 'cle=1' })" "buildHubIaUrl({ ...args, query: 'connecter=claude' })"
saboter "4. bouton jamais affiché pour pas_de_branchement" "$C" "{hubUrl !== null && variant === 'pas_de_branchement' && (" "{hubUrl !== null && false && ("
saboter "5. erreur pas_de_branchement non routée vers le bouton" "$R" "if (isGraphqlErrorOfType(error, AiChatErrorCode.PAS_DE_BRANCHEMENT)) {" "if (false) {"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque garde de « Connecter Claude » est vue échouer"; exit 0; }
exit 1
