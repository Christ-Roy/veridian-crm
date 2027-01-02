import { Module } from '@nestjs/common';

import { VeridianCorbeilleService } from 'src/engine/core-modules/veridian-corbeille/services/veridian-corbeille.service';
import { WorkspaceMigrationRunnerModule } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/workspace-migration-runner.module';

@Module({
  imports: [WorkspaceMigrationRunnerModule],
  providers: [VeridianCorbeilleService],
  exports: [VeridianCorbeilleService],
})
export class VeridianCorbeilleModule {}
