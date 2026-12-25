import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DelayedError, Job, Worker } from 'bullmq';
import { DeliveryProcessorService } from '../deliveries/delivery-processor.service';
import { DeliveryJobPayload, NOTIFICATION_QUEUE } from './queue.constants';
import { TenantFairnessService } from './tenant-fairness.service';

const DEFAULT_WORKER_CONCURRENCY = 5;
const DEFAULT_LOCK_DURATION_MS = 30_000;
const DEFAULT_STALLED_INTERVAL_MS = 15_000;
const DEFAULT_MAX_STALLED_COUNT = 2;

@Injectable()
export class DeliveryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryWorker.name);
  private worker?: Worker<DeliveryJobPayload>;

  constructor(
    private readonly configService: ConfigService,
    private readonly deliveryProcessor: DeliveryProcessorService,
    private readonly tenantFairness: TenantFairnessService,
  ) { }

  onModuleInit(): void {
    const host = this.configService.get<string>('REDIS_HOST', 'localhost');
    const port = Number(
      this.configService.get<string | number>('REDIS_PORT', 6379),
    );
    const password = this.configService.get<string>('REDIS_PASSWORD') || undefined;
    const concurrency = Number(
      this.configService.get<string | number>(
        'WORKER_CONCURRENCY',
        DEFAULT_WORKER_CONCURRENCY,
      ),
    );
    const lockDuration = Number(
      this.configService.get<string | number>(
        'WORKER_LOCK_DURATION_MS',
        DEFAULT_LOCK_DURATION_MS,
      ),
    );
    const stalledInterval = Number(
      this.configService.get<string | number>(
        'WORKER_STALLED_INTERVAL_MS',
        DEFAULT_STALLED_INTERVAL_MS,
      ),
    );

    this.worker = new Worker<DeliveryJobPayload>(
      NOTIFICATION_QUEUE,
      async (job: Job<DeliveryJobPayload>, token?: string) => {
        const { organisationId } = job.data;
        const acquired = await this.tenantFairness.tryAcquire(organisationId);

        if (!acquired) {
          const deferDelayMs = this.tenantFairness.getDeferDelayMs();
          this.logger.debug(
            `[pid=${process.pid}] Org fairness cap reached (${this.tenantFairness.getMaxInFlightPerOrg()}) for org=${organisationId}; deferring jobId=${job.id ?? 'unknown'} by ${deferDelayMs}ms`,
          );
          if (token) {
            await job.moveToDelayed(Date.now() + deferDelayMs, token);
            throw new DelayedError();
          }
          return { outcome: 'deferred' };
        }

        try {
          const result = await this.deliveryProcessor.processDelivery(job.data);

          if (result.outcome === 'retry' && token) {
            await job.moveToDelayed(Date.now() + result.delayMs, token);
            throw new DelayedError();
          }

          return result;
        } finally {
          await this.tenantFairness.release(organisationId);
        }
      },
      {
        connection: {
          host,
          port,
          password,
          maxRetriesPerRequest: null,
        },
        concurrency,
        lockDuration,
        stalledInterval,
        maxStalledCount: DEFAULT_MAX_STALLED_COUNT,
      },
    );

    this.worker.on('stalled', (jobId: string) => {
      this.logger.warn(
        `[pid=${process.pid}] Stalled job detected and scheduled for recovery: jobId=${jobId}`,
      );
    });

    this.worker.on('failed', (job: Job<DeliveryJobPayload> | undefined, err: Error) => {
      this.logger.error(
        `[pid=${process.pid}] Worker job error jobId=${job?.id ?? 'unknown'}: ${err.message}`,
      );
    });

    this.worker.on('error', (err: Error) => {
      this.logger.error(
        `[pid=${process.pid}] BullMQ worker error: ${err.message}`,
      );
    });

    this.logger.log(
      `[pid=${process.pid}] DeliveryWorker listening on "${NOTIFICATION_QUEUE}" (concurrency=${concurrency}, lockDuration=${lockDuration}ms, stalledInterval=${stalledInterval}ms)`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      this.logger.log(`[pid=${process.pid}] Closing DeliveryWorker gracefully...`);
      await this.worker.close();
    }
  }
}
