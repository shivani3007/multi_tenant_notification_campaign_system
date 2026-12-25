import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const DEFAULT_MAX_INFLIGHT_PER_ORG = 3;
const DEFAULT_FAIRNESS_DEFER_DELAY_MS = 250;
const DEFAULT_ORG_INFLIGHT_TTL_MS = 60_000;

/**
 * Atomic per-org semaphore acquire:
 * - Reads current count
 * - If current < limit: increments, refreshes TTL (prevents leaks after hard worker crash), returns 1
 * - Otherwise: returns 0 without modifying count
 */
const ACQUIRE_LUA_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local limit = tonumber(ARGV[1])
local ttlMs = tonumber(ARGV[2])
if current < limit then
  local nextVal = redis.call('INCR', KEYS[1])
  redis.call('PEXPIRE', KEYS[1], ttlMs)
  return 1
end
return 0
`;

/**
 * Atomic per-org semaphore release:
 * - Decrements only if > 0; deletes key when reaching 0 to keep Redis clean
 */
const RELEASE_LUA_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current <= 1 then
  redis.call('DEL', KEYS[1])
  return 0
end
return redis.call('DECR', KEYS[1])
`;

@Injectable()
export class TenantFairnessService implements OnModuleDestroy {
  private readonly logger = new Logger(TenantFairnessService.name);
  private readonly redis: Redis;
  private readonly maxInFlightPerOrg: number;
  private readonly deferDelayMs: number;
  private readonly ttlMs: number;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('REDIS_HOST', 'localhost');
    const port = Number(
      this.configService.get<string | number>('REDIS_PORT', 6379),
    );
    const password = this.configService.get<string>('REDIS_PASSWORD') || undefined;

    this.maxInFlightPerOrg = Number(
      this.configService.get<string | number>(
        'MAX_INFLIGHT_PER_ORG',
        DEFAULT_MAX_INFLIGHT_PER_ORG,
      ),
    );
    this.deferDelayMs = Number(
      this.configService.get<string | number>(
        'FAIRNESS_DEFER_DELAY_MS',
        DEFAULT_FAIRNESS_DEFER_DELAY_MS,
      ),
    );
    this.ttlMs = Number(
      this.configService.get<string | number>(
        'ORG_INFLIGHT_TTL_MS',
        DEFAULT_ORG_INFLIGHT_TTL_MS,
      ),
    );

    this.redis = new Redis({
      host,
      port,
      password,
      maxRetriesPerRequest: null,
    });
  }

  private keyForOrg(organisationId: string): string {
    return `relay:org:inflight:${organisationId}`;
  }

  getDeferDelayMs(): number {
    return this.deferDelayMs;
  }

  getMaxInFlightPerOrg(): number {
    return this.maxInFlightPerOrg;
  }

  async tryAcquire(organisationId: string): Promise<boolean> {
    const result = await this.redis.eval(
      ACQUIRE_LUA_SCRIPT,
      1,
      this.keyForOrg(organisationId),
      String(this.maxInFlightPerOrg),
      String(this.ttlMs),
    );
    return Number(result) === 1;
  }

  async release(organisationId: string): Promise<void> {
    try {
      await this.redis.eval(
        RELEASE_LUA_SCRIPT,
        1,
        this.keyForOrg(organisationId),
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to release fairness slot for org=${organisationId}: ${message}`,
      );
    }
  }

  async getCurrentInFlight(organisationId: string): Promise<number> {
    const value = await this.redis.get(this.keyForOrg(organisationId));
    return value ? Number(value) : 0;
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }
}
