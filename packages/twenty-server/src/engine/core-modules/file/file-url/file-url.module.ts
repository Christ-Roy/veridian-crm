import { Module } from '@nestjs/common';

import { JwtModule } from 'src/engine/core-modules/jwt/jwt.module';
import { VeridianFileHostModule } from 'src/engine/core-modules/veridian-file-host/veridian-file-host.module';

import { FileUrlService } from './file-url.service';

@Module({
  imports: [JwtModule, VeridianFileHostModule],
  providers: [FileUrlService],
  exports: [FileUrlService],
})
export class FileUrlModule {}
