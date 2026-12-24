import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

// Veridian (24/12/2026, parente) : le relais SMTP de Google Workspace reconnaît les adresses de sortie de nos nœuds
// (app-01, ovh-prod) sans identifiant. Un compte IMAP/SMTP d'utilisateur réglé sur ce relais, sécurité « NONE »
// (pas de STARTTLS, donc pas d'AUTH annoncée ni tentée par nodemailer), enverrait au nom de veridian.site depuis
// nos pods. Refusé par le nom, et par tout nom ou adresse qui résout vers ses adresses (CNAME, IP directe).
export const RELAIS_SMTP_GOOGLE = ['smtp-relay.gmail.com'];

export type Resolveur = (hote: string) => Promise<string[]>;

const resoudre: Resolveur = async (hote) => {
  if (isIP(hote)) {
    return [hote];
  }

  const [v4, v6] = await Promise.allSettled([
    dns.resolve4(hote),
    dns.resolve6(hote),
  ]);

  return [
    ...(v4.status === 'fulfilled' ? v4.value : []),
    ...(v6.status === 'fulfilled' ? v6.value : []),
  ];
};

const normaliser = (hote: string) =>
  hote.trim().toLowerCase().replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1');

// Vrai si l'hôte est le relais de Google. Si les adresses du relais ne se lisent pas, on refuse (fail-closed) :
// sans elles, un CNAME vers le relais passerait.
export const estRelaisSmtpGoogle = async (
  hote: string,
  resolveur: Resolveur = resoudre,
): Promise<boolean> => {
  const nom = normaliser(hote);

  if (RELAIS_SMTP_GOOGLE.includes(nom)) {
    return true;
  }

  const adressesRelais = (
    await Promise.all(RELAIS_SMTP_GOOGLE.map((relais) => resolveur(relais)))
  ).flat();

  if (adressesRelais.length === 0) {
    throw new Error(
      'Vérification du relais SMTP de Google impossible : ses adresses ne se résolvent pas',
    );
  }

  const adressesHote = await resolveur(nom);

  return adressesHote.some((adresse) => adressesRelais.includes(adresse));
};
