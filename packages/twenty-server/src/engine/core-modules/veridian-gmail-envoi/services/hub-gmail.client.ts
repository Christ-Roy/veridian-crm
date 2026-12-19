import { Injectable, Logger } from '@nestjs/common';

// Client du Mail Gateway du Hub (veridian-hub/docs/CONTRAT-MAIL.md §4.1), comme Notifuse : jeton `mcps_` d'un compte de service
// plateforme de portée mail:envoi, par client_credentials, gardé jusqu'à une minute de son expiration ; un 401 en reprend un neuf,
// une fois. Le jeton Google ne quitte jamais le Hub.

export type CompteGmail = {
  email: string;
  type: string;
  account_id: string;
  needs_reauth: boolean;
  plafond_jour?: number;
};

export type ComptesGmail = { comptes: CompteGmail[]; limite: number | null };

export class HubGmailErreur extends Error {
  constructor(
    readonly code: string,
    readonly statut: number,
  ) {
    super(code);
  }
}

const AGENT = 'veridian-crm-hubmail/1.0';

type Config = { base: string; clientId: string; clientSecret: string };

@Injectable()
export class HubGmailClient {
  private readonly logger = new Logger(HubGmailClient.name);
  private jeton: string | null = null;
  private expire = 0;

  fetchImpl: typeof fetch = (...a) => fetch(...a);
  maintenant: () => number = () => Date.now();

  config(): Config | null {
    const base = process.env.HUB_URL?.trim().replace(/\/+$/, '');
    const clientId = process.env.HUB_MAIL_CLIENT_ID?.trim();
    const clientSecret = process.env.HUB_MAIL_CLIENT_SECRET?.trim();

    return base && clientId && clientSecret ? { base, clientId, clientSecret } : null;
  }

  hubBase(): string | null {
    return process.env.HUB_URL?.trim().replace(/\/+$/, '') || null;
  }

  private exigerConfig(): Config {
    const c = this.config();

    if (!c) throw new HubGmailErreur('envoi_non_configure', 503);

    return c;
  }

  private async obtenirJeton(c: Config, neuf: boolean): Promise<string> {
    if (!neuf && this.jeton && this.maintenant() < this.expire) return this.jeton;
    const corps = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: c.clientId,
      client_secret: c.clientSecret,
      scope: 'mail:envoi',
    });
    let r: Response;

    try {
      r = await this.fetchImpl(`${c.base}/api/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': AGENT },
        body: corps.toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HubGmailErreur('hub_injoignable', 503);
    }
    const t = (await r.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;

    if (!r.ok || !t?.access_token) {
      this.logger.error(`Jeton du compte de service mail refusé par le Hub (HTTP ${r.status})`);
      throw new HubGmailErreur('hub_jeton_refuse', 503);
    }
    this.jeton = t.access_token;
    this.expire = this.maintenant() + Math.max(120, t.expires_in ?? 600) * 1000 - 60_000;

    return this.jeton;
  }

  private async appeler(methode: 'GET' | 'POST', chemin: string, corps?: unknown) {
    const c = this.exigerConfig();

    for (let essai = 0; essai < 2; essai++) {
      const jeton = await this.obtenirJeton(c, essai > 0);
      let r: Response;

      try {
        r = await this.fetchImpl(`${c.base}${chemin}`, {
          method: methode,
          headers: {
            authorization: `Bearer ${jeton}`,
            'user-agent': AGENT,
            ...(corps ? { 'content-type': 'application/json' } : {}),
          },
          body: corps ? JSON.stringify(corps) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new HubGmailErreur('hub_injoignable', 503);
      }
      if (r.status === 401 && essai === 0) {
        this.jeton = null;
        continue;
      }

      return { statut: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
    }
    throw new HubGmailErreur('hub_jeton_refuse', 503);
  }

  async comptes(hubUserId: string): Promise<ComptesGmail> {
    const { statut, json } = await this.appeler('GET', `/api/mail/gmail/comptes?hub_user_id=${encodeURIComponent(hubUserId)}`);

    if (statut === 404) return { comptes: [], limite: null };
    if (statut !== 200 || !Array.isArray(json.comptes)) throw new HubGmailErreur('hub_indisponible', 503);

    return {
      comptes: (json.comptes as CompteGmail[]).filter((x) => x?.email && x?.account_id),
      limite: typeof json.limite === 'number' ? json.limite : null,
    };
  }

  // Révoque chez Google puis efface au Hub ; 404 non_relie : déjà partie (ou pas à elle), rien à faire de plus.
  async deconnecter(hubUserId: string, accountId: string): Promise<void> {
    const { statut, json } = await this.appeler('POST', '/api/mail/gmail/deconnecter', { hub_user_id: hubUserId, account_id: accountId });

    if (statut === 200 || statut === 204 || statut === 404) return;
    this.logger.error(`Déconnexion Gmail refusée par le Hub (HTTP ${statut} ${String(json.error ?? '')})`);
    throw new HubGmailErreur('deconnexion_refusee', 503);
  }

  async envoyer(p: { hubUserId: string; accountId: string; mime: Buffer; idempotencyKey: string }) {
    const { statut, json } = await this.appeler('POST', '/api/mail/gmail/envoyer', {
      hub_user_id: p.hubUserId,
      account_id: p.accountId,
      raw_mime_base64: p.mime.toString('base64'),
      idempotency_key: p.idempotencyKey,
      app_source: 'crm',
    });

    if (statut === 200) {
      return {
        message_id: String(json.message_id ?? ''),
        sent_at: String(json.sent_at ?? ''),
        idempotent_replay: json.idempotent_replay === true,
      };
    }
    const code = typeof json.error === 'string' ? json.error : 'hub_indisponible';

    if ([404, 412, 413, 422, 429].includes(statut)) throw new HubGmailErreur(code, statut);
    this.logger.error(`Envoi Gmail refusé par le Hub (HTTP ${statut} ${code})`);
    throw new HubGmailErreur(statut === 400 ? 'requete_refusee' : 'hub_indisponible', statut === 400 ? 422 : 503);
  }
}
