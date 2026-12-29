#!/usr/bin/env bash
# preuve-tri-mails.sh <espace jetable de staging> : les mails de contact@ entrent, noreply@ et les envois en masse restent dehors ; puis
# la récupération des mails écartés par l'ancien tri ajoute sans rien retirer, sans double, repère de lecture intact (28/12/2026).
# Vrais services, vraie base et vrai Redis de staging, dans un processus à part ; seules les réponses de Google sont simulées.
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
  const M = 'modules/messaging/message-import-manager/services/';
  const lecture = charger(M + 'messaging-message-list-fetch.service', 'MessagingMessageListFetchService');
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
  const gmailId = () => randomBytes(8).toString('hex');
  const mail = (de, messageHeaders = []) => ({
    externalId: gmailId(), messageThreadExternalId: gmailId(), headerMessageId: `<${randomUUID()}@epreuve.example>`,
    subject: `Tri ${marque}`, text: 'épreuve', receivedAt: new Date(), direction: 'INCOMING', isDraft: false, attachments: [], messageHeaders,
    participants: [{ role: 'FROM', handle: de, displayName: '' }, { role: 'TO', handle: adresse, displayName: '' }],
  });
  const poses = new Set();

  try {
    google.googleApiScopesService = { getScopesFromGoogleAccessTokenAndCheckIfExpectedScopesArePresent: async () => ({ scopes: ['epreuve'], isValid: true }) };
    google.googleApisServiceAvailabilityService = { checkServicesAvailability: async () => ({ isMessagingAvailable: true, isCalendarAvailable: true }) };
    google.emailAliasManagerService = { refreshHandleAliases: async () => [] };
    google.syncMessageFoldersService = { syncMessageFolders: async () => [] };
    await google.refreshGoogleRefreshToken({ handle: adresse, userId: e.u, workspaceMemberId: membre.id, workspaceId: e.id, accessToken: 'epreuve', refreshToken: 'epreuve' });
    const compte = await comptes.findOne({ where: { workspaceId: e.id, handle: adresse, provider: 'google' } });
    if (!compte) throw new Error('la boîte ne se pose pas');
    poses.add(compte.id);
    const leCanal = () => canaux.findOne({ where: { connectedAccountId: compte.id, workspaceId: e.id }, relations: { connectedAccount: true, messageFolders: true } });

    const client = mail(`contact@boulangerie-${marque}.example`);
    const info = mail(`info@atelier-${marque}.example`);
    const machine = mail(`noreply@boutique-${marque}.example`);
    const masse = mail(`contact@boutique-${marque}.example`, [{ name: 'List-Unsubscribe', value: '<https://boutique.example/stop>' }]);
    const personne = mail(`marie@client-${marque}.example`);
    const chezGoogle = [client, info, machine, masse, personne];
    const demandes = [];
    const importer = lecture.messagingMessagesImportService;
    lecture.syncMessageFoldersService = { syncMessageFolders: async () => [] };
    lecture.messagingGetMessageListService = { getMessageLists: async () => [{ messageExternalIds: chezGoogle.map((m) => m.externalId), messageExternalIdsToDelete: [], previousSyncCursor: '', nextSyncCursor: '41', folderId: undefined }] };
    importer.messagingGetMessagesService = { getMessages: async (ids) => { demandes.push(ids.length); return chezGoogle.filter((m) => ids.includes(m.externalId)); } };
    importer.emailAliasManagerService = { refreshHandleAliases: async () => [] };
    const canal = await leCanal();
    await canaux.update({ id: canal.id, workspaceId: e.id }, { syncStage: 'MESSAGE_LIST_FETCH_SCHEDULED' });
    await lecture.processMessageListFetch(await leCanal(), e.id);
    const auCrm = async () => (await sql(`select "messageExternalId" x from "${e.s}"."messageChannelMessageAssociation" where "messageChannelId"=$1`, [canal.id])).map((l) => l.x).sort();
    const noms = new Map([[client, 'contact@'], [info, 'info@'], [machine, 'noreply@'], [masse, 'contact@ en masse'], [personne, 'personne']].map(([m, n]) => [m.externalId, n]));
    const lus = await auCrm();
    dire(JSON.stringify(lus.map((x) => noms.get(x)).sort()) === JSON.stringify(['contact@', 'info@', 'personne']), `tri : entrent ${lus.map((x) => noms.get(x)).sort().join(', ')}`);

    // L'ancien tri avait écarté contact@ et info@ : on les retire de la base, comme s'ils n'étaient jamais entrés.
    const perdus = [client.externalId, info.externalId];
    await sql(`delete from "${e.s}"."message" where id in (select "messageId" from "${e.s}"."messageChannelMessageAssociation" where "messageChannelId"=$1 and "messageExternalId" = any($2))`, [canal.id, perdus]);
    await sql(`delete from "${e.s}"."messageChannelMessageAssociation" where "messageChannelId"=$1 and "messageExternalId" = any($2)`, [canal.id, perdus]);
    dire((await auCrm()).length === 1, 'départ : deux mails manquent');
    // Un mail effacé chez Google depuis : une relecture native l'enlèverait du CRM.
    chezGoogle.splice(chezGoogle.indexOf(personne), 1);
    const repere = (await leCanal()).syncCursor;
    demandes.length = 0;
    const statut = importer.messageChannelSyncStatusService;
    for (let tour = 0; tour < 2; tour++) {
      await statut.cacheStorage.setAdd(`messages-to-import:${e.id}:${canal.id}`, perdus);
      await statut.markAsMessagesImportPending([canal.id], e.id);
      await canaux.update({ id: canal.id, workspaceId: e.id }, { syncStage: 'MESSAGES_IMPORT_SCHEDULED' });
      const frais = await leCanal();
      await importer.processMessageBatchImport(frais, frais.connectedAccount, e.id);
    }
    const apres = await auCrm();
    dire(perdus.every((x) => apres.includes(x)), 'récupération : contact@ et info@ sont au CRM');
    dire(apres.includes(personne.externalId), 'le mail effacé chez Google reste au CRM');
    const [{ n }] = await sql(`select count(*)::int n from "${e.s}"."message" where "headerMessageId" = any($1)`, [[client, info, personne].map((m) => m.headerMessageId)]);
    dire(apres.length === 3 && n === 3, `aucun double après deux dépôts (${apres.length} liens, ${n} fiches)`);
    dire(demandes.every((d) => d === 2), `seuls les mails déposés sont demandés à Google (${demandes})`);
    const fin = await leCanal();
    dire(fin.syncCursor === repere && fin.syncStage === 'MESSAGE_LIST_FETCH_PENDING' && fin.syncStatus === 'ACTIVE', `repère de lecture intact, boîte de nouveau en veille (${fin.syncStage}, ${fin.syncStatus})`);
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
