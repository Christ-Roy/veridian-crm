// VER-283 : refus d'une session cookie d'emprunt journalisé (emprunt_refuse point=session_cookie).
// La marque vit en Redis sous la session ; elle n'est lue qu'au refus, une ligne par session et par minute.
import { Logger } from '@nestjs/common';

import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { JwtWrapperService } from 'src/engine/core-modules/jwt/services/jwt-wrapper.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { UserSessionService } from 'src/engine/core-modules/user-session/services/user-session.service';
import { hashUserSessionToken } from 'src/engine/core-modules/user-session/utils/hash-user-session-token.util';
import { VeridianEmpruntService } from 'src/engine/core-modules/veridian-emprunt/services/veridian-emprunt.service';
import { type VeridianEmpruntMarque } from 'src/engine/core-modules/veridian-emprunt/types/veridian-emprunt-marque.type';

jest.mock(
  'src/engine/core-modules/auth/utils/acquire-user-authentication-lock.util',
  () => ({ acquireUserAuthenticationLock: jest.fn() }),
);

const HEURE = new Date('2026-12-12T10:00:00.000Z');
const EXPIRE_LE = new Date('2026-12-12T11:00:00.000Z');
const APRES_ECHEANCE = new Date('2026-12-12T11:00:01.000Z');
const TOKEN = 'session-cookie-token';

const marque: VeridianEmpruntMarque = {
  empruntId: 'emp-1',
  par: 'admin-1',
  hubUserId: 'client-1',
  expireLe: EXPIRE_LE.toISOString(),
};

const LIGNE = `emprunt_refuse point=session_cookie id=emp-1 par=admin-1 hub_user_id=client-1 expire_le=${EXPIRE_LE.toISOString()}`;

const jwtFaux = {
  decode: () => ({}),
} as unknown as JwtWrapperService;

const configFausse = {
  get: (cle: string) => (cle === 'REFRESH_TOKEN_EXPIRES_IN' ? '60d' : '180d'),
} as unknown as TwentyConfigService;

const cacheFaux = () => {
  const stock = new Map<string, unknown>();

  return {
    get: async (cle: string) => stock.get(cle),
    set: async (cle: string, valeur: unknown) => {
      stock.set(cle, valeur);
    },
    del: async (cle: string) => {
      stock.delete(cle);
    },
  } as unknown as CacheStorageService;
};

// Session telle que le cache la garde (aucune marque : elle vit sous sa propre clé).
const sessionCachee = (overrides: Partial<Record<string, unknown>> = {}) => ({
  sessionId: 'sess-1',
  userId: 'u-1',
  workspaceId: null,
  userWorkspaceId: null,
  authProvider: 'password',
  isImpersonating: false,
  impersonatorUserWorkspaceId: null,
  impersonatedUserWorkspaceId: null,
  expiresAt: EXPIRE_LE.toISOString(),
  lastActiveAt: HEURE.toISOString(),
  authenticatedAt: HEURE.toISOString(),
  ...overrides,
});

describe('refus d une session cookie d emprunt journalisé (VER-283)', () => {
  let cache: CacheStorageService;
  let empruntService: VeridianEmpruntService;
  let warn: jest.SpyInstance;
  let entite: Record<string, unknown> | null;

  const construire = () => {
    const repository = {
      create: (valeur: unknown) => valeur,
      save: async (valeur: Record<string, unknown>) => ({
        ...valeur,
        id: 'sess-1',
      }),
      findOneBy: async () => entite,
    };

    return new UserSessionService(
      repository as never,
      {} as never,
      cache,
      configFausse,
      jwtFaux,
      {} as never,
      {} as never,
      empruntService,
    );
  };

  const lignes = () => warn.mock.calls.map((args) => String(args[0]));

  beforeEach(() => {
    jest.useFakeTimers({ now: HEURE });
    cache = cacheFaux();
    empruntService = new VeridianEmpruntService(jwtFaux, configFausse, cache);
    entite = null;
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('écrit la ligne pour une session d emprunt expirée (cache), marque posée par createSession', async () => {
    const { session } = await construire().createSession({
      userId: 'u-1',
      authProvider: 'password' as never,
      origin: 'renewal_bridge',
      emprunt: marque,
    });
    await cache.set(
      hashUserSessionToken(TOKEN),
      sessionCachee({ sessionId: session.id }),
    );
    jest.setSystemTime(APRES_ECHEANCE);

    await expect(construire().resolveSession(TOKEN)).rejects.toThrow();

    expect(lignes()).toEqual([LIGNE]);
  });

  it('écrit la ligne pour une session d emprunt expirée (base, non révoquée)', async () => {
    await empruntService.marquerSession('sess-1', marque);
    entite = {
      id: 'sess-1',
      userId: 'u-1',
      workspaceId: null,
      userWorkspaceId: null,
      authProvider: 'password',
      isImpersonating: false,
      impersonatorUserWorkspaceId: null,
      impersonatedUserWorkspaceId: null,
      expiresAt: EXPIRE_LE,
      lastActiveAt: HEURE,
      createdAt: HEURE,
      revokedAt: null,
    };
    jest.setSystemTime(APRES_ECHEANCE);

    await expect(construire().resolveSession(TOKEN)).rejects.toThrow();

    expect(lignes()).toEqual([LIGNE]);
  });

  it('n écrit pas de ligne pour une session d emprunt révoquée', async () => {
    await empruntService.marquerSession('sess-1', marque);
    entite = {
      id: 'sess-1',
      userId: 'u-1',
      expiresAt: EXPIRE_LE,
      lastActiveAt: HEURE,
      createdAt: HEURE,
      revokedAt: HEURE,
      revokedReason: 'user_sign_out',
    };
    jest.setSystemTime(APRES_ECHEANCE);

    await expect(construire().resolveSession(TOKEN)).rejects.toThrow();

    expect(lignes()).toEqual([]);
  });

  it('n écrit pas de ligne pour une session ordinaire expirée (aucune marque)', async () => {
    await cache.set(
      hashUserSessionToken(TOKEN),
      sessionCachee({ expiresAt: HEURE.toISOString() }),
    );
    jest.setSystemTime(APRES_ECHEANCE);

    await expect(construire().resolveSession(TOKEN)).rejects.toThrow();

    expect(lignes()).toEqual([]);
  });

  it('chemin heureux : la clé de marque n est jamais lue', async () => {
    await empruntService.marquerSession('sess-1', marque);
    await cache.set(hashUserSessionToken(TOKEN), sessionCachee());
    const lectures = jest.spyOn(cache, 'get');

    await expect(construire().resolveSession(TOKEN)).resolves.toBeDefined();

    expect(
      lectures.mock.calls.filter(([cle]) => String(cle).includes('session:')),
    ).toEqual([]);
    expect(lignes()).toEqual([]);
  });

  it('une seule ligne par session et par minute, même si le front réessaie', async () => {
    const userSessions = construire();

    await empruntService.marquerSession('sess-1', marque);
    await cache.set(hashUserSessionToken(TOKEN), sessionCachee());
    jest.setSystemTime(APRES_ECHEANCE);
    await expect(userSessions.resolveSession(TOKEN)).rejects.toThrow();

    await cache.set(hashUserSessionToken(TOKEN), sessionCachee());
    await expect(userSessions.resolveSession(TOKEN)).rejects.toThrow();

    expect(lignes()).toEqual([LIGNE]);

    jest.setSystemTime(new Date(APRES_ECHEANCE.getTime() + 60000));
    await cache.set(hashUserSessionToken(TOKEN), sessionCachee());
    await expect(userSessions.resolveSession(TOKEN)).rejects.toThrow();

    expect(lignes()).toHaveLength(2);
  });
});
