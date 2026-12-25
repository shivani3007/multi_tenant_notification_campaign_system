import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  DeliveryJobPayload,
  NOTIFICATION_QUEUE,
  SEND_NOTIFICATION_JOB,
} from './queue.constants';
import {
  buildRetryableJobOptions,
  DEFAULT_MAX_RETRY_ATTEMPTS,
} from './retry-policy.util';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private readonly queue: Queue<DeliveryJobPayload>;
  private readonly defaultMaxAttempts: number;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('REDIS_HOST', 'localhost');
    const port = Number(this.configService.get<string | number>('REDIS_PORT', 6379));
    const password = this.configService.get<string>('REDIS_PASSWORD') || undefined;

    this.defaultMaxAttempts = Number(
      this.configService.get<string | number>(
        'MAX_DELIVERY_ATTEMPTS',
        DEFAULT_MAX_RETRY_ATTEMPTS,
      ),
    );

    this.queue = new Queue<DeliveryJobPayload>(NOTIFICATION_QUEUE, {
      connection: {
        host,
        port,
        password,
        maxRetriesPerRequest: null,
      },
    });
  }

  async enqueueDelivery(
    payload: DeliveryJobPayload,
    maxAttempts: number = this.defaultMaxAttempts,
  ): Promise<void> {
    const options = buildRetryableJobOptions(
      payload.idempotencyKey,
      maxAttempts,
    );
    await this.queue.add(SEND_NOTIFICATION_JOB, payload, options);
  }

  async enqueueDeliveriesBulk(
    payloads: DeliveryJobPayload[],
    maxAttempts: number = this.defaultMaxAttempts,
  ): Promise<number> {
    if (payloads.length === 0) {
      return 0;
    }

    const jobs = payloads.map((payload) => ({
      name: SEND_NOTIFICATION_JOB,
      data: payload,
      opts: buildRetryableJobOptions(payload.idempotencyKey, maxAttempts),
    }));

    await this.queue.addBulk(jobs);
    this.logger.log(`Enqueued ${jobs.length} delivery job(s) to ${NOTIFICATION_QUEUE}`);
    return jobs.length;
  }

  getQueue(): Queue<DeliveryJobPayload> {
    return this.queue;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
