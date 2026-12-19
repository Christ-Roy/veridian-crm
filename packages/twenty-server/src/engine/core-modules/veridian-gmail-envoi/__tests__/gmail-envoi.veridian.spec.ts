import { createHash } from 'node:crypto';

import { ConnectedAccountProvider } from 'twenty-shared/types';

import { workspaceAuthContextStorage } from 'src/engine/core-modules/auth/storage/workspace-auth-context.storage';
import { POLITIQUE_GMAIL_ENVOI } from 'src/engine/core-modules/veridian-gmail-envoi/controllers/veridian-gmail-envoi.controller';
import { HubGmailClient, HubGmailErreur } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import { VeridianHubBoitesService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service';
import {
  FUSIBLE_ENVOIS,
  VeridianHubGmailOutboundService,
  envoiManuelParLaProprietaire,
} from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-gmail-outbound.service';
import { estBoiteHub, idBoiteHub } from 'src/engine/core-modules/veridian-gmail-envoi/utils/boite-hub.util';
import { PAGE_RETOUR_CSP, pageRetour } from 'src/engine/core-modules/veridian-gmail-envoi/utils/page-retour.util';
import { VeridianGmailException } from 'src/engine/core-modules/veridian-gmail-envoi/veridian-gmail.exception';
import { ConnectedAccountResolver } from 'src/engine/metadata-modules/connected-account/resolvers/connected-account.resolver';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { VeridianGmailEnvoiModule } from 'src/engine/core-modules/veridian-gmail-envoi/veridian-gmail-envoi.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { MessagingMessageOutboundService } from 'src/modules/messaging/message-outbound-manager/services/messaging-message-outbound.service';

const UW = '11111111-1111-4111-8111-111111111111';
const HUB_USER = '22222222-2222-4222-8222-222222222222';

const ctxProprietaire = (plus: Record<string, unknown> = {}) =>
  ({ type: 'user', userWorkspaceId: UW, userSessionVariant: 'standard', ...plus }) as never;

const boite = (plus: Record<string, unknown> = {}) =>
  ({
    id: 'ca-1',
    handle: 'equipe@exemple.fr',
    provider: ConnectedAccountProvider.GOOGLE,
    externalAccountId: 'veridian-hub:acc-1',
    userWorkspaceId: UW,
    ...plus,
  }) as never;

const entree = { to: 'contact@client.fr', subject: 'Devis réfection toiture', body: 'Bonjour,\nvoici le devis.', html: '<p>Bonjour,</p>' };

// Décode les mots encodés RFC 2047 d'un en-tête (B ou Q), pour lire le nom et l'objet tels qu'un client mail les affiche.
const enClair = (mime: string, entete: string) => {
  const ligne = mime.split('\r\n\r\n')[0].replace(/\r\n[ \t]/g, ' ').split('\r\n').find((l) => l.startsWith(`${entete}: `)) ?? '';

  return ligne
    .slice(entete.length + 2)
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_m, enc: string, txt: string) =>
      enc.toUpperCase() === 'B'
        ? Buffer.from(txt, 'base64').toString('utf-8')
        : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf-8'),
    )
    .replace(/"/g, '');
};

const reponse = (status: number, json: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => json }) as Response;

describe('Gmail par le Hub (VER-296)', () => {
  const env = { ...process.env };

  beforeEach(() => {
    process.env.HUB_URL = 'https://hub.exemple/';
    process.env.HUB_MAIL_CLIENT_ID = 'id';
    process.env.HUB_MAIL_CLIENT_SECRET = 'secret';
  });
  afterEach(() => {
    process.env = { ...env };
  });

  describe('repérage d’une boîte du Hub', () => {
    it('ne reconnaît que le préfixe suivi d’un identifiant', () => {
      expect(estBoiteHub({ externalAccountId: 'veridian-hub:acc-1' })).toBe(true);
      expect(idBoiteHub({ externalAccountId: 'veridian-hub:acc-1' })).toBe('acc-1');
      expect(estBoiteHub({ externalAccountId: 'veridian-hub:' })).toBe(false);
      expect(estBoiteHub({ externalAccountId: '1093847' })).toBe(false);
      expect(estBoiteHub({ externalAccountId: null })).toBe(false);
    });
  });

  describe('seule la personne, à la main, envoie depuis sa boîte', () => {
    it('accepte sa session standard', () => {
      expect(envoiManuelParLaProprietaire(ctxProprietaire(), UW)).toBe(true);
    });

    it.each([
      ['sans contexte (tâche de fond, workflow)', undefined],
      ['contexte système', { type: 'system' }],
      ['clé API', { type: 'apiKey' }],
      ['application', { type: 'application' }],
      ['emprunt d’identité', ctxProprietaire({ userSessionVariant: 'impersonated' })],
      ['bac à sable', ctxProprietaire({ userSessionVariant: 'playground' })],
      ['quelqu’un d’autre', ctxProprietaire({ userWorkspaceId: '33333333-3333-4333-8333-333333333333' })],
      ['un agent IA', ctxProprietaire({ agentId: 'agent' })],
      ['une application au nom de la personne', ctxProprietaire({ application: { id: 'app' } })],
      ['une exécution IA', ctxProprietaire({ aiRunScope: {} })],
    ])('refuse %s', (_nom, ctx) => {
      expect(envoiManuelParLaProprietaire(ctx as never, UW)).toBe(false);
    });

    it('la route de synchronisation refuse emprunt, clé API et application', () => {
      expect(POLITIQUE_GMAIL_ENVOI.authPrincipals).toEqual({
        userSession: { standard: true, impersonated: false, playground: false, workspaceAgnostic: false },
        apiKey: false,
        oauthClient: false,
        application: false,
      });
    });
  });

  describe('envoi par le Hub', () => {
    // La config jest du serveur active les faux minuteurs partout : MailComposer construit son MIME en flux, il lui faut les vrais.
    beforeEach(() => {
      jest.useRealTimers();
    });

    const service = () => {
      const hub = { envoyer: jest.fn().mockResolvedValue({ message_id: 'gm-1', sent_at: 'x', idempotent_replay: false }) };
      const boites = {
        personneDeUserWorkspace: jest.fn().mockResolvedValue({ hubUserId: HUB_USER, user: { firstName: 'Robert', lastName: 'Brunon' } }),
      };

      return { hub, boites, s: new VeridianHubGmailOutboundService(hub as never, boites as never) };
    };

    it('confie au Hub le MIME du compositeur natif, expéditeur = la boîte', async () => {
      const { hub, s } = service();
      const r = await workspaceAuthContextStorage.run(ctxProprietaire(), () => s.sendMessage(entree, boite()));
      const appel = hub.envoyer.mock.calls[0][0];
      const mime = appel.mime.toString('utf-8');

      expect(appel.hubUserId).toBe(HUB_USER);
      expect(appel.accountId).toBe('acc-1');
      expect(appel.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
      expect(enClair(mime, 'From')).toBe('Robert Brunon <equipe@exemple.fr>');
      expect(enClair(mime, 'To')).toBe('contact@client.fr');
      expect(enClair(mime, 'Subject')).toBe('Devis réfection toiture');
      expect(r.messageExternalId).toBe('gm-1');
      expect(r.headerMessageId).toMatch(/^<.+@.+>$/);
    });

    it('refuse hors session de la personne, sans rien envoyer', async () => {
      const { hub, s } = service();

      await expect(s.sendMessage(entree, boite())).rejects.toMatchObject({ code: 'envoi_manuel_seul' });
      await expect(
        workspaceAuthContextStorage.run(ctxProprietaire({ userSessionVariant: 'impersonated' }), () => s.sendMessage(entree, boite())),
      ).rejects.toMatchObject({ code: 'envoi_manuel_seul' });
      expect(hub.envoyer).not.toHaveBeenCalled();
    });

    it('traduit les refus du Hub en message lisible dans le compositeur', async () => {
      const { hub, s } = service();

      hub.envoyer.mockRejectedValueOnce(new HubGmailErreur('needs_reauth', 412));
      const e = await workspaceAuthContextStorage.run(ctxProprietaire(), () => s.sendMessage(entree, boite())).catch((x) => x);

      expect(e).toBeInstanceOf(VeridianGmailException);
      expect(e.code).toBe('needs_reauth');
      expect(e.userFriendlyMessage.message).toContain('Connecter Gmail');
    });

    it(`coupe au-delà de ${FUSIBLE_ENVOIS} envois en 10 minutes`, async () => {
      const { hub, s } = service();
      const envoi = () => workspaceAuthContextStorage.run(ctxProprietaire(), () => s.sendMessage(entree, boite()));

      for (let i = 0; i < FUSIBLE_ENVOIS; i++) await envoi();
      await expect(envoi()).rejects.toMatchObject({ code: 'trop_d_envois' });
      expect(hub.envoyer).toHaveBeenCalledTimes(FUSIBLE_ENVOIS);
    });
  });

  describe('aiguillage du dispatcher natif', () => {
    const dispatcher = () => {
      const gmail = { sendMessage: jest.fn(), createDraft: jest.fn(), sendDraft: jest.fn() };
      const veridian = { sendMessage: jest.fn().mockResolvedValue({ headerMessageId: '<x@y>' }) };

      return {
        gmail,
        veridian,
        d: new MessagingMessageOutboundService(gmail as never, {} as never, {} as never, {} as never, veridian as never),
      };
    };

    it('une boîte du Hub part par le Hub, jamais par l’API Gmail', async () => {
      const { gmail, veridian, d } = dispatcher();

      await d.sendMessage(entree, boite());
      expect(veridian.sendMessage).toHaveBeenCalledTimes(1);
      expect(gmail.sendMessage).not.toHaveBeenCalled();
    });

    it('un compte Google natif garde son pilote', async () => {
      const { gmail, veridian, d } = dispatcher();

      await d.sendMessage(entree, boite({ externalAccountId: '10938475' }));
      expect(gmail.sendMessage).toHaveBeenCalledTimes(1);
      expect(veridian.sendMessage).not.toHaveBeenCalled();
    });

    it('pas de brouillon pour une boîte du Hub', async () => {
      const { gmail, d } = dispatcher();

      await expect(d.createDraft(entree, boite())).rejects.toMatchObject({ code: 'brouillon_non_pris_en_charge' });
      await expect(d.sendDraft('dr', entree, boite())).rejects.toMatchObject({ code: 'brouillon_non_pris_en_charge' });
      expect(gmail.createDraft).not.toHaveBeenCalled();
    });
  });

  describe('client du Hub', () => {
    const client = (reponses: Response[]) => {
      const c = new HubGmailClient();
      const appels: { url: string; init: RequestInit }[] = [];

      c.fetchImpl = (async (url: string, init: RequestInit) => {
        appels.push({ url, init });

        return reponses.shift() ?? reponse(500, {});
      }) as never;

      return { c, appels };
    };

    it('jeton mail:envoi par client_credentials, gardé entre deux appels', async () => {
      const { c, appels } = client([
        reponse(200, { access_token: 'mcps_a', expires_in: 3600 }),
        reponse(200, { comptes: [], limite: 5 }),
        reponse(200, { comptes: [], limite: 5 }),
      ]);

      await c.comptes(HUB_USER);
      await c.comptes(HUB_USER);
      expect(appels.map((a) => a.url)).toEqual([
        'https://hub.exemple/api/oauth/token',
        `https://hub.exemple/api/mail/gmail/comptes?hub_user_id=${HUB_USER}`,
        `https://hub.exemple/api/mail/gmail/comptes?hub_user_id=${HUB_USER}`,
      ]);
      const corps = new URLSearchParams(String(appels[0].init.body));

      expect(corps.get('grant_type')).toBe('client_credentials');
      expect(corps.get('scope')).toBe('mail:envoi');
      expect((appels[1].init.headers as Record<string, string>).authorization).toBe('Bearer mcps_a');
    });

    it('un 401 reprend un jeton neuf, une fois', async () => {
      const { c, appels } = client([
        reponse(200, { access_token: 'mcps_a', expires_in: 3600 }),
        reponse(401, {}),
        reponse(200, { access_token: 'mcps_b', expires_in: 3600 }),
        reponse(200, { comptes: [{ email: 'a@b.fr', account_id: 'x', type: 'gratuit', needs_reauth: false }], limite: null }),
      ]);

      expect((await c.comptes(HUB_USER)).comptes).toHaveLength(1);
      expect((appels[3].init.headers as Record<string, string>).authorization).toBe('Bearer mcps_b');
    });

    it('envoie le MIME avec app_source crm et rend les refus du Hub', async () => {
      const { c, appels } = client([
        reponse(200, { access_token: 'mcps_a', expires_in: 3600 }),
        reponse(200, { message_id: 'gm-1', sent_at: 's', idempotent_replay: false }),
        reponse(412, { error: 'needs_reauth' }),
      ]);
      const p = { hubUserId: HUB_USER, accountId: 'acc-1', mime: Buffer.from('From: a\r\n\r\nx'), idempotencyKey: 'k' };

      await c.envoyer(p);
      const corps = JSON.parse(String(appels[1].init.body));

      expect(corps).toMatchObject({ hub_user_id: HUB_USER, account_id: 'acc-1', app_source: 'crm', idempotency_key: 'k' });
      expect(Buffer.from(corps.raw_mime_base64, 'base64').toString()).toBe('From: a\r\n\r\nx');
      await expect(c.envoyer(p)).rejects.toMatchObject({ code: 'needs_reauth', statut: 412 });
    });

    it('sans compte de service configuré : non abouti, aucun appel', async () => {
      delete process.env.HUB_MAIL_CLIENT_SECRET;
      const { c, appels } = client([]);

      await expect(c.comptes(HUB_USER)).rejects.toMatchObject({ code: 'envoi_non_configure' });
      expect(appels).toHaveLength(0);
    });
  });

  describe('synchronisation des boîtes en comptes d’envoi natifs', () => {
    const service = (
      comptes: unknown[],
      existants: Record<string, unknown>[] = [],
      lien = `veridian.hub_user:${HUB_USER}`,
      canal: Record<string, unknown> | null = null,
    ) => {
      const kvp = { findOne: jest.fn().mockResolvedValue(lien ? { key: lien } : null) };
      const ca = {
        find: jest.fn().mockResolvedValue(existants),
        update: jest.fn(),
        delete: jest.fn(),
        create: jest.fn((x) => x),
        save: jest.fn((x) => ({ id: 'ca-neuf', ...x })),
      };
      const canaux = {
        findOne: jest.fn().mockResolvedValue(canal),
        update: jest.fn(),
        create: jest.fn((x) => x),
        save: jest.fn(),
      };
      const hub = new HubGmailClient();

      hub.comptes = jest.fn().mockResolvedValue({ comptes, limite: 5 });

      return { ca, canaux, hub, s: new VeridianHubBoitesService(kvp as never, {} as never, ca as never, hub, canaux as never) };
    };
    const args = { userId: 'u', userWorkspaceId: UW, workspaceId: 'w' };

    it('crée la boîte neuve, sans aucun jeton, envoi seul', async () => {
      const { ca, s } = service([{ email: 'equipe@exemple.fr', account_id: 'acc-1', type: 'workspace', needs_reauth: false }]);
      const r = await s.synchroniser(args);

      expect(ca.save).toHaveBeenCalledWith({
        handle: 'equipe@exemple.fr',
        provider: ConnectedAccountProvider.GOOGLE,
        scopes: ['https://www.googleapis.com/auth/gmail.send'],
        archivedAt: null,
        workspaceId: 'w',
        userWorkspaceId: UW,
        externalAccountId: 'veridian-hub:acc-1',
        scope: 'USER',
      });
      expect(r.boites).toEqual([{ email: 'equipe@exemple.fr', account_id: 'acc-1', needs_reauth: false }]);
    });

    it('donne à la boîte un canal qui ne lit jamais : envoi gardé dans la chronologie, gmail.send seul', async () => {
      const { canaux, s } = service([{ email: 'equipe@exemple.fr', account_id: 'acc-1', needs_reauth: false }]);

      await s.synchroniser(args);
      expect(canaux.save).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'w',
          connectedAccountId: 'ca-neuf',
          handle: 'equipe@exemple.fr',
          isSyncEnabled: false,
          syncStage: 'PENDING_CONFIGURATION',
          isContactAutoCreationEnabled: false,
        }),
      );
    });

    it('un canal existant qui synchroniserait est remis à l’arrêt ; un canal conforme n’est pas touché', async () => {
      const boite = [{ email: 'equipe@exemple.fr', account_id: 'acc-1', needs_reauth: false }];
      const connu = [{ id: 'c1', externalAccountId: 'veridian-hub:acc-1' }];
      const a = service(boite, connu, undefined, { id: 'ch1', handle: 'equipe@exemple.fr', isSyncEnabled: true });

      await a.s.synchroniser(args);
      expect(a.canaux.update).toHaveBeenCalledWith({ id: 'ch1', workspaceId: 'w' }, { handle: 'equipe@exemple.fr', isSyncEnabled: false });
      expect(a.canaux.save).not.toHaveBeenCalled();
      const b = service(boite, connu, undefined, { id: 'ch1', handle: 'equipe@exemple.fr', isSyncEnabled: false });

      await b.s.synchroniser(args);
      expect(b.canaux.update).not.toHaveBeenCalled();
      expect(b.canaux.save).not.toHaveBeenCalled();
    });

    it('met à jour la boîte connue et retire celle partie du Hub', async () => {
      const { ca, s } = service(
        [{ email: 'nouvelle@exemple.fr', account_id: 'acc-1', needs_reauth: false }],
        [
          { id: 'c1', externalAccountId: 'veridian-hub:acc-1' },
          { id: 'c2', externalAccountId: 'veridian-hub:acc-2' },
        ],
      );

      await s.synchroniser(args);
      expect(ca.update).toHaveBeenCalledWith({ id: 'c1', workspaceId: 'w' }, expect.objectContaining({ handle: 'nouvelle@exemple.fr' }));
      expect(ca.delete).toHaveBeenCalledWith({ id: 'c2', workspaceId: 'w' });
      expect(ca.save).not.toHaveBeenCalled();
    });

    it('sans lien Hub du compte : refus, aucune boîte touchée', async () => {
      const { ca, hub, s } = service([], [], '');

      await expect(s.synchroniser(args)).rejects.toMatchObject({ code: 'compte_sans_hub' });
      expect(hub.comptes).not.toHaveBeenCalled();
      expect(ca.save).not.toHaveBeenCalled();
    });

    it('sans configuration : rien d’appelé, configure=false', async () => {
      delete process.env.HUB_MAIL_CLIENT_ID;
      const { hub, s } = service([]);

      expect(await s.synchroniser(args)).toMatchObject({ configure: false, boites: [] });
      expect(hub.comptes).not.toHaveBeenCalled();
    });
  });

  describe('retirer une boîte dans Réglages → Comptes la révoque chez Google', () => {
    it('le client du Hub appelle deconnecter ; 404 = déjà partie ; autre refus = erreur', async () => {
      const c = new HubGmailClient();
      const appels: { url: string; init: RequestInit }[] = [];
      const reponses = [
        reponse(200, { access_token: 'mcps_a', expires_in: 3600 }),
        reponse(200, { revocation: 'ok' }),
        reponse(404, { error: 'non_relie' }),
        reponse(500, { error: 'x' }),
      ];

      c.fetchImpl = (async (url: string, init: RequestInit) => {
        appels.push({ url, init });

        return reponses.shift() ?? reponse(500, {});
      }) as never;
      await c.deconnecter(HUB_USER, 'acc-1');
      expect(appels[1].url).toBe('https://hub.exemple/api/mail/gmail/deconnecter');
      expect(JSON.parse(String(appels[1].init.body))).toEqual({ hub_user_id: HUB_USER, account_id: 'acc-1' });
      await expect(c.deconnecter(HUB_USER, 'acc-1')).resolves.toBeUndefined();
      await expect(c.deconnecter(HUB_USER, 'acc-1')).rejects.toMatchObject({ code: 'deconnexion_refusee' });
    });

    const resolveur = (revoquer = jest.fn().mockResolvedValue(undefined), compte: unknown = boite()) => {
      const meta = {
        verifyAdministrableByCaller: jest.fn().mockResolvedValue(undefined),
        findById: jest.fn().mockResolvedValue(compte),
        delete: jest.fn().mockResolvedValue(compte),
        disconnect: jest.fn().mockResolvedValue(compte),
      };

      return { meta, revoquer, r: new ConnectedAccountResolver(meta as never, { revoquer } as never) };
    };
    const ws = { id: 'w' } as never;

    it.each(['deleteConnectedAccount', 'disconnectConnectedAccount'] as const)('%s : révoque au Hub puis efface', async (mutation) => {
      const { meta, revoquer, r } = resolveur();

      await r[mutation]('ca-1', ws, UW);
      expect(revoquer).toHaveBeenCalledTimes(1);
      expect(meta.delete).toHaveBeenCalledWith({ id: 'ca-1', workspaceId: 'w' });
      expect(meta.disconnect).not.toHaveBeenCalled();
    });

    it('révocation refusée : rien n’est retiré du CRM', async () => {
      const { meta, r } = resolveur(jest.fn().mockRejectedValue(new VeridianGmailException('deconnexion_refusee')));

      await expect(r.deleteConnectedAccount('ca-1', ws, UW)).rejects.toMatchObject({ code: 'deconnexion_refusee' });
      expect(meta.delete).not.toHaveBeenCalled();
    });

    it('un compte natif suit le chemin natif, sans appel au Hub', async () => {
      const { meta, revoquer, r } = resolveur(undefined, boite({ externalAccountId: '10938475' }));

      await r.disconnectConnectedAccount('ca-1', ws, UW);
      expect(revoquer).not.toHaveBeenCalled();
      expect(meta.disconnect).toHaveBeenCalledTimes(1);
      expect(meta.delete).not.toHaveBeenCalled();
    });

    it('le service révoque avec l’identité Hub de la propriétaire de la boîte', async () => {
      const hub = new HubGmailClient();

      hub.deconnecter = jest.fn().mockResolvedValue(undefined);
      const s = new VeridianHubBoitesService({} as never, {} as never, {} as never, hub, {} as never);

      s.personneDeUserWorkspace = jest.fn().mockResolvedValue({ hubUserId: HUB_USER, user: {} });
      await s.revoquer(boite());
      expect(s.personneDeUserWorkspace).toHaveBeenCalledWith(UW);
      expect(hub.deconnecter).toHaveBeenCalledWith(HUB_USER, 'acc-1');
      hub.deconnecter = jest.fn().mockRejectedValue(new HubGmailErreur('deconnexion_refusee', 503));
      await expect(s.revoquer(boite())).rejects.toBeInstanceOf(VeridianGmailException);
    });
  });

  // 19/12/2026 : sans ces imports, le serveur de prod ne démarrait plus (JwtAuthGuard sans AccessTokenService), aucune spec ne l'avait vu.
  it('le module fournit au garde JWT ses dépendances (démarrage du serveur)', () => {
    const imports = Reflect.getMetadata('imports', VeridianGmailEnvoiModule) as unknown[];

    expect(imports).toEqual(expect.arrayContaining([TokenModule, WorkspaceCacheStorageModule]));
  });

  describe('page de retour de la fenêtre', () => {
    it('sa CSP n’autorise que son propre script', () => {
      const html = pageRetour('connected');
      const script = html.match(/<script>(.*)<\/script>/s)?.[1] ?? '';

      expect(PAGE_RETOUR_CSP).toContain(`'sha256-${createHash('sha256').update(script).digest('base64')}'`);
      expect(PAGE_RETOUR_CSP).toContain("default-src 'none'");
    });

    it('ne recopie jamais le statut reçu dans la page', () => {
      const html = pageRetour('<img src=x onerror=alert(1)>');

      expect(html).not.toContain('<img');
      expect(html).toContain('La connexion Gmail a échoué');
    });
  });
});
