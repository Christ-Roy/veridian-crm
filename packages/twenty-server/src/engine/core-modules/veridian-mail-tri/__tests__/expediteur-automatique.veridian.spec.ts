import { MessageParticipantRole } from 'twenty-shared/types';

import { MessagingDeleteGroupEmailMessagesService } from 'src/modules/messaging/message-import-manager/services/messaging-delete-group-email-messages.service';
import { filterEmails } from 'src/modules/messaging/message-import-manager/utils/filter-emails.util';

const HUMAINES = ['contact', 'info', 'hello', 'support', 'service', 'help', 'team'];
const MACHINES = ['noreply', 'no-reply', 'do_not_reply', 'no.reply', 'boutique-noreply', 'NoReply', 'feedback', 'invite', 'invites', 'welcome', 'alerts', 'notification', 'notifications', 'news'];

const mail = (de: string, messageHeaders: unknown[] = []) => ({
  externalId: de,
  attachments: [],
  messageHeaders,
  participants: [
    { role: MessageParticipantRole.FROM, handle: de },
    { role: MessageParticipantRole.TO, handle: 'moi@atelier.example' },
  ],
});
const gardes = (...mails: unknown[]) =>
  filterEmails('moi@atelier.example', [], mails as never, [], true).map(({ externalId }) => externalId);

describe('mails écartés par « Exclure les emails de groupe »', () => {
  it.each(HUMAINES)("%s@ d'un client entre dans le CRM", (local) => {
    expect(gardes(mail(`${local}@boulangerie.example`))).toHaveLength(1);
  });

  it.each(MACHINES)('%s@ reste écarté', (local) => {
    expect(gardes(mail(`${local}@boutique.example`))).toHaveLength(0);
  });

  it('un envoi en masse depuis contact@ reste écarté par ses en-têtes', () => {
    expect(gardes(mail('contact@boutique.example', [{ name: 'List-Unsubscribe', value: '<https://x.example>' }]))).toHaveLength(0);
  });

  it('la suppression suit la même règle : contact@ reste, noreply@ part', async () => {
    const supprimer = jest.fn();
    const associations = [
      { id: '1', messageId: 'm1', messageExternalId: 'client' },
      { id: '2', messageId: 'm2', messageExternalId: 'machine' },
    ];
    const auteurs = [
      { messageId: 'm1', handle: 'contact@boulangerie.example' },
      { messageId: 'm2', handle: 'noreply@boutique.example' },
    ];
    const service = new MessagingDeleteGroupEmailMessagesService(
      {
        executeInWorkspaceContext: (f: () => unknown) => f(),
        getRepositoryWithoutPermissionChecks: (nom: string) => ({
          find: async () => (nom === 'messageParticipant' ? auteurs : associations),
        }),
      } as never,
      { deleteMessagesChannelMessageAssociationsAndRelatedOrphans: supprimer } as never,
    );

    await expect(service.deleteGroupEmailMessages('w', 'c')).resolves.toBe(1);
    expect(supprimer.mock.calls[0][0].messageExternalIds).toEqual(['machine']);
  });
});
