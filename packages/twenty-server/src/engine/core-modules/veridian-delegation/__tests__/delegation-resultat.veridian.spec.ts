import { VeridianDelegationService } from 'src/engine/core-modules/veridian-delegation/services/veridian-delegation.service';
import { buildDelegationOutcome } from 'src/engine/core-modules/veridian-delegation/utils/build-delegation-outcome.util';

const HUB = 'https://hub.staging.veridian.site';
const TENANT = '4fb9fef0-1111-4222-8333-444444444444';
const JTI = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const RESULT_URL = `${HUB}/api/delegation/resultat`;

const answer = (status: number, body: unknown) => ({
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

const outcomeOf = (
  httpStatus: number | undefined,
  body: Record<string, unknown> = {},
  isReadOnly = false,
) => {
  const { statut, code } = buildDelegationOutcome({
    httpStatus,
    body,
    isReadOnly,
  });

  return `${statut} ${code}`;
};

const act = async (
  target: unknown,
  {
    outcomeAnswers = [answer(204, '')],
    jti = JTI as unknown,
    ...extra
  }: Record<string, unknown> & { outcomeAnswers?: unknown[] } = {},
) => {
  const sent: { body: string; headers: Record<string, string> }[] = [];

  global.fetch = jest.fn().mockImplementation(async (url, init) => {
    if (url === `${HUB}/api/delegation/jeton`) {
      return answer(200, {
        access_token: 'jeton-signe-par-le-hub-120-secondes',
        tenant_id: TENANT,
        url: 'https://notifuse.staging.veridian.site/api/veridian/actions',
        jti,
      });
    }

    const next =
      url === RESULT_URL
        ? outcomeAnswers[sent.push(init) - 1]
        : target;

    if (next instanceof Error) {
      throw next;
    }

    return next;
  }) as never;

  const result = await new VeridianDelegationService({
    read: jest.fn().mockResolvedValue('poignee'),
    forget: jest.fn(),
    findHubTenantId: jest.fn().mockResolvedValue(TENANT),
  } as never).act({
    userId: 'user-1',
    workspaceId: 'workspace-1',
    target: 'notifuse',
    action: 'contacts.importer',
    scope: 'notifuse:contacts.ecrire',
    isReadOnly: false,
    payload: { list_ids: ['l'], contacts: [{ email: 'a@exemple.fr' }] },
    idempotencyKey: 'geste-12345678',
    ...extra,
  });

  await new Promise((resolve) => setTimeout(resolve, 20));

  return { result, sent };
};

describe('résultat d une action rendu au Hub (CONTRAT-HUB §5.19.5 bis)', () => {
  beforeEach(() => {
    // Jest freezes time everywhere else here, and the outcome leaves in the background.
    jest.useRealTimers();
    process.env.HUB_URL = HUB;
    process.env.HUB_API_SECRET = 'secret-de-test';
  });

  it('classe chaque réponse dans un seul statut', () => {
    expect(outcomeOf(undefined)).toBe('panne injoignable');
    expect(outcomeOf(401, { error: 'jeton du Hub refusé' })).toBe(
      'panne porte_401',
    );
    expect(outcomeOf(403, { error: 'portee_insuffisante' })).toBe(
      'panne porte_403',
    );
    expect(outcomeOf(403, { error: 'portée insuffisante : x' })).toBe(
      'panne porte_403',
    );
    expect(outcomeOf(403, { error: 'non_membre' })).toBe('refuse non_membre');
    expect(outcomeOf(429, { error: 'quota' })).toBe('refuse quota');
    expect(outcomeOf(503, { error: 'echec' })).toBe('panne http_5xx');
    expect(outcomeOf(503, { error: 'app_installing' })).toBe(
      'refuse app_installing',
    );
    expect(
      outcomeOf(409, {
        error: 'refus_de_l_app',
        detail: { code: 'would_trigger' },
      }),
    ).toBe('refuse would_trigger');
    expect(outcomeOf(200, { error: 'answer_invalid' })).toBe(
      'panne reponse_illisible',
    );
    expect(outcomeOf(200, {}, true)).toBe('lu ok');
  });

  it('un lot tout écarté n est pas rangé, un lot déjà là l est', () => {
    const skipped = { desinscrit: 2 };

    expect(
      outcomeOf(200, { resultat: { created: 0, existing: 0, skipped } }),
    ).toBe('refuse tout_ecarte');
    expect(outcomeOf(200, { resultat: { inscrits: 0, skipped } })).toBe(
      'refuse tout_ecarte',
    );
    expect(
      outcomeOf(200, { resultat: { created: 0, existing: 1, skipped } }),
    ).toBe('reussi ok');
    expect(outcomeOf(200, { resultat: { id: 'liste' } })).toBe('reussi ok');
  });

  it('ne laisse jamais passer un message ni une adresse', () => {
    expect(outcomeOf(400, { error: 'a@exemple.fr est invalide' })).toBe(
      'refuse http_400',
    );
  });

  it('envoie le jti, le statut et le code, rien d autre, signés', async () => {
    const { result, sent } = await act(
      answer(401, { error: 'jeton du Hub refusé' }),
    );

    expect(result.status).toBe(401);
    expect(result).not.toHaveProperty('httpStatus');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0].body)).toEqual({
      jti: JTI,
      statut: 'panne',
      code: 'porte_401',
    });
    expect(sent[0].headers['X-Veridian-App']).toBe('crm');
    expect(sent[0].headers['X-Veridian-Hub-Signature']).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it('une page HTML rendue en 401 reste une porte fermée', async () => {
    const { sent } = await act(answer(401, '<html>'));

    expect(JSON.parse(sent[0].body).code).toBe('porte_401');
  });

  it('une simulation n est qu une lecture', async () => {
    const { sent } = await act(answer(200, { resultat: { created: 1 } }), {
      payload: { dry_run: true },
    });

    expect(JSON.parse(sent[0].body)).toMatchObject({ statut: 'lu' });
  });

  it('un seul rejeu si le Hub est en panne, aucun s il a répondu', async () => {
    const down = [answer(503, {}), new Error('timeout'), answer(204, '')];
    const answered = [answer(409, { error: 'deja_recu' }), answer(204, '')];

    expect(
      (await act(answer(200, {}), { outcomeAnswers: down })).sent,
    ).toHaveLength(2);
    expect(
      (await act(answer(200, {}), { outcomeAnswers: answered })).sent,
    ).toHaveLength(1);
  });

  it('sans jti, rien ne part', async () => {
    expect((await act(answer(200, {}), { jti: null })).sent).toEqual([]);
    expect((await act(answer(200, {}), { jti: 'abc' })).sent).toEqual([]);
  });

  it('un Hub muet ne retarde ni ne casse l action', async () => {
    const neverAnswers = new Promise(() => undefined);
    const { result } = await act(answer(200, { resultat: { created: 1 } }), {
      outcomeAnswers: [neverAnswers],
    });

    expect(result).toEqual({ status: 200, body: { resultat: { created: 1 } } });
  });
});
