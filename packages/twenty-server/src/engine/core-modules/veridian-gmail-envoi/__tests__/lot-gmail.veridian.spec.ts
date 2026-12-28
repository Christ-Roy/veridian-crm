import { ConnectedAccountProvider } from 'twenty-shared/types';

import { tailleDuLot } from 'src/engine/core-modules/veridian-gmail-envoi/utils/lot-gmail.util';
import { MessagingMessagesImportService } from 'src/modules/messaging/message-import-manager/services/messaging-messages-import.service';

const UNITES_PAR_MINUTE = 6000;
const UNITES_PAR_MAIL = 60;

describe('lot de mails demandé à Google', () => {
  it('tient sous la limite par boîte, avec de la place pour les autres lectures', () => {
    const lot = tailleDuLot(ConnectedAccountProvider.GOOGLE, 400);

    expect(lot * UNITES_PAR_MAIL).toBeLessThanOrEqual(UNITES_PAR_MINUTE * 0.95);
    expect(lot).toBeGreaterThanOrEqual(50);
  });

  it('un réglage plus petit reste, les autres fournisseurs gardent le lot natif', () => {
    expect(tailleDuLot(ConnectedAccountProvider.GOOGLE, 20)).toBe(20);
    expect(tailleDuLot(ConnectedAccountProvider.IMAP_SMTP_CALDAV, 400)).toBe(400);
    expect(tailleDuLot(ConnectedAccountProvider.MICROSOFT, 400)).toBe(400);
  });

  it.each([
    [ConnectedAccountProvider.GOOGLE, 90],
    [ConnectedAccountProvider.IMAP_SMTP_CALDAV, 400],
  ])('le service natif prend ce lot dans la file : %s', async (provider, attendu) => {
    const setPop = jest.fn().mockResolvedValue([]);
    const service = Object.create(MessagingMessagesImportService.prototype);

    Object.assign(service, {
      cacheStorage: { setPop },
      twentyConfigService: { get: () => 400 },
      workspaceOrmManager: { executeInWorkspaceContext: (f: () => unknown) => f() },
      messagingMonitoringService: { track: async () => undefined },
      messageChannelSyncStatusService: { markAsMessagesImportOngoing: async () => undefined, markAsMessageSyncCompleted: async () => undefined },
      logger: { error: jest.fn(), log: jest.fn() },
    });
    await service.processMessageBatchImport(
      { id: 'c', syncStage: 'MESSAGES_IMPORT_SCHEDULED', connectedAccountId: 'a' },
      { provider, handleAliases: [] },
      'w',
    );
    expect(setPop).toHaveBeenCalledWith('messages-to-import:w:c', attendu);
  });
});
