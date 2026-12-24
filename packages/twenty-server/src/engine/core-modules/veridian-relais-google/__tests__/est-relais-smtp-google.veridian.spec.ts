import {
  estRelaisSmtpGoogle,
  type Resolveur,
} from 'src/engine/core-modules/veridian-relais-google/utils/est-relais-smtp-google.util';

const RELAIS = ['142.250.27.28', '2a00:1450:400c:c0b::1c'];

const resolveur =
  (table: Record<string, string[]>): Resolveur =>
  async (hote) =>
    hote in table ? table[hote] : /^[\d.:a-f]+$/.test(hote) ? [hote] : [];

const dns = resolveur({
  'smtp-relay.gmail.com': RELAIS,
  'relais.exemple-client.fr': ['142.250.27.28'],
  'relais6.exemple-client.fr': ['2a00:1450:400c:c0b::1c'],
  'smtp.gmail.com': ['74.125.140.108'],
  'mail.exemple-client.fr': ['51.68.1.2'],
});

describe('estRelaisSmtpGoogle (Veridian, 24/12/2026)', () => {
  it.each([
    'smtp-relay.gmail.com',
    'SMTP-Relay.Gmail.com',
    'smtp-relay.gmail.com.',
    '  smtp-relay.gmail.com ',
  ])('refuse le relais par son nom : %s', async (hote) => {
    await expect(estRelaisSmtpGoogle(hote, dns)).resolves.toBe(true);
  });

  it.each([
    'relais.exemple-client.fr',
    'relais6.exemple-client.fr',
    '142.250.27.28',
    '[2a00:1450:400c:c0b::1c]',
  ])('refuse un nom ou une adresse qui mène au relais : %s', async (hote) => {
    await expect(estRelaisSmtpGoogle(hote, dns)).resolves.toBe(true);
  });

  it.each(['smtp.gmail.com', 'mail.exemple-client.fr', '51.68.1.2'])(
    'laisse passer un autre serveur : %s',
    async (hote) => {
      await expect(estRelaisSmtpGoogle(hote, dns)).resolves.toBe(false);
    },
  );

  it('refuse quand les adresses du relais ne se lisent pas (fail-closed)', async () => {
    await expect(
      estRelaisSmtpGoogle('mail.exemple-client.fr', resolveur({})),
    ).rejects.toThrow(/impossible/);
  });
});
