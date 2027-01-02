import { ApplicationInstallService } from 'src/engine/core-modules/application/application-install/application-install.service';
import { toApplicationLifecycleJobError } from 'src/engine/core-modules/application/application-install/utils/to-application-lifecycle-job-error.util';
import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { type MessageQueueJobProgressContext } from 'src/engine/core-modules/message-queue/interfaces/message-queue-job.interface';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { VeridianWorkspaceDeletionGuardService } from 'src/engine/core-modules/veridian-suppression/services/veridian-workspace-deletion-guard.service';

export type TriggerInstallApplicationJobData = {
  applicationRegistrationId: string;
  workspaceId: string;
};

@Processor(MessageQueue.workspaceQueue)
export class TriggerInstallApplicationJob {
  constructor(
    private readonly applicationInstallService: ApplicationInstallService,
    private readonly veridianWorkspaceDeletionGuardService: VeridianWorkspaceDeletionGuardService,
  ) {}

  @Process(TriggerInstallApplicationJob.name)
  async handle(
    data: TriggerInstallApplicationJobData,
    { updateProgress }: MessageQueueJobProgressContext,
  ): Promise<void> {
    try {
      await this.veridianWorkspaceDeletionGuardService.runUnlessBeingDeleted({
        workspaceId: data.workspaceId,
        task: TriggerInstallApplicationJob.name,
        callback: () =>
          this.applicationInstallService.installApplication({
            appRegistrationId: data.applicationRegistrationId,
            workspaceId: data.workspaceId,
            hasUserApprovedCapabilities: true,
            updateProgress,
          }),
      });
    } catch (error) {
      throw toApplicationLifecycleJobError(error);
    }
  }
}
