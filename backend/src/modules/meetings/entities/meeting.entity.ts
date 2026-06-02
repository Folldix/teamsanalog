import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { UserEntity } from "../../users/entities/user.entity";
import { MeetingParticipantEntity } from "./meeting-participant.entity";

@Entity("meetings")
export class MeetingEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ length: 180 })
  title!: string;

  /** Збережений час початку в UTC (timestamptz). */
  @Column({ name: "start_time", type: "timestamptz" })
  startTimeUtc!: Date;

  /** Часовий пояс організатора (IANA), наприклад Europe/Kyiv. */
  @Column({ length: 64 })
  timezone!: string;

  @Column({ name: "duration_minutes", type: "int" })
  durationMinutes!: number;

  @Column({ name: "invite_token", unique: true, length: 64 })
  inviteToken!: string;

  @Column({ name: "is_recorded", default: false })
  isRecorded!: boolean;

  /** Дозволити приєднання незапрошеним за кодом (invite_token). */
  @Column({ name: "allow_open_join", default: true })
  allowOpenJoin!: boolean;

  @Column({ name: "creator_id", type: "uuid" })
  creatorId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "creator_id" })
  creator!: UserEntity;

  @OneToMany(() => MeetingParticipantEntity, (p) => p.meeting)
  participants!: MeetingParticipantEntity[];

  @CreateDateColumn({ name: "created_at" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt!: Date;
}
