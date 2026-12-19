import { CustomException } from 'src/utils/custom-exception';

// Messages montrés tels quels dans le compositeur natif (le résolveur sendEmail rend userFriendlyMessage).
const MESSAGES: Record<string, string> = {
  envoi_non_configure: "L'envoi par Gmail (Veridian) n'est pas configuré sur ce serveur.",
  compte_sans_hub: "Ce compte n'est pas relié au Hub Veridian : reconnectez-vous par « Se connecter ».",
  non_relie: "Cette boîte Gmail n'est plus reliée : reliez-la à nouveau par « Connecter Gmail ».",
  needs_reauth: "Google demande d'autoriser à nouveau cette boîte : reliez-la par « Connecter Gmail ».",
  un_seul_destinataire: 'Un seul destinataire par envoi depuis Gmail (Veridian) : retirez les copies.',
  from_mismatch: "L'expéditeur ne correspond pas à la boîte Gmail reliée.",
  mime_trop_gros: 'Message trop lourd pour Gmail : allégez les pièces jointes.',
  mime_illisible: 'Message illisible par le Hub, réessayez.',
  quota_gmail_journalier: "Plafond journalier d'envoi Gmail atteint pour cette boîte : réessayez demain.",
  trop_d_envois: "Trop d'envois en peu de temps : un message s'écrit à la main, patientez quelques minutes.",
  envoi_manuel_seul:
    "Une boîte Gmail reliée par Veridian n'envoie que les messages écrits et validés à la main par la personne qui l'a reliée.",
  deconnexion_refusee: "Le Hub n'a pas pu révoquer cette boîte chez Google : elle reste reliée, réessayez.",
  brouillon_non_pris_en_charge: 'Les brouillons ne sont pas pris en charge pour une boîte reliée par Veridian.',
};

export class VeridianGmailException extends CustomException {
  constructor(code: string, statusCode = 503) {
    super(`veridian-gmail: ${code}`, code, {
      userFriendlyMessage: {
        id: `veridian.gmail.${code}`,
        message: MESSAGES[code] ?? "Le Hub Veridian n'a pas pu envoyer ce message, réessayez dans un instant.",
      },
      statusCode,
    });
  }
}
