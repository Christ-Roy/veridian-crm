import {
  buildHubEmpruntUrl,
  shouldImpersonateThroughHub,
} from '@/veridian-emprunt/utils/buildHubEmpruntUrl';

describe('emprunt par le Hub depuis le panneau d’administration du CRM', () => {
  it('un autre espace passe par le Hub, le même espace reste natif', () => {
    expect(
      shouldImpersonateThroughHub({
        currentWorkspaceId: 'a',
        targetWorkspaceId: 'b',
      }),
    ).toBe(true);
    expect(
      shouldImpersonateThroughHub({
        currentWorkspaceId: 'a',
        targetWorkspaceId: 'a',
      }),
    ).toBe(false);
  });

  it('ouvre l’écran Clients du Hub sur l’adresse du compte', () => {
    expect(
      buildHubEmpruntUrl('https://app.veridian.site', ' client@exemple.fr '),
    ).toBe(
      'https://app.veridian.site/dashboard/admin/clients?q=client%40exemple.fr',
    );
  });

  it('ne garde que l’origine du Hub (pas de chemin injecté)', () => {
    expect(
      buildHubEmpruntUrl(
        'https://app.veridian.site/autre/chemin?x=1',
        'a@b.fr',
      ),
    ).toBe('https://app.veridian.site/dashboard/admin/clients?q=a%40b.fr');
  });

  it('rien sans Hub, sans adresse, ou sur un Hub non https', () => {
    expect(buildHubEmpruntUrl(null, 'a@b.fr')).toBeNull();
    expect(buildHubEmpruntUrl('https://app.veridian.site', '')).toBeNull();
    expect(
      buildHubEmpruntUrl('https://app.veridian.site', undefined),
    ).toBeNull();
    expect(buildHubEmpruntUrl('http://hub.example.com', 'a@b.fr')).toBeNull();
    expect(buildHubEmpruntUrl('pas une adresse', 'a@b.fr')).toBeNull();
  });
});
