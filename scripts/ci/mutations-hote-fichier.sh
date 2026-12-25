#!/usr/bin/env bash
# mutations-hote-fichier.sh : un fichier se lit et s'envoie sur l'hôte de la page de son espace (26/12/2026 : sous la CSP
# 'self' et sans CORS sur /file, un enregistrement d'appel servi à SERVER_URL restait muet). Chaque sabotage doit rendre
# hote-fichier.veridian.spec.ts rouge. Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

CORE=packages/twenty-server/src/engine/core-modules
URLS=$CORE/file/file-url/file-url.service.ts
ENVOI=$CORE/file/file-upload/services/file-upload-target.service.ts
HOTE=$CORE/veridian-file-host/services/veridian-file-host.service.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-file-host/__tests__/hote-fichier' >"$TMPD/log" 2>&1)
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

saboter "1. lecture servie à SERVER_URL" "$URLS" "    const origine =
      await this.veridianFileHostService.origineDeLEspace(workspaceId);

    return \`\${origine}/file/" "    const origine = this.twentyConfigService.get('SERVER_URL');

    return \`\${origine}/file/"
saboter "2. envoi adressé à SERVER_URL" "$ENVOI" "    const origine =
      await this.veridianFileHostService.origineDeLEspace(workspaceId);" "    const origine = this.twentyConfigService.get('SERVER_URL');"
saboter "3. espace toujours inconnu" "$HOTE" "if (!isDefined(workspace) || !isDefined(workspace.subdomain)) {" "if (true as boolean) {"
saboter "4. domaine personnalisé ignoré" "$HOTE" "buildWorkspaceURL({ workspace }).origin" "buildWorkspaceURL({ workspace: { ...workspace, isCustomDomainEnabled: false } }).origin"

[ "$rate" -eq 0 ] && { echo "CONFORME : un fichier se sert sur l'hôte de son espace"; exit 0; }
exit 1
