import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { IsNull, Like, type Repository } from 'typeorm';

import { type ApiKeyEntity } from 'src/engine/core-modules/api-key/api-key.entity';
import { ApiKeyService } from 'src/engine/core-modules/api-key/services/api-key.service';
import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';
import {
  KeyValuePairEntity,
  KeyValuePairType,
} from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { RoleEntity } from 'src/engine/metadata-modules/role/role.entity';
import { RoleService } from 'src/engine/metadata-modules/role/role.service';
import { UserRoleService } from 'src/engine/permissions/role-assignment/user-role.service';

export const INTEGRATION_ROLE_UNIVERSAL_IDENTIFIER =
  '7e0b6f0a-5f0c-4d6e-9a53-2f5d1c8b4e71';
export const MAX_ACTIVE_API_KEYS = 20;

export const API_KEY_AUTHOR_PREFIX = 'veridian.api_key_author:';

const KEY_LIFETIME_YEARS = 100;

export type HubApiKey = {
  id: string;
  name: string;
  created_at: string;
  expires_at: string;
  // null: made on the CRM's own screen, which keeps no author.
  created_by: string | null;
};

type Refusal =
  | { status: 404; error: 'tenant_not_found' | 'key_not_found' }
  | { status: 403; error: 'not_an_admin' }
  | { status: 409; error: 'too_many_keys' }
  | { status: 423; error: 'workspace_suspended' };

type Actor = { hubTenantId: string; hubUserId: string };

// The Hub's « Clés API » page (VER-276, Robert 01/01/2027). The key opens one workspace, is returned once and never stored
// readable. Its own role: records only, no settings, no permanent deletion. The native Member role cannot carry a key.
@Injectable()
export class VeridianHubApiKeyService {
  private readonly logger = new Logger(VeridianHubApiKeyService.name);

  constructor(
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository
    @InjectRepository(KeyValuePairEntity)
    private readonly keyValuePairRepository: Repository<KeyValuePairEntity>,
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository
    @InjectRepository(RoleEntity)
    private readonly roleRepository: Repository<RoleEntity>,
    private readonly apiKeyService: ApiKeyService,
    private readonly roleService: RoleService,
    private readonly userRoleService: UserRoleService,
    private readonly applicationService: ApplicationService,
    private readonly cacheLockService: CacheLockService,
  ) {}

  async list(
    actor: Actor,
  ): Promise<Refusal | { status: 200; keys: HubApiKey[] }> {
    const access = await this.findAccess(actor);

    if ('error' in access) {
      return access;
    }

    const authors = new Map(
      (
        await this.keyValuePairRepository.find({
          where: {
            key: Like(`${API_KEY_AUTHOR_PREFIX}%`),
            workspaceId: access.workspaceId,
          },
        })
      ).map(({ key, value }) => [
        key.slice(API_KEY_AUTHOR_PREFIX.length),
        (value as unknown as { hubUserId?: string } | null)?.hubUserId ?? null,
      ]),
    );

    return {
      status: 200,
      keys: (await this.findActiveKeys(access.workspaceId)).map((apiKey) =>
        toHubKey(apiKey, authors.get(apiKey.id) ?? null),
      ),
    };
  }

  async create({
    name,
    ...actor
  }: Actor & { name: string }): Promise<
    Refusal | { status: 201; key: HubApiKey; token: string }
  > {
    const access = await this.findAccess(actor);

    if ('error' in access) {
      return access;
    }

    const { workspaceId, userId, suspended } = access;

    // Listing and revoking stay open: cutting a key must never wait for the workspace to come back.
    if (suspended) {
      return { status: 423, error: 'workspace_suspended' };
    }

    return this.cacheLockService.withLock(async () => {
      if (
        (await this.findActiveKeys(workspaceId)).length >= MAX_ACTIVE_API_KEYS
      ) {
        return { status: 409 as const, error: 'too_many_keys' as const };
      }

      const expiresAt = new Date();

      expiresAt.setFullYear(expiresAt.getFullYear() + KEY_LIFETIME_YEARS);

      const apiKey = await this.apiKeyService.create({
        name,
        expiresAt,
        workspaceId,
        roleId: await this.findOrCreateRoleId(workspaceId),
      });

      // Before the value leaves: a key nobody can be traced to would outlive its author's departure.
      try {
        await this.keyValuePairRepository.save({
          key: `${API_KEY_AUTHOR_PREFIX}${apiKey.id}`,
          workspaceId,
          userId,
          value: { hubUserId: actor.hubUserId } as unknown as JSON,
          type: KeyValuePairType.USER_VARIABLE,
        });
      } catch (error) {
        await this.apiKeyService.revoke(apiKey.id, workspaceId);
        throw error;
      }

      const generated = await this.apiKeyService.generateApiKeyToken(
        workspaceId,
        apiKey.id,
        expiresAt,
      );

      if (!generated) {
        throw new Error(`no token for api key ${apiKey.id}`);
      }

      this.log('created', workspaceId, actor.hubUserId, apiKey.id);

      return {
        status: 201 as const,
        key: toHubKey(apiKey, actor.hubUserId),
        token: generated.token,
      };
    }, `veridian-hub-api-key:${workspaceId}`);
  }

  async revoke({
    apiKeyId,
    ...actor
  }: Actor & { apiKeyId: string }): Promise<Refusal | { status: 200 }> {
    const access = await this.findAccess(actor);

    if ('error' in access) {
      return access;
    }

    const apiKey = await this.apiKeyService.findById(
      apiKeyId,
      access.workspaceId,
    );

    if (!apiKey) {
      return { status: 404, error: 'key_not_found' };
    }

    if (!this.apiKeyService.isRevoked(apiKey)) {
      await this.apiKeyService.revoke(apiKeyId, access.workspaceId);
      this.log('revoked', access.workspaceId, actor.hubUserId, apiKeyId);
    }

    return { status: 200 };
  }

  // Someone leaves the workspace: the keys they made from the Hub go with them, they may have kept a copy.
  async revokeAllOf(userId: string, workspaceId: string): Promise<void> {
    const authored = await this.keyValuePairRepository.find({
      where: {
        key: Like(`${API_KEY_AUTHOR_PREFIX}%`),
        workspaceId,
        userId,
      },
    });

    for (const { key } of authored) {
      const apiKeyId = key.slice(API_KEY_AUTHOR_PREFIX.length);
      const apiKey = await this.apiKeyService.findById(apiKeyId, workspaceId);

      if (apiKey && !this.apiKeyService.isRevoked(apiKey)) {
        await this.apiKeyService.revoke(apiKeyId, workspaceId);
        this.log('revoked_with_author', workspaceId, userId, apiKeyId);
      }
    }
  }

  // The Hub has already checked the person; the CRM checks again that they administer this very workspace.
  private async findAccess({
    hubTenantId,
    hubUserId,
  }: Actor): Promise<
    Refusal | { workspaceId: string; userId: string; suspended: boolean }
  > {
    const tenant = await this.keyValuePairRepository.findOne({
      where: { key: `veridian.hub_tenant:${hubTenantId}`, userId: IsNull() },
    });

    if (!tenant?.workspaceId) {
      return { status: 404, error: 'tenant_not_found' };
    }

    const { workspaceId } = tenant;
    const hubUser = await this.keyValuePairRepository.findOne({
      where: { key: `veridian.hub_user:${hubUserId}`, workspaceId: IsNull() },
    });
    const userWorkspace = hubUser?.userId
      ? await this.userWorkspaceRepository.findOne({
          where: { userId: hubUser.userId, workspaceId },
          relations: { workspace: true },
        })
      : null;

    if (!userWorkspace) {
      return { status: 403, error: 'not_an_admin' };
    }

    const roles = await this.userRoleService.getRolesByUserWorkspaces({
      userWorkspaceIds: [userWorkspace.id],
      workspaceId,
    });

    return roles.get(userWorkspace.id)?.[0]?.canUpdateAllSettings === true
      ? {
          workspaceId,
          userId: userWorkspace.userId,
          suspended:
            userWorkspace.workspace.activationStatus ===
            WorkspaceActivationStatus.SUSPENDED,
        }
      : { status: 403, error: 'not_an_admin' };
  }

  private async findActiveKeys(workspaceId: string): Promise<ApiKeyEntity[]> {
    return (
      await this.apiKeyService.findActiveByWorkspaceId(workspaceId)
    ).filter((apiKey) => this.apiKeyService.isActive(apiKey));
  }

  private async findOrCreateRoleId(workspaceId: string): Promise<string> {
    const existing = await this.roleRepository.findOne({
      where: {
        workspaceId,
        universalIdentifier: INTEGRATION_ROLE_UNIVERSAL_IDENTIFIER,
      },
    });

    if (existing) {
      return existing.id;
    }

    const { workspaceCustomFlatApplication } =
      await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
        { workspaceId },
      );
    const role = await this.roleService.createRole({
      workspaceId,
      ownerFlatApplication: workspaceCustomFlatApplication,
      input: {
        universalIdentifier: INTEGRATION_ROLE_UNIVERSAL_IDENTIFIER,
        label: 'Intégrations',
        description:
          'Clés API créées depuis Veridian : lit et écrit les fiches, sans les réglages ni la suppression définitive',
        icon: 'IconPlug',
        canUpdateAllSettings: false,
        canAccessAllTools: false,
        canAccessAllAgentChatChannels: false,
        canReadAllObjectRecords: true,
        canUpdateAllObjectRecords: true,
        canSoftDeleteAllObjectRecords: true,
        canDestroyAllObjectRecords: false,
        canBeAssignedToUsers: false,
        canBeAssignedToAgents: false,
        canBeAssignedToApiKeys: true,
      },
    });

    return role.id;
  }

  private log(
    outcome: string,
    workspaceId: string,
    by: string,
    apiKeyId: string,
  ) {
    this.logger.log(
      `hub_api_key ${JSON.stringify({ outcome, workspaceId, by, apiKeyId })}`,
    );
  }
}

const toHubKey = (
  {
    id,
    name,
    createdAt,
    expiresAt,
  }: Pick<ApiKeyEntity, 'id' | 'name' | 'createdAt' | 'expiresAt'>,
  createdBy: string | null,
): HubApiKey => ({
  id,
  name,
  created_at: new Date(createdAt).toISOString(),
  expires_at: new Date(expiresAt).toISOString(),
  created_by: createdBy,
});
