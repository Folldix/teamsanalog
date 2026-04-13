import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { ChatMessageEntity } from "./chat-message.entity";
import { ChatParticipantEntity } from "./chat-participant.entity";

export type ChatRoomType = "private" | "group";

@Entity("chats")
export class ChatRoomEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "varchar", length: 20 })
  type!: ChatRoomType;

  @Column({ nullable: true, type: 'varchar', length: 180 })
  title?: string | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt!: Date;

  @OneToMany(() => ChatParticipantEntity, (participant) => participant.chat)
  participants!: ChatParticipantEntity[];

  @OneToMany(() => ChatMessageEntity, (message) => message.chat)
  messages!: ChatMessageEntity[];
}
