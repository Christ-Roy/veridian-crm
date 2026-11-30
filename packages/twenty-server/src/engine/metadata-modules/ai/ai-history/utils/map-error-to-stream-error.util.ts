import { AiException } from 'src/engine/metadata-modules/ai/ai.exception';

export const STREAM_EXECUTION_FAILED_CODE = 'STREAM_EXECUTION_FAILED';

const STREAM_ERROR_MESSAGE_MAX_LENGTH = 2000;

export type StreamErrorPayload = {
  code: string;
  message: string;
};

const truncateMessage = (message: string): string =>
  message.length > STREAM_ERROR_MESSAGE_MAX_LENGTH
    ? `${message.slice(0, STREAM_ERROR_MESSAGE_MAX_LENGTH)}…`
    : message;

// Le Hub refuse le moteur abonnement pour un appel automatique (VER-278, contrat §5.24.2) : 403 `initiative_utilisateur_requise`.
export const INITIATIVE_UTILISATEUR_REQUISE_CODE = 'INITIATIVE_UTILISATEUR_REQUISE';
export const INITIATIVE_UTILISATEUR_REQUISE_MESSAGE = "Cette action automatique demande une clé d'API.";
const HUB_REFUS_INITIATIVE = 'initiative_utilisateur_requise';

const estRefusInitiativeDuHub = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { statusCode, responseBody, message } = error as Record<string, unknown>;

  return (
    statusCode === 403 &&
    [responseBody, message].some(
      (valeur) => typeof valeur === 'string' && valeur.includes(HUB_REFUS_INITIATIVE),
    )
  );
};

// Le Hub refuse un appel quand aucune IA n'est branchée au compte (VER-278) : le code reste celui du Hub, sans réécriture.
// Twenty peut réécrire le statut en 400 : le code se lit dans le corps quel que soit le statut.
export const PAS_DE_BRANCHEMENT_CODE = 'pas_de_branchement';
const MESSAGE_PAS_DE_BRANCHEMENT = "Aucune IA n'est branchée à ce compte Veridian.";

const contientCodeDuHub = (error: unknown, code: string): boolean => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { responseBody, message } = error as Record<string, unknown>;

  return [responseBody, message].some(
    (valeur) => typeof valeur === 'string' && valeur.includes(code),
  );
};

export const mapErrorToStreamError = (error: unknown): StreamErrorPayload => {
  if (contientCodeDuHub(error, PAS_DE_BRANCHEMENT_CODE)) {
    return { code: PAS_DE_BRANCHEMENT_CODE, message: MESSAGE_PAS_DE_BRANCHEMENT };
  }

  if (estRefusInitiativeDuHub(error)) {
    return {
      code: INITIATIVE_UTILISATEUR_REQUISE_CODE,
      message: INITIATIVE_UTILISATEUR_REQUISE_MESSAGE,
    };
  }

  if (error instanceof AiException) {
    return { code: error.code, message: truncateMessage(error.message) };
  }

  return {
    code: STREAM_EXECUTION_FAILED_CODE,
    message: truncateMessage(
      error instanceof Error ? error.message : 'Stream execution failed',
    ),
  };
};
