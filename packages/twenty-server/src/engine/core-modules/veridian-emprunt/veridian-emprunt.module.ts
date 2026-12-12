import { Global, Module } from '@nestjs/common';

import { JwtModule } from 'src/engine/core-modules/jwt/jwt.module';
import { VeridianEmpruntService } from 'src/engine/core-modules/veridian-emprunt/services/veridian-emprunt.service';

// Global : la marque d'emprunt est lue à l'échange, à la session, au renouvellement et à l'accès porteur.
@Global()
@Module({
  imports: [JwtModule],
  providers: [VeridianEmpruntService],
  exports: [VeridianEmpruntService],
})
export class VeridianEmpruntModule {}
