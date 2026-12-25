import { JobsOptions } from 'bullmq';

export const NOTIFICATION_QUEUE = 'notification-deliveries';
export const SEND_NOTIFICATION_JOB = 'send-notification';

export interface DeliveryJobPayload {
  organisationId: string;
  campaignId: string;
  contactId: string;
  deliveryId: string;
  idempotencyKey: string;
}

export function buildIdempotencyKey(
  campaignId: string,
  contactId: string,
): string {
  return `${campaignId}:${contactId}`;
}

/**
 * BullMQ v5 rejects custom jobId values containing ':'.
 * Convert the canonical `${campaignId}:${contactId}` key into a safe jobId.
 */
export function buildBullMqJobId(idempotencyKey: string): string {
  return idempotencyKey.replace(/:/g, '__');
}

export function buildDeduplicatedJobOptions(
  idempotencyKey: string,
  overrides: Omit<JobsOptions, 'jobId'> = {},
): JobsOptions {
  return {
    removeOnComplete: true,
    ...overrides,
    jobId: buildBullMqJobId(idempotencyKey),
  };
}
