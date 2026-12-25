import {
  Injectable,
  Logger,
  MessageEvent,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Observable } from 'rxjs';
import { CampaignStatus } from './enums/campaign-status.enum';
import { CampaignCounters } from './schemas/campaign.schema';

export interface CampaignProgressEvent {
  campaignId: string;
  organisationId: string;
  status: CampaignStatus;
  counters: CampaignCounters;
  updatedAt: string;
}

type ChannelListener = (event: CampaignProgressEvent) => void;

const TERMINAL_STATUSES = new Set<CampaignStatus>([
  CampaignStatus.COMPLETED,
  CampaignStatus.CANCELLED,
]);

@Injectable()
export class CampaignEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(CampaignEventsService.name);
  private readonly redisHost: string;
  private readonly redisPort: number;
  private readonly redisPassword?: string;

  private publisher?: Redis;
  private subscriber?: Redis;
  private readonly listenersByChannel = new Map<string, Set<ChannelListener>>();

  constructor(private readonly configService: ConfigService) {
    this.redisHost = this.configService.get<string>('REDIS_HOST', 'localhost');
    this.redisPort = Number(
      this.configService.get<string | number>('REDIS_PORT', 6379),
    );
    this.redisPassword =
      this.configService.get<string>('REDIS_PASSWORD') || undefined;
  }

  private getChannel(campaignId: string): string {
    return `relay:campaign:progress:${campaignId}`;
  }

  private getPublisher(): Redis {
    if (!this.publisher) {
      this.publisher = new Redis({
        host: this.redisHost,
        port: this.redisPort,
        password: this.redisPassword,
        maxRetriesPerRequest: null,
      });
      this.publisher.on('error', (err: Error) => {
        this.logger.error(`Redis publisher error: ${err.message}`);
      });
    }
    return this.publisher;
  }

  private getSubscriber(): Redis {
    if (!this.subscriber) {
      this.subscriber = new Redis({
        host: this.redisHost,
        port: this.redisPort,
        password: this.redisPassword,
        maxRetriesPerRequest: null,
      });

      this.subscriber.on('error', (err: Error) => {
        this.logger.error(`Redis subscriber error: ${err.message}`);
      });

      this.subscriber.on('message', (channel: string, rawMessage: string) => {
        const listeners = this.listenersByChannel.get(channel);
        if (!listeners || listeners.size === 0) {
          return;
        }

        try {
          const parsed = JSON.parse(rawMessage) as CampaignProgressEvent;
          for (const listener of listeners) {
            listener(parsed);
          }
        } catch (error: unknown) {
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.warn(
            `Failed to parse campaign progress message on ${channel}: ${message}`,
          );
        }
      });
    }
    return this.subscriber;
  }

  async publishProgress(event: CampaignProgressEvent): Promise<void> {
    try {
      await this.getPublisher().publish(
        this.getChannel(event.campaignId),
        JSON.stringify(event),
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to publish progress event for campaign=${event.campaignId}: ${message}`,
      );
    }
  }

  streamCampaign(
    campaignId: string,
    initialEvent: CampaignProgressEvent,
  ): Observable<MessageEvent> {
    return new Observable<MessageEvent>((observer) => {
      observer.next({
        type: 'progress',
        data: initialEvent,
      });

      if (TERMINAL_STATUSES.has(initialEvent.status)) {
        observer.complete();
        return undefined;
      }

      const channel = this.getChannel(campaignId);
      const subscriber = this.getSubscriber();

      const listener: ChannelListener = (event) => {
        observer.next({
          type: 'progress',
          data: event,
        });

        if (TERMINAL_STATUSES.has(event.status)) {
          observer.complete();
        }
      };

      let channelListeners = this.listenersByChannel.get(channel);
      if (!channelListeners) {
        channelListeners = new Set<ChannelListener>();
        this.listenersByChannel.set(channel, channelListeners);
        void subscriber.subscribe(channel).catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Failed to subscribe to ${channel}: ${message}`);
          observer.error(error);
        });
      }
      channelListeners.add(listener);

      return () => {
        const currentListeners = this.listenersByChannel.get(channel);
        if (!currentListeners) {
          return;
        }
        currentListeners.delete(listener);
        if (currentListeners.size === 0) {
          this.listenersByChannel.delete(channel);
          void subscriber.unsubscribe(channel).catch((error: unknown) => {
            const message =
              error instanceof Error ? error.message : String(error);
            this.logger.warn(
              `Failed to unsubscribe from ${channel}: ${message}`,
            );
          });
        }
      };
    });
  }

  async onModuleDestroy(): Promise<void> {
    const closing: Promise<unknown>[] = [];
    if (this.subscriber) {
      closing.push(this.subscriber.quit());
    }
    if (this.publisher) {
      closing.push(this.publisher.quit());
    }
    await Promise.allSettled(closing);
  }
}
