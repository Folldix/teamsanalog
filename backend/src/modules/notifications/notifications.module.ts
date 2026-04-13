import { Module } from "@nestjs/common";
import { EmailService } from "./email.service";
import { PushService } from "./push.service";

@Module({
  providers: [EmailService, PushService],
  exports: [EmailService, PushService],
})
export class NotificationsModule {}
