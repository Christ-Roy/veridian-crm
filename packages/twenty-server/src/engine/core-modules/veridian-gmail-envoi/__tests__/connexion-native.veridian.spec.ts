import { ConnectedAccountProvider } from 'twenty-shared/types';

import { GoogleAPIsService } from 'src/engine/core-modules/auth/services/google-apis.service';
import { HubGmailClient } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import { VeridianHubBoitesService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service';
import { compteAReconnecter } from 'src/engine/core-modules/veridian-gmail-envoi/utils/connexion-native.util';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';

// Robert, 28/12/2026 : la connexion Google native rallumée. Une boîte déjà posée par le Hub (envoi seul, canal jamais lu) était
// reprise telle quelle : la lecture restait coupée et l'envoi continuait par le Hub.
const UW = '11111111-1111-4111-8111-111111111111';
const HUB_USER = '22222222-2222-4222-8222-222222222222';
const ADRESSE = 'equipe@exemple.fr';

type Ligne = Record<string, unknown>;

// Une base en mémoire, juste assez pour suivre les écritures du service natif : `update` et `save` s'appliquent vraiment.
const depot = (lignes: Ligne[]) => {
  const convient = (l: Ligne, where: Ligne) =>
    Object.entries(where).every(([k, v]) => typeof v === 'object' || l[k] === v);

  return {
    lignes,
    find: jest.fn(async ({ where }: { where: Ligne }) => lignes.filter((l) => convient(l, where)).map((l) => ({ ...l }))),
    findOne: jest.fn(async ({ where }: { where: Ligne }) => lignes.find((l) => convient(l, where)) ?? null),
    update: jest.fn(async (where: Ligne, champs: Ligne) => {
      lignes.filter((l) => convient(l, where)).forEach((l) => Object.assign(l, champs));
    }),
  };
};

const connecter = async (compte: Ligne[], canaux: Ligne[], entree: Ligne = {}) => {
  const comptes = depot(compte);
  const messages = depot(canaux);
  const agendas = depot([]);
  const transaction = {
    getRepository: (e: unknown) => (e === ConnectedAccountEntity ? comptes : e === MessageChannelEntity ? messages : agendas),
  };
  const file = { add: jest.fn() };
  const creerCanal = {
    createMessageChannel: jest.fn(async ({ connectedAccountId }: Ligne) => {
      messages.lignes.push({ id: 'neuf', connectedAccountId, workspaceId: 'w', isSyncEnabled: true, syncStage: 'PENDING_CONFIGURATION' });
    }),
  };
  const creerCompte = {
    createConnectedAccount: jest.fn(async ({ connectedAccountId, scopes }: Ligne) => {
      if (!comptes.lignes.some((l) => l.id === connectedAccountId)) {
        comptes.lignes.push({ id: connectedAccountId, workspaceId: 'w', userWorkspaceId: UW, handle: ADRESSE, provider: 'google', externalAccountId: null, scopes });
      }
    }),
  };
  const dossiers = { syncMessageFolders: jest.fn() };
  const agenda = { createCalendarChannel: jest.fn() };
  const statut = { resetAndMarkAsMessagesListFetchPending: jest.fn() };

  const service = new GoogleAPIsService(
    { executeInWorkspaceContext: (f: () => unknown) => f() } as never,
    file as never,
    file as never,
    file as never,
    { get: (k: string) => k === 'MESSAGING_PROVIDER_GMAIL_ENABLED' || k === 'CALENDAR_PROVIDER_GOOGLE_ENABLED' } as never,
    { removeAccountToReconnect: jest.fn() } as never,
    creerCanal as never,
    statut as never,
    {} as never,
    agenda as never,
    creerCompte as never,
    { updateConnectedAccountOnReconnect: jest.fn() } as never,
    { getScopesFromGoogleAccessTokenAndCheckIfExpectedScopesArePresent: async () => ({ scopes: ['lecture'], isValid: true }) } as never,
    { checkServicesAvailability: async () => ({ isMessagingAvailable: true, isCalendarAvailable: true }) } as never,
    { importRecentMessages: jest.fn().mockResolvedValue(undefined) } as never,
    dossiers as never,
    { refreshHandleAliases: jest.fn() } as never,
    comptes as never,
    { findOne: async () => ({ id: UW }) } as never,
    { ...messages, manager: { transaction: (f: (t: unknown) => unknown) => f(transaction) } } as never,
    agendas as never,
  );

  const id = await service.refreshGoogleRefreshToken({
    handle: ADRESSE,
    userId: 'u',
    workspaceMemberId: 'm',
    workspaceId: 'w',
    accessToken: 'a' as never,
    refreshToken: 'r' as never,
    calendarVisibility: undefined,
    messageVisibility: undefined,
    ...entree,
  });

  return { id, comptes: comptes.lignes, canaux: messages.lignes, creerCanal, dossiers, agenda, file, statut };
};

const compte = (plus: Ligne = {}): Ligne => ({
  id: 'ca-hub',
  workspaceId: 'w',
  userWorkspaceId: UW,
  handle: ADRESSE,
  provider: ConnectedAccountProvider.GOOGLE,
  externalAccountId: 'veridian-hub:acc-1',
  archivedAt: null,
  ...plus,
});
const canalHub = (): Ligne => ({
  id: 'ch-hub',
  connectedAccountId: 'ca-hub',
  workspaceId: 'w',
  isSyncEnabled: false,
  isContactAutoCreationEnabled: false,
  visibility: 'SHARE_EVERYTHING',
  syncStage: 'PENDING_CONFIGURATION',
  syncStatus: 'NOT_SYNCED',
});

describe('connexion Google native sur une boîte posée par le Hub', () => {
  it('reprend la boîte du Hub, la rend native et lue, sans second compte ni second canal', async () => {
    const r = await connecter([compte()], [canalHub()]);

    expect(r.id).toBe('ca-hub');
    expect(r.comptes).toHaveLength(1);
    expect(r.comptes[0].externalAccountId).toBeNull();
    expect(r.canaux).toHaveLength(1);
    expect(r.canaux[0]).toMatchObject({ id: 'ch-hub', isSyncEnabled: true, isContactAutoCreationEnabled: true, syncStage: 'PENDING_CONFIGURATION' });
    expect(r.creerCanal.createMessageChannel).not.toHaveBeenCalled();
    expect(r.agenda.createCalendarChannel).toHaveBeenCalledTimes(1);
    expect(r.dossiers.syncMessageFolders).toHaveBeenCalledTimes(1);
  });

  it('ne partage pas le contenu de la boîte à tout l’espace sans que la personne le choisisse', async () => {
    expect((await connecter([compte()], [canalHub()])).canaux[0].visibility).toBe('METADATA');
    expect((await connecter([compte()], [canalHub()], { messageVisibility: 'SUBJECT' })).canaux[0].visibility).toBe('SUBJECT');
  });

  it('lance la lecture tout de suite quand la configuration est sautée', async () => {
    const r = await connecter([compte()], [canalHub()], { skipMessageChannelConfiguration: true });

    expect(r.canaux[0]).toMatchObject({ syncStage: 'MESSAGE_LIST_FETCH_PENDING', syncStatus: 'ONGOING' });
    expect(r.statut.resetAndMarkAsMessagesListFetchPending).toHaveBeenCalledWith(['ch-hub'], 'w');
  });

  it('un compte Google natif ne change pas de réglages en se reconnectant', async () => {
    const canal = { ...canalHub(), isSyncEnabled: true, syncStage: 'MESSAGE_LIST_FETCH_PENDING' };
    const r = await connecter([compte({ externalAccountId: null })], [canal]);

    expect(r.canaux[0]).toMatchObject({ visibility: 'SHARE_EVERYTHING', isContactAutoCreationEnabled: false });
  });

  it('préfère la boîte du Hub à un ancien compte natif archivé de la même adresse', () => {
    const natif = { id: 'ancien', externalAccountId: null };
    const hub = { id: 'hub', externalAccountId: 'veridian-hub:acc-1' };

    expect(compteAReconnecter([natif, hub])).toBe(hub);
    expect(compteAReconnecter([natif])).toBe(natif);
    expect(compteAReconnecter([])).toBeNull();
  });
});

describe('le Hub ne repose pas une boîte que la personne a connectée elle-même', () => {
  const synchroniser = async (hubBoites: Ligne[], natives: Ligne[]) => {
    process.env.HUB_URL = 'https://hub.exemple';
    process.env.HUB_MAIL_CLIENT_ID = 'i';
    process.env.HUB_MAIL_CLIENT_SECRET = 's';
    const ca = {
      // Le premier relevé porte sur les boîtes du Hub, le second sur les comptes natifs vivants (provider demandé).
      find: jest.fn(async ({ where }: { where: Ligne }) => (where.provider ? natives : hubBoites)),
      update: jest.fn(),
      delete: jest.fn(),
      create: jest.fn((x) => x),
      save: jest.fn((x) => ({ id: 'ca-neuf', ...x })),
    };
    const canaux = { findOne: jest.fn().mockResolvedValue(null), update: jest.fn(), create: jest.fn((x) => x), save: jest.fn() };
    const hub = new HubGmailClient();

    hub.comptes = jest.fn().mockResolvedValue({ comptes: [{ email: 'Equipe@exemple.fr', account_id: 'acc-1', needs_reauth: false }], limite: 5 });
    const kvp = { findOne: jest.fn().mockResolvedValue({ key: `veridian.hub_user:${HUB_USER}` }) };

    await new VeridianHubBoitesService(kvp as never, {} as never, ca as never, hub, canaux as never).synchroniser({
      userId: 'u',
      userWorkspaceId: UW,
      workspaceId: 'w',
    });

    return { ca, canaux };
  };
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
  });

  it('compte natif vivant à la même adresse : rien n’est créé ni coupé', async () => {
    const { ca, canaux } = await synchroniser([], [compte({ externalAccountId: null })]);

    expect(ca.save).not.toHaveBeenCalled();
    expect(canaux.save).not.toHaveBeenCalled();
    expect(canaux.update).not.toHaveBeenCalled();
    const where = ca.find.mock.calls.map(([o]) => o.where).find((w) => w.provider) as Ligne;

    expect(where).toMatchObject({ workspaceId: 'w', userWorkspaceId: UW });
    expect(where.externalAccountId).toMatchObject({ _type: 'isNull' });
    expect(where.archivedAt).toMatchObject({ _type: 'isNull' });
  });

  it('témoin : sans compte natif, la boîte du Hub est posée', async () => {
    const { ca } = await synchroniser([], []);

    expect(ca.save).toHaveBeenCalledTimes(1);
  });
});
