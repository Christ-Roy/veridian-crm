import { getTwentyWebsiteUrl } from '@/auth/utils/getTwentyWebsiteUrl';

describe('getTwentyWebsiteUrl (Veridian)', () => {
  it.each(['en', 'fr-FR', 'pt-BR'])(
    'sends %s to the terms of the host, never to twenty.com',
    (locale) => {
      expect(getTwentyWebsiteUrl(locale, 'terms')).toBe(
        'https://app.veridian.site/terms',
      );
      expect(getTwentyWebsiteUrl(locale, 'privacy-policy')).toBe(
        'https://veridian.site/confidentialite',
      );
    },
  );
});
