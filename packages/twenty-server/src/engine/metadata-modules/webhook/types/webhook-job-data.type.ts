import { type MetadataEvent } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/types/metadata-event.type';

// Veridian : tiré une fois par événement, avant la première mise en file.
export type AvecLotEvenements = { lotEvenements?: string };

type WebhookJobBase = AvecLotEvenements & {
  targetUrl: string;
  eventName: string;
  workspaceId: string;
  webhookId: string;
  eventDate: Date;
  userId?: string;
  apiKeyId?: string;
  secret?: string;
};

export type CallWebhookJobData = WebhookJobBase & {
  objectMetadata: { id: string; nameSingular: string };
  workspaceMemberId?: string;
  applicationId?: string;
  // oxlint-disable-next-line typescript/no-explicit-any
  record: any;
  updatedFields?: string[];
};

export type CallMetadataWebhookJobData = WebhookJobBase & {
  event: MetadataEvent;
};

export type WebhookJobData = CallWebhookJobData | CallMetadataWebhookJobData;
