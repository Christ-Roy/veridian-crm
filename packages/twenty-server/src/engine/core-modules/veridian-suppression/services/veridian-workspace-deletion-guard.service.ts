import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { tryShareWorkspaceMetadataLockInTransaction } from 'src/engine/core-modules/veridian-suppression/utils/workspace-metadata-lock.util';

@Injectable()
export class VeridianWorkspaceDeletionGuardService {
  private readonly logger = new Logger(
    VeridianWorkspaceDeletionGuardService.name,
  );

  constructor(
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
  ) {}

  // Outside a transaction the lock is released with the statement: this only asks, it holds nothing.
  async isBeingDeletedOrGone(workspaceId: string): Promise<boolean> {
    return !(await tryShareWorkspaceMetadataLockInTransaction(
      this.coreDataSource,
      workspaceId,
    ));
  }

  // Une tâche d'un espace supprimé s'arrête sans échec ni reprise ; toute autre erreur remonte telle quelle.
  async runUnlessBeingDeleted({
    workspaceId,
    task,
    callback,
  }: {
    workspaceId: string;
    task: string;
    callback: () => Promise<unknown>;
  }): Promise<void> {
    if (await this.isBeingDeletedOrGone(workspaceId)) {
      this.logStopped(task, workspaceId);

      return;
    }

    try {
      await callback();
    } catch (error) {
      if (!(await this.isBeingDeletedOrGone(workspaceId))) {
        throw error;
      }

      this.logStopped(task, workspaceId);
    }
  }

  private logStopped(task: string, workspaceId: string): void {
    this.logger.log(
      `veridian_tache_arretee ${task} : workspace ${workspaceId} is being deleted`,
    );
  }
}
