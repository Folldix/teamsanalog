import { Injectable, Logger } from "@nestjs/common";
import { RedisService } from "../common/redis.service";

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(private readonly redisService: RedisService) {}

  /** Черга push для клієнта (Web Push / мобільний застосунок підписується окремо). */
  async enqueueMeetingInvite(userId: string, payload: Record<string, unknown>) {
    const key = `push:queue:${userId}`;
    const body = { type: "meeting_invite" as const, at: new Date().toISOString(), ...payload };
    await this.redisService.pushJsonList(key, body);
    this.logger.debug(`push queued ${key} ${JSON.stringify(body)}`);
  }
}
