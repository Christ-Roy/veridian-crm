import { Module } from '@nestjs/common';

import { CoreEntityCacheModule } from 'src/engine/core-entity-cache/core-entity-cache.module';
import { WorkspaceDomainsModule } from 'src/engine/core-modules/domain/workspace-domains/workspace-domains.module';
import { VeridianFileHostService } from 'src/engine/core-modules/veridian-file-host/services/veridian-file-host.service';

@Module({
  imports: [CoreEntityCacheModule, WorkspaceDomainsModule],
  providers: [VeridianFileHostService],
  exports: [VeridianFileHostService],
})
export class VeridianFileHostModule {}
