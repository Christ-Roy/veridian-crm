#!/usr/bin/env bash
# mutations-jeton-app.sh : éprouve la porte « jeton d'app du Hub » sur REST et GraphQL (13/12/2026).
# Retire ou fausse chaque garde (audiences, audience non contrôlée, espace non membre, espace ignoré, lien d'espace
# du tenant, jeton d'action sur REST, jeton non Hub touché, jeton de service) et exige qu'au moins une spec hub-rest-auth.veridian.spec.ts
# ou hub-mcp-auth.veridian.spec.ts échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

D=packages/twenty-server/src/engine/core-modules/veridian-hub-mcp
S=$D/services/veridian-hub-mcp-auth.service.ts
M=$D/middlewares/veridian-hub-rest-auth.middleware.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern '(hub-rest-auth|hub-mcp-auth)' >"$TMPD/log" 2>&1)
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

saboter "1. audience non contrôlée à la vérification" "$S" "      audience: this.acceptedAudiences," "      audience: undefined as unknown as string,"
saboter "2. audience MCP seule (crm et twenty refusés)" "$S" "    return [this.audience, ...this.appAudiences];" "    return [this.audience];"
saboter "3. notifuse ajouté aux audiences par défaut" "$S" "?? 'crm,twenty')" "?? 'crm,twenty,notifuse')"
saboter "4. espace dont la personne n'est pas membre accepté" "$S" "    if (!workspace || !activeWorkspaceIds.includes(workspace.id)) {" "    if (!workspace) {"
saboter "5. hôte d'espace ignoré (premier espace pris)" "$S" "    if (!targetsSpace) {" "    if (true) {"
saboter "6. jeton d'action accepté sur REST" "$S" "    if ('act' in claims) {" "    if (false) {"
saboter "7. lien d'espace du tenant non contrôlé" "$S" "      if (tenant.workspaceId !== workspace.id) {" "      if (false) {"
saboter "8. jeton non Hub détourné (clé API, jeton Twenty)" "$M" "    if (result.kind === 'not_hub') {" "    if (false) {"
saboter "9. jeton de service accepté sur REST" "$S" "      return this.refuseServiceToken('REST');" "      void 0;"
saboter "10. jeton de service accepté sur MCP" "$S" "      return this.refuseServiceToken('MCP');" "      void 0;"
T=$D/utils/read-mcp-calls.util.ts
saboter "11. aperçu sans organisation : espace par défaut" "$S" "!claims.tenant_id && callsTenantBoundTool(body)" "false as boolean"
saboter "12. aperçu sans organisation par execute_tool" "$T" "params?.name === EXECUTE_TOOL_TOOL_NAME" "(false as boolean)"
saboter "14. écriture sans organisation acceptée" "$S" "organisations.length > 1 && callsWriteTool(body)" "false as boolean"
saboter "15. outil inconnu pris pour une lecture" "$T" "(name) => !isRead(name)" "(name) => name.startsWith('create')"
saboter "16. lecture sans dire l'organisation" "$S" "...(organisation && { organisation })," ""
saboter "17. écriture passée par le cache d'une lecture" "$S" "claims.jti && !result.organisation" "claims.jti"
saboter "13. aperçu sans organisation dans un lot" "$T" "(Array.isArray(body) ? body : [body])" "[body]"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque garde de la porte jeton d'app est vue échouer"; exit 0; }
exit 1
