import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { tenantByIdFilter, toObjectId } from '../common/utils/tenant-scope.util';
import { buildIdempotencyKey } from '../queue/queue.constants';
import { DeliveryStatus } from './enums/delivery-status.enum';
import { Delivery, DeliveryDocument } from './schemas/delivery.schema';

export interface CreateDeliveryInput {
  organisationId: string;
  campaignId: string;
  contactId: string;
  maxAttempts?: number;
  initialStatus?: DeliveryStatus.QUEUED | DeliveryStatus.SKIPPED;
  skipReason?: string;
}

export type ClaimResult =
  | {
      status: 'claimed';
      delivery: DeliveryDocument;
      recoveredFromStaleLock: boolean;
    }
  | { status: 'already_sent'; delivery: DeliveryDocument }
  | { status: 'already_processing'; delivery: DeliveryDocument }
  | { status: 'terminal'; delivery: DeliveryDocument }
  | { status: 'not_found' };

const DEFAULT_STALE_LOCK_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 5;

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 11000
  );
}

@Injectable()
export class DeliveriesService {
  private readonly defaultStaleLockTimeoutMs: number;
  private readonly defaultMaxAttempts: number;

  constructor(
    @InjectModel(Delivery.name)
    private readonly deliveryModel: Model<Delivery>,
    private readonly configService: ConfigService,
  ) {
    this.defaultStaleLockTimeoutMs = Number(
      this.configService.get<string | number>(
        'STALE_LOCK_TIMEOUT_MS',
        DEFAULT_STALE_LOCK_TIMEOUT_MS,
      ),
    );
    this.defaultMaxAttempts = Number(
      this.configService.get<string | number>(
        'MAX_DELIVERY_ATTEMPTS',
        DEFAULT_MAX_ATTEMPTS,
      ),
    );
  }

  async createOrGetDelivery(
    input: CreateDeliveryInput,
  ): Promise<{ delivery: DeliveryDocument; created: boolean }> {
    const idempotencyKey = buildIdempotencyKey(
      input.campaignId,
      input.contactId,
    );
    const organisationId = toObjectId(input.organisationId, 'organisationId');
    const campaignId = toObjectId(input.campaignId, 'campaignId');
    const contactId = toObjectId(input.contactId, 'contactId');
    const status = input.initialStatus ?? DeliveryStatus.QUEUED;

    const existing = await this.deliveryModel
      .findOne({ idempotencyKey })
      .exec();
    if (existing) {
      return { delivery: existing, created: false };
    }

    try {
      const delivery = await this.deliveryModel.create({
        organisationId,
        campaignId,
        contactId,
        idempotencyKey,
        status,
        attempts: 0,
        maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts,
        ...(input.skipReason ? { skipReason: input.skipReason } : {}),
      });
      return { delivery, created: true };
    } catch (error: unknown) {
      if (isDuplicateKeyError(error)) {
        const concurrent = await this.deliveryModel
          .findOne({ idempotencyKey })
          .exec();
        if (concurrent) {
          return { delivery: concurrent, created: false };
        }
      }
      throw error;
    }
  }

  /**
   * Atomically claims a delivery for processing using a conditional MongoDB update.
   * Ensures at most one worker sends a notification even if the same job executes twice.
   * Also reclaims stale PROCESSING locks older than `staleLockTimeoutMs` for crash recovery.
   */
  async claimForProcessing(
    idempotencyKey: string,
    staleLockTimeoutMs: number = this.defaultStaleLockTimeoutMs,
  ): Promise<ClaimResult> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - staleLockTimeoutMs);

    const previous = await this.deliveryModel
      .findOneAndUpdate(
        {
          idempotencyKey,
          $or: [
            {
              status: {
                $in: [DeliveryStatus.QUEUED, DeliveryStatus.RETRYING],
              },
            },
            {
              status: DeliveryStatus.PROCESSING,
              lockedAt: { $lte: staleBefore },
            },
          ],
        },
        {
          $set: {
            status: DeliveryStatus.PROCESSING,
            lockedAt: now,
          },
          $inc: { attempts: 1 },
        },
        { new: false },
      )
      .exec();

    if (previous) {
      const recoveredFromStaleLock =
        previous.status === DeliveryStatus.PROCESSING;
      previous.status = DeliveryStatus.PROCESSING;
      previous.lockedAt = now;
      previous.attempts += 1;

      return {
        status: 'claimed',
        delivery: previous,
        recoveredFromStaleLock,
      };
    }

    const current = await this.deliveryModel.findOne({ idempotencyKey }).exec();
    if (!current) {
      return { status: 'not_found' };
    }

    if (current.status === DeliveryStatus.SENT) {
      return { status: 'already_sent', delivery: current };
    }

    if (current.status === DeliveryStatus.PROCESSING) {
      return { status: 'already_processing', delivery: current };
    }

    return { status: 'terminal', delivery: current };
  }

  async markSent(
    deliveryId: string | Types.ObjectId,
    providerMessageId: string,
    renderedMessage: string,
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel
      .findOneAndUpdate(
        {
          _id: deliveryId,
          status: DeliveryStatus.PROCESSING,
        },
        {
          $set: {
            status: DeliveryStatus.SENT,
            providerMessageId,
            renderedMessage,
            sentAt: new Date(),
          },
          $unset: {
            lockedAt: 1,
            nextRetryAt: 1,
            lastError: 1,
          },
        },
        { new: true },
      )
      .exec();
  }

  async markRetrying(
    deliveryId: string | Types.ObjectId,
    nextRetryAt: Date,
    lastError: string,
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel
      .findOneAndUpdate(
        {
          _id: deliveryId,
          status: DeliveryStatus.PROCESSING,
        },
        {
          $set: {
            status: DeliveryStatus.RETRYING,
            nextRetryAt,
            lastError,
          },
          $unset: {
            lockedAt: 1,
          },
        },
        { new: true },
      )
      .exec();
  }

  async markFailed(
    deliveryId: string | Types.ObjectId,
    lastError: string,
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel
      .findOneAndUpdate(
        {
          _id: deliveryId,
          status: {
            $in: [
              DeliveryStatus.QUEUED,
              DeliveryStatus.RETRYING,
              DeliveryStatus.PROCESSING,
            ],
          },
        },
        {
          $set: {
            status: DeliveryStatus.FAILED,
            lastError,
          },
          $unset: {
            lockedAt: 1,
            nextRetryAt: 1,
          },
        },
        { new: true },
      )
      .exec();
  }

  async markSkipped(
    deliveryId: string | Types.ObjectId,
    skipReason: string,
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel
      .findOneAndUpdate(
        {
          _id: deliveryId,
          status: {
            $in: [
              DeliveryStatus.QUEUED,
              DeliveryStatus.RETRYING,
              DeliveryStatus.PROCESSING,
            ],
          },
        },
        {
          $set: {
            status: DeliveryStatus.SKIPPED,
            skipReason,
          },
          $unset: {
            lockedAt: 1,
            nextRetryAt: 1,
          },
        },
        { new: true },
      )
      .exec();
  }

  async markCancelled(
    deliveryId: string | Types.ObjectId,
    reason = 'Campaign cancelled',
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel
      .findOneAndUpdate(
        {
          _id: deliveryId,
          status: {
            $in: [
              DeliveryStatus.QUEUED,
              DeliveryStatus.RETRYING,
              DeliveryStatus.PROCESSING,
            ],
          },
        },
        {
          $set: {
            status: DeliveryStatus.CANCELLED,
            skipReason: reason,
          },
          $unset: {
            lockedAt: 1,
            nextRetryAt: 1,
          },
        },
        { new: true },
      )
      .exec();
  }

  /**
   * Releases a claimed delivery back to QUEUED when a campaign is paused
   * right before calling the provider, without wasting a retry attempt.
   */
  async releaseClaimForPause(
    deliveryId: string | Types.ObjectId,
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel
      .findOneAndUpdate(
        {
          _id: deliveryId,
          status: DeliveryStatus.PROCESSING,
          attempts: { $gt: 0 },
        },
        {
          $set: { status: DeliveryStatus.QUEUED },
          $unset: { lockedAt: 1 },
          $inc: { attempts: -1 },
        },
        { new: true },
      )
      .exec();
  }

  async findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<DeliveryDocument | null> {
    return this.deliveryModel.findOne({ idempotencyKey }).exec();
  }

  async findByIdForOrg(
    organisationId: string,
    deliveryId: string,
  ): Promise<DeliveryDocument | null> {
    const filter = tenantByIdFilter<Delivery>(organisationId, deliveryId);
    if (!filter) {
      return null;
    }
    return this.deliveryModel.findOne(filter).exec();
  }

  async findByCampaignForOrg(
    organisationId: string,
    campaignId: string,
    options: { status?: DeliveryStatus; page?: number; limit?: number } = {},
  ): Promise<{
    items: DeliveryDocument[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(options.page ?? 1, 1);
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      organisationId: toObjectId(organisationId, 'organisationId'),
      campaignId: toObjectId(campaignId, 'campaignId'),
    };
    if (options.status) {
      filter.status = options.status;
    }

    const [items, total] = await Promise.all([
      this.deliveryModel
        .find(filter)
        .populate('contactId', 'name email optedOut')
        .sort({ updatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.deliveryModel.countDocuments(filter).exec(),
    ]);

    return { items, total, page, limit };
  }

  async findPendingForCampaign(
    campaignId: string | Types.ObjectId,
  ): Promise<DeliveryDocument[]> {
    const id =
      typeof campaignId === 'string'
        ? toObjectId(campaignId, 'campaignId')
        : campaignId;

    return this.deliveryModel
      .find({
        campaignId: id,
        status: { $in: [DeliveryStatus.QUEUED, DeliveryStatus.RETRYING] },
      })
      .exec();
  }

  async cancelPendingForCampaign(
    campaignId: string | Types.ObjectId,
    reason = 'Campaign cancelled',
  ): Promise<number> {
    const id =
      typeof campaignId === 'string'
        ? toObjectId(campaignId, 'campaignId')
        : campaignId;

    const result = await this.deliveryModel
      .updateMany(
        {
          campaignId: id,
          status: { $in: [DeliveryStatus.QUEUED, DeliveryStatus.RETRYING] },
        },
        {
          $set: {
            status: DeliveryStatus.CANCELLED,
            skipReason: reason,
          },
          $unset: {
            lockedAt: 1,
            nextRetryAt: 1,
          },
        },
      )
      .exec();

    return result.modifiedCount;
  }

  async aggregateCampaignCounters(campaignId: string | Types.ObjectId): Promise<{
    total: number;
    queued: number;
    sent: number;
    failed: number;
    skipped: number;
    retrying: number;
  }> {
    const id =
      typeof campaignId === 'string'
        ? toObjectId(campaignId, 'campaignId')
        : campaignId;

    const rows = await this.deliveryModel
      .aggregate<{ _id: DeliveryStatus; count: number }>([
        { $match: { campaignId: id } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .exec();

    const counters = {
      total: 0,
      queued: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      retrying: 0,
    };

    for (const row of rows) {
      counters.total += row.count;
      switch (row._id) {
        case DeliveryStatus.QUEUED:
        case DeliveryStatus.PROCESSING:
          counters.queued += row.count;
          break;
        case DeliveryStatus.RETRYING:
          counters.retrying += row.count;
          break;
        case DeliveryStatus.SENT:
          counters.sent += row.count;
          break;
        case DeliveryStatus.FAILED:
          counters.failed += row.count;
          break;
        case DeliveryStatus.SKIPPED:
        case DeliveryStatus.CANCELLED:
          counters.skipped += row.count;
          break;
      }
    }

    return counters;
  }
}
