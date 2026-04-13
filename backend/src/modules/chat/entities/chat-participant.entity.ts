import { Column, Entity, ManyToOne, PrimaryGeneratedColumn, Unique } from "typeorm";
import { UserEntity } from "../../users/entities/user.entity";
import { ChatRoomEntity } from "./chat-room.entity";

@Entity("chat_participants")
@Unique(["chatId", "userId"])
export class ChatParticipantEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "chat_id", type: "uuid" })
  chatId!: string;

  @Column({ name: "user_id", type: "uuid" })
  userId!: string;

  @ManyToOne(() => ChatRoomEntity, (chat) => chat.participants, { onDelete: "CASCADE" })
  chat!: ChatRoomEntity;

  @ManyToOne(() => UserEntity, (user) => user.chatParticipants, { onDelete: "CASCADE" })
  user!: UserEntity;
}
