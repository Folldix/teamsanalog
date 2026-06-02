import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { UserEntity } from "../../users/entities/user.entity";
import { ChatRoomEntity } from "./chat-room.entity";

@Entity("messages")
export class ChatMessageEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "chat_id", type: "uuid" })
  chatId!: string;

  @Column({ name: "sender_id", type: "uuid" })
  senderId!: string;

  @Column({ type: "text" })
  content!: string;

  @Column({ name: "file_url", type: "text", nullable: true })
  fileUrl?: string | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt!: Date;

  @ManyToOne(() => ChatRoomEntity, (chat) => chat.messages, { onDelete: "CASCADE" })
  @JoinColumn({ name: "chat_id" })
  chat!: ChatRoomEntity;

  @ManyToOne(() => UserEntity, (user) => user.messages, { onDelete: "CASCADE" })
  @JoinColumn({ name: "sender_id" })
  sender!: UserEntity;
}
