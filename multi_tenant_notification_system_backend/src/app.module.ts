import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from './auth/auth.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { ContactsModule } from './contacts/contacts.module';
import { getMongoDatabaseConfig } from './database/database.config';
import { DatabaseModule } from './database/database.module';
import { DeliveriesModule } from './deliveries/deliveries.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrganisationsModule } from './organisations/organisations.module';
import { QueueModule } from './queue/queue.module';
import { UsersModule } from './users/users.module';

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
    AuthModule,
    OrganisationsModule,
    UsersModule,
    ContactsModule,
    CampaignsModule,
    DeliveriesModule,
    QueueModule,
    NotificationsModule,
  ],
})
export class AppModule {}
