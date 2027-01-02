import { Module } from '@nestjs/common';

import { VeridianWorkspaceDeletionGuardService } from 'src/engine/core-modules/veridian-suppression/services/veridian-workspace-deletion-guard.service';

@Module({
  providers: [VeridianWorkspaceDeletionGuardService],
  exports: [VeridianWorkspaceDeletionGuardService],
})
export class VeridianSuppressionModule {}
