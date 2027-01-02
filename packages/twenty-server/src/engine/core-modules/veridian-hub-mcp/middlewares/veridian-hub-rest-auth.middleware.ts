import { Injectable, type NestMiddleware } from '@nestjs/common';

import { type NextFunction, type Request, type Response } from 'express';

import { markRequestAsAutomated } from 'src/engine/core-modules/veridian-corbeille/utils/is-automated-caller.util';
import { VeridianHubMcpAuthService } from 'src/engine/core-modules/veridian-hub-mcp/services/veridian-hub-mcp-auth.service';

const BEARER_PREFIX = 'Bearer ';

// REST and GraphQL (13/12/2026): a Hub app token (aud crm or twenty) is swapped for the member's own Twenty token before
// RestCoreMiddleware or GraphQLHydrateRequestFromTokenMiddleware read it. Any other token passes through untouched.
// Refusals are plain JSON, the shape the REST API already uses, never JSON-RPC.
@Injectable()
export class VeridianHubRestAuthMiddleware implements NestMiddleware {
  constructor(private readonly hubMcpAuthService: VeridianHubMcpAuthService) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const header = req.headers.authorization;

    if (!header?.startsWith(BEARER_PREFIX)) {
      next();

      return;
    }

    let result: Awaited<
      ReturnType<VeridianHubMcpAuthService['authenticateRest']>
    >;

    try {
      result = await this.hubMcpAuthService.authenticateRest(
        header.slice(BEARER_PREFIX.length).trim(),
        req.headers.host,
      );
    } catch (error) {
      // An unexpected failure goes to the Nest error path, never a request left hanging.
      next(error);

      return;
    }

    if (result.kind === 'not_hub') {
      next();

      return;
    }

    if (result.kind === 'refused') {
      res.status(result.status).json({
        statusCode: result.status,
        messages: [result.message],
        error: result.error,
      });

      return;
    }

    req.headers.authorization = `${BEARER_PREFIX}${result.accessToken}`;
    markRequestAsAutomated(req);
    next();
  }
}
