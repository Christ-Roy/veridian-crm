import { VeridianHubSsoController } from 'src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller';
import { VeridianAppsDeBaseService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-apps-de-base.service';

// Un espace neuf ne se rend qu'avec ses apps de base posées (23/12 : 42,7 s de /metadata pendant leur installation).
const WS = '6c916c20-cad0-4f71-bad1-96b0a87f6c6f';
const TENANT = '0b6f3f0e-6f5e-4d4b-9d0e-2d1b9d9b9a01';
const HUB_USER = '9a3c2b1d-1e2f-4a5b-8c7d-6e5f4a3b2c1d';

const service = (posees: number[], attendues = ['a', 'b', 'c']) => {
  const count = jest.fn(async () => (posees.length > 1 ? posees.shift() : posees[0]) ?? 0);
  let horloge = 0;
  const attendre = jest.fn(async (ms: number) => {
    horloge += ms;
  });
  const s = new VeridianAppsDeBaseService(
    { find: jest.fn(async () => attendues.map((id) => ({ id }))) } as never,
    { count } as never,
  );

  return { s, count, attendre, maintenant: () => horloge };
};

describe('apps de base posées avant de rendre un espace neuf', () => {
  it('rend dès que chaque app préinstallée a sa version', async () => {
    const { s, count, attendre, maintenant } = service([1, 2, 3]);

    await expect(s.attendrePosees(WS, { attendre, maintenant })).resolves.toEqual({
      posees: true,
      manquantes: 0,
      attenteMs: 2000,
    });
    expect(count).toHaveBeenCalledTimes(3);
    expect(attendre).toHaveBeenCalledTimes(2);
  });

  it('ne compte que les apps de cet espace, de ces enregistrements, déjà versionnées', async () => {
    const { s, count, attendre, maintenant } = service([3]);

    await s.attendrePosees(WS, { attendre, maintenant });
    const where = ((count.mock.calls[0] as unknown[])[0] as { where: Record<string, unknown> }).where;

    expect(where.workspaceId).toBe(WS);
    expect(JSON.stringify(where.applicationRegistrationId)).toContain('"a","b","c"');
    expect(JSON.stringify(where.version)).toMatch(/"not".*"isNull"/);
  });

  it('un retard ne bloque pas au-delà du délai et se dit', async () => {
    const { s, attendre, maintenant } = service([2]);

    await expect(s.attendrePosees(WS, { attendre, maintenant, delaiMs: 5000 })).resolves.toEqual({
      posees: false,
      manquantes: 1,
      attenteMs: 5000,
    });
  });

  it('aucune app préinstallée : rien à attendre', async () => {
    const { s, count, attendre, maintenant } = service([0], []);

    await expect(s.attendrePosees(WS, { attendre, maintenant })).resolves.toMatchObject({ posees: true });
    expect(count).not.toHaveBeenCalled();
  });

  const route = (created: boolean, attendrePosees: jest.Mock) => {
    const controller = Object.create(VeridianHubSsoController.prototype) as VeridianHubSsoController;
    const r = { code: 0, corps: {} as Record<string, unknown> };
    const response = {
      status: (code: number) => {
        r.code = code;

        return { json: (corps: Record<string, unknown>) => (r.corps = corps) };
      },
    };

    Object.assign(controller, {
      isAuthenticHubCall: () => true,
      veridianHubSsoService: {
        provisionTenant: jest.fn(async () => ({ status: 'ok', created, workspaceId: WS, ownerUserId: 'u', magicLink: 'm' })),
      },
      veridianAppsDeBaseService: { attendrePosees },
      logger: { warn: jest.fn(), log: jest.fn() },
    });

    return {
      r,
      appeler: () =>
        controller.provision(
          {
            body: {
              tenant_id: TENANT,
              owner_email: 'compte@example.com',
              workspace_name: 'x',
              plan: 'free',
              metadata: { hub_user_id: HUB_USER },
            },
          } as never,
          response as never,
        ),
    };
  };

  it('provision d’un espace neuf : la réponse attend ses apps et le dit', async () => {
    const attendrePosees = jest.fn(async () => ({ posees: true, manquantes: 0, attenteMs: 12000 }));
    const { r, appeler } = route(true, attendrePosees);

    await appeler();
    expect(attendrePosees).toHaveBeenCalledWith(WS);
    expect(r.code).toBe(200);
    expect(r.corps).toMatchObject({ base_apps_ready: true, workspace_id: WS, created: true });
  });

  it('lecture des apps en échec : l’espace est rendu, base_apps_ready à faux, jamais une erreur', async () => {
    const attendrePosees = jest.fn(async () => {
      throw new Error('base injoignable');
    });
    const { r, appeler } = route(true, attendrePosees);

    await appeler();
    expect(r.code).toBe(200);
    expect(r.corps).toMatchObject({ base_apps_ready: false, workspace_id: WS, created: true });
  });

  it('une app qui ne se pose jamais : rendu au délai avec base_apps_ready à faux', async () => {
    const { s, attendre, maintenant } = service([0]);

    await expect(s.attendrePosees(WS, { attendre, maintenant })).resolves.toMatchObject({ posees: false, manquantes: 3 });
  });

  it('provision d’un espace existant : aucune attente, contrat inchangé', async () => {
    const attendrePosees = jest.fn();
    const { r, appeler } = route(false, attendrePosees);

    await appeler();
    expect(attendrePosees).not.toHaveBeenCalled();
    expect(r.code).toBe(200);
    expect(r.corps).not.toHaveProperty('base_apps_ready');
  });
});
