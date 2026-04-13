import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthModule } from "./auth/auth.module";
import { ChatModule } from "./chat/chat.module";
import { ChatMessageEntity } from "./chat/entities/chat-message.entity";
import { ChatParticipantEntity } from "./chat/entities/chat-participant.entity";
import { ChatRoomEntity } from "./chat/entities/chat-room.entity";
import { CommonModule } from "./common/common.module";
import { FilesModule } from "./files/files.module";
import { MeetingParticipantEntity } from "./meetings/entities/meeting-participant.entity";
import { MeetingRecordingEntity } from "./meetings/entities/meeting-recording.entity";
import { MeetingEntity } from "./meetings/entities/meeting.entity";
import { MeetingsModule } from "./meetings/meetings.module";
import { UserEntity } from "./users/entities/user.entity";
import { UsersModule } from "./users/users.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: "postgres",
        host: configService.get<string>("POSTGRES_HOST", "localhost"),
        port: Number(configService.get<string>("POSTGRES_PORT", "5432")),
        username: configService.get<string>("POSTGRES_USER", "teamsanalog"),
        password: configService.get<string>("POSTGRES_PASSWORD", "teamsanalog"),
        database: configService.get<string>("POSTGRES_DB", "teamsanalog"),
        entities: [
          UserEntity,
          ChatRoomEntity,
          ChatParticipantEntity,
          ChatMessageEntity,
          MeetingEntity,
          MeetingParticipantEntity,
          MeetingRecordingEntity,
        ],
        synchronize: true,
      }),
    }),
    CommonModule,
    UsersModule,
    AuthModule,
    ChatModule,
    FilesModule,
    MeetingsModule,
  ],
})
export class AppModule {}
