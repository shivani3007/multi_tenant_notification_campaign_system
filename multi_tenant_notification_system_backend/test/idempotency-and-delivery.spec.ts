import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { CampaignsService } from '../src/campaigns/campaigns.service';
import { CampaignStatus } from '../src/campaigns/enums/campaign-status.enum';
import { evaluateContactEligibility } from '../src/common/utils/template-renderer.util';
import { ContactsService } from '../src/contacts/contacts.service';
import {
  ClaimResult,
  DeliveriesService,
} from '../src/deliveries/deliveries.service';
import { DeliveryProcessorService } from '../src/deliveries/delivery-processor.service';
import { DeliveryStatus } from '../src/deliveries/enums/delivery-status.enum';
import { DeliveryDocument } from '../src/deliveries/schemas/delivery.schema';
import { MockNotificationProvider } from '../src/notifications/mock-notification.provider';
import {
  buildBullMqJobId,
  buildIdempotencyKey,
  DeliveryJobPayload,
} from '../src/queue/queue.constants';

interface InMemoryDelivery {
  _id: Types.ObjectId;
  organisationId: Types.ObjectId;
  campaignId: Types.ObjectId;
  contactId: Types.ObjectId;
  idempotencyKey: string;
  status: DeliveryStatus;
  attempts: number;
  maxAttempts: number;
  skipReason?: string;
  providerMessageId?: string;
  renderedMessage?: string;
}

function createHarness(options: {
  campaignStatus?: CampaignStatus;
  messageTemplate?: string;
  optedOut?: boolean;
  attributes?: Record<string, string>;
}) {
  const orgId = new Types.ObjectId();
  const campaignId = new Types.ObjectId();
  const contactId = new Types.ObjectId();
  const deliveryId = new Types.ObjectId();
  const idempotencyKey = buildIdempotencyKey(
    campaignId.toString(),
    contactId.toString(),
  );

  const state: InMemoryDelivery = {
    _id: deliveryId,
    organisationId: orgId,
    campaignId,
    contactId,
    idempotencyKey,
    status: DeliveryStatus.QUEUED,
    attempts: 0,
    maxAttempts: 5,
  };

  const campaignStatus = options.campaignStatus ?? CampaignStatus.RUNNING;
  const messageTemplate =
    options.messageTemplate ??
    'Hello {{name}}, your appointment is scheduled for {{date}}.';

  const contact = {
    _id: contactId,
    organisationId: orgId,
    name: 'Alice Example',
    email: 'alice@acme.test',
    optedOut: options.optedOut ?? false,
    attributes: options.attributes ?? { date: '2027-01-15' },
  };

  const provider = new MockNotificationProvider();
  provider.configure({ randomFn: () => 0.1 }); // always immediate success

  const campaignsService = {
    getStatusById: jest.fn(async () => ({
      status: campaignStatus,
      messageTemplate,
    })),
    syncCountersAndCheckCompletion: jest.fn(async () => null),
  } as unknown as CampaignsService;

  const contactsService = {
    findByIdForOrg: jest.fn(async () => contact),
  } as unknown as ContactsService;

  const deliveriesService = {
    claimForProcessing: jest.fn(async (): Promise<ClaimResult> => {
      if (state.status === DeliveryStatus.SENT) {
        return {
          status: 'already_sent',
          delivery: state as unknown as DeliveryDocument,
        };
      }
      if (state.status === DeliveryStatus.PROCESSING) {
        return {
          status: 'already_processing',
          delivery: state as unknown as DeliveryDocument,
        };
      }
      if (
        state.status === DeliveryStatus.QUEUED ||
        state.status === DeliveryStatus.RETRYING
      ) {
        state.status = DeliveryStatus.PROCESSING;
        state.attempts += 1;
        return {
          status: 'claimed',
          delivery: state as unknown as DeliveryDocument,
          recoveredFromStaleLock: false,
        };
      }
      return {
        status: 'terminal',
        delivery: state as unknown as DeliveryDocument,
      };
    }),
    markSent: jest.fn(
      async (
        _id: Types.ObjectId,
        providerMessageId: string,
        renderedMessage: string,
      ) => {
        state.status = DeliveryStatus.SENT;
        state.providerMessageId = providerMessageId;
        state.renderedMessage = renderedMessage;
        return state;
      },
    ),
    markSkipped: jest.fn(async (_id: Types.ObjectId, reason: string) => {
      state.status = DeliveryStatus.SKIPPED;
      state.skipReason = reason;
      return state;
    }),
    markCancelled: jest.fn(async (_id: Types.ObjectId, reason?: string) => {
      state.status = DeliveryStatus.CANCELLED;
      state.skipReason = reason ?? 'Campaign cancelled';
      return state;
    }),
    releaseClaimForPause: jest.fn(async () => {
      state.status = DeliveryStatus.QUEUED;
      state.attempts = Math.max(0, state.attempts - 1);
      return state;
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
    get: jest.fn((_key: string, defaultVal: unknown) => defaultVal),
  } as unknown as ConfigService;

  const processor = new DeliveryProcessorService(
    campaignsService,
    contactsService,
    deliveriesService,
    provider,
    configService,
  );

  const payload: DeliveryJobPayload = {
    organisationId: orgId.toString(),
    campaignId: campaignId.toString(),
    contactId: contactId.toString(),
    deliveryId: deliveryId.toString(),
    idempotencyKey,
  };

  return { processor, provider, state, payload, contact };
}

describe('Scenario 1 (Duplicate Delivery Prevention) & Scenario 4 (Opt-Out)', () => {
  it('Scenario 1: executes the same delivery job twice sequentially but sends only once', async () => {
    const { processor, provider, state, payload } = createHarness({});

    const first = await processor.processDelivery(payload);
    const second = await processor.processDelivery(payload);

    expect(first.outcome).toBe('sent');
    expect(second.outcome).toBe('duplicate_skipped');
    expect(provider.getActualSendCount()).toBe(1);
    expect(state.status).toBe(DeliveryStatus.SENT);
    expect(state.attempts).toBe(1);
  });

  it('Scenario 1: handles concurrent duplicate executions with only one actual delivery', async () => {
    const { processor, provider, payload } = createHarness({});

    const [first, second] = await Promise.all([
      processor.processDelivery(payload),
      processor.processDelivery(payload),
    ]);

    expect([first.outcome, second.outcome].sort()).toEqual([
      'in_flight',
      'sent',
    ]);
    expect(provider.getActualSendCount()).toBe(1);
  });

  it('Scenario 1: provider deduplicates direct repeat sends with the same idempotencyKey', async () => {
    const provider = new MockNotificationProvider();
    provider.configure({ randomFn: () => 0.1 });

    const first = await provider.send({
      idempotencyKey: 'camp1:contact1',
      to: 'alice@acme.test',
      message: 'Hello Alice',
    });
    const second = await provider.send({
      idempotencyKey: 'camp1:contact1',
      to: 'alice@acme.test',
      message: 'Hello Alice',
    });

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.providerMessageId).toBe(first.providerMessageId);
    expect(provider.getActualSendCount()).toBe(1);
  });

  it('generates BullMQ v5-safe jobId without colons', () => {
    const key = buildIdempotencyKey('campaign123', 'contact456');
    expect(key).toBe('campaign123:contact456');
    expect(buildBullMqJobId(key)).toBe('campaign123__contact456');
    expect(buildBullMqJobId(key)).not.toContain(':');
  });

  it('Scenario 4: skips opted-out contact without calling notification provider', async () => {
    const { processor, provider, state, payload } = createHarness({
      optedOut: true,
    });

    const result = await processor.processDelivery(payload);

    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'Contact opted out',
    });
    expect(state.status).toBe(DeliveryStatus.SKIPPED);
    expect(state.skipReason).toBe('Contact opted out');
    expect(provider.getActualSendCount()).toBe(0);
  });

  it('Scenario 4: catches a contact who opts out after enqueue before worker runs', async () => {
    const { processor, provider, contact, state, payload } = createHarness({
      optedOut: false,
    });

    contact.optedOut = true;

    const result = await processor.processDelivery(payload);

    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'Contact opted out',
    });
    expect(state.status).toBe(DeliveryStatus.SKIPPED);
    expect(provider.getActualSendCount()).toBe(0);
  });

  it('skips contact gracefully when a template variable is missing', async () => {
    const { processor, provider, state, payload } = createHarness({
      attributes: {},
    });

    const eligibility = evaluateContactEligibility(
      { name: 'Alice', email: 'a@b.com', optedOut: false, attributes: {} },
      'Hello {{name}}, your appointment is scheduled for {{date}}.',
    );
    expect(eligibility).toEqual({
      eligible: false,
      reason: 'Missing template variable(s): date',
      missingVariables: ['date'],
    });

    const result = await processor.processDelivery(payload);
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'Missing template variable(s): date',
    });
    expect(state.status).toBe(DeliveryStatus.SKIPPED);
    expect(provider.getActualSendCount()).toBe(0);
  });

  it('does not send or burn attempts when campaign is PAUSED', async () => {
    const { processor, provider, state, payload } = createHarness({
      campaignStatus: CampaignStatus.PAUSED,
    });

    const result = await processor.processDelivery(payload);

    expect(result).toEqual({ outcome: 'paused' });
    expect(state.status).toBe(DeliveryStatus.QUEUED);
    expect(state.attempts).toBe(0);
    expect(provider.getActualSendCount()).toBe(0);
  });

  it('marks delivery CANCELLED without sending when campaign is CANCELLED', async () => {
    const { processor, provider, state, payload } = createHarness({
      campaignStatus: CampaignStatus.CANCELLED,
    });

    const result = await processor.processDelivery(payload);

    expect(result).toEqual({ outcome: 'cancelled' });
    expect(state.status).toBe(DeliveryStatus.CANCELLED);
    expect(provider.getActualSendCount()).toBe(0);
  });
});
