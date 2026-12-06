import { type DiscoveryService, type Reflector } from '@nestjs/core';

import { type DataSource } from 'typeorm';

import { type FlatApiKey } from 'src/engine/core-modules/api-key/types/flat-api-key.type';
import { type CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { type TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { WORKSPACE_CACHE_KEY } from 'src/engine/workspace-cache/decorators/workspace-cache.decorator';
import { WorkspaceCacheProvider } from 'src/engine/workspace-cache/interfaces/workspace-cache-provider.service';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';
import { type WorkspaceCacheMetricsService } from 'src/engine/workspace-cache/services/workspace-cache-metrics.service';

const WORKSPACE_ID = '20202020-0000-4000-8000-000000000000';
const API_KEY_ID = '30303030-0000-4000-8000-000000000000';
const REVOKED_AT = '2026-12-06T20:30:00.000Z';

type ApiKeyDatabase = { revoked: boolean };

class ApiKeyMapProvider extends WorkspaceCacheProvider<
  Record<string, FlatApiKey>
> {
  constructor(private readonly database: ApiKeyDatabase) {
    super();
  }

  computeForCache(): Record<string, FlatApiKey> {
    return {
      [API_KEY_ID]: {
        revokedAt: this.database.revoked ? REVOKED_AT : null,
      } as unknown as FlatApiKey,
    };
  }
}

// Redis partagé entre deux copies : même sémantique que PUBLISH_WORKSPACE_CACHE_SCRIPT et msetAndMdel.
const createSharedRedis = () => {
  const store = new Map<string, string>();

  return {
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
    msetAndMdel: async ({
      entries,
      keysToDelete,
    }: {
      entries: { key: string; value: unknown }[];
      keysToDelete: string[];
    }) => {
      for (const { key, value } of entries) {
        store.set(key, JSON.stringify(value));
      }
      for (const key of keysToDelete) {
        store.delete(key);
      }
    },
    runScript: async ({ keys, args }: { keys: string[]; args: string[] }) => {
      const published: number[] = [];
      let argumentIndex = 1;

      for (let index = 0; index < keys.length; index += 2) {
        const expectedHash = args[argumentIndex];
        const hashToPublish = args[argumentIndex + 1];
        const data = args[argumentIndex + 2];

        argumentIndex += 3;

        if ((store.get(keys[index]) ?? '') === expectedHash) {
          store.set(keys[index], hashToPublish);
          if (data !== '') {
            store.set(keys[index + 1], data);
          }
          published.push(1);
        } else {
          published.push(0);
        }
      }

      return published;
    },
  };
};

const createCopy = async (
  sharedRedis: ReturnType<typeof createSharedRedis>,
  database: ApiKeyDatabase,
): Promise<WorkspaceCacheService> => {
  const provider = new ApiKeyMapProvider(database);
  const discoveryService = {
    getProviders: () => [{ instance: provider }],
  } as unknown as DiscoveryService;
  const reflector = {
    get: (metadataKey: string) =>
      metadataKey === WORKSPACE_CACHE_KEY ? 'apiKeyMap' : undefined,
  } as unknown as Reflector;
  const metricsService = {
    start: () => undefined,
    stop: () => undefined,
    recordEviction: () => undefined,
    recordPackingRun: () => undefined,
    recordRecompute: () => undefined,
    recordRedisWrite: () => undefined,
    recordUnpacking: () => undefined,
  } as unknown as WorkspaceCacheMetricsService;
  const twentyConfigService = {
    get: () => 3600,
  } as unknown as TwentyConfigService;

  const service = new WorkspaceCacheService(
    sharedRedis as unknown as CacheStorageService,
    {} as DataSource,
    discoveryService,
    reflector,
    metricsService,
    twentyConfigService,
  );

  await service.onModuleInit();

  return service;
};

describe('Révocation propagée à toutes les copies (veridian)', () => {
  it('une copie voit une clé révoquée par une autre copie dès l\'écriture rendue', async () => {
    const sharedRedis = createSharedRedis();
    const database: ApiKeyDatabase = { revoked: false };
    const revokingCopy = await createCopy(sharedRedis, database);
    const otherCopy = await createCopy(sharedRedis, database);

    try {
      const { apiKeyMap: keysBeforeRevocation } =
        await otherCopy.getOrRecompute(WORKSPACE_ID, ['apiKeyMap']);

      expect(keysBeforeRevocation[API_KEY_ID]?.revokedAt).toBeNull();

      database.revoked = true;
      await revokingCopy.invalidateAndRecompute(WORKSPACE_ID, ['apiKeyMap']);

      const { apiKeyMap: keysAfterRevocation } =
        await otherCopy.getOrRecompute(WORKSPACE_ID, ['apiKeyMap']);

      expect(keysAfterRevocation[API_KEY_ID]?.revokedAt).not.toBeNull();
    } finally {
      revokingCopy.onModuleDestroy();
      otherCopy.onModuleDestroy();
    }
  });
});
