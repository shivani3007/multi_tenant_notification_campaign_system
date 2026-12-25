import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { evaluateContactEligibility } from '../common/utils/template-renderer.util';
import {
  tenantByIdFilter,
  tenantFilter,
  toObjectId,
} from '../common/utils/tenant-scope.util';
import { ContactsService } from '../contacts/contacts.service';
import { DeliveriesService } from '../deliveries/deliveries.service';
import { DeliveryStatus } from '../deliveries/enums/delivery-status.enum';
import { DeliveryDocument } from '../deliveries/schemas/delivery.schema';
import { DeliveryJobPayload } from '../queue/queue.constants';
import { QueueService } from '../queue/queue.service';
import { CampaignEventsService, CampaignProgressEvent } from './campaign-events.service';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { ListDeliveriesQueryDto } from './dto/list-deliveries-query.dto';
import { CampaignStatus } from './enums/campaign-status.enum';
import {
  Campaign,
  CampaignCounters,
  CampaignDocument,
} from './schemas/campaign.schema';

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 11000
  );
}

@Injectable()
export class CampaignsService {
  constructor(
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<Campaign>,
    private readonly contactsService: ContactsService,
    private readonly deliveriesService: DeliveriesService,
    private readonly queueService: QueueService,
    private readonly campaignEventsService: CampaignEventsService,
  ) {}

  toProgressEvent(campaign: CampaignDocument): CampaignProgressEvent {
    return {
      campaignId: campaign._id.toString(),
      organisationId: campaign.organisationId.toString(),
      status: campaign.status,
      counters: {
        total: campaign.counters?.total ?? 0,
        queued: campaign.counters?.queued ?? 0,
        sent: campaign.counters?.sent ?? 0,
        failed: campaign.counters?.failed ?? 0,
        skipped: campaign.counters?.skipped ?? 0,
        retrying: campaign.counters?.retrying ?? 0,
      },
      updatedAt: new Date().toISOString(),
    };
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateCampaignDto,
  ): Promise<CampaignDocument> {
    const targetTags = Array.from(
      new Set(
        (dto.targetTags ?? [])
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0),
      ),
    );

    try {
      return await this.campaignModel.create({
        organisationId: toObjectId(user.organisationId, 'organisationId'),
        createdBy: toObjectId(user.userId, 'userId'),
        name: dto.name.trim(),
        messageTemplate: dto.messageTemplate,
        targetTags,
        status: CampaignStatus.DRAFT,
      });
    } catch (error: unknown) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          'A campaign with this name already exists in your organisation',
        );
      }
      throw error;
    }
  }

  async list(organisationId: string): Promise<CampaignDocument[]> {
    return this.campaignModel
      .find(tenantFilter<Campaign>(organisationId))
      .sort({ createdAt: -1 })
      .exec();
  }

  async getById(
    organisationId: string,
    campaignId: string,
  ): Promise<CampaignDocument> {
    const filter = tenantByIdFilter<Campaign>(organisationId, campaignId);
    if (!filter) {
      throw new NotFoundException('Campaign not found');
    }

    const campaign = await this.campaignModel.findOne(filter).exec();
    if (!campaign) {
      throw new NotFoundException('Campaign not found');
    }

    return campaign;
  }

  async getDeliveries(
    organisationId: string,
    campaignId: string,
    query: ListDeliveriesQueryDto,
  ): Promise<{
    items: DeliveryDocument[];
    total: number;
    page: number;
    limit: number;
  }> {
    // Enforce org ownership before listing deliveries
    await this.getById(organisationId, campaignId);

    return this.deliveriesService.findByCampaignForOrg(
      organisationId,
      campaignId,
      {
        status: query.status,
        page: query.page,
        limit: query.limit,
      },
    );
  }

  async launch(
    organisationId: string,
    campaignId: string,
  ): Promise<CampaignDocument> {
    const filter = tenantByIdFilter<Campaign>(organisationId, campaignId);
    if (!filter) {
      throw new NotFoundException('Campaign not found');
    }

    const launched = await this.campaignModel
      .findOneAndUpdate(
        {
          ...filter,
          status: CampaignStatus.DRAFT,
        },
        {
          $set: {
            status: CampaignStatus.RUNNING,
            launchedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();

    if (!launched) {
      const existing = await this.getById(organisationId, campaignId);
      throw new ConflictException(
        `Cannot launch campaign from status ${existing.status}`,
      );
    }

    const contacts = await this.contactsService.findByTagsForOrg(
      organisationId,
      launched.targetTags,
    );

    const jobPayloads: DeliveryJobPayload[] = [];
    for (const contact of contacts) {
      const eligibility = evaluateContactEligibility(
        contact,
        launched.messageTemplate,
      );

      if (!eligibility.eligible) {
        await this.deliveriesService.createOrGetDelivery({
          organisationId,
          campaignId: launched._id.toString(),
          contactId: contact._id.toString(),
          initialStatus: DeliveryStatus.SKIPPED,
          skipReason: eligibility.reason,
        });
        continue;
      }

      const { delivery } = await this.deliveriesService.createOrGetDelivery({
        organisationId,
        campaignId: launched._id.toString(),
        contactId: contact._id.toString(),
        initialStatus: DeliveryStatus.QUEUED,
      });

      if (delivery.status === DeliveryStatus.QUEUED) {
        jobPayloads.push({
          organisationId,
          campaignId: launched._id.toString(),
          contactId: contact._id.toString(),
          deliveryId: delivery._id.toString(),
          idempotencyKey: delivery.idempotencyKey,
        });
      }
    }

    const updated = await this.syncCountersAndCheckCompletion(launched._id);
    if (jobPayloads.length > 0) {
      await this.queueService.enqueueDeliveriesBulk(jobPayloads);
    }

    return updated ?? launched;
  }

  async pause(
    organisationId: string,
    campaignId: string,
  ): Promise<CampaignDocument> {
    const filter = tenantByIdFilter<Campaign>(organisationId, campaignId);
    if (!filter) {
      throw new NotFoundException('Campaign not found');
    }

    const paused = await this.campaignModel
      .findOneAndUpdate(
        {
          ...filter,
          status: CampaignStatus.RUNNING,
        },
        {
          $set: {
            status: CampaignStatus.PAUSED,
            pausedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();

    if (!paused) {
      const existing = await this.getById(organisationId, campaignId);
      throw new ConflictException(
        `Cannot pause campaign from status ${existing.status}`,
      );
    }

    await this.campaignEventsService.publishProgress(
      this.toProgressEvent(paused),
    );
    return paused;
  }

  async resume(
    organisationId: string,
    campaignId: string,
  ): Promise<CampaignDocument> {
    const filter = tenantByIdFilter<Campaign>(organisationId, campaignId);
    if (!filter) {
      throw new NotFoundException('Campaign not found');
    }

    const resumed = await this.campaignModel
      .findOneAndUpdate(
        {
          ...filter,
          status: CampaignStatus.PAUSED,
        },
        {
          $set: {
            status: CampaignStatus.RUNNING,
          },
          $unset: {
            pausedAt: 1,
          },
        },
        { new: true },
      )
      .exec();

    if (!resumed) {
      const existing = await this.getById(organisationId, campaignId);
      throw new ConflictException(
        `Cannot resume campaign from status ${existing.status}`,
      );
    }

    const pendingDeliveries = await this.deliveriesService.findPendingForCampaign(
      resumed._id,
    );

    if (pendingDeliveries.length > 0) {
      const payloads: DeliveryJobPayload[] = pendingDeliveries.map(
        (delivery) => ({
          organisationId: delivery.organisationId.toString(),
          campaignId: delivery.campaignId.toString(),
          contactId: delivery.contactId.toString(),
          deliveryId: delivery._id.toString(),
          idempotencyKey: delivery.idempotencyKey,
        }),
      );
      await this.queueService.enqueueDeliveriesBulk(payloads);
    }

    return (await this.syncCountersAndCheckCompletion(resumed._id)) ?? resumed;
  }

  async cancel(
    organisationId: string,
    campaignId: string,
  ): Promise<CampaignDocument> {
    const filter = tenantByIdFilter<Campaign>(organisationId, campaignId);
    if (!filter) {
      throw new NotFoundException('Campaign not found');
    }

    const cancelled = await this.campaignModel
      .findOneAndUpdate(
        {
          ...filter,
          status: {
            $in: [
              CampaignStatus.DRAFT,
              CampaignStatus.RUNNING,
              CampaignStatus.PAUSED,
            ],
          },
        },
        {
          $set: {
            status: CampaignStatus.CANCELLED,
            cancelledAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();

    if (!cancelled) {
      const existing = await this.getById(organisationId, campaignId);
      throw new ConflictException(
        `Cannot cancel campaign from status ${existing.status}`,
      );
    }

    await this.deliveriesService.cancelPendingForCampaign(cancelled._id);

    return (
      (await this.syncCountersAndCheckCompletion(cancelled._id)) ?? cancelled
    );
  }

  async getStatusById(
    campaignId: string | Types.ObjectId,
  ): Promise<{ status: CampaignStatus; messageTemplate: string } | null> {
    const doc = await this.campaignModel
      .findById(campaignId)
      .select('status messageTemplate')
      .lean<{ status: CampaignStatus; messageTemplate: string }>()
      .exec();
    return doc ?? null;
  }

  /**
   * Recomputes exact campaign counters from deliveries and transitions
   * RUNNING -> COMPLETED when all targeted deliveries reach a terminal state.
   */
  async syncCountersAndCheckCompletion(
    campaignId: string | Types.ObjectId,
  ): Promise<CampaignDocument | null> {
    const counters: CampaignCounters =
      await this.deliveriesService.aggregateCampaignCounters(campaignId);

    const updated = await this.campaignModel
      .findByIdAndUpdate(
        campaignId,
        { $set: { counters } },
        { new: true },
      )
      .exec();

    if (!updated) {
      return null;
    }

    const terminalCount = counters.sent + counters.failed + counters.skipped;
    const isFinished =
      counters.total === 0 ||
      (counters.queued === 0 &&
        counters.retrying === 0 &&
        terminalCount === counters.total);

    if (updated.status === CampaignStatus.RUNNING && isFinished) {
      const completed = await this.campaignModel
        .findOneAndUpdate(
          {
            _id: campaignId,
            status: CampaignStatus.RUNNING,
          },
          {
            $set: {
              status: CampaignStatus.COMPLETED,
              completedAt: new Date(),
            },
          },
          { new: true },
        )
        .exec();

      const finalDoc = completed ?? updated;
      await this.campaignEventsService.publishProgress(
        this.toProgressEvent(finalDoc),
      );
      return finalDoc;
    }

    await this.campaignEventsService.publishProgress(
      this.toProgressEvent(updated),
    );
    return updated;
  }
}
