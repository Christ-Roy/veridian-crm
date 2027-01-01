#!/usr/bin/env bash
# mutations-emprunt-borne.sh : éprouve la borne d'une session d'emprunt du Hub à expire_le (VER-263, CONTRAT-HUB §6bis.8.3).
# Retire ou fausse chaque garde (plafond, refus à l'échéance, propagation à la rotation, contrôles du renouvellement,
# de la session et du jeton porteur) et exige que la spec veridian-emprunt/__tests__ échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

SERV=packages/twenty-server/src/engine/core-modules/veridian-emprunt/services/veridian-emprunt.service.ts
RENEW=packages/twenty-server/src/engine/core-modules/auth/token/services/renew-token.service.ts
ACC=packages/twenty-server/src/engine/core-modules/auth/token/services/access-token.service.ts
USESS=packages/twenty-server/src/engine/core-modules/user-session/services/user-session.service.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-emprunt/__tests__' >"$TMPD/log" 2>&1)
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

IMP=packages/twenty-server/src/engine/core-modules/impersonation/services/impersonation-authorization.service.ts
saboter "emprunt d'un collègue rouvert dans l'espace" "$IMP" "WORKSPACE_IMPERSONATION_CLOSED: boolean = true" "WORKSPACE_IMPERSONATION_CLOSED: boolean = false"
saboter "1. plafond retiré : la session dure sa durée normale" "$SERV" \
  "return expireLe.getTime() < expiresAt.getTime() ? expireLe : expiresAt;" "return expiresAt;"
saboter "2. marque jamais refusée à l'échéance" "$SERV" \
  "if (!this.estExpiree(marque, now)) {" "if (true) {"
saboter "3. rafraîchissement accepté après expire_le (contrôle retiré du service)" "$SERV" \
  "this.verifierMarque(marque, 'renouvellement');" "void marque;"
saboter "4. jeton d'accès porteur accepté après expire_le" "$SERV" \
  "this.verifierMarque(marque, 'jeton_acces');" "void marque;"
saboter "5. rotation sans transmission de la marque" "$SERV" \
  "      await this.attacherTokenPair(tokenPair, marque);" "      void tokenPair;"
saboter "6. renouvellement non contrôlé à l'appel (RenewTokenService)" "$RENEW" \
  "await this.veridianEmpruntService.verifierRenouvellement(id);" "void id;"
saboter "7. nouvelle paire de rotation non marquée (RenewTokenService)" "$RENEW" \
  "await this.veridianEmpruntService.propagerRotation(id, tokenPair);" "void tokenPair;"
saboter "8. jeton d'accès non contrôlé à validateToken" "$ACC" \
  "await this.veridianEmpruntService.verifierJetonAcces(token);" "void token;"
saboter "9. session créée sans le plafond (createSession)" "$USESS" \
  "          input.emprunt," "          undefined,"
# VER-283 : refus de session cookie à l'échéance, journalisé une fois par session et par minute.
saboter "10. marque jamais lue au refus (journaliserRefusSession)" "$SERV" \
  "    const marque = await this.lire(this.cleSession(sessionId));" "    const marque = undefined as VeridianEmpruntMarque | undefined;"
saboter "14. marque non posée à la création de session (createSession)" "$USESS" \
  "      await this.veridianEmpruntService.marquerSession(" "      if (false) await this.veridianEmpruntService.marquerSession("
saboter "11. plusieurs lignes par minute (dédoublonnage retiré)" "$SERV" \
  "    if (isDefined(await this.cacheStorage.get(cle))) {" "    if (false) {"
saboter "12. refus de session du cache non journalisé (resolveSession)" "$USESS" \
  "        await this.cacheStorageService.del(tokenHash);
        await this.veridianEmpruntService.journaliserRefusSession(" \
  "        await this.cacheStorageService.del(tokenHash);
        if (false) await this.veridianEmpruntService.journaliserRefusSession("
saboter "13. refus de session de la base non journalisé (resolveSession)" "$USESS" \
  "      if (isDefined(session) && !isDefined(session.revokedAt)) {" "      if (false) {"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque borne d'emprunt est vue échouer"; exit 0; }
exit 1
