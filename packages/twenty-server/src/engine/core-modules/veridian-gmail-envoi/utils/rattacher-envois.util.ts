import { Between, In, Like } from 'typeorm';

// Un envoi par une boîte du Hub est gardé à l'envoi sous un Message-ID à nous : Gmail réécrit le vrai. Quand une boîte
// synchronisée (IMAP) réimporte ce même mail, on lui rend ce Message-ID pour que la déduplication native par headerMessageId
// le fusionne au message sortant au lieu d'en créer un second (VER-296, 19/12/2026).
export const DOMAINE_ENVOI = 'envoi.veridian.site';
export const ENTETE_ENVOI = 'x-veridian-envoi';
export const FENETRE_SECOURS_MS = 5 * 60_000;
// Le secours ne regarde que les mails récents : un envoi se réimporte dans les minutes qui suivent, pas une première
// synchronisation de plusieurs années.
export const RECENT_MS = 48 * 3600_000;

const CLE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const messageIdEnvoi = (cle: string) => `<${cle}@${DOMAINE_ENVOI}>`;

type Participant = { role: string; handle: string | null };
type Entrant = {
  headerMessageId: string | null;
  subject: string | null;
  receivedAt: Date | null;
  participants: Participant[];
  messageHeaders?: { name: string; value: unknown }[];
};
type Sortant = { headerMessageId: string; subject: string | null; receivedAt: Date | null; messageParticipants?: Participant[] };
type DepotMessages = { find: (options: unknown) => Promise<Sortant[]> };

const minuscule = (h: string | undefined | null) => (h ?? '').trim().toLowerCase();
const adresses = (p: Participant[] | undefined, role: string) =>
  new Set((p ?? []).filter((x) => x.role?.toLowerCase() === role).map((x) => minuscule(x.handle)));

export const cleEnvoi = (m: Entrant): string | null => {
  const v = m.messageHeaders?.find((h) => h.name?.toLowerCase() === ENTETE_ENVOI)?.value;
  const cle = typeof v === 'string' ? v.trim() : '';

  return CLE.test(cle) ? cle : null;
};

export const rattacherEnvoisVeridian = async (
  messages: Entrant[],
  depot: DepotMessages,
  maintenant: number = Date.now(),
): Promise<number> => {
  let rattaches = 0;
  const sansCle: Entrant[] = [];

  for (const m of messages) {
    // Depuis la 2.77, une source autre que le mail arrive sans Message-ID : rien à rattacher.
    if (!m.headerMessageId || m.headerMessageId.endsWith(`@${DOMAINE_ENVOI}>`)) continue;
    const cle = cleEnvoi(m);

    if (cle) {
      m.headerMessageId = messageIdEnvoi(cle);
      rattaches++;
    } else if (m.receivedAt && m.subject && maintenant - new Date(m.receivedAt).getTime() < RECENT_MS) {
      sansCle.push(m);
    }
  }
  if (sansCle.length === 0) return rattaches;

  // Secours si l'en-tête s'est perdu : même expéditeur, même destinataire, même objet, à 5 minutes près.
  const dates = sansCle.map((m) => new Date(m.receivedAt as Date).getTime());
  const candidats = await depot.find({
    where: {
      headerMessageId: Like(`%@${DOMAINE_ENVOI}>`),
      subject: In([...new Set(sansCle.map((m) => m.subject))]),
      receivedAt: Between(new Date(Math.min(...dates) - FENETRE_SECOURS_MS), new Date(Math.max(...dates) + FENETRE_SECOURS_MS)),
    },
    relations: { messageParticipants: true },
  });

  for (const m of sansCle) {
    const de = minuscule([...adresses(m.participants, 'from')][0]);
    const a = adresses(m.participants, 'to');
    const t = new Date(m.receivedAt as Date).getTime();
    const sortant = candidats.find(
      (c) =>
        c.subject === m.subject &&
        c.receivedAt !== null &&
        Math.abs(new Date(c.receivedAt).getTime() - t) <= FENETRE_SECOURS_MS &&
        adresses(c.messageParticipants, 'from').has(de) &&
        [...adresses(c.messageParticipants, 'to')].every((x) => a.has(x)),
    );

    if (sortant) {
      m.headerMessageId = sortant.headerMessageId;
      rattaches++;
    }
  }

  return rattaches;
};
