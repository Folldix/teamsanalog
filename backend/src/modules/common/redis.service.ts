import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;

  constructor(configService: ConfigService) {
    this.client = new Redis({
      host: configService.get<string>("REDIS_HOST", "localhost"),
      port: Number(configService.get<string>("REDIS_PORT", "6379")),
      maxRetriesPerRequest: 3,
    });
  }

  setJson(key: string, value: unknown, ttlSeconds: number) {
    return this.client.set(key, JSON.stringify(value), "EX", ttlSeconds);
  }

  getClient() {
    return this.client;
  }

  pushJsonList(key: string, value: unknown) {
    return this.client.lpush(key, JSON.stringify(value));
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
