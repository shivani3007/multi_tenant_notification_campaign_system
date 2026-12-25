import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsModule } from '../contacts/contacts.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { QueueModule } from '../queue/queue.module';
import { CampaignEventsService } from './campaign-events.service';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { Campaign, CampaignSchema } from './schemas/campaign.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Campaign.name, schema: CampaignSchema },
    ]),
    ContactsModule,
    DeliveriesModule,
    QueueModule,
  ],
  controllers: [CampaignsController],
  providers: [CampaignsService, CampaignEventsService],
  exports: [MongooseModule, CampaignsService, CampaignEventsService],
})
export class CampaignsModule {}
