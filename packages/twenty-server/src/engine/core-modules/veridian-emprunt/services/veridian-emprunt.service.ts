import { Injectable, Logger } from '@nestjs/common';

import { createHash } from 'crypto';

import ms from 'ms';
import { isDefined } from 'twenty-shared/utils';

import {
  AuthException,
  AuthExceptionCode,
} from 'src/engine/core-modules/auth/auth.exception';
import { type AuthTokenPair } from 'src/engine/core-modules/auth/dto/auth-token-pair.dto';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { JwtWrapperService } from 'src/engine/core-modules/jwt/services/jwt-wrapper.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { type VeridianEmpruntMarque } from 'src/engine/core-modules/veridian-emprunt/types/veridian-emprunt-marque.type';

const CLE_PREFIXE = 'veridian-emprunt';

const empreinte = (valeur: string): string =>
  createHash('sha256').update(valeur).digest('hex');

// Marque d'un emprunt : posée à l'émission du lien, reprise à l'échange, puis suivie sur chaque rotation.
// Elle vit au moins aussi longtemps que la chaîne de rafraîchissement, pour refuser après expire_le au lieu de l'oublier.
@Injectable()
export class VeridianEmpruntService {
  private readonly logger = new Logger(VeridianEmpruntService.name);

  constructor(
    private readonly jwtWrapperService: JwtWrapperService,
    private readonly twentyConfigService: TwentyConfigService,
    @InjectCacheStorage(CacheStorageNamespace.EngineAuthSession)
    private readonly cacheStorage: CacheStorageService,
  ) {}

  // Plafond de la session : jamais au-delà de expire_le, même si la durée normale est plus longue.
  plafonner(
    expiresAt: Date,
    marque: VeridianEmpruntMarque | null | undefined,
  ): Date {
    if (!isDefined(marque)) {
      return expiresAt;
    }

    const expireLe = new Date(marque.expireLe);

    return expireLe.getTime() < expiresAt.getTime() ? expireLe : expiresAt;
  }

  estExpiree(marque: VeridianEmpruntMarque, now: Date = new Date()): boolean {
    return now.getTime() >= new Date(marque.expireLe).getTime();
  }

  async marquerLoginToken(
    loginToken: string,
    marque: VeridianEmpruntMarque,
  ): Promise<void> {
    await this.ecrire(`login:${empreinte(loginToken)}`, marque);
  }

  async lireMarqueLoginToken(
    loginToken: string,
  ): Promise<VeridianEmpruntMarque | undefined> {
    return this.lire(`login:${empreinte(loginToken)}`);
  }

  // Lie la paire émise à l'échange : le rafraîchissement (par son jti) et le jeton d'accès (par son empreinte).
  async attacherTokenPair(
    tokenPair: AuthTokenPair,
    marque: VeridianEmpruntMarque,
  ): Promise<void> {
    await this.ecrire(
      `refresh:${this.jtiDe(tokenPair.refreshToken.token)}`,
      marque,
    );
    await this.ecrire(
      `access:${empreinte(tokenPair.accessOrWorkspaceAgnosticToken.token)}`,
      marque,
    );
  }

  async marqueDuTokenPair(
    tokenPair: AuthTokenPair,
  ): Promise<VeridianEmpruntMarque | undefined> {
    return this.lire(`refresh:${this.jtiDe(tokenPair.refreshToken.token)}`);
  }

  // Appelé avant toute rotation : un rafraîchissement venu d'un emprunt expiré est refusé avant d'être consommé.
  async verifierRenouvellement(jtiAncien: string): Promise<void> {
    const marque = await this.lire(`refresh:${jtiAncien}`);

    if (isDefined(marque)) {
      this.verifierMarque(marque, 'renouvellement');
    }
  }

  // Appelé après la rotation : la nouvelle paire hérite de la marque de l'ancienne.
  async propagerRotation(
    jtiAncien: string,
    tokenPair: AuthTokenPair,
  ): Promise<void> {
    const marque = await this.lire(`refresh:${jtiAncien}`);

    if (isDefined(marque)) {
      await this.attacherTokenPair(tokenPair, marque);
    }
  }

  // Jeton d'accès porteur (API, agents) : sans session à relire, seule la marque le borne.
  async verifierJetonAcces(token: string): Promise<void> {
    const marque = await this.lire(`access:${empreinte(token)}`);

    if (isDefined(marque)) {
      this.verifierMarque(marque, 'jeton_acces');
    }
  }

  verifierMarque(
    marque: VeridianEmpruntMarque,
    point: 'echange' | 'renouvellement' | 'jeton_acces',
    now: Date = new Date(),
  ): void {
    if (!this.estExpiree(marque, now)) {
      return;
    }

    this.logger.warn(
      `emprunt_refuse id=${marque.empruntId} par=${marque.par} hub_user_id=${marque.hubUserId} expire_le=${marque.expireLe} point=${point}`,
    );

    throw new AuthException(
      'Hub assistance session has expired.',
      AuthExceptionCode.UNAUTHENTICATED,
    );
  }

  // VER-283 : la marque d'une session d'emprunt est gardée en Redis sous sa session, à la création (TTL de la marque).
  async marquerSession(
    sessionId: string,
    marque: VeridianEmpruntMarque,
  ): Promise<void> {
    await this.ecrire(this.cleSession(sessionId), marque);
  }

  // VER-283 : appelé seulement au refus d'une session cookie (aucune lecture sur le chemin heureux).
  // Une ligne par session et par minute : l'anti-répétition tient 60 s, le front réessaie.
  async journaliserRefusSession(
    sessionId: string,
    now: Date = new Date(),
  ): Promise<void> {
    const marque = await this.lire(this.cleSession(sessionId));

    if (!isDefined(marque)) {
      return;
    }

    const cle = `${CLE_PREFIXE}:refus-session:${sessionId}:${Math.floor(now.getTime() / 60000)}`;

    if (isDefined(await this.cacheStorage.get(cle))) {
      return;
    }

    await this.cacheStorage.set(cle, true, 60000);

    this.logger.warn(
      `emprunt_refuse point=session_cookie id=${marque.empruntId} par=${marque.par} hub_user_id=${marque.hubUserId} expire_le=${marque.expireLe}`,
    );
  }

  private cleSession(sessionId: string): string {
    return `session:${sessionId}`;
  }

  journaliserSession(
    marque: VeridianEmpruntMarque,
    sessionId: string,
    origine: string,
  ): void {
    this.logger.log(
      `emprunt_session id=${marque.empruntId} par=${marque.par} hub_user_id=${marque.hubUserId} expire_le=${marque.expireLe} session=${sessionId} origine=${origine}`,
    );
  }

  private jtiDe(token: string): string {
    const payload = this.jwtWrapperService.decode<{ jti?: string }>(token);

    return payload?.jti ?? '';
  }

  private async lire(
    cle: string,
  ): Promise<VeridianEmpruntMarque | undefined> {
    const marque = await this.cacheStorage.get<VeridianEmpruntMarque>(
      `${CLE_PREFIXE}:${cle}`,
    );

    return isDefined(marque) ? marque : undefined;
  }

  private async ecrire(
    cle: string,
    marque: VeridianEmpruntMarque,
  ): Promise<void> {
    const restant = Math.max(
      0,
      new Date(marque.expireLe).getTime() - Date.now(),
    );
    const dureeRefresh = ms(
      this.twentyConfigService.get('REFRESH_TOKEN_EXPIRES_IN'),
    );

    await this.cacheStorage.set<VeridianEmpruntMarque>(
      `${CLE_PREFIXE}:${cle}`,
      marque,
      dureeRefresh + restant,
    );
  }
}
