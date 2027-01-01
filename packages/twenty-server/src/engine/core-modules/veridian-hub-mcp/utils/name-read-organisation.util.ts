import { type Request } from 'express';
import { isDefined } from 'twenty-shared/utils';

export type HubOrganisation = { tenant_id: string; nom: string };

const ORGANISATION_META_KEY = 'veridian/organisation';

type RequestWithOrganisation = Request & {
  veridianOrganisation?: HubOrganisation;
};

export const rememberReadOrganisation = (
  request: Request,
  organisation: HubOrganisation,
): void => {
  (request as RequestWithOrganisation).veridianOrganisation = organisation;
};

// CONTRAT-MCP §3: the person has several organisations and named none, so the answer says which one was read. The tool's own
// result is left as it is.
export const nameReadOrganisation = <T>(response: T, request: Request): T => {
  const organisation = (request as RequestWithOrganisation)
    .veridianOrganisation;
  const result = (response as { result?: unknown } | undefined)?.result;

  if (
    !isDefined(organisation) ||
    !isDefined(result) ||
    typeof result !== 'object'
  ) {
    return response;
  }

  return {
    ...response,
    result: {
      ...result,
      _meta: {
        ...(result as { _meta?: Record<string, unknown> })._meta,
        [ORGANISATION_META_KEY]: organisation,
      },
    },
  };
};
