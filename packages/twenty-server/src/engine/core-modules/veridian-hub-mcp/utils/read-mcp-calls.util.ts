import { isNonEmptyString } from '@sniptt/guards';

import { EXECUTE_TOOL_TOOL_NAME } from 'src/engine/core-modules/tool-provider/tools/execute-tool.tool';

// Tools shown next to an organisation's name: without the signed tenant_id, a person with two organisations would read the
// figures of the wrong one. They are refused instead of falling back on the default workspace.
const TENANT_BOUND_TOOLS = new Set(['apercu_espace']);

// CONTRAT-MCP §3 (01/01/2027): a read says so by its name; anything else, unknown tools included, counts as a write.
const READ_TOOLS = new Set(['api_lire', 'apercu_espace']);
const READ_VERBS = new Set([
  'get',
  'list',
  'find',
  'search',
  'group',
  'learn',
  'load',
]);
const WRITE_VERBS = new Set([
  'create',
  'update',
  'delete',
  'remove',
  'send',
  'write',
  'add',
  'install',
  'restore',
  'run',
  'execute',
  'import',
  'merge',
]);

type ToolCall = {
  method?: unknown;
  params?: { name?: unknown; arguments?: unknown };
};

// A generic tool is judged on the tool it runs.
const readCalledToolNames = (body: unknown): string[] =>
  (Array.isArray(body) ? body : [body])
    .filter((call: ToolCall | undefined) => call?.method === 'tools/call')
    .map(({ params }: ToolCall) =>
      params?.name === EXECUTE_TOOL_TOOL_NAME
        ? (params.arguments as { toolName?: unknown } | undefined)?.toolName
        : params?.name,
    )
    .map((name) => (isNonEmptyString(name) ? name : ''));

const isRead = (toolName: string): boolean => {
  const words = toolName.split('_');

  return (
    READ_TOOLS.has(toolName) ||
    (READ_VERBS.has(words[0]) && !words.some((word) => WRITE_VERBS.has(word)))
  );
};

export const callsTenantBoundTool = (body: unknown): boolean =>
  readCalledToolNames(body).some((name) => TENANT_BOUND_TOOLS.has(name));

export const callsWriteTool = (body: unknown): boolean =>
  readCalledToolNames(body).some((name) => !isRead(name));
