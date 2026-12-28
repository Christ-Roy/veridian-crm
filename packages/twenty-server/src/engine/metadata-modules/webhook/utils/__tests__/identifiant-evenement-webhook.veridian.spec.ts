import { type WebhookJobData } from 'src/engine/metadata-modules/webhook/types/webhook-job-data.type';
import { identifiantEvenementWebhook } from 'src/engine/metadata-modules/webhook/utils/identifiant-evenement-webhook.util';

const evenement = (surcharge: object = {}) =>
  ({
    targetUrl: 'https://exemple.test/crochet',
    webhookId: 'w1',
    workspaceId: 'e1',
    eventName: 'company.updated',
    eventDate: new Date('2026-12-28T03:30:00.000Z'),
    secret: 'secret-de-test',
    lotEvenements: 'lot-1',
    objectMetadata: { id: 'o1', nameSingular: 'company' },
    record: { id: 'r1', updatedAt: '2026-12-28T03:29:59.120Z' },
    ...surcharge,
  }) as unknown as WebhookJobData;

describe('identifiant stable d’un événement de webhook', () => {
  const reference = identifiantEvenementWebhook(evenement());

  it('ne change pas quand l’envoi est rejoué, même après un passage par la file', () => {
    const rejoue = evenement({ eventDate: new Date('2026-12-28T03:32:10.000Z') });

    expect(identifiantEvenementWebhook(rejoue)).toBe(reference);
    expect(
      identifiantEvenementWebhook(JSON.parse(JSON.stringify(rejoue))),
    ).toBe(reference);
  });

  it('deux événements au contenu identique ont deux identifiants', () => {
    expect(
      identifiantEvenementWebhook(evenement({ lotEvenements: 'lot-2' })),
    ).not.toBe(reference);
  });

  it('change pour une autre modification, un autre webhook ou un autre événement', () => {
    const autres = [
      { record: { id: 'r1', updatedAt: '2026-12-28T03:29:59.121Z' } },
      { webhookId: 'w2' },
      { eventName: 'company.deleted' },
    ].map((s) => identifiantEvenementWebhook(evenement(s)));

    expect(new Set([reference, ...autres]).size).toBe(4);
  });

  it('ne dépend pas du secret', () => {
    expect(identifiantEvenementWebhook(evenement({ secret: 'autre' }))).toBe(
      reference,
    );
  });
});
