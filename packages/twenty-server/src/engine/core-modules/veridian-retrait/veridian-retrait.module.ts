import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { VeridianRetraitService } from 'src/engine/core-modules/veridian-retrait/services/veridian-retrait.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { WorkspaceModule } from 'src/engine/core-modules/workspace/workspace.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([KeyValuePairEntity, WorkspaceEntity]),
    WorkspaceModule,
  ],
  providers: [VeridianRetraitService],
  exports: [VeridianRetraitService],
})
export class VeridianRetraitModule {}
