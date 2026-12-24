import { Logger } from '@nestjs/common';

// Veridian (24/12/2026) : ligne lue par l'alerte Loki vrd-crm-code-refuse (veridian-cluster/plateforme/alertes).
// Ordre des champs et préfixe fixes : changés, l'alerte devient muette. Gardé par ligne-refus-code.veridian.spec.ts.
export const ligneRefusCode = ({
  workspaceId,
  applicationUniversalIdentifier,
  logicFunctionId,
  workflowId,
}: {
  workspaceId: string;
  applicationUniversalIdentifier: string;
  logicFunctionId?: string | null;
  workflowId?: string | null;
}): string =>
  `VERIDIAN_CODE_REFUSE workspace=${workspaceId} application=${applicationUniversalIdentifier} logicFunction=${logicFunctionId ?? 'étape-code'} workflow=${workflowId ?? '-'}`;

// Un journal propre, pas celui de l'instance : des specs construisent l'exécuteur sans son constructeur.
const journal = new Logger('VeridianCodeRefuse');

export const journaliserRefusCode = (
  champs: Parameters<typeof ligneRefusCode>[0],
): void => journal.warn(ligneRefusCode(champs));
