import { type ActorMetadata } from 'twenty-shared/types';
import { type WorkflowTriggerType } from 'src/modules/workflow/workflow-trigger/types/workflow-trigger.type';

import { type FlatApplication } from 'src/engine/core-modules/application/types/flat-application.type';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';

export type WorkflowExecutionContext = {
  isActingOnBehalfOfUser: boolean;
  initiator: ActorMetadata;
  authContext: WorkspaceAuthContext;
  application: FlatApplication;
  workflowId: string | undefined;
  // trigger type of the run's version: MANUAL is a click, the others are automatic (VER-278)
  triggerType: WorkflowTriggerType | null;
};
