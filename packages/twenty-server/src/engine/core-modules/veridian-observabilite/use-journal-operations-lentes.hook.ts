import { Logger } from '@nestjs/common';

import { Kind, type OperationDefinitionNode } from 'graphql';
import { type Plugin } from 'graphql-yoga';

// Une opération GraphQL lente se nomme dans le journal (23/12 : une requête /metadata de 44 s sans aucune trace).
// La durée totale couvre les plugins d'avant l'exécution (clé du cache d'opérations), la durée d'exécution le seul
// résolveur : l'écart dit où passe le temps. Seuil : VERIDIAN_GRAPHQL_LENT_MS (5000 par défaut).
const seuilMs = (env: NodeJS.ProcessEnv = process.env): number => {
  const valeur = Number(env.VERIDIAN_GRAPHQL_LENT_MS);

  return Number.isFinite(valeur) && valeur > 0 ? valeur : 5000;
};

type Mesure = { debut: number; operation?: string; champs?: string; executionMs?: number; espace?: string };

// oxlint-disable-next-line typescript/no-explicit-any
type Contexte = any;

export const useJournalOperationsLentes = (
  portee: string,
  options: { logger?: Pick<Logger, 'warn'>; maintenant?: () => number; env?: NodeJS.ProcessEnv } = {},
): Plugin => {
  const logger = options.logger ?? new Logger('VeridianGraphqlLent');
  const maintenant = options.maintenant ?? (() => performance.now());
  const mesures = new WeakMap<object, Mesure>();

  return {
    onRequest({ serverContext }: { serverContext: Contexte }) {
      if (serverContext?.req) {
        mesures.set(serverContext.req, { debut: maintenant() });
      }
    },
    onExecute({ args }: { args: Contexte }) {
      const mesure = args?.contextValue?.req ? mesures.get(args.contextValue.req) : undefined;
      const debutExecution = maintenant();
      const operation = (args?.document?.definitions ?? []).find(
        (definition: { kind: string }) => definition.kind === Kind.OPERATION_DEFINITION,
      ) as OperationDefinitionNode | undefined;

      if (mesure) {
        mesure.operation = args.operationName ?? operation?.name?.value ?? 'anonyme';
        mesure.champs = (operation?.selectionSet.selections ?? [])
          .map((selection) => (selection.kind === Kind.FIELD ? selection.name.value : selection.kind))
          .join(',');
        mesure.espace = args.contextValue?.workspace?.id;
      }

      return {
        onExecuteDone() {
          if (mesure) {
            mesure.executionMs = Math.round(maintenant() - debutExecution);
          }
        },
      };
    },
    onResponse({ serverContext }: { serverContext: Contexte }) {
      const mesure = serverContext?.req ? mesures.get(serverContext.req) : undefined;

      if (!mesure) {
        return;
      }

      const totalMs = Math.round(maintenant() - mesure.debut);

      if (totalMs < seuilMs(options.env)) {
        return;
      }

      logger.warn(
        `graphql_lent portee=${portee} operation=${mesure.operation ?? serverContext.req?.body?.operationName ?? '?'} ` +
          `champs=${mesure.champs ?? '?'} total_ms=${totalMs} execution_ms=${mesure.executionMs ?? 'aucune'} ` +
          `espace=${mesure.espace ?? '?'}`,
      );
    },
  };
};
