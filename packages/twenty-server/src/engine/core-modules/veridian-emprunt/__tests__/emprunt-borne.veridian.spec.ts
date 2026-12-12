// CONTRAT-HUB §6bis.8.3 (VER-263) : une session ouverte par un emprunt du Hub est bornée à expire_le,
// par la session, le rafraîchissement, la rotation et le jeton d'accès porteur. Une session ordinaire reste intacte.
import { Logger } from '@nestjs/common';

import { AuthException } from 'src/engine/core-modules/auth/auth.exception';
import { type AuthTokenPair } from 'src/engine/core-modules/auth/dto/auth-token-pair.dto';
import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { RenewTokenService } from 'src/engine/core-modules/auth/token/services/renew-token.service';
import { JwtTokenTypeEnum } from 'src/engine/core-modules/auth/types/jwt-token-type.enum';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { JwtWrapperService } from 'src/engine/core-modules/jwt/services/jwt-wrapper.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { UserSessionService } from 'src/engine/core-modules/user-session/services/user-session.service';
import { VeridianEmpruntService } from 'src/engine/core-modules/veridian-emprunt/services/veridian-emprunt.service';
import { type VeridianEmpruntMarque } from 'src/engine/core-modules/veridian-emprunt/types/veridian-emprunt-marque.type';

jest.mock(
  'src/engine/core-modules/auth/utils/acquire-user-authentication-lock.util',
  () => ({ acquireUserAuthenticationLock: jest.fn() }),
);

const HEURE = new Date('2026-12-12T10:00:00.000Z');
const EXPIRE_LE = new Date('2026-12-12T11:00:00.000Z');
const UNE_HEURE_PLUS_TARD = new Date('2026-12-12T11:00:01.000Z');

const marque: VeridianEmpruntMarque = {
  empruntId: 'emp-1',
  par: 'admin-1',
  hubUserId: 'client-1',
  expireLe: EXPIRE_LE.toISOString(),
};

// Jetons factices : seul le payload compte (la signature est vérifiée ailleurs).
const jeton = (payload: Record<string, unknown>): string =>
  `jwt.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

const paire = (jtiAcces: string, jtiRefresh: string): AuthTokenPair => ({
  accessOrWorkspaceAgnosticToken: {
    token: jeton({ jti: jtiAcces }),
    expiresAt: EXPIRE_LE,
  },
  refreshToken: { token: jeton({ jti: jtiRefresh }), expiresAt: EXPIRE_LE },
});

const jwtFaux = {
  decode: (token: string) =>
    JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()),
} as unknown as JwtWrapperService;

const configFausse = {
  get: (cle: string) => (cle === 'REFRESH_TOKEN_EXPIRES_IN' ? '60d' : '180d'),
} as unknown as TwentyConfigService;

const cacheFaux = (): CacheStorageService => {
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

describe('emprunt borné à expire_le (VER-263)', () => {
  let service: VeridianEmpruntService;

  beforeEach(() => {
    jest.useFakeTimers({ now: HEURE });
    service = new VeridianEmpruntService(jwtFaux, configFausse, cacheFaux());
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('plafonne la session à expire_le, pas à la durée normale de 180 jours', () => {
    const duréeNormale = new Date(HEURE.getTime() + 180 * 24 * 3600 * 1000);

    expect(service.plafonner(duréeNormale, marque)).toEqual(EXPIRE_LE);
  });

  it('une session ordinaire garde sa durée normale', () => {
    const duréeNormale = new Date(HEURE.getTime() + 180 * 24 * 3600 * 1000);

    expect(service.plafonner(duréeNormale, undefined)).toEqual(duréeNormale);
    expect(service.plafonner(duréeNormale, null)).toEqual(duréeNormale);
  });

  it('le lien d emprunt garde sa marque jusqu à l échange, puis refuse après expire_le', async () => {
    await service.marquerLoginToken('login-jwt', marque);

    expect(await service.lireMarqueLoginToken('login-jwt')).toEqual(marque);
    expect(() => service.verifierMarque(marque, 'echange', HEURE)).not.toThrow();

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);

    expect(() => service.verifierMarque(marque, 'echange')).toThrow(
      AuthException,
    );
  });

  it('rafraîchissement refusé après expire_le, accepté avant', async () => {
    await service.attacherTokenPair(paire('acc-1', 'rt-1'), marque);

    await expect(service.verifierRenouvellement('rt-1')).resolves.toBeUndefined();

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);

    await expect(service.verifierRenouvellement('rt-1')).rejects.toBeInstanceOf(
      AuthException,
    );
  });

  it('la rotation transmet la marque : la nouvelle chaîne est refusée après expire_le', async () => {
    await service.attacherTokenPair(paire('acc-1', 'rt-1'), marque);

    const nouvelle = paire('acc-2', 'rt-2');

    await service.propagerRotation('rt-1', nouvelle);

    expect(await service.marqueDuTokenPair(nouvelle)).toEqual(marque);

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);

    await expect(service.verifierRenouvellement('rt-2')).rejects.toBeInstanceOf(
      AuthException,
    );
  });

  it('jeton d accès porteur refusé après expire_le, jeton ordinaire intact', async () => {
    await service.attacherTokenPair(paire('acc-1', 'rt-1'), marque);

    await expect(
      service.verifierJetonAcces(jeton({ jti: 'acc-1' })),
    ).resolves.toBeUndefined();

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);

    await expect(
      service.verifierJetonAcces(jeton({ jti: 'acc-1' })),
    ).rejects.toBeInstanceOf(AuthException);
    await expect(
      service.verifierJetonAcces(jeton({ jti: 'ordinaire' })),
    ).resolves.toBeUndefined();
  });

  it('une session ordinaire du même utilisateur reste intacte après expire_le', async () => {
    await service.attacherTokenPair(paire('acc-1', 'rt-1'), marque);

    const ordinaire = paire('acc-9', 'rt-9');

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);

    expect(await service.marqueDuTokenPair(ordinaire)).toBeUndefined();
    await expect(service.verifierRenouvellement('rt-9')).resolves.toBeUndefined();
  });

  it('journalise l entrée avec emprunt.id, emprunt.par, client et session', () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();

    service.journaliserSession(marque, 'sess-1', 'sign_in');

    expect(log).toHaveBeenCalledWith(
      'emprunt_session id=emp-1 par=admin-1 hub_user_id=client-1 expire_le=2026-12-12T11:00:00.000Z session=sess-1 origine=sign_in',
    );
  });
});

describe('rotation réelle : RenewTokenService', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: HEURE });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const construire = () => {
    const service = new VeridianEmpruntService(
      jwtFaux,
      configFausse,
      cacheFaux(),
    );
    const generateRefreshToken = jest.fn(async () => ({
      token: jeton({ jti: 'rt-2' }),
      expiresAt: EXPIRE_LE,
    }));
    const entityManager = {
      getRepository: () => ({
        findOneBy: async () => ({ id: 'rt-1', context: {} }),
        update: async () => ({}),
      }),
    };
    const renew = new RenewTokenService(
      { manager: { transaction: async (cb: any) => cb(entityManager) } } as any,
      {
        generateAccessToken: async () => ({
          token: jeton({ jti: 'acc-2' }),
          expiresAt: EXPIRE_LE,
        }),
      } as any,
      {} as any,
      {
        verifyRefreshToken: async () => ({
          user: { id: 'u-1' },
          token: { id: 'rt-1', workspaceId: null },
          authProvider: 'password',
          targetedTokenType: JwtTokenTypeEnum.ACCESS,
          isImpersonating: false,
        }),
        generateRefreshToken,
      } as any,
      {} as any,
      service,
    );

    return { service, renew, generateRefreshToken };
  };

  it('le renouvellement fait hériter la marque, puis refuse après expire_le sans consommer le jeton', async () => {
    const { service, renew, generateRefreshToken } = construire();

    await service.attacherTokenPair(paire('acc-1', 'rt-1'), marque);

    const renouvele = await renew.generateTokensFromRefreshToken(
      jeton({ jti: 'rt-1' }),
    );

    expect(await service.marqueDuTokenPair(renouvele)).toEqual(marque);

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);
    generateRefreshToken.mockClear();

    await expect(
      renew.generateTokensFromRefreshToken(jeton({ jti: 'rt-1' })),
    ).rejects.toBeInstanceOf(AuthException);
    expect(generateRefreshToken).not.toHaveBeenCalled();
  });
});

describe('création de session : UserSessionService.createSession', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: HEURE });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const construire = () => {
    const service = new VeridianEmpruntService(
      jwtFaux,
      configFausse,
      cacheFaux(),
    );
    const repository = {
      create: (valeur: unknown) => valeur,
      save: async (valeur: Record<string, unknown>) => ({
        ...valeur,
        id: 'sess-1',
      }),
    };
    const userSessions = new UserSessionService(
      repository as any,
      {} as any,
      cacheFaux(),
      configFausse,
      jwtFaux,
      {} as any,
      {} as any,
      service,
    );

    return { userSessions };
  };

  const entree = {
    userId: 'u-1',
    authProvider: 'password' as never,
    origin: 'renewal_bridge' as const,
  };

  it('la session d un emprunt expire à expire_le', async () => {
    const { userSessions } = construire();

    const { session } = await userSessions.createSession({
      ...entree,
      emprunt: marque,
    });

    expect(session.expiresAt).toEqual(EXPIRE_LE);
  });

  it('la session ordinaire du même utilisateur garde ses 180 jours', async () => {
    const { userSessions } = construire();

    const { session } = await userSessions.createSession(entree);

    expect(session.expiresAt.getTime()).toBe(
      HEURE.getTime() + 180 * 24 * 3600 * 1000,
    );
  });
});

describe('jeton d accès porteur : AccessTokenService.validateToken', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: HEURE });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('refuse le jeton d accès d un emprunt après expire_le, accepte le jeton ordinaire', async () => {
    const service = new VeridianEmpruntService(
      jwtFaux,
      configFausse,
      cacheFaux(),
    );

    await service.attacherTokenPair(paire('acc-1', 'rt-1'), marque);

    const acces = new AccessTokenService(
      { verifyJwtToken: async () => undefined, decode: jwtFaux.decode } as any,
      { validate: async () => ({ ok: true }) } as any,
      service,
      configFausse,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(acces.validateToken(jeton({ jti: 'acc-1' }))).resolves.toEqual({
      ok: true,
    });

    jest.setSystemTime(UNE_HEURE_PLUS_TARD);

    await expect(acces.validateToken(jeton({ jti: 'acc-1' }))).rejects.toBeInstanceOf(
      AuthException,
    );
    await expect(acces.validateToken(jeton({ jti: 'ordinaire' }))).resolves.toEqual({
      ok: true,
    });
  });
});
