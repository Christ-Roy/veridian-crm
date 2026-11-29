import { type InitiativeIa } from 'src/engine/core-modules/veridian-ia/utils/identite-ia.util';
import { WorkflowTriggerType } from 'src/modules/workflow/workflow-trigger/types/workflow-trigger.type';

// VER-278 : un run lancé par un clic (déclencheur MANUEL) est un geste de l'utilisateur ; événement base, planning,
// webhook ou run sans déclencheur connu sont automatiques (garde fermée).
export const resolveWorkflowAiAgentInitiative = (
  triggerType: WorkflowTriggerType | null,
): InitiativeIa =>
  triggerType === WorkflowTriggerType.MANUAL ? 'utilisateur' : 'automatique';
