import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { CampaignsModule } from './campaigns/campaigns.module';
import { ContactsModule } from './contacts/contacts.module';
import { getMongoDatabaseConfig } from './database/database.config';
import { DatabaseModule } from './database/database.module';
import { DeliveriesModule } from './deliveries/deliveries.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrganisationsModule } from './organisations/organisations.module';
import { DeliveryWorkerModule } from './queue/delivery-worker.module';
import { QueueModule } from './queue/queue.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
    }),
    MongooseModule.forRootAsync({
      useFactory: () => {
        const config = getMongoDatabaseConfig(process.env);
        return {
          uri: config.uri,
          dbName: config.dbName,
          serverSelectionTimeoutMS: config.serverSelectionTimeoutMS,
          connectTimeoutMS: config.connectTimeoutMS,
          socketTimeoutMS: config.socketTimeoutMS,
          autoIndex: config.autoIndex,
        };
      },
    }),
    DatabaseModule,
    OrganisationsModule,
    ContactsModule,
    CampaignsModule,
    DeliveriesModule,
    QueueModule,
    NotificationsModule,
    DeliveryWorkerModule,
  ],
})
export class WorkerModule {}
