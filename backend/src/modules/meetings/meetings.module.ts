import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { FilesModule } from "../files/files.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { UsersModule } from "../users/users.module";
import { MeetingParticipantEntity } from "./entities/meeting-participant.entity";
import { MeetingRecordingEntity } from "./entities/meeting-recording.entity";
import { MeetingEntity } from "./entities/meeting.entity";
import { MeetingRecordingService } from "./meeting-recording.service";
import { MeetingsController } from "./meetings.controller";
import { MeetingsGateway } from "./meetings.gateway";
import { MeetingsService } from "./meetings.service";

@Module({
  imports: [
    TypeOrmModule.forFeature([MeetingEntity, MeetingParticipantEntity, MeetingRecordingEntity]),
    UsersModule,
    NotificationsModule,
    FilesModule,
  ],
  controllers: [MeetingsController],
  providers: [MeetingsService, MeetingsGateway, MeetingRecordingService],
})
export class MeetingsModule {}
