import { ApplicationUpgradeService } from 'src/engine/core-modules/application/application-upgrade/application-upgrade.service';
import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { type MessageQueueJobProgressContext } from 'src/engine/core-modules/message-queue/interfaces/message-queue-job.interface';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { VeridianWorkspaceDeletionGuardService } from 'src/engine/core-modules/veridian-suppression/services/veridian-workspace-deletion-guard.service';

export type TriggerUpgradeApplicationJobData = {
  applicationRegistrationId: string;
  targetVersion: string;
  workspaceId: string;
};

@Processor(MessageQueue.workspaceQueue)
export class TriggerUpgradeApplicationJob {
  constructor(
    private readonly applicationUpgradeService: ApplicationUpgradeService,
    private readonly veridianWorkspaceDeletionGuardService: VeridianWorkspaceDeletionGuardService,
  ) {}

  @Process(TriggerUpgradeApplicationJob.name)
  async handle(
    data: TriggerUpgradeApplicationJobData,
    { updateProgress }: MessageQueueJobProgressContext,
  ): Promise<void> {
    await this.veridianWorkspaceDeletionGuardService.runUnlessBeingDeleted({
      workspaceId: data.workspaceId,
      task: TriggerUpgradeApplicationJob.name,
      callback: () =>
        this.applicationUpgradeService.upgradeApplication({
          appRegistrationId: data.applicationRegistrationId,
          targetVersion: data.targetVersion,
          workspaceId: data.workspaceId,
          updateProgress,
        }),
    });
  }
}
