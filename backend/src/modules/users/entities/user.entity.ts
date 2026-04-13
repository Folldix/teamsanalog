import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { ChatMessageEntity } from "../../chat/entities/chat-message.entity";
import { ChatParticipantEntity } from "../../chat/entities/chat-participant.entity";

@Entity("users")
export class UserEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ length: 120 })
  name!: string;

  @Column({ unique: true, length: 180 })
  email!: string;

  @Column({ name: "password_hash", type: "text" })
  passwordHash!: string;

  @Column({ nullable: true, type: "text" })
  avatar?: string | null;

  @Column({ name: "online_status", default: false })
  onlineStatus!: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt!: Date;

  @OneToMany(() => ChatParticipantEntity, (participant) => participant.user)
  chatParticipants!: ChatParticipantEntity[];

  @OneToMany(() => ChatMessageEntity, (message) => message.sender)
  messages!: ChatMessageEntity[];
}
