import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from './auth/auth.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenantGuard } from './common/guards/tenant.guard';
import { ContactsModule } from './contacts/contacts.module';
import { getMongoDatabaseConfig } from './database/database.config';
import { DatabaseModule } from './database/database.module';
import { DeliveriesModule } from './deliveries/deliveries.module';
import { HealthModule } from './health/health.module';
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
    HealthModule,
    QueueModule,
    NotificationsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
