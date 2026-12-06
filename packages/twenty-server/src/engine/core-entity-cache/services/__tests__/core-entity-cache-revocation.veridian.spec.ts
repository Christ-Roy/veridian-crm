import { type DiscoveryService, type Reflector } from '@nestjs/core';

import { CoreEntityCacheProvider } from 'src/engine/core-entity-cache/interfaces/core-entity-cache-provider.service';
import { CORE_ENTITY_CACHE_KEY } from 'src/engine/core-entity-cache/decorators/core-entity-cache.decorator';
import { CoreEntityCacheService } from 'src/engine/core-entity-cache/services/core-entity-cache.service';
import {
  type CoreEntityCacheDataMap,
  type CoreEntityCacheKeyName,
} from 'src/engine/core-entity-cache/types/core-entity-cache-key.type';
import { type CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';

const ENTITY_ID = '40404040-0000-4000-8000-000000000000';
// Fenêtre de validité de la version locale (LOCAL_TTL_MS du service, 100 ms) : au-delà de 500 ms, l'ancienne mémoire de 500 ms ne sert plus.
const VERSION_WINDOW_MS = 100;

type CoreRowDatabase = { row: { id: string; status: string } | null };

// Redis partagé entre deux copies, sémantique de msetAndMdel et mdel du cache d'entités.
const createSharedRedis = () => {
  const store = new Map<string, string>();

  return {
    get: async (key: string) => {
      const raw = store.get(key);

      return raw === undefined ? undefined : JSON.parse(raw);
    },
    mget: async (keys: string[]) =>
      keys.map((key) => {
        const raw = store.get(key);

        return raw === undefined ? undefined : JSON.parse(raw);
      }),
    mset: async (entries: { key: string; value: unknown }[]) => {
      for (const { key, value } of entries) {
        store.set(key, JSON.stringify(value));
      }
    },
    mdel: async (keys: string[]) => {
      for (const key of keys) {
        store.delete(key);
      }
    },
  };
};

const providerClassKeyNames = new WeakMap<object, CoreEntityCacheKeyName>();

const createProvider = (keyName: CoreEntityCacheKeyName, database: CoreRowDatabase) => {
  class CoreRowProvider extends CoreEntityCacheProvider {
    computeForCache(entityId: string) {
      const row = database.row;

      return Promise.resolve(
        row === null ? null : ({ ...row, id: entityId } as unknown as CoreEntityCacheDataMap[typeof keyName]),
      );
    }
  }

  providerClassKeyNames.set(CoreRowProvider, keyName);

  return new CoreRowProvider();
};

const createCopy = async (
  sharedRedis: ReturnType<typeof createSharedRedis>,
  keyName: CoreEntityCacheKeyName,
  database: CoreRowDatabase,
): Promise<CoreEntityCacheService> => {
  const provider = createProvider(keyName, database);
  const discoveryService = {
    getProviders: () => [{ instance: provider }],
  } as unknown as DiscoveryService;
  const reflector = {
    get: (metadataKey: string, target: object) =>
      metadataKey === CORE_ENTITY_CACHE_KEY ? providerClassKeyNames.get(target) : undefined,
  } as unknown as Reflector;

  const service = new CoreEntityCacheService(
    sharedRedis as unknown as CacheStorageService,
    discoveryService,
    reflector,
  );

  await service.onModuleInit();

  return service;
};

describe('Écritures vues par toutes les copies, cache d\'entités du cœur (veridian)', () => {
  // Les timers sont faux globalement (jest.config.mjs) : la fenêtre réelle doit s'écouler.
  beforeEach(() => {
    jest.useRealTimers();
  });

  it('(c) suspension : un espace suspendu est vu par une autre copie dès l\'écriture rendue', async () => {
    const sharedRedis = createSharedRedis();
    const database: CoreRowDatabase = { row: { id: ENTITY_ID, status: 'ACTIVE' } };
    const writingCopy = await createCopy(sharedRedis, 'workspaceEntity', database);
    const otherCopy = await createCopy(sharedRedis, 'workspaceEntity', database);

    expect(await otherCopy.get('workspaceEntity', ENTITY_ID)).toMatchObject({ status: 'ACTIVE' });

    database.row = { id: ENTITY_ID, status: 'SUSPENDED' };
    await writingCopy.invalidate('workspaceEntity', ENTITY_ID);
    await new Promise((resolve) => setTimeout(resolve, VERSION_WINDOW_MS + 50));

    expect(await otherCopy.get('workspaceEntity', ENTITY_ID)).toMatchObject({ status: 'SUSPENDED' });
  });

  it('(a) retrait de membre : un membre retiré est vu absent par une autre copie dès l\'écriture rendue', async () => {
    const sharedRedis = createSharedRedis();
    const database: CoreRowDatabase = { row: { id: ENTITY_ID, status: 'ACTIVE' } };
    const writingCopy = await createCopy(sharedRedis, 'userWorkspaceEntity', database);
    const otherCopy = await createCopy(sharedRedis, 'userWorkspaceEntity', database);

    expect(await otherCopy.get('userWorkspaceEntity', ENTITY_ID)).not.toBeNull();

    database.row = null;
    await writingCopy.invalidate('userWorkspaceEntity', ENTITY_ID);
    await new Promise((resolve) => setTimeout(resolve, VERSION_WINDOW_MS + 50));

    expect(await otherCopy.get('userWorkspaceEntity', ENTITY_ID)).toBeNull();
  });
});
