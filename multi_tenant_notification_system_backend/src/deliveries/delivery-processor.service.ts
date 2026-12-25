import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CampaignsService } from '../campaigns/campaigns.service';
import { CampaignStatus } from '../campaigns/enums/campaign-status.enum';
import { evaluateContactEligibility } from '../common/utils/template-renderer.util';
import { ContactsService } from '../contacts/contacts.service';
import { DeliveriesService } from './deliveries.service';
import { NotificationProvider } from '../notifications/interfaces/notification-provider.interface';
import { NOTIFICATION_PROVIDER } from '../notifications/mock-notification.provider';
import { DeliveryJobPayload } from '../queue/queue.constants';
import {
  decideRetryAction,
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_RETRY_MAX_DELAY_MS,
} from '../queue/retry-policy.util';

export type ProcessDeliveryOutcome =
  | {
      outcome: 'sent';
      providerMessageId: string;
      deduplicated: boolean;
    }
  | {
      outcome: 'retry';
      delayMs: number;
      nextRetryAt: Date;
      reason: string;
    }
  | {
      outcome: 'failed';
      reason: string;
    }
  | {
      outcome: 'skipped';
      reason: string;
    }
  | { outcome: 'cancelled' }
  | { outcome: 'paused' }
  | { outcome: 'duplicate_skipped' }
  | { outcome: 'in_flight' }
  | { outcome: 'ignored' };

@Injectable()
export class DeliveryProcessorService {
  private readonly logger = new Logger(DeliveryProcessorService.name);
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;

  constructor(
    private readonly campaignsService: CampaignsService,
    private readonly contactsService: ContactsService,
    private readonly deliveriesService: DeliveriesService,
    @Inject(NOTIFICATION_PROVIDER)
    private readonly notificationProvider: NotificationProvider,
    private readonly configService: ConfigService,
  ) {
    this.retryBaseDelayMs = Number(
      this.configService.get<string | number>(
        'RETRY_BASE_DELAY_MS',
        DEFAULT_RETRY_BASE_DELAY_MS,
      ),
    );
    this.retryMaxDelayMs = Number(
      this.configService.get<string | number>(
        'RETRY_MAX_DELAY_MS',
        DEFAULT_RETRY_MAX_DELAY_MS,
      ),
    );
  }

  async processDelivery(
    payload: DeliveryJobPayload,
  ): Promise<ProcessDeliveryOutcome> {
    // 1. Pre-check campaign status before claiming so paused/cancelled jobs don't waste attempts
    const campaignState = await this.campaignsService.getStatusById(
      payload.campaignId,
    );
    if (!campaignState || campaignState.status === CampaignStatus.CANCELLED) {
      await this.deliveriesService.markCancelled(payload.deliveryId);
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );
      return { outcome: 'cancelled' };
    }
    if (campaignState.status === CampaignStatus.PAUSED) {
      return { outcome: 'paused' };
    }

    // 2. Atomic conditional claim (idempotency + stale lock crash recovery)
    const claim = await this.deliveriesService.claimForProcessing(
      payload.idempotencyKey,
    );
    if (claim.status === 'already_sent') {
      this.logger.warn(
        `Skipping duplicate job for already-SENT key=${payload.idempotencyKey}`,
      );
      return { outcome: 'duplicate_skipped' };
    }
    if (claim.status === 'already_processing') {
      return { outcome: 'in_flight' };
    }
    if (claim.status !== 'claimed') {
      return { outcome: 'ignored' };
    }

    const delivery = claim.delivery;
    if (claim.recoveredFromStaleLock) {
      this.logger.warn(
        `Recovered stale PROCESSING lock for key=${payload.idempotencyKey} (attempt ${delivery.attempts}/${delivery.maxAttempts})`,
      );
    }

    // 3. Re-check contact opt-out and render template fresh from MongoDB right before send
    const contact = await this.contactsService.findByIdForOrg(
      payload.organisationId,
      payload.contactId,
    );
    if (!contact) {
      const reason = 'Contact not found';
      await this.deliveriesService.markSkipped(delivery._id, reason);
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );
      return { outcome: 'skipped', reason };
    }

    const eligibility = evaluateContactEligibility(
      contact,
      campaignState.messageTemplate,
    );
    if (!eligibility.eligible) {
      await this.deliveriesService.markSkipped(
        delivery._id,
        eligibility.reason,
      );
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );
      return { outcome: 'skipped', reason: eligibility.reason };
    }

    // 4. Second campaign status check right before provider call (closes pause/cancel race window)
    const latestCampaignState = await this.campaignsService.getStatusById(
      payload.campaignId,
    );
    if (
      !latestCampaignState ||
      latestCampaignState.status === CampaignStatus.CANCELLED
    ) {
      await this.deliveriesService.markCancelled(delivery._id);
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );
      return { outcome: 'cancelled' };
    }
    if (latestCampaignState.status === CampaignStatus.PAUSED) {
      await this.deliveriesService.releaseClaimForPause(delivery._id);
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );
      return { outcome: 'paused' };
    }

    // 5. Send notification via provider with idempotency key
    try {
      const result = await this.notificationProvider.send({
        idempotencyKey: payload.idempotencyKey,
        to: contact.email,
        message: eligibility.renderedMessage,
      });

      await this.deliveriesService.markSent(
        delivery._id,
        result.providerMessageId,
        eligibility.renderedMessage,
      );
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );

      return {
        outcome: 'sent',
        providerMessageId: result.providerMessageId,
        deduplicated: result.deduplicated,
      };
    } catch (error: unknown) {
      const decision = decideRetryAction({
        attempt: delivery.attempts,
        maxAttempts: delivery.maxAttempts,
        error,
        baseDelayMs: this.retryBaseDelayMs,
        maxDelayMs: this.retryMaxDelayMs,
      });

      if (decision.action === 'retry') {
        await this.deliveriesService.markRetrying(
          delivery._id,
          decision.nextRetryAt,
          decision.reason,
        );
        await this.campaignsService.syncCountersAndCheckCompletion(
          payload.campaignId,
        );
        this.logger.warn(
          `Retrying key=${payload.idempotencyKey} in ${decision.delayMs}ms (attempt ${delivery.attempts}/${delivery.maxAttempts}): ${decision.reason}`,
        );
        return {
          outcome: 'retry',
          delayMs: decision.delayMs,
          nextRetryAt: decision.nextRetryAt,
          reason: decision.reason,
        };
      }

      await this.deliveriesService.markFailed(delivery._id, decision.reason);
      await this.campaignsService.syncCountersAndCheckCompletion(
        payload.campaignId,
      );
      this.logger.error(
        `Permanently failed key=${payload.idempotencyKey} after ${delivery.attempts} attempt(s): ${decision.reason}`,
      );
      return {
        outcome: 'failed',
        reason: decision.reason,
      };
    }
  }
}
