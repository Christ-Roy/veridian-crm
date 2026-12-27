import { BullMQDriver } from 'src/engine/core-modules/message-queue/drivers/bullmq.driver';
import { MESSAGE_QUEUE_WORKER_CONFIG } from 'src/engine/core-modules/message-queue/message-queue-worker-config.constant';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';

const mockWorker = jest.fn((..._args: unknown[]) => ({ on: jest.fn() }));

jest.mock('bullmq', () => ({
  Queue: jest.fn(() => ({ removeGlobalConcurrency: jest.fn(), setGlobalConcurrency: jest.fn() })),
  Worker: jest.fn((...args: unknown[]) => mockWorker(...args)),
  MetricsTime: { ONE_WEEK: 1 },
  PRIORITY_LIMIT: jest.requireActual('bullmq').PRIORITY_LIMIT,
}));
jest.mock('src/engine/core-modules/message-queue/drivers/fairness/fair-ticket-allocator', () => ({
  FairTicketAllocator: jest.fn(() => ({})),
}));

const verrou = (queue: MessageQueue, options?: { lockDuration?: number }) => {
  const driver = new BullMQDriver({} as never, {} as never, { get: jest.fn() } as never, {} as never);

  mockWorker.mockClear();
  driver.register(queue);
  driver.work(queue, async () => undefined, options);

  return (mockWorker.mock.calls[0][2] as { lockDuration: number }).lockDuration;
};

describe('verrou des jobs avec plusieurs workers', () => {
  it('aucune file ne lâche un job avant deux minutes de gel', () => {
    for (const queue of Object.values(MessageQueue)) {
      expect(verrou(queue, MESSAGE_QUEUE_WORKER_CONFIG[queue].workerOptions)).toBeGreaterThanOrEqual(120_000);
    }
  });

  it('une file sans réglage reçoit le plancher, un verrou plus long est gardé', () => {
    expect(verrou(MessageQueue.workspaceQueue)).toBe(120_000);
    expect(verrou(MessageQueue.workspaceQueue, { lockDuration: 600_000 })).toBe(600_000);
  });
});
