import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { MeetingEntity } from "./meeting.entity";
import { UserEntity } from "../../users/entities/user.entity";

export type MeetingRecordingStatus = "active" | "finished" | "failed";

@Entity("meeting_recordings")
export class MeetingRecordingEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "meeting_id", type: "uuid" })
  meetingId!: string;

  @ManyToOne(() => MeetingEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "meeting_id" })
  meeting!: MeetingEntity;

  @Column({ type: "varchar", length: 20 })
  status!: MeetingRecordingStatus;

  @Column({ name: "started_at", type: "timestamptz" })
  startedAt!: Date;

  @Column({ name: "ended_at", type: "timestamptz", nullable: true })
  endedAt?: Date | null;

  @Column({ name: "file_url", type: "text", nullable: true })
  fileUrl?: string | null;

  @Column({ name: "error_message", type: "text", nullable: true })
  errorMessage?: string | null;

  @Column({ name: "started_by_user_id", type: "uuid" })
  startedByUserId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "started_by_user_id" })
  startedBy!: UserEntity;

  @CreateDateColumn({ name: "created_at" })
  createdAt!: Date;
}
