import { type AgentResponseFormat } from 'twenty-shared/ai';

import { type InitiativeIa } from 'src/engine/core-modules/veridian-ia/utils/identite-ia.util';
import { type AgentRunInlineConfig } from 'src/engine/metadata-modules/ai/ai-agent-execution/types/agent-run-inline-config.type';
import { type AgentToolLoadingStrategy } from 'src/engine/metadata-modules/ai/ai-agent-execution/types/agent-tool-loading-strategy.type';

// What a suspended run needs to continue without its caller building it again.
// The caller's roles are left out and derived anew on each continuation; an inline scope is kept with the run
export type AgentRunPersonaSpec =
  | { agentId: string; inlineConfig?: never }
  | { agentId: null; inlineConfig: AgentRunInlineConfig };

export type AgentRunSpec = AgentRunPersonaSpec & {
  title: string;
  // who started the run: a member's gesture or an automatic trigger (VER-278). Kept with a suspended run; absent means automatic
  initiative?: InitiativeIa;
  baseSystemPrompt: string;
  // the caller's own instructions, after what the engine says about its pausing tools
  instructions: string | null;
  responseFormat?: AgentResponseFormat;
  capabilities: {
    // ask_question, request_form and propose_tool_call, answered from the conversation
    canAskHumans: boolean;
  };
  additionalExcludedToolNames?: string[];
  toolLoadingStrategy?: AgentToolLoadingStrategy;
};
