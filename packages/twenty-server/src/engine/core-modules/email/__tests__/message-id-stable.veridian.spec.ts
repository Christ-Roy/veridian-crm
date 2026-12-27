import { type SendMailOptions } from 'nodemailer';

import { EmailService } from 'src/engine/core-modules/email/email.service';

jest.mock('src/engine/core-modules/message-queue/services/message-queue.service', () => ({
  MessageQueueService: class MessageQueueService {},
}));

const poser = async (options: SendMailOptions) => {
  const add = jest.fn(async (..._args: unknown[]) => undefined);

  await new EmailService({ add } as never).send(options);

  return add.mock.calls[0][1] as SendMailOptions;
};

describe('identifiant de mail stable d un essai à l autre', () => {
  it('chaque mail porte son Message-ID dès la mise en file, au domaine de l expéditeur', async () => {
    const premier = await poser({ from: 'Veridian <noreply@veridian.site>', to: 'x@example.com' });
    const second = await poser({ from: { name: 'Veridian', address: 'noreply@veridian.site' }, to: 'x@example.com' });

    expect(premier.messageId).toMatch(/^<[0-9a-f-]{36}@veridian\.site>$/);
    expect(second.messageId).toMatch(/^<[0-9a-f-]{36}@veridian\.site>$/);
    expect(second.messageId).not.toBe(premier.messageId);
  });

  it('un Message-ID donné par l appelant est gardé', async () => {
    expect((await poser({ from: 'noreply@veridian.site', messageId: '<a@b.c>' })).messageId).toBe('<a@b.c>');
  });
});
