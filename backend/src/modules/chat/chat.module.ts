import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { UserEntity } from "../users/entities/user.entity";
import { ChatController } from "./chat.controller";
import { ChatGateway } from "./chat.gateway";
import { ChatService } from "./chat.service";
import { ChatMessageEntity } from "./entities/chat-message.entity";
import { ChatParticipantEntity } from "./entities/chat-participant.entity";
import { ChatRoomEntity } from "./entities/chat-room.entity";

@Module({
  imports: [TypeOrmModule.forFeature([ChatRoomEntity, ChatParticipantEntity, ChatMessageEntity, UserEntity])],
  controllers: [ChatController],
  providers: [ChatService, ChatGateway],
})
export class ChatModule {}
