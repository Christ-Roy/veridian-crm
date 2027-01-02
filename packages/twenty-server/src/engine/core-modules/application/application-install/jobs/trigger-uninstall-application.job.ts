import { ApplicationUninstallRunnerService } from 'src/engine/core-modules/application/application-install/services/application-uninstall-runner.service';
import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { type MessageQueueJobProgressContext } from 'src/engine/core-modules/message-queue/interfaces/message-queue-job.interface';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { VeridianWorkspaceDeletionGuardService } from 'src/engine/core-modules/veridian-suppression/services/veridian-workspace-deletion-guard.service';

export type TriggerUninstallApplicationJobData = {
  universalIdentifier: string;
  workspaceId: string;
};

@Processor(MessageQueue.workspaceQueue)
export class TriggerUninstallApplicationJob {
  constructor(
    private readonly applicationUninstallRunnerService: ApplicationUninstallRunnerService,
    private readonly veridianWorkspaceDeletionGuardService: VeridianWorkspaceDeletionGuardService,
  ) {}

  @Process(TriggerUninstallApplicationJob.name)
  async handle(
    data: TriggerUninstallApplicationJobData,
    { updateProgress }: MessageQueueJobProgressContext,
  ): Promise<void> {
    await this.veridianWorkspaceDeletionGuardService.runUnlessBeingDeleted({
      workspaceId: data.workspaceId,
      task: TriggerUninstallApplicationJob.name,
      callback: () =>
        this.applicationUninstallRunnerService.uninstallApplication({
          ...data,
          updateProgress,
        }),
    });
  }
}
