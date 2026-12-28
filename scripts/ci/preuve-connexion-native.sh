#!/usr/bin/env bash
# preuve-connexion-native.sh <espace jetable de staging> : une boîte posée par le Hub, reconnectée par Google natif, est lue,
# sans second compte ni mail en double (VER-296). Vrais services et vraie base de staging, dans un processus à part du pod
# serveur ; seules les réponses de Google et du Hub sont simulées. L'écran d'accord et une vraie boîte restent à voir en prod.
# Vue échouer sur staging-4a1c6f6, avant le correctif : 6 échecs, code 1 (28/12/2026).
# Codes : 0 vrai, 1 faux, 2 non abouti.
set -uo pipefail
ESPACE="${1:?espace jetable}"
[[ "$ESPACE" =~ ^[a-z0-9-]*jetable[a-z0-9-]*$ ]] || { echo "NON ABOUTI : l'espace doit être jetable"; exit 2; }
NS=crm-staging
K="${KUBECTL:-$HOME/.local/opt/k8s/kubectl}"
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/veridian.yaml}"
SORTIE=$({ echo "const ESPACE = '$ESPACE';"; cat <<'JS'
process.env.MESSAGING_PROVIDER_GMAIL_ENABLED = 'true';
process.env.CALENDAR_PROVIDER_GOOGLE_ENABLED = 'true';
const D = '/app/packages/twenty-server/dist/';
const { randomUUID, randomBytes } = require('node:crypto');
const abandon = (m) => { console.log(`NON ABOUTI : ${m}`); process.exit(2); };
let faux = 0;
const dire = (ok, quoi) => { if (!ok) faux++; console.log(`${ok ? 'OK   ' : 'ECHEC'} ${quoi}`); };

(async () => {
  const { NestFactory } = require('/app/node_modules/@nestjs/core');
  const { AppModule } = require(D + 'app.module');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const charger = (chemin, nom) => app.get(require(D + chemin)[nom], { strict: false });
  const google = charger('engine/core-modules/auth/services/google-apis.service', 'GoogleAPIsService');
  const boites = charger('engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service', 'VeridianHubBoitesService');
  const M = 'modules/messaging/message-import-manager/services/';
  const lecture = charger(M + 'messaging-message-list-fetch.service', 'MessagingMessageListFetchService');
  const garder = charger(M + 'messaging-save-messages-and-enqueue-contact-creation.service', 'MessagingSaveMessagesAndEnqueueContactCreationService');
  const sortie = charger('modules/messaging/message-outbound-manager/services/messaging-message-outbound.service', 'MessagingMessageOutboundService');
  const { workspaceAuthContextStorage } = require(D + 'engine/core-modules/auth/storage/workspace-auth-context.storage');
  const { messageIdEnvoi } = require(D + 'engine/core-modules/veridian-gmail-envoi/utils/rattacher-envois.util');
  const comptes = google.connectedAccountRepository;
  const canaux = google.messageChannelRepository;
  const sql = (q, p) => comptes.manager.query(q, p);

  const [e] = await sql(`select w.id, w."databaseSchema" s, uw.id uw, uw."userId" u from core.workspace w
    join core."userWorkspace" uw on uw."workspaceId"=w.id and uw."deletedAt" is null where w.subdomain=$1 limit 1`, [ESPACE]);
  if (!e) abandon('espace introuvable');
  const [membre] = await sql(`select id from "${e.s}"."workspaceMember" where "userId"=$1`, [e.u]);
  if (!membre) abandon('membre introuvable');

  const marque = randomBytes(4).toString('hex');
  const adresse = `boite-${marque}@boite-epreuve.example`;
  const client = `client-${marque}@client-epreuve.example`;
  const gmailId = () => randomBytes(8).toString('hex');
  const mail = (plus) => ({
    externalId: gmailId(), messageThreadExternalId: gmailId(), headerMessageId: `<${randomUUID()}@client-epreuve.example>`,
    subject: `Épreuve ${marque}`, text: 'épreuve', receivedAt: new Date(), direction: 'INCOMING', isDraft: false, attachments: [],
    participants: [{ role: 'FROM', handle: client, displayName: '' }, { role: 'TO', handle: adresse, displayName: '' }], ...plus,
  });
  const poses = new Set();

  try {
    boites.hub.config = () => ({ id: 'epreuve' });
    boites.hub.comptes = async () => ({ comptes: [{ email: adresse, account_id: `epreuve-${marque}`, needs_reauth: false }], limite: 5 });
    boites.hubUserIdDe = async () => randomUUID();
    const synchroniserHub = () => boites.synchroniser({ userId: e.u, userWorkspaceId: e.uw, workspaceId: e.id });
    const lesComptes = async () => {
      const l = await comptes.find({ where: { workspaceId: e.id, handle: adresse, provider: 'google' } });
      l.forEach((c) => poses.add(c.id));
      return l;
    };
    const leCanal = (id) => canaux.findOne({ where: { connectedAccountId: id, workspaceId: e.id }, relations: { connectedAccount: true, messageFolders: true } });

    await synchroniserHub();
    const [hub] = await lesComptes();
    if (!hub) throw new Error('la boîte du Hub ne se pose pas');
    const avant = await leCanal(hub.id);
    if (avant.isSyncEnabled) throw new Error('départ faux : le canal du Hub est déjà lu');

    // Aucun mail ne part : les deux transports, Hub et Gmail, sont remplacés avant le premier envoi.
    const partis = [];
    boites.hub.envoyer = async ({ accountId, mime }) => { partis.push({ par: 'hub', accountId, mime: String(mime) }); return { message_id: gmailId(), idempotent_replay: false }; };
    sortie.gmailMessageOutboundService = { sendMessage: async () => { partis.push({ par: 'gmail' }); return {}; } };
    const envoyer = (compte) => workspaceAuthContextStorage.run({ type: 'user', userSessionVariant: 'standard', userWorkspaceId: e.uw },
      () => sortie.sendMessage({ to: client, subject: `Épreuve ${marque}`, body: 'épreuve', html: '<p>épreuve</p>', attachments: [] }, compte));
    await envoyer(hub);
    dire(partis.length === 1 && partis[0].par === 'hub' && partis[0].accountId === `epreuve-${marque}` && partis[0].mime.includes(adresse),
      `boîte du Hub, avant la reprise : l'envoi part par le Hub (${partis.map((p) => p.par)})`);

    const imap = await comptes.save(comptes.create({ workspaceId: e.id, userWorkspaceId: e.uw, handle: adresse, provider: 'imap_smtp_caldav', scope: 'USER' }));
    poses.add(imap.id);
    const { id: _i, connectedAccount: _c, messageFolders: _f, ...modele } = avant;
    const canalImap = await canaux.save(canaux.create({ ...modele, connectedAccountId: imap.id }));
    const envoye = mail({ direction: 'OUTGOING', headerMessageId: messageIdEnvoi(randomUUID()),
      participants: [{ role: 'FROM', handle: adresse, displayName: '' }, { role: 'TO', handle: client, displayName: '' }] });
    const dejaImap = mail({ subject: `Déjà lu par IMAP ${marque}` });
    const deposer = (m, canal, c) => garder.saveMessagesAndEnqueueContactCreation({ messagesToSave: [m], messageChannel: canal, connectedAccount: c, workspaceId: e.id });
    await deposer(envoye, avant, hub);
    await deposer(dejaImap, canalImap, imap);

    google.googleApiScopesService = { getScopesFromGoogleAccessTokenAndCheckIfExpectedScopesArePresent: async () => ({ scopes: ['epreuve'], isValid: true }) };
    google.googleApisServiceAvailabilityService = { checkServicesAvailability: async () => ({ isMessagingAvailable: true, isCalendarAvailable: true }) };
    google.emailAliasManagerService = { refreshHandleAliases: async () => [] };
    google.syncMessageFoldersService = { syncMessageFolders: async () => [] };
    await google.refreshGoogleRefreshToken({ handle: adresse, userId: e.u, workspaceMemberId: membre.id, workspaceId: e.id, accessToken: 'epreuve', refreshToken: 'epreuve' });

    const apres = await lesComptes();
    dire(apres.length === 1 && apres[0].id === hub.id, `un seul compte Google à cette adresse (${apres.length})`);
    dire(!apres[0].externalAccountId, "le compte n'est plus une boîte du Hub");
    partis.length = 0;
    await envoyer(apres[0]);
    dire(partis.length === 1 && partis[0].par === 'gmail', `boîte reprise : l'envoi part par Gmail (${partis.map((p) => p.par)})`);
    const canal = await leCanal(hub.id);
    dire(canal.isSyncEnabled === true, `lecture allumée (isSyncEnabled=${canal.isSyncEnabled})`);
    dire(canal.visibility === 'METADATA', `contenu privé par défaut (${canal.visibility})`);
    const [{ n: agendas }] = await sql('select count(*)::int n from core."calendarChannel" where "connectedAccountId"=$1', [hub.id]);
    dire(agendas === 1, `un canal d'agenda (${agendas})`);

    // La lecture ne se joue que si le canal est allumé, comme le fait la tâche planifiée.
    if (canal.isSyncEnabled) {
      const neuf = mail({ subject: `Neuf ${marque}` });
      const relus = [envoye, { ...dejaImap, externalId: gmailId(), messageThreadExternalId: gmailId() }, neuf];
      lecture.syncMessageFoldersService = { syncMessageFolders: async () => [] };
      lecture.messagingGetMessageListService = { getMessageLists: async () => [{ messageExternalIds: relus.map((m) => m.externalId), messageExternalIdsToDelete: [], previousSyncCursor: '', nextSyncCursor: '1', folderId: undefined }] };
      lecture.messagingMessagesImportService.messagingGetMessagesService = { getMessages: async (ids) => relus.filter((m) => ids.includes(m.externalId)) };
      lecture.messagingMessagesImportService.emailAliasManagerService = { refreshHandleAliases: async () => [] };
      await canaux.update({ id: canal.id, workspaceId: e.id }, { syncStage: 'MESSAGE_LIST_FETCH_SCHEDULED' });
      await lecture.processMessageListFetch(await leCanal(hub.id), e.id);
      const lu = await leCanal(hub.id);
      dire(lu.syncedAt !== null && lu.syncStatus === 'ACTIVE', `lecture terminée (${lu.syncStatus}, ${lu.syncStage})`);
      const lignes = await sql(`select m."headerMessageId" h, count(distinct m.id)::int messages, count(a.id)::int liens from "${e.s}"."message" m
        join "${e.s}"."messageChannelMessageAssociation" a on a."messageId"=m.id where a."messageChannelId" = any($1) group by 1`, [[canal.id, canalImap.id]]);
      const de = (m) => lignes.find((l) => l.h === m.headerMessageId) ?? { messages: 0, liens: 0 };
      dire(lignes.length === 3 && lignes.every((l) => l.messages === 1), `3 mails, aucun en double (${lignes.length} mails, ${lignes.reduce((t, l) => t + l.messages, 0)} fiches)`);
      dire(de(neuf).messages === 1, 'le mail neuf est lu');
      dire(de(dejaImap).liens === 2, `le mail déjà lu par IMAP est fusionné (${de(dejaImap).liens} liens)`);
      dire(de(envoye).liens === 1, `le mail envoyé par le Hub est gardé (${de(envoye).liens} lien)`);
    } else dire(false, 'aucun mail lu : le canal est resté éteint');

    await synchroniserHub();
    const ensuite = await lesComptes();
    dire(ensuite.length === 1, `le Hub ne repose pas la boîte (${ensuite.length} compte)`);
    dire((await leCanal(hub.id)).isSyncEnabled === true, 'la synchronisation du Hub ne coupe pas la lecture');
  } finally {
    for (const id of poses) await comptes.delete({ id, workspaceId: e.id }).catch((x) => console.log(`nettoyage : ${x.message}`));
  }
  console.log(faux ? `VERDICT FAUX (${faux})` : 'VERDICT VRAI');
  process.exit(faux ? 1 : 0);
})().catch((x) => abandon(`${x.name} ${x.message}\n${(x.stack ?? '').split('\n').slice(1, 5).join('\n')}`));
JS
} | "$K" -n "$NS" exec -i deploy/crm -- timeout 240 node --max-old-space-size=1000 - 2>&1)
echo "$SORTIE" | grep -E "^(OK|ECHEC|VERDICT|NON ABOUTI|nettoyage| +at )" || echo "$SORTIE" | tail -15
case "$SORTIE" in *"VERDICT VRAI"*) exit 0 ;; *"VERDICT FAUX"*) exit 1 ;; *) exit 2 ;; esac
