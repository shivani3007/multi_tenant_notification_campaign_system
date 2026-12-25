import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { CampaignsService } from '../src/campaigns/campaigns.service';
import { CampaignStatus } from '../src/campaigns/enums/campaign-status.enum';
import { ContactsService } from '../src/contacts/contacts.service';
import {
  ClaimResult,
  DeliveriesService,
} from '../src/deliveries/deliveries.service';
import { DeliveryProcessorService } from '../src/deliveries/delivery-processor.service';
import { DeliveryStatus } from '../src/deliveries/enums/delivery-status.enum';
import { DeliveryDocument } from '../src/deliveries/schemas/delivery.schema';
import {
  parseRetryAfterHeader,
  RateLimitError,
  TransientProviderError,
} from '../src/notifications/errors/notification-provider.errors';
import { NotificationProvider } from '../src/notifications/interfaces/notification-provider.interface';
import {
  computeExponentialBackoffMs,
  computeRetryDelayMs,
  decideRetryAction,
} from '../src/queue/retry-policy.util';

describe('Scenario 2: Retry Policy, Exponential Backoff, and Retry-After', () => {
  it('computes exponential backoff deterministically without jitter', () => {
    const options = {
      baseDelayMs: 1000,
      maxDelayMs: 60_000,
      jitterFn: () => 0,
    };

    expect(computeExponentialBackoffMs(1, options)).toBe(1000);
    expect(computeExponentialBackoffMs(2, options)).toBe(2000);
    expect(computeExponentialBackoffMs(3, options)).toBe(4000);
    expect(computeExponentialBackoffMs(4, options)).toBe(8000);
    expect(computeExponentialBackoffMs(10, options)).toBe(60_000);
  });

  it('parses Retry-After headers in both delta-seconds and HTTP-date formats', () => {
    const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
    expect(parseRetryAfterHeader('5', nowMs)).toBe(5000);
    expect(parseRetryAfterHeader('0', nowMs)).toBe(0);
    expect(parseRetryAfterHeader('2026-12-25T10:00:12.000Z', nowMs)).toBe(
      12_000,
    );
    expect(parseRetryAfterHeader('invalid', nowMs)).toBeNull();
    expect(parseRetryAfterHeader(undefined, nowMs)).toBeNull();
  });

  it('respects HTTP 429 Retry-After when longer than exponential backoff', () => {
    const error = new RateLimitError('Too Many Requests', '5', 5000);
    const delayMs = computeRetryDelayMs(1, error, {
      baseDelayMs: 1000,
      maxDelayMs: 60_000,
      jitterFn: () => 0,
    });

    expect(delayMs).toBe(5000);
  });

  it('keeps exponential backoff when it exceeds a short Retry-After header', () => {
    const error = new RateLimitError('Too Many Requests', '2', 2000);
    const delayMs = computeRetryDelayMs(3, error, {
      baseDelayMs: 1000,
      maxDelayMs: 60_000,
      jitterFn: () => 0,
    });

    expect(delayMs).toBe(4000);
  });

  it('retries up to 5 attempts and fails permanently on attempt 5', () => {
    const serverError = new TransientProviderError('HTTP 500');
    const baseOptions = {
      baseDelayMs: 1000,
      maxDelayMs: 60_000,
      jitterFn: () => 0,
      nowMs: 1_700_000_000_000,
    };

    for (let attempt = 1; attempt <= 4; attempt++) {
      const decision = decideRetryAction({
        ...baseOptions,
        attempt,
        maxAttempts: 5,
        error: serverError,
      });
      expect(decision.action).toBe('retry');
    }

    const finalDecision = decideRetryAction({
      ...baseOptions,
      attempt: 5,
      maxAttempts: 5,
      error: serverError,
    });
    expect(finalDecision).toEqual({
      action: 'fail',
      reason: 'HTTP 500',
    });
  });

  it('DeliveryProcessorService schedules RETRYING with Retry-After, then fails on attempt 5', async () => {
    const orgId = new Types.ObjectId();
    const campaignId = new Types.ObjectId();
    const contactId = new Types.ObjectId();
    const deliveryId = new Types.ObjectId();
    const idempotencyKey = `${campaignId.toString()}:${contactId.toString()}`;

    const state = {
      _id: deliveryId,
      organisationId: orgId,
      campaignId,
      contactId,
      idempotencyKey,
      status: DeliveryStatus.QUEUED,
      attempts: 0,
      maxAttempts: 5,
    };

    const providerErrors: Error[] = [
      new RateLimitError('Rate limited', '5', 5000),
      new TransientProviderError('Server error 500'),
      new TransientProviderError('Server error 500'),
      new TransientProviderError('Server error 500'),
      new TransientProviderError('Final server error 500'),
    ];
    let callIndex = 0;

    const provider: NotificationProvider = {
      send: jest.fn(async () => {
        const err = providerErrors[callIndex];
        callIndex += 1;
        throw err;
      }),
    };

    const campaignsService = {
      getStatusById: jest.fn(async () => ({
        status: CampaignStatus.RUNNING,
        messageTemplate: 'Hi {{name}}',
      })),
      syncCountersAndCheckCompletion: jest.fn(async () => null),
    } as unknown as CampaignsService;

    const contactsService = {
      findByIdForOrg: jest.fn(async () => ({
        _id: contactId,
        organisationId: orgId,
        name: 'Bob',
        email: 'bob@acme.test',
        optedOut: false,
        attributes: {},
      })),
    } as unknown as ContactsService;

    const deliveriesService = {
      claimForProcessing: jest.fn(async (): Promise<ClaimResult> => {
        state.status = DeliveryStatus.PROCESSING;
        state.attempts += 1;
        return {
          status: 'claimed',
          delivery: state as unknown as DeliveryDocument,
          recoveredFromStaleLock: false,
        };
      }),
      markRetrying: jest.fn(async () => {
        state.status = DeliveryStatus.RETRYING;
        return state;
      }),
      markFailed: jest.fn(async () => {
        state.status = DeliveryStatus.FAILED;
        return state;
      }),
    } as unknown as DeliveriesService;

    const configService = {
      get: jest.fn((key: string, defaultVal: unknown) => {
        if (key === 'RETRY_BASE_DELAY_MS') return 1000;
        if (key === 'RETRY_MAX_DELAY_MS') return 60_000;
        return defaultVal;
      }),
    } as unknown as ConfigService;

    const processor = new DeliveryProcessorService(
      campaignsService,
      contactsService,
      deliveriesService,
      provider,
      configService,
    );

    const payload = {
      organisationId: orgId.toString(),
      campaignId: campaignId.toString(),
      contactId: contactId.toString(),
      deliveryId: deliveryId.toString(),
      idempotencyKey,
    };

    const first = await processor.processDelivery(payload);
    expect(first.outcome).toBe('retry');
    if (first.outcome === 'retry') {
      expect(first.delayMs).toBeGreaterThanOrEqual(5000);
    }
    expect(state.status).toBe(DeliveryStatus.RETRYING);

    for (let i = 2; i <= 4; i++) {
      const res = await processor.processDelivery(payload);
      expect(res.outcome).toBe('retry');
      expect(state.attempts).toBe(i);
      expect(state.status).toBe(DeliveryStatus.RETRYING);
    }

    const fifth = await processor.processDelivery(payload);
    expect(fifth).toEqual({
      outcome: 'failed',
      reason: 'Final server error 500',
    });
    expect(state.attempts).toBe(5);
    expect(state.status).toBe(DeliveryStatus.FAILED);
  });
});
