import { JobsOptions } from 'bullmq';
import {
  NotificationProviderError,
  RateLimitError,
} from '../notifications/errors/notification-provider.errors';
import { buildDeduplicatedJobOptions } from './queue.constants';

export const DEFAULT_MAX_RETRY_ATTEMPTS = 5;
export const DEFAULT_RETRY_BASE_DELAY_MS = 1000;
export const DEFAULT_RETRY_MAX_DELAY_MS = 60_000;
export const CUSTOM_BACKOFF_TYPE = 'relay-exponential-retry-after';

export interface BackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Optional RNG returning [0, 1) for 0–20% jitter. Pass () => 0 in deterministic tests. */
  jitterFn?: () => number;
}

export interface RetryDecisionInput extends BackoffOptions {
  attempt: number;
  maxAttempts: number;
  error: unknown;
  nowMs?: number;
}

export type RetryDecision =
  | {
      action: 'retry';
      delayMs: number;
      nextRetryAt: Date;
      reason: string;
      retryAfterHeader?: string;
    }
  | {
      action: 'fail';
      reason: string;
    };

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error);
}

function isRetryableError(error: unknown): boolean {
  if (error instanceof NotificationProviderError) {
    return error.retryable;
  }
  return true;
}

/**
 * Exponential backoff: baseDelayMs * 2^(attempt - 1), capped at maxDelayMs,
 * plus 0–20% positive jitter to avoid synchronized retry storms.
 */
export function computeExponentialBackoffMs(
  attempt: number,
  options: BackoffOptions = {},
): number {
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS;
  const jitterFn = options.jitterFn ?? Math.random;

  const exponent = Math.max(attempt - 1, 0);
  const rawDelay = Math.min(baseDelayMs * 2 ** exponent, maxDelayMs);
  const jitterFactor = Math.max(0, Math.min(jitterFn(), 1)) * 0.2;

  return Math.round(rawDelay * (1 + jitterFactor));
}

/**
 * Computes retry delay respecting HTTP 429 Retry-After headers.
 * Never returns a delay shorter than the provider's Retry-After value.
 */
export function computeRetryDelayMs(
  attempt: number,
  error: unknown,
  options: BackoffOptions = {},
): number {
  const exponentialDelayMs = computeExponentialBackoffMs(attempt, options);

  if (error instanceof RateLimitError) {
    return Math.max(error.retryAfterMs, exponentialDelayMs);
  }

  return exponentialDelayMs;
}

export function decideRetryAction(input: RetryDecisionInput): RetryDecision {
  const reason = extractErrorMessage(input.error);

  if (!isRetryableError(input.error)) {
    return { action: 'fail', reason };
  }

  if (input.attempt >= input.maxAttempts) {
    return { action: 'fail', reason };
  }

  const delayMs = computeRetryDelayMs(input.attempt, input.error, {
    baseDelayMs: input.baseDelayMs,
    maxDelayMs: input.maxDelayMs,
    jitterFn: input.jitterFn,
  });
  const nowMs = input.nowMs ?? Date.now();
  const nextRetryAt = new Date(nowMs + delayMs);

  return {
    action: 'retry',
    delayMs,
    nextRetryAt,
    reason,
    ...(input.error instanceof RateLimitError
      ? { retryAfterHeader: input.error.retryAfterHeader }
      : {}),
  };
}

/**
 * BullMQ custom backoff strategy callback compatible with Worker `settings.backoffStrategy`.
 */
export function createRetryBackoffStrategy(options: BackoffOptions = {}) {
  return (attemptsMade: number, _type?: string, err?: Error): number => {
    return computeRetryDelayMs(attemptsMade, err, options);
  };
}

export function buildRetryableJobOptions(
  idempotencyKey: string,
  maxAttempts: number = DEFAULT_MAX_RETRY_ATTEMPTS,
  overrides: Omit<JobsOptions, 'jobId' | 'attempts' | 'backoff'> = {},
): JobsOptions {
  return buildDeduplicatedJobOptions(idempotencyKey, {
    ...overrides,
    attempts: maxAttempts,
    backoff: {
      type: CUSTOM_BACKOFF_TYPE,
    },
  });
}
