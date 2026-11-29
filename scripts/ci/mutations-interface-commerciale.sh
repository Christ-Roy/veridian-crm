#!/usr/bin/env bash
# mutations-interface-commerciale.sh (29/11/2026) : éprouve interface-sans-commerce.sh. Chaque sabotage (une phrase
# commerciale qui revient, un verrou qui rend un élément, l'onglet Organisation rétabli, la carte SSO retirée) doit
# être détecté. Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 2

F=packages/twenty-front/src
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-commerce.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-commerce-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; }
trap restaurer EXIT

jouer() {
  bash scripts/ci/interface-sans-commerce.sh >"$LOG" 2>&1
}
jouer || { tail -20 "$LOG"; echo "NON ABOUTI : contrôle rouge sans sabotage"; exit 2; }
echo "base verte"

total=0
detectes=0
rate=0
saboter() {
  local nom="$1" fichier="$2" avant="$3" apres="$4"
  total=$((total + 1))
  cp "$fichier" "$SAUVE"
  FICHIER_EN_COURS="$fichier"
  node -e '
    const fs = require("fs");
    const [p, a, b] = process.argv.slice(1);
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes(a)) process.exit(1);
    fs.writeFileSync(p, s.replace(a, () => b));
  ' "$fichier" "$avant" "$apres" || { cp "$SAUVE" "$fichier"; echo "NON ABOUTI : motif absent ($nom)"; exit 2; }
  if jouer; then
    echo "NON DÉTECTÉ : $nom"; rate=1
  else
    echo "détecté : $nom"; detectes=$((detectes + 1))
  fi
  cp "$SAUVE" "$fichier"
  FICHIER_EN_COURS=""
}

saboter "phrase « Upgrade to Organization » dans la section Sécurité" \
  "$F/modules/settings/security/components/SettingsSecuritySettings.tsx" \
  "Customize your workspace security" "Upgrade to Organization to customize your workspace security"
saboter "phrase « Organization feature » dans la carte SSO" \
  "$F/modules/settings/security/components/SettingsSsoVeridianHubCard.tsx" \
  "Veridian Hub sign-in" "Organization feature"
saboter "cadenas Organization rendu à nouveau" \
  "$F/modules/settings/enterprise/components/OrganizationAdornment.tsx" \
  "  return <></>;" "  return <span>Organization</span>;"
saboter "carte de verrou qui rend un bouton d'achat" \
  "$F/modules/settings/components/SettingsEnterpriseFeatureGateCard.tsx" \
  "  return <></>;" "  return <button>Activate</button>;"
saboter "onglet Organisation (clé) rétabli dans l'administration" \
  "$F/modules/settings/admin-panel/hooks/useSettingsAdminTabs.ts" \
  "export const useSettingsAdminTabs = () => {" "export const useSettingsAdminTabs = () => {
  void SETTINGS_ADMIN_TABS.ORGANIZATION;"
saboter "carte SSO Veridian retirée (contrôle positif)" \
  "$F/modules/settings/security/components/SettingsSecuritySettings.tsx" \
  "<SettingsSsoVeridianHubCard />" "null"
saboter "texte commercial réintroduit dans la console Logs" \
  "$F/modules/log-console/components/LogConsole.tsx" \
  "    if (isSourceLocked(activeSource)) {" "    if (isSourceLocked(activeSource)) {
      void 'Upgrade to access audit logs';"

echo "$detectes sabotages détectés sur $total"
[ "$rate" -eq 0 ] && { echo "CONFORME"; exit 0; }
exit 1
