#!/usr/bin/env bash
# mutations-gmail-hub.sh : éprouve l'envoi Gmail par le Hub (VER-296). Retire ou fausse chaque garde (aiguillage vers le Hub,
# brouillon refusé, propriétaire seule en session standard, emprunt, agent, fusible, portée mail:envoi, app_source, jeton
# neuf sur 401, boîte sans jeton, retrait de la boîte partie, lien Hub exigé, politique de route, CSP et statut de la page
# de retour, révocation au retrait d'une boîte) et exige qu'au moins une spec gmail-envoi.veridian.spec.ts échoue à chaque fois.
# Sortie : 0 tous détectés · 1 sabotage non détecté · 2 non abouti.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
TMPD=$(mktemp -d) || exit 2
trap 'rm -rf "$TMPD"' EXIT

S=packages/twenty-server/src/engine/core-modules/veridian-gmail-envoi
OUT=$S/services/veridian-hub-gmail-outbound.service.ts
CLI=$S/services/hub-gmail.client.ts
BOI=$S/services/veridian-hub-boites.service.ts
CTRL=$S/controllers/veridian-gmail-envoi.controller.ts
RET=$S/utils/page-retour.util.ts
UTIL=$S/utils/boite-hub.util.ts
DISP=packages/twenty-server/src/modules/messaging/message-outbound-manager/services/messaging-message-outbound.service.ts

jouer() {
  (cd packages/twenty-server && npx jest --config jest.config.mjs --testPathPattern 'veridian-(gmail-envoi|mail-tri)/__tests__/' >"$TMPD/log" 2>&1)
}

jouer || { tail -60 "$TMPD/log"; echo "NON ABOUTI : spec rouge sans sabotage"; exit 2; }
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

saboter "1. boîte du Hub envoyée par l'API Gmail" "$DISP" "    if (estBoiteHub(connectedAccount)) {
      return this.veridianHubGmailOutboundService" "    if (false) {
      return this.veridianHubGmailOutboundService"
saboter "2. brouillon accepté pour une boîte du Hub" "$DISP" "  ): Promise<void> {
    if (estBoiteHub(connectedAccount)) {" "  ): Promise<void> {
    if (false) {"
saboter "3. envoi hors session accepté" "$OUT" "  ctx?.type === 'user' &&" "  (ctx?.type ?? 'user') === 'user' &&"
saboter "4. emprunt d'identité accepté" "$OUT" "  ctx.userSessionVariant === 'standard' &&" "  ctx.userSessionVariant !== 'playground' &&"
saboter "5. boîte d'une autre personne acceptée" "$OUT" "  ctx.userWorkspaceId === userWorkspaceId &&" ""
saboter "6. agent IA accepté" "$OUT" "  !ctx.agentId &&" ""
saboter "7. garde de session ignorée" "$OUT" "    if (!envoiManuelParLaProprietaire(" "    if (false && !envoiManuelParLaProprietaire("
saboter "8. fusible d'envoi absent" "$OUT" "    if (recents.length >= FUSIBLE_ENVOIS)" "    if (false)"
saboter "9. portée autre que mail:envoi" "$CLI" "      scope: 'mail:envoi'," "      scope: 'mail:lecture',"
saboter "10. app_source faux" "$CLI" "      app_source: 'crm'," "      app_source: 'notifuse',"
saboter "11. 401 sans jeton neuf" "$CLI" "        this.jeton = null;
        continue;" "        return { statut: r.status, json: {} };"
saboter "12. jeton jamais gardé" "$CLI" "    if (!neuf && this.jeton && this.maintenant() < this.expire) return this.jeton;" ""
saboter "13. appel sans configuration" "$CLI" "    if (!c) throw new HubGmailErreur('envoi_non_configure', 503);" "    if (!c) return { base: 'https://hub.exemple', clientId: '', clientSecret: '' };"
saboter "14. boîte inscrite sans le scope envoi seul" "$BOI" "scopes: [SCOPE_GMAIL_SEND]" "scopes: [SCOPE_GMAIL_SEND, 'https://www.googleapis.com/auth/gmail.readonly']"
saboter "15. boîte partie du Hub gardée" "$BOI" "    for (const p of partis) await this.connectedAccountRepository.delete({ id: p.id, workspaceId });" ""
saboter "16. lien Hub non exigé" "$BOI" "    if (!id || !UUID.test(id)) throw new HubGmailErreur('compte_sans_hub', 409);" "    if (!id) return '';"
saboter "17. emprunt admis sur la route" "$CTRL" "standard: true, impersonated: false," "standard: true, impersonated: true,"
saboter "18. clé API admise sur la route" "$CTRL" "    apiKey: false," "    apiKey: true,"
saboter "19. statut recopié dans la page" "$RET" "  const s = STATUTS_RETOUR.includes(statut ?? '') ? (statut as string) : 'oauth_failed';
  const texte = MESSAGES[s] ?? 'La connexion Gmail a échoué, réessayez.';" "  const s = statut ?? '';
  const texte = MESSAGES[s] ?? s;"
saboter "20. CSP sans empreinte du script" "$RET" "script-src 'sha256-\${" "script-src 'unsafe-inline' 'x-\${"
saboter "21. préfixe vide reconnu" "$UTIL" "  compte.externalAccountId.length > PREFIXE_BOITE_HUB.length;" "  true;"

RESO=packages/twenty-server/src/engine/metadata-modules/connected-account/resolvers/connected-account.resolver.ts
saboter "22. retrait sans révocation au Hub" "$BOI" "      await this.hub.deconnecter(hubUserId, accountId);" ""
saboter "23. déconnexion refusée tenue pour faite" "$CLI" "    throw new HubGmailErreur('deconnexion_refusee', 503);" "    return;"
saboter "24. résolveur natif sans révocation" "$RESO" "    await this.veridianHubBoitesService.revoquer(compte);" ""
saboter "25. boîte retirée même si la révocation échoue" "$RESO" "    await this.veridianHubBoitesService.revoquer(compte);" "    await this.veridianHubBoitesService.revoquer(compte).catch(() => undefined);"

MODU=packages/twenty-server/src/engine/core-modules/veridian-gmail-envoi/veridian-gmail-envoi.module.ts
saboter "26. garde JWT sans TokenModule (serveur ne démarre pas)" "$MODU" "    TokenModule," ""

saboter "27. canal de la boîte qui synchronise (lirait la boîte)" "$BOI" "        isSyncEnabled: false,
        syncStage" "        isSyncEnabled: true,
        syncStage"
saboter "28. aucun canal : envoi absent de la chronologie" "$BOI" "      await this.assurerCanal({ workspaceId, connectedAccountId, handle: c.email });" ""
saboter "29. canal synchronisé laissé tel quel" "$BOI" "      const ecart = canal.handle !== handle || canal.isSyncEnabled;" "      const ecart = canal.handle !== handle;"

RAT=packages/twenty-server/src/engine/core-modules/veridian-gmail-envoi/utils/rattacher-envois.util.ts
IMP=packages/twenty-server/src/modules/messaging/message-import-manager/services/messaging-message.service.ts
saboter "30. clé d'envoi non posée en en-tête" "$OUT" "headers: { 'X-Veridian-Envoi': cle }" "headers: {}"
saboter "31. clé ignorée à l'import" "$RAT" "  return CLE.test(cle) ? cle : null;" "  return null;"
saboter "31 bis. message sans Message-ID qui arrête l'import" "$RAT" "if (!m.headerMessageId || m.headerMessageId.endsWith(" "if (m.headerMessageId!.endsWith("
saboter "32. fenêtre de 5 minutes ignorée" "$RAT" "Math.abs(new Date(c.receivedAt).getTime() - t) <= FENETRE_SECOURS_MS &&" "true &&"
saboter "33. expéditeur ignoré au secours" "$RAT" "adresses(c.messageParticipants, 'from').has(de) &&" "true &&"

saboter "34. secours sur les mails anciens" "$RAT" "maintenant - new Date(m.receivedAt).getTime() < RECENT_MS" "true"

GOO=packages/twenty-server/src/engine/core-modules/auth/services/google-apis.service.ts
NAT=$S/utils/connexion-native.util.ts
saboter "35. boîte du Hub reprise sans devenir native (28/12)" "$GOO" "          if (etaitBoiteHub) {" "          if (false) {"
saboter "36. l'envoi continue par le Hub" "$NAT" "{ externalAccountId: null }" "{}"
saboter "37. lecture laissée coupée" "$NAT" "      isSyncEnabled: true," ""
saboter "38. contenu partagé à tout l'espace sans choix" "$NAT" "messageVisibility || MessageChannelVisibility.METADATA" "messageVisibility || MessageChannelVisibility.SHARE_EVERYTHING"
saboter "39. dossiers Gmail non relevés" "$GOO" "(existingMessageChannels.length === 0 || etaitBoiteHub)" "existingMessageChannels.length === 0"
saboter "40. ancien compte archivé préféré, deux expéditeurs" "$NAT" "comptes.find(estBoiteHub) ?? " ""
saboter "41. boîte du Hub reposée à côté du compte natif" "$BOI" "      if (!existant && natives.has(c.email.toLowerCase())) continue;" ""

LOT=$S/utils/lot-gmail.util.ts
MIS=packages/twenty-server/src/modules/messaging/message-import-manager/services/messaging-messages-import.service.ts
saboter "42. deux lots Gmail dans la même minute dépassent la limite de Google (28/12)" "$LOT" "LOT_GMAIL = 45" "LOT_GMAIL = 60"
saboter "43. lot Gmail non branché : 400 demandés, tout refusé" "$MIS" "      tailleDuLot(
        connectedAccount.provider,
        this.twentyConfigService.get('MESSAGING_MESSAGES_GET_BATCH_SIZE'),
      );" "      this.twentyConfigService.get('MESSAGING_MESSAGES_GET_BATCH_SIZE');"
saboter "44. IMAP ralenti par la limite de Google" "$LOT" "provider === ConnectedAccountProvider.GOOGLE" "true"

VID=packages/twenty-server/src/engine/core-modules/cache-storage/commands/flush-cache.command.ts
saboter "45. un déploiement vide la liste des mails à lire (28/12)" "$VID" "  CacheStorageNamespace.ModuleMessaging,
" ""
saboter "46. un déploiement vide la liste des rendez-vous à lire" "$VID" "  CacheStorageNamespace.ModuleCalendar,
" ""

TRI=packages/twenty-server/src/engine/core-modules/veridian-mail-tri/expediteur-automatique.util.ts
saboter "47. contact@ de nouveau écarté (28/12)" "$TRI" "^(feedback|" "^(contact|feedback|"
saboter "48. noreply@ importé" "$TRI" "/noreply|no-reply|" "/no-reply|"
saboter "49. import : règle native remise" "packages/twenty-server/src/modules/messaging/message-import-manager/utils/is-excluded-group-email-message.util.ts" "return estExpediteurAutomatique(senderHandle);" "return /^(contact|info)@/.test(senderHandle) || estExpediteurAutomatique(senderHandle);"
saboter "50. suppression : règle native remise" "packages/twenty-server/src/modules/messaging/message-import-manager/services/messaging-delete-group-email-messages.service.ts" "estExpediteurAutomatique(sender.handle)" "(estExpediteurAutomatique(sender.handle) || sender.handle.startsWith('contact@'))"

[ "$rate" -eq 0 ] && { echo "CONFORME : chaque garde de l'envoi Gmail par le Hub est vue échouer"; exit 0; }
exit 1
