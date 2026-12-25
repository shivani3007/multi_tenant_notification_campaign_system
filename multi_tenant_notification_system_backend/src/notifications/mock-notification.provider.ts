import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  parseRetryAfterHeader,
  RateLimitError,
  TransientProviderError,
} from './errors/notification-provider.errors';
import {
  NotificationProvider,
  SendNotificationInput,
  SendNotificationResult,
} from './interfaces/notification-provider.interface';

export const NOTIFICATION_PROVIDER = 'NOTIFICATION_PROVIDER';

export type NotificationOutcome =
  | 'success'
  | 'rate_limit'
  | 'server_error'
  | 'slow_success';

export interface MockProviderOptions {
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  slowDelayMinMs?: number;
  slowDelayMaxMs?: number;
  retryAfterMinSeconds?: number;
  retryAfterMaxSeconds?: number;
}

const DEFAULT_SLOW_MIN_MS = 3000;
const DEFAULT_SLOW_MAX_MS = 6000;
const DEFAULT_RETRY_AFTER_MIN_SECONDS = 2;
const DEFAULT_RETRY_AFTER_MAX_SECONDS = 5;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class MockNotificationProvider implements NotificationProvider {
  private readonly logger = new Logger(MockNotificationProvider.name);
  private readonly deliveredByKey = new Map<string, string>();
  private actualSendCount = 0;

  private randomFn: () => number = Math.random;
  private sleepFn: (ms: number) => Promise<void> = defaultSleep;
  private slowDelayMinMs = DEFAULT_SLOW_MIN_MS;
  private slowDelayMaxMs = DEFAULT_SLOW_MAX_MS;
  private retryAfterMinSeconds = DEFAULT_RETRY_AFTER_MIN_SECONDS;
  private retryAfterMaxSeconds = DEFAULT_RETRY_AFTER_MAX_SECONDS;

  configure(options: MockProviderOptions): void {
    if (options.randomFn) this.randomFn = options.randomFn;
    if (options.sleepFn) this.sleepFn = options.sleepFn;
    if (options.slowDelayMinMs !== undefined) {
      this.slowDelayMinMs = options.slowDelayMinMs;
    }
    if (options.slowDelayMaxMs !== undefined) {
      this.slowDelayMaxMs = options.slowDelayMaxMs;
    }
    if (options.retryAfterMinSeconds !== undefined) {
      this.retryAfterMinSeconds = options.retryAfterMinSeconds;
    }
    if (options.retryAfterMaxSeconds !== undefined) {
      this.retryAfterMaxSeconds = options.retryAfterMaxSeconds;
    }
  }

  getActualSendCount(): number {
    return this.actualSendCount;
  }

  reset(): void {
    this.deliveredByKey.clear();
    this.actualSendCount = 0;
    this.randomFn = Math.random;
    this.sleepFn = defaultSleep;
    this.slowDelayMinMs = DEFAULT_SLOW_MIN_MS;
    this.slowDelayMaxMs = DEFAULT_SLOW_MAX_MS;
    this.retryAfterMinSeconds = DEFAULT_RETRY_AFTER_MIN_SECONDS;
    this.retryAfterMaxSeconds = DEFAULT_RETRY_AFTER_MAX_SECONDS;
  }

  /**
   * Distribution:
   * - [0.00, 0.70): ~70% immediate success (200 OK)
   * - [0.70, 0.80): ~10% rate limited (HTTP 429 + Retry-After header)
   * - [0.80, 0.90): ~10% server error (HTTP 500)
   * - [0.90, 1.00): ~10% slow response (3-6s delay, then 200 OK)
   */
  pickOutcome(roll: number = this.randomFn()): NotificationOutcome {
    if (roll < 0.7) return 'success';
    if (roll < 0.8) return 'rate_limit';
    if (roll < 0.9) return 'server_error';
    return 'slow_success';
  }

  async send(input: SendNotificationInput): Promise<SendNotificationResult> {
    const existingMessageId = this.deliveredByKey.get(input.idempotencyKey);
    if (existingMessageId) {
      this.logger.warn(
        `Deduplicated send for idempotencyKey=${input.idempotencyKey}`,
      );
      return {
        providerMessageId: existingMessageId,
        deduplicated: true,
      };
    }

    const outcome = this.pickOutcome();

    if (outcome === 'rate_limit') {
      const span = this.retryAfterMaxSeconds - this.retryAfterMinSeconds;
      const retryAfterSeconds =
        this.retryAfterMinSeconds + Math.floor(this.randomFn() * (span + 1));
      const retryAfterHeader = String(retryAfterSeconds);
      const retryAfterMs =
        parseRetryAfterHeader(retryAfterHeader) ?? retryAfterSeconds * 1000;

      throw new RateLimitError(
        `Mock provider rate limited (HTTP 429, Retry-After: ${retryAfterHeader}s)`,
        retryAfterHeader,
        retryAfterMs,
      );
    }

    if (outcome === 'server_error') {
      throw new TransientProviderError(
        'Mock provider internal server error (HTTP 500)',
      );
    }

    if (outcome === 'slow_success') {
      const delaySpan = this.slowDelayMaxMs - this.slowDelayMinMs;
      const delayMs =
        this.slowDelayMinMs + Math.floor(this.randomFn() * (delaySpan + 1));
      this.logger.debug(
        `Simulating slow provider response (${delayMs}ms) for key=${input.idempotencyKey}`,
      );
      await this.sleepFn(delayMs);
    }

    const providerMessageId = `mock_${randomUUID()}`;
    this.deliveredByKey.set(input.idempotencyKey, providerMessageId);
    this.actualSendCount += 1;

    this.logger.log(
      `Delivered notification to=${input.to} key=${input.idempotencyKey} msgId=${providerMessageId}`,
    );

    return {
      providerMessageId,
      deduplicated: false,
    };
  }
}
