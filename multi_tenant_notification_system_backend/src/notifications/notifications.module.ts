import { Module } from '@nestjs/common';
import {
  MockNotificationProvider,
  NOTIFICATION_PROVIDER,
} from './mock-notification.provider';

@Module({
  providers: [
    MockNotificationProvider,
    {
      provide: NOTIFICATION_PROVIDER,
      useExisting: MockNotificationProvider,
    },
  ],
  exports: [MockNotificationProvider, NOTIFICATION_PROVIDER],
})
export class NotificationsModule {}
