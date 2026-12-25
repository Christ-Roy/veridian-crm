#!/usr/bin/env bash
# mutations-locale-hub.sh : la langue du Hub (contrat du Hub, 25/12/2026) se pose sur le compte, les appartenances et les
# membres, « fr » par défaut à la naissance, jamais sous emprunt. Chaque sabotage doit rendre locale-hub.veridian.spec.ts
# rouge. Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

SSO=packages/twenty-server/src/engine/core-modules/veridian-hub-sso
SERVICE=$SSO/services/veridian-hub-sso.service.ts
UTIL=$SSO/utils/locale-du-hub.util.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-hub-sso/__tests__/locale-hub' >"$TMPD/log" 2>&1)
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

saboter "1. un compte neuf naît en anglais" "$SERVICE" "locale: locale ?? LOCALE_PAR_DEFAUT_HUB," "locale: locale ?? 'en',"
saboter "2. la langue reçue n'est jamais posée" "$SERVICE" "    if (!locale) {
      return;
    }

    const user = await this.userRepository.findOne({ where: { id: userId } });" "    if (locale || !locale) {
      return;
    }

    const user = await this.userRepository.findOne({ where: { id: userId } });"
saboter "3. les appartenances gardent l'ancienne langue" "$SERVICE" "(membership) => membership.locale !== locale," "(membership) => false && membership.locale !== locale,"
saboter "4. les fiches de membre gardent l'ancienne langue" "$SERVICE" "    await this.writeMemberRecords(userId, { locale });" ""
saboter "5. l'emprunt change la langue du client" "$SERVICE" "    if (!emprunt) {
      await this.appliquerLocale(user.id, locale);" "    if (emprunt || !emprunt) {
      await this.appliquerLocale(user.id, locale);"
saboter "6. la poussée du compte ignore la langue" "$SERVICE" "    await this.appliquerLocale(user.id, locale);

    if (name === undefined) {" "    if (name === undefined) {"
saboter "8. le cache des membres garde l'ancienne langue" "$SERVICE" "invalidateAndRecompute(workspaceId, [
        'flatWorkspaceMemberMaps'," "invalidateAndRecompute(workspaceId, ["
saboter "7. la forme régionale n'est plus ramenée à sa langue" "$UTIL" ".split(/[-_]/)[0];" ";"

[ "$rate" -eq 0 ] && { echo "CONFORME : la langue du Hub se pose partout, fr par défaut, jamais sous emprunt"; exit 0; }
exit 1
