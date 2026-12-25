import {
  Controller,
  Get,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import Redis from 'ioredis';
import { Connection } from 'mongoose';
import { Public } from '../common/decorators/public.decorator';

interface HealthStatus {
  status: 'ok' | 'error';
  mongodb: 'up' | 'down';
  redis: 'up' | 'down';
  timestamp: string;
}

@Controller('health')
export class HealthController implements OnModuleDestroy {
  private readonly logger = new Logger(HealthController.name);
  private readonly redis: Redis;

  constructor(
    @InjectConnection() private readonly mongoConnection: Connection,
    configService: ConfigService,
  ) {
    const host = configService.get<string>('REDIS_HOST', 'localhost');
    const port = Number(configService.get<string | number>('REDIS_PORT', 6379));
    const password = configService.get<string>('REDIS_PASSWORD') || undefined;

    this.redis = new Redis({
      host,
      port,
      password,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
    });
    this.redis.on('error', (err: Error) => {
      this.logger.warn(`Health Redis check error: ${err.message}`);
    });
  }

  @Public()
  @Get()
  async check(): Promise<HealthStatus> {
    const [mongoUp, redisUp] = await Promise.all([
      this.checkMongo(),
      this.checkRedis(),
    ]);

    const payload: HealthStatus = {
      status: mongoUp && redisUp ? 'ok' : 'error',
      mongodb: mongoUp ? 'up' : 'down',
      redis: redisUp ? 'up' : 'down',
      timestamp: new Date().toISOString(),
    };

    if (!mongoUp || !redisUp) {
      throw new ServiceUnavailableException(payload);
    }

    return payload;
  }

  private async checkMongo(): Promise<boolean> {
    try {
      if (this.mongoConnection.readyState !== 1 || !this.mongoConnection.db) {
        return false;
      }
      await this.mongoConnection.db.admin().ping();
      return true;
    } catch {
      return false;
    }
  }

  private async checkRedis(): Promise<boolean> {
    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }
      const pong = await this.redis.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
