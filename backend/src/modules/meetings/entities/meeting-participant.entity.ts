import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { UserEntity } from "../../users/entities/user.entity";
import { MeetingEntity } from "./meeting.entity";

export type MeetingParticipantRole = "admin" | "moderator" | "guest";

@Entity("participants")
export class MeetingParticipantEntity {
  @PrimaryColumn({ name: "meeting_id", type: "uuid" })
  meetingId!: string;

  @PrimaryColumn({ name: "user_id", type: "uuid" })
  userId!: string;

  @Column({ type: "varchar", length: 20 })
  role!: MeetingParticipantRole;

  @ManyToOne(() => MeetingEntity, (m) => m.participants, { onDelete: "CASCADE" })
  @JoinColumn({ name: "meeting_id" })
  meeting!: MeetingEntity;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user!: UserEntity;
}
