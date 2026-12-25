import { APP_LOCALES } from 'twenty-shared/translations';

export type VeridianLocale = keyof typeof APP_LOCALES;

// Langue d'un compte né sans langue du Hub (contrat du Hub, 25/12/2026 : absent ou inconnu → « fr »).
export const LOCALE_PAR_DEFAUT_HUB: VeridianLocale = 'fr-FR';

const LOCALES = Object.keys(APP_LOCALES).filter(
  (locale) => locale !== 'pseudo-en',
) as VeridianLocale[];

// Le Hub envoie une étiquette BCP 47 réduite à la langue (« fr », « en ») ; une forme régionale (« fr-FR ») est
// admise et ramenée à sa langue. Rendu : la langue Twenty correspondante, ou undefined si rien ne correspond.
export const localeDuHub = (valeur: unknown): VeridianLocale | undefined => {
  if (typeof valeur !== 'string') {
    return undefined;
  }

  const langue = valeur.trim().toLowerCase().split(/[-_]/)[0];

  if (!/^[a-z]{2,3}$/.test(langue)) {
    return undefined;
  }

  return LOCALES.find(
    (locale) => locale.split('-')[0].toLowerCase() === langue,
  );
};
