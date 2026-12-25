import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  MessageEvent,
  Param,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { from, Observable, switchMap } from 'rxjs';
import { CurrentOrgId } from '../common/decorators/current-org.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { DeliveryDocument } from '../deliveries/schemas/delivery.schema';
import { CampaignEventsService } from './campaign-events.service';
import { CampaignsService } from './campaigns.service';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { ListDeliveriesQueryDto } from './dto/list-deliveries-query.dto';
import { CampaignDocument } from './schemas/campaign.schema';

@Controller('campaigns')
export class CampaignsController {
  constructor(
    private readonly campaignsService: CampaignsService,
    private readonly campaignEventsService: CampaignEventsService,
  ) {}

  @Get()
  async list(
    @CurrentOrgId() organisationId: string,
  ): Promise<CampaignDocument[]> {
    return this.campaignsService.list(organisationId);
  }

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCampaignDto,
  ): Promise<CampaignDocument> {
    return this.campaignsService.create(user, dto);
  }

  @Get(':id')
  async getById(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
  ): Promise<CampaignDocument> {
    return this.campaignsService.getById(organisationId, campaignId);
  }

  @Sse(':id/events')
  streamEvents(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
  ): Observable<MessageEvent> {
    return from(this.campaignsService.getById(organisationId, campaignId)).pipe(
      switchMap((campaign) =>
        this.campaignEventsService.streamCampaign(
          campaign._id.toString(),
          this.campaignsService.toProgressEvent(campaign),
        ),
      ),
    );
  }

  @Get(':id/deliveries')
  async getDeliveries(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
    @Query() query: ListDeliveriesQueryDto,
  ): Promise<{
    items: DeliveryDocument[];
    total: number;
    page: number;
    limit: number;
  }> {
    return this.campaignsService.getDeliveries(
      organisationId,
      campaignId,
      query,
    );
  }

  @Post(':id/launch')
  @Roles(Role.ORG_ADMIN)
  @HttpCode(HttpStatus.OK)
  async launch(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
  ): Promise<CampaignDocument> {
    return this.campaignsService.launch(organisationId, campaignId);
  }

  @Post(':id/pause')
  @Roles(Role.ORG_ADMIN)
  @HttpCode(HttpStatus.OK)
  async pause(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
  ): Promise<CampaignDocument> {
    return this.campaignsService.pause(organisationId, campaignId);
  }

  @Post(':id/resume')
  @Roles(Role.ORG_ADMIN)
  @HttpCode(HttpStatus.OK)
  async resume(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
  ): Promise<CampaignDocument> {
    return this.campaignsService.resume(organisationId, campaignId);
  }

  @Post(':id/cancel')
  @Roles(Role.ORG_ADMIN)
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentOrgId() organisationId: string,
    @Param('id') campaignId: string,
  ): Promise<CampaignDocument> {
    return this.campaignsService.cancel(organisationId, campaignId);
  }
}
