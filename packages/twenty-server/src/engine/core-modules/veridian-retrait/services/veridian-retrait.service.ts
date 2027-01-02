import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { IsNull, Like, type Repository } from 'typeorm';

import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import {
  type RetraitDemande,
  type RetraitMarque,
} from 'src/engine/core-modules/veridian-retrait/types/retrait.type';
import {
  RETRAIT_DELAI_MS,
  retraitKey,
  retraitKeyPattern,
} from 'src/engine/core-modules/veridian-retrait/veridian-retrait.constant';
import { WorkspaceService } from 'src/engine/core-modules/workspace/services/workspace.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';

type LinkValue = { retrait?: RetraitMarque } & Record<string, unknown>;

const markOf = (row: KeyValuePairEntity): RetraitMarque | undefined =>
  (row.value as unknown as LinkValue | null)?.retrait;

const hubTenantKey = (tenantId: string) => `veridian.hub_tenant:${tenantId}`;

// The tenant link carries the withdrawal: noted first, the space is cut next, and the link is renamed last. Renamed, the
// tenant is unknown to every other route and may receive a new space; any call cut halfway is finished by replaying it.
@Injectable()
export class VeridianRetraitService {
  private readonly logger = new Logger(VeridianRetraitService.name);

  constructor(
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository
    @InjectRepository(KeyValuePairEntity)
    private readonly keyValuePairRepository: Repository<KeyValuePairEntity>,
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    private readonly workspaceService: WorkspaceService,
  ) {}

  async noter(
    tenantId: string,
    { cause, hubUserId }: RetraitDemande,
    now = new Date(),
  ): Promise<
    | { status: 'not_found' | 'rien_a_garder' }
    | { status: 'deja_retire' | 'note'; purgeEligibleAt: string }
  > {
    const link = await this.findLink(tenantId);

    if (!link?.workspaceId) {
      const [retired] = await this.findRetired(tenantId);
      const mark = retired && markOf(retired);

      return mark
        ? { status: 'deja_retire', purgeEligibleAt: mark.purgeEligibleAt }
        : { status: 'not_found' };
    }

    const known = markOf(link);

    if (known) {
      return { status: 'note', purgeEligibleAt: known.purgeEligibleAt };
    }

    const workspace = await this.workspaceRepository.findOne({
      where: { id: link.workspaceId },
    });

    if (
      workspace?.activationStatus !== WorkspaceActivationStatus.ACTIVE &&
      workspace?.activationStatus !== WorkspaceActivationStatus.SUSPENDED
    ) {
      return { status: 'rien_a_garder' };
    }

    const retrait: RetraitMarque = {
      purgeEligibleAt: new Date(now.getTime() + RETRAIT_DELAI_MS).toISOString(),
      cause,
      hubUserId,
      etaitSuspendu:
        workspace.activationStatus === WorkspaceActivationStatus.SUSPENDED,
    };

    await this.writeValue(link, { ...this.valueOf(link), retrait });

    return { status: 'note', purgeEligibleAt: retrait.purgeEligibleAt };
  }

  async masquer(tenantId: string): Promise<void> {
    const link = await this.findLink(tenantId);

    if (link?.workspaceId && markOf(link)) {
      await this.keyValuePairRepository.update(link.id, {
        key: retraitKey(tenantId, link.workspaceId),
      });
    }
  }

  async demasquer(
    tenantId: string,
  ): Promise<
    | { status: 'not_found' | 'espace_remplace' }
    | { status: 'ok'; workspaceId: string; etaitSuspendu: boolean }
  > {
    const link = await this.findLink(tenantId);
    const [retired] = await this.findRetired(tenantId);
    const halfway = link && markOf(link);

    if (link && !halfway) {
      return { status: retired ? 'espace_remplace' : 'not_found' };
    }

    const row = halfway ? link : retired;
    const mark = row && markOf(row);

    if (!row?.workspaceId || !mark) {
      return { status: 'not_found' };
    }

    if (!halfway) {
      await this.keyValuePairRepository.update(row.id, {
        key: hubTenantKey(tenantId),
      });
    }

    return {
      status: 'ok',
      workspaceId: row.workspaceId,
      etaitSuspendu: mark.etaitSuspendu,
    };
  }

  async oublier(tenantId: string): Promise<void> {
    const link = await this.findLink(tenantId);

    if (link && markOf(link)) {
      const { retrait: _, ...value } = this.valueOf(link);

      await this.writeValue(link, value);
    }
  }

  async effacer(tenantId: string): Promise<boolean> {
    const retired = await this.findRetired(tenantId);

    for (const row of retired) {
      await this.eraseSpace(row);
    }

    return retired.length > 0;
  }

  private async eraseSpace(row: KeyValuePairEntity): Promise<void> {
    if (
      row.workspaceId &&
      (await this.workspaceRepository.exists({
        where: { id: row.workspaceId },
        withDeleted: true,
      }))
    ) {
      await this.workspaceService.deleteWorkspace(row.workspaceId);
    }

    await this.keyValuePairRepository.delete(row.id);
    this.logger.log(
      `veridian_retrait_efface ${row.workspaceId} cause=${markOf(row)?.cause ?? 'inconnue'}`,
    );
  }

  private findLink(tenantId: string) {
    return this.keyValuePairRepository.findOne({
      where: { key: hubTenantKey(tenantId), userId: IsNull() },
    });
  }

  private findRetired(tenantId: string) {
    return this.keyValuePairRepository.find({
      where: { key: Like(retraitKeyPattern(tenantId)), userId: IsNull() },
      order: { updatedAt: 'DESC' },
    });
  }

  private valueOf(row: KeyValuePairEntity): LinkValue {
    return (row.value ?? {}) as unknown as LinkValue;
  }

  private async writeValue(
    row: KeyValuePairEntity,
    value: LinkValue,
  ): Promise<void> {
    await this.keyValuePairRepository.update(row.id, {
      value: value as unknown as JSON,
    });
  }
}
