import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { ALL_METADATA_NAME } from 'twenty-shared/metadata';
import { type DataSource } from 'typeorm';

import {
  type KeptGesture,
  listGestures,
  restoreGesture,
} from 'src/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util';
import { tryShareWorkspaceMetadataLockInTransaction } from 'src/engine/core-modules/veridian-suppression/utils/workspace-metadata-lock.util';
import { getMetadataFlatEntityMapsKey } from 'src/engine/metadata-modules/flat-entity/utils/get-metadata-flat-entity-maps-key.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { WorkspaceMigrationRunnerService } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/services/workspace-migration-runner.service';

@Injectable()
export class VeridianCorbeilleService {
  constructor(
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
    private readonly workspaceMigrationRunnerService: WorkspaceMigrationRunnerService,
  ) {}

  async lister(workspaceId: string): Promise<KeptGesture[]> {
    return listGestures(
      this.coreDataSource,
      getWorkspaceSchemaName(workspaceId),
    );
  }

  async restaurer(workspaceId: string, gesture: string) {
    const restored = await this.coreDataSource.transaction(async (manager) => {
      await manager.query(`SET LOCAL lock_timeout = '8s'`);

      if (
        !(await tryShareWorkspaceMetadataLockInTransaction(
          manager,
          workspaceId,
        ))
      ) {
        return null;
      }

      return restoreGesture(
        manager,
        getWorkspaceSchemaName(workspaceId),
        workspaceId,
        gesture,
      );
    });

    if (restored === null) {
      return null;
    }

    await this.workspaceMigrationRunnerService.invalidateCache({
      workspaceId,
      allFlatEntityMapsKeys: Object.values(ALL_METADATA_NAME).map(
        getMetadataFlatEntityMapsKey,
      ),
      hasSchemaMetadataChanged: true,
      hasMorphRelationFieldChanged: true,
    });

    return restored;
  }
}
