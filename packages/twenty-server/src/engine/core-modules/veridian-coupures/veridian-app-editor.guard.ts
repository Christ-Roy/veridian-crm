import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { isAppEditorRequestAllowedByVeridian } from 'src/engine/core-modules/veridian-coupures/is-app-editor-request-allowed-by-veridian.util';
import { AuthPrincipalRefusedException } from 'src/engine/guards/exceptions/auth-principal-refused.exception';
import { getRequestOrThrowWhenUnauthenticated } from 'src/engine/guards/utils/get-request-or-throw-when-unauthenticated.util';

@Injectable()
export class VeridianAppEditorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = getRequestOrThrowWhenUnauthenticated(context);

    if (!isDefined(request) || !isAppEditorRequestAllowedByVeridian(request)) {
      throw new AuthPrincipalRefusedException();
    }

    return true;
  }
}
