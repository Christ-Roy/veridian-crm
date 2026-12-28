import { FlushCacheCommand } from 'src/engine/core-modules/cache-storage/commands/flush-cache.command';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';

// 28/12/2026 : un déploiement pendant la première lecture d'une boîte a vidé la liste de ses 14 755 mails ; la boîte s'est dite à jour, vide.
describe('la vidange du cache au déploiement', () => {
  const vides = async (options?: Record<string, string>) => {
    const noms: string[] = [];
    const espion = jest
      .spyOn(CacheStorageService.prototype, 'flushByPattern')
      .mockImplementation(async function (this: { namespace: string }) {
        noms.push(this.namespace);
      } as never);
    const commande = new FlushCacheCommand({} as never, { get: () => '' } as never);

    Object.assign(commande, { logger: { log: jest.fn(), error: jest.fn() } });
    await commande.run([], options);
    espion.mockRestore();

    return noms;
  };

  it('garde les mails et les rendez-vous qui restent à lire', async () => {
    const noms = await vides();

    expect(noms).not.toContain('module:messaging');
    expect(noms).not.toContain('module:calendar');
  });

  it('vide toujours le vrai cache', async () => {
    expect(await vides()).toEqual(expect.arrayContaining(['engine:workspace', 'engine:core-entity', 'module:workflow']));
  });

  it('nommés, ils se vident encore', async () => {
    expect(await vides({ namespace: 'module:messaging' })).toEqual(['module:messaging']);
  });
});
