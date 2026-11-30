#!/usr/bin/env bash
# mutations-libelle-mcp.sh : éprouve le libellé « MCP et intégrations » (lot de la parente) : remet l'ancien libellé
# « Connect your AI » dans chaque fichier gardé et exige que la garde statique (patch-survival --statique) échoue.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

N=packages/twenty-front/src/modules/settings/hooks/useSettingsNavigationItems.tsx
P=packages/twenty-front/src/pages/settings/veridian-ia/SettingsVeridianIa.tsx
V=packages/twenty-front/src/modules/veridian-ia/components/VeridianIaSetup.tsx

jouer() {
  bash scripts/ci/patch-survival.sh --statique >"$TMPD/log" 2>&1
}

jouer || { tail -20 "$TMPD/log"; echo "NON ABOUTI : garde rouge sans sabotage"; exit 2; }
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
    echo "détecté : $nom"
  fi
  cp "$TMPD/sauve" "$fichier"
}

saboter "1. entrée des réglages remise en « Connect your AI »" "$N" "label: t\`MCP et intégrations\`," "label: t\`Connect your AI\`,"
saboter "2. titre de la page remis en « Connect your AI »" "$P" "title={t\`MCP et intégrations\`}" "title={t\`Connect your AI\`}"
saboter "3. titre du branchement remis en « Connect your AI to Veridian »" "$V" "title={t\`Brancher un client MCP à Veridian\`}" "title={t\`Connect your AI to Veridian\`}"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque libellé « MCP et intégrations » est gardé"; exit 0; }
exit 1
