export abstract class NotificationProviderError extends Error {
  abstract readonly statusCode: number;
  abstract readonly retryable: boolean;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class RateLimitError extends NotificationProviderError {
  readonly statusCode = 429;
  readonly retryable = true;

  constructor(
    message: string,
    public readonly retryAfterHeader: string,
    public readonly retryAfterMs: number,
  ) {
    super(message);
  }
}

export class TransientProviderError extends NotificationProviderError {
  readonly statusCode = 500;
  readonly retryable = true;

  constructor(message = 'Mock notification provider internal error (HTTP 500)') {
    super(message);
  }
}

/**
 * Parses an HTTP Retry-After header (delta-seconds or HTTP-date) into milliseconds.
 * Returns null if the header is missing, malformed, or represents a past date.
 */
export function parseRetryAfterHeader(
  headerValue: string | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!headerValue) {
    return null;
  }

  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  // Delta-seconds format (e.g., "3")
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  }

  // HTTP-date format (e.g., "Fri, 25 Dec 2026 10:00:00 GMT")
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isNaN(parsedDateMs)) {
    return null;
  }

  const deltaMs = parsedDateMs - nowMs;
  return deltaMs > 0 ? deltaMs : 0;
}
