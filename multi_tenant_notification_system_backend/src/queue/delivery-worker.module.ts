import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ContactsModule } from '../contacts/contacts.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { DeliveryProcessorService } from '../deliveries/delivery-processor.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeliveryWorker } from './delivery.worker';
import { QueueModule } from './queue.module';
import { TenantFairnessService } from './tenant-fairness.service';

/**
 * Imported ONLY by WorkerModule so the HTTP API process never consumes queue jobs.
 */
@Module({
  imports: [
    CampaignsModule,
    ContactsModule,
    DeliveriesModule,
    NotificationsModule,
    QueueModule,
  ],
  providers: [DeliveryProcessorService, TenantFairnessService, DeliveryWorker],
  exports: [DeliveryProcessorService, TenantFairnessService],
})
export class DeliveryWorkerModule { }
