import { type DiscoveryService, type Reflector } from '@nestjs/core';

import { type DataSource } from 'typeorm';

import { type CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { type TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { WORKSPACE_CACHE_KEY } from 'src/engine/workspace-cache/decorators/workspace-cache.decorator';
import { WorkspaceCacheProvider } from 'src/engine/workspace-cache/interfaces/workspace-cache-provider.service';
import {
  WORKSPACE_CACHE_VERSION_WINDOW_MS,
  WorkspaceCacheService,
} from 'src/engine/workspace-cache/services/workspace-cache.service';
import { type WorkspaceCacheMetricsService } from 'src/engine/workspace-cache/services/workspace-cache-metrics.service';
import { type WorkspaceCacheKeyName } from 'src/engine/workspace-cache/types/workspace-cache-key.type';

const WORKSPACE_ID = '20202020-0000-4000-8000-000000000000';
const ENTITY_ID = '30303030-0000-4000-8000-000000000000';
const REVOKED_AT = '2026-12-06T20:30:00.000Z';

type WorkspaceDatabase = { value: string | null };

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

const providerClassKeyNames = new WeakMap<object, WorkspaceCacheKeyName>();

// Une ligne par clé, la valeur vient de la base partagée par les deux copies.
const createProvider = (keyName: WorkspaceCacheKeyName, database: WorkspaceDatabase) => {
  class WorkspaceRowProvider extends WorkspaceCacheProvider<
    Record<string, unknown>
  > {
    computeForCache(): Record<string, unknown> {
      return { [ENTITY_ID]: { value: database.value } };
    }
  }

  providerClassKeyNames.set(WorkspaceRowProvider, keyName);

  return new WorkspaceRowProvider();
};

const createCopy = async (
  sharedRedis: ReturnType<typeof createSharedRedis>,
  keyName: WorkspaceCacheKeyName,
  database: WorkspaceDatabase,
): Promise<WorkspaceCacheService> => {
  const provider = createProvider(keyName, database);
  const discoveryService = {
    getProviders: () => [{ instance: provider }],
  } as unknown as DiscoveryService;
  const reflector = {
    get: (metadataKey: string, target: object) =>
      metadataKey === WORKSPACE_CACHE_KEY
        ? providerClassKeyNames.get(target)
        : undefined,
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

const readValue = async (
  copy: WorkspaceCacheService,
  keyName: WorkspaceCacheKeyName,
): Promise<unknown> => {
  const data = await copy.getOrRecompute(WORKSPACE_ID, [keyName]);

  const entries = (data as unknown as Record<string, Record<string, { value: unknown }> | undefined>)[keyName];

  return entries?.[ENTITY_ID]?.value;
};

// Écriture sur une copie, lecture immédiate sur l'autre : aucune attente.
const expectWriteVisibleOnOtherCopy = async (
  keyName: WorkspaceCacheKeyName,
  before: string,
  after: string | null,
) => {
  const sharedRedis = createSharedRedis();
  const database: WorkspaceDatabase = { value: before };
  const writingCopy = await createCopy(sharedRedis, keyName, database);
  const otherCopy = await createCopy(sharedRedis, keyName, database);

  try {
    expect(await readValue(otherCopy, keyName)).toBe(before);

    database.value = after;
    await writingCopy.invalidateAndRecompute(WORKSPACE_ID, [keyName]);

    await new Promise((resolve) => setTimeout(resolve, WORKSPACE_CACHE_VERSION_WINDOW_MS + 50));

    expect(await readValue(otherCopy, keyName)).toBe(after);
  } finally {
    writingCopy.onModuleDestroy();
    otherCopy.onModuleDestroy();
  }
};

describe('Écritures vues par toutes les copies (veridian)', () => {
  // Les timers sont faux globalement (jest.config.mjs) : la fenêtre réelle doit s'écouler.
  beforeEach(() => {
    jest.useRealTimers();
  });

  it('révocation de clé API : une copie voit la clé révoquée dès l\'écriture rendue', async () => {
    await expectWriteVisibleOnOtherCopy('apiKeyMap', 'active', REVOKED_AT);
  });

  it('(a) retrait de membre : la carte des membres est vue sans le membre dès l\'écriture rendue', async () => {
    await expectWriteVisibleOnOtherCopy('flatWorkspaceMemberMaps', 'member-1', null);
  });

  it('(b) changement de rôle : les permissions vues sont celles du nouveau rôle dès l\'écriture rendue', async () => {
    await expectWriteVisibleOnOtherCopy('rolesPermissions', 'role-lecture', 'role-admin');
  });
});
