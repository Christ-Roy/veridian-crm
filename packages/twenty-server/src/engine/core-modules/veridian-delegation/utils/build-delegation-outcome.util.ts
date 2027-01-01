import { isNonEmptyString } from '@sniptt/guards';

// CONTRAT-HUB §5.19.5 bis: what the Hub is told after an action in another app. Never a message, an address or a content.
export type DelegationOutcome = {
  statut: 'reussi' | 'lu' | 'refuse' | 'panne';
  code: string;
};

const CODE = /^[a-z0-9_]{1,40}$/;
// 403 on the calling app or its scope: our door is shut. Any other known code is about the person.
const DOOR_CODES = ['app_non_autorisee', 'portee_insuffisante'];
const INSTALLING_CODES = ['app_installing', 'app_install_failed'];

const findCode = (body: Record<string, unknown>): string | null => {
  const detail = body.detail as Record<string, unknown> | null | undefined;
  const candidates =
    body.error === 'refus_de_l_app'
      ? [detail?.code, detail?.error, body.reason, body.error]
      : [body.error, body.code];

  return (
    candidates.find(
      (candidate): candidate is string =>
        isNonEmptyString(candidate) && CODE.test(candidate),
    ) ?? null
  );
};

const isEverythingSkipped = (body: Record<string, unknown>): boolean => {
  const result = body.resultat as Record<string, unknown> | null | undefined;
  const skipped = Object.values(result?.skipped ?? {}).reduce<number>(
    (total, count) => total + (typeof count === 'number' ? count : 0),
    0,
  );

  return (
    skipped > 0 &&
    ['created', 'existing', 'updated', 'subscribed', 'inscrits'].every(
      (field) => !(Number(result?.[field] ?? 0) > 0),
    )
  );
};

export const buildDelegationOutcome = ({
  httpStatus,
  body,
  isReadOnly,
}: {
  httpStatus: number | undefined;
  body: Record<string, unknown>;
  isReadOnly: boolean;
}): DelegationOutcome => {
  if (httpStatus === undefined) {
    return { statut: 'panne', code: 'injoignable' };
  }

  const code = findCode(body);

  if (httpStatus === 401) {
    return { statut: 'panne', code: 'porte_401' };
  }

  if (httpStatus === 403 && (code === null || DOOR_CODES.includes(code))) {
    return { statut: 'panne', code: 'porte_403' };
  }

  if (code !== null && INSTALLING_CODES.includes(code)) {
    return { statut: 'refuse', code };
  }

  if (httpStatus >= 500) {
    return { statut: 'panne', code: 'http_5xx' };
  }

  if (httpStatus >= 300) {
    return { statut: 'refuse', code: code ?? `http_${httpStatus}` };
  }

  if (code === 'answer_invalid' || code === 'answer_too_large') {
    return { statut: 'panne', code: 'reponse_illisible' };
  }

  if (isReadOnly) {
    return { statut: 'lu', code: 'ok' };
  }

  return isEverythingSkipped(body)
    ? { statut: 'refuse', code: 'tout_ecarte' }
    : { statut: 'reussi', code: 'ok' };
};
