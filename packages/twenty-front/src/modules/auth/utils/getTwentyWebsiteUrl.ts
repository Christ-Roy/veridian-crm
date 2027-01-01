type TwentyWebsitePage = 'terms' | 'privacy-policy';

// Veridian: we host and contract, so the terms a client accepts are ours, never twenty.com's.
const VERIDIAN_LEGAL_PAGES: Record<TwentyWebsitePage, string> = {
  terms: 'https://app.veridian.site/terms',
  'privacy-policy': 'https://veridian.site/confidentialite',
};

export const getTwentyWebsiteUrl = (
  _locale: string,
  page: TwentyWebsitePage,
): string => VERIDIAN_LEGAL_PAGES[page];
