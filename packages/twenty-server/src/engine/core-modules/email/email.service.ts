import { Injectable } from '@nestjs/common';

import { type SendMailOptions } from 'nodemailer';
import { v4 } from 'uuid';

import { EMAIL_SEND_RETRY_BACKOFF } from 'src/engine/core-modules/email/constants/email-send-retry-backoff.constant';
import { EmailSenderJob } from 'src/engine/core-modules/email/email-sender.job';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';

// Veridian : l'identifiant naît à la mise en file. Un mail repris après un arrêt ou un nouvel essai garde le même Message-ID,
// la boîte destinataire peut donc y voir un seul message ; sans lui, nodemailer en tire un neuf à chaque envoi.
const buildMessageId = (from: SendMailOptions['from']): string => {
  // nodemailer accepte une adresse, un objet, ou des listes imbriquées des deux.
  let premier: unknown = from;

  while (Array.isArray(premier)) {
    premier = premier[0];
  }

  const adresse =
    typeof premier === 'string'
      ? premier
      : (premier as { address?: string } | undefined)?.address;
  const domaine = adresse?.match(/@([a-z0-9.-]+)/i)?.[1] ?? 'veridian.site';

  return `<${v4()}@${domaine}>`;
};

@Injectable()
export class EmailService {
  constructor(
    @InjectMessageQueue(MessageQueue.emailQueue)
    private readonly messageQueueService: MessageQueueService,
  ) {}

  async send(sendMailOptions: SendMailOptions): Promise<void> {
    await this.messageQueueService.add<SendMailOptions>(
      EmailSenderJob.name,
      { messageId: buildMessageId(sendMailOptions.from), ...sendMailOptions },
      { retryLimit: 3, backoff: EMAIL_SEND_RETRY_BACKOFF, isSystemJob: true },
    );
  }
}
