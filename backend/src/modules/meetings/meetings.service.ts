import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { randomBytes } from "crypto";
import { DateTime } from "luxon";
import { In, Repository } from "typeorm";
import { EmailService } from "../notifications/email.service";
import { PushService } from "../notifications/push.service";
import { UserEntity } from "../users/entities/user.entity";
import { UsersService } from "../users/users.service";
import { ScheduleMeetingDto } from "./dto/schedule-meeting.dto";
import { MeetingParticipantEntity, MeetingParticipantRole } from "./entities/meeting-participant.entity";
import { MeetingEntity } from "./entities/meeting.entity";

const MAX_INVITED = 29;

type RoomMember = { userId: string; role: MeetingParticipantRole };

@Injectable()
export class MeetingsService {
  private readonly rooms = new Map<string, Map<string, RoomMember>>();

  constructor(
    @InjectRepository(MeetingEntity)
    private readonly meetingsRepository: Repository<MeetingEntity>,
    @InjectRepository(MeetingParticipantEntity)
    private readonly participantsRepository: Repository<MeetingParticipantEntity>,
    private readonly usersService: UsersService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    private readonly pushService: PushService,
  ) {}

  private async pruneExpiredMeetings() {
    await this.meetingsRepository.query(
      `
      DELETE FROM meetings m
      WHERE m.start_time + (m.duration_minutes * interval '1 minute') < NOW()
      `,
    );
  }

  async schedule(creatorId: string, dto: ScheduleMeetingDto) {
    await this.pruneExpiredMeetings();
    if (dto.invitedUserIds.length > MAX_INVITED) {
      throw new BadRequestException(`Не більше ${MAX_INVITED} запрошених (разом з організатором до 30)`);
    }
    if (dto.invitedUserIds.includes(creatorId)) {
      throw new BadRequestException("Не вказуйте себе в invitedUserIds");
    }

    const zoneProbe = DateTime.now().setZone(dto.timezone);
    if (!zoneProbe.isValid) {
      throw new BadRequestException("Некоректний часовий пояс");
    }

    const localStart = DateTime.fromISO(dto.startTimeLocal, { zone: dto.timezone });
    if (!localStart.isValid) {
      throw new BadRequestException("Некоректний startTimeLocal");
    }

    const invitedUsers = await this.usersService.findByIds(dto.invitedUserIds);
    if (invitedUsers.length !== dto.invitedUserIds.length) {
      throw new BadRequestException("Деякі запрошені користувачі не знайдені");
    }

    const inviteToken = randomBytes(16).toString("hex");
    const baseUrl = this.configService.get<string>("APP_BASE_URL", "http://localhost:5173").replace(/\/$/, "");
    const inviteLink = `${baseUrl}/join/${inviteToken}`;

    const meeting = this.meetingsRepository.create({
      title: dto.title,
      startTimeUtc: localStart.toUTC().toJSDate(),
      timezone: dto.timezone,
      durationMinutes: dto.durationMinutes,
      inviteToken,
      isRecorded: dto.isRecorded,
      allowOpenJoin: dto.allowOpenJoin ?? true,
      creatorId,
    });
    const saved = await this.meetingsRepository.save(meeting);

    const participantRows: MeetingParticipantEntity[] = [
      this.participantsRepository.create({ meetingId: saved.id, userId: creatorId, role: "admin" }),
      ...dto.invitedUserIds.map((userId) =>
        this.participantsRepository.create({ meetingId: saved.id, userId, role: "guest" }),
      ),
    ];
    await this.participantsRepository.save(participantRows);

    try {
      await this.dispatchInvites(saved, invitedUsers, inviteLink, localStart);
    } catch {
      /* зустріч уже збережена; збої email/push не блокують створення */
    }

    const payload = this.serializeMeeting(saved, inviteLink, localStart);
    return { ...payload, joinCode: saved.inviteToken, allowOpenJoin: saved.allowOpenJoin !== false };
  }

  private async dispatchInvites(
    meeting: MeetingEntity,
    invitedUsers: UserEntity[],
    inviteLink: string,
    localStart: DateTime,
  ) {
    const subject = `Запрошення: ${meeting.title}`;
    const displayTime = localStart.setZone(meeting.timezone).toFormat("ff ZZZZ");
    for (const u of invitedUsers) {
      const text = `Вас запросили на зустріч «${meeting.title}» (${displayTime}).\nПосилання: ${inviteLink}`;
      await this.emailService.sendMeetingInvite(u.email, subject, text);
      await this.pushService.enqueueMeetingInvite(u.id, {
        meetingId: meeting.id,
        title: meeting.title,
        inviteLink,
      });
    }
  }

  private serializeMeeting(meeting: MeetingEntity, inviteLink: string, localStart: DateTime) {
    return {
      id: meeting.id,
      title: meeting.title,
      startTimeUtc: meeting.startTimeUtc.toISOString(),
      startTimeLocal: localStart.toISO(),
      timezone: meeting.timezone,
      durationMinutes: meeting.durationMinutes,
      inviteToken: meeting.inviteToken,
      inviteLink,
      isRecorded: meeting.isRecorded,
      allowOpenJoin: meeting.allowOpenJoin,
      creatorId: meeting.creatorId,
      roomId: meeting.id,
    };
  }

  private async countMeetingParticipants(meetingId: string) {
    return this.participantsRepository.count({ where: { meetingId } });
  }

  private canSeeJoinCode(meeting: MeetingEntity, userId: string, participant?: MeetingParticipantEntity | null) {
    return meeting.creatorId === userId || participant?.role === "admin";
  }

  private async ensureGuestParticipant(meeting: MeetingEntity, userId: string) {
    const existing = await this.participantsRepository.findOne({ where: { meetingId: meeting.id, userId } });
    if (existing) return existing;

    const count = await this.countMeetingParticipants(meeting.id);
    if (count >= 30) {
      throw new BadRequestException("Зустріч уже має максимум 30 учасників");
    }

    const row = this.participantsRepository.create({ meetingId: meeting.id, userId, role: "guest" });
    return this.participantsRepository.save(row);
  }

  async listForUser(userId: string) {
    await this.pruneExpiredMeetings();
    const meetings = await this.meetingsRepository
      .createQueryBuilder("m")
      .distinct(true)
      .leftJoin("m.participants", "p")
      .where("m.creatorId = :userId OR p.userId = :userId", { userId })
      .orderBy("m.createdAt", "DESC")
      .getMany();

    const baseUrl = this.configService.get<string>("APP_BASE_URL", "http://localhost:5173").replace(/\/$/, "");

    const roleByMeetingId = new Map<string, MeetingParticipantEntity>();
    if (meetings.length > 0) {
      const participantRows = await this.participantsRepository.find({
        where: { meetingId: In(meetings.map((m) => m.id)), userId },
      });
      for (const p of participantRows) {
        roleByMeetingId.set(p.meetingId, p);
      }
    }

    return meetings.map((m) => {
      const local = DateTime.fromJSDate(m.startTimeUtc, { zone: "utc" }).setZone(m.timezone);
      const participant = roleByMeetingId.get(m.id);
      const showJoinCode = this.canSeeJoinCode(m, userId, participant);
      return {
        id: m.id,
        title: m.title,
        startTimeUtc: m.startTimeUtc.toISOString(),
        startTimeLocal: local.toISO(),
        timezone: m.timezone,
        durationMinutes: m.durationMinutes,
        inviteToken: m.inviteToken,
        inviteLink: `${baseUrl}/join/${m.inviteToken}`,
        isRecorded: m.isRecorded,
        allowOpenJoin: m.allowOpenJoin !== false,
        creatorId: m.creatorId,
        roomId: m.id,
        joinCode: showJoinCode ? m.inviteToken : undefined,
      };
    });
  }

  async getMeetingForUser(meetingId: string, userId: string) {
    await this.pruneExpiredMeetings();
    const meeting = await this.meetingsRepository.findOne({ where: { id: meetingId } });
    if (!meeting) {
      throw new NotFoundException("Зустріч не знайдена");
    }
    const participant = await this.participantsRepository.findOne({ where: { meetingId, userId } });
    const isCreator = meeting.creatorId === userId;
    const showJoinCode = this.canSeeJoinCode(meeting, userId, participant);
    const baseUrl = this.configService.get<string>("APP_BASE_URL", "http://localhost:5173").replace(/\/$/, "");
    const local = DateTime.fromJSDate(meeting.startTimeUtc, { zone: "utc" }).setZone(meeting.timezone);
    return {
      id: meeting.id,
      title: meeting.title,
      startTimeLocal: local.toISO(),
      timezone: meeting.timezone,
      durationMinutes: meeting.durationMinutes,
      allowOpenJoin: meeting.allowOpenJoin !== false,
      isRecorded: meeting.isRecorded,
      creatorId: meeting.creatorId,
      roomId: meeting.id,
      isCreator,
      isParticipant: !!participant,
      joinCode: showJoinCode ? meeting.inviteToken : undefined,
      inviteLink: `${baseUrl}/join/${meeting.inviteToken}`,
    };
  }

  async joinByAccessCode(userId: string, accessCode: string) {
    await this.pruneExpiredMeetings();
    const code = accessCode.trim();
    const meeting = await this.meetingsRepository.findOne({ where: { inviteToken: code } });
    if (!meeting) {
      throw new NotFoundException("Невірний код доступу");
    }
    if (meeting.allowOpenJoin === false) {
      throw new ForbiddenException("Для цієї зустрічі приєднання за кодом вимкнено");
    }
    await this.ensureGuestParticipant(meeting, userId);
    return this.getMeetingForUser(meeting.id, userId);
  }

  async getParticipants(meetingId: string, actorUserId: string) {
    const actor = await this.participantsRepository.findOne({ where: { meetingId, userId: actorUserId } });
    if (!actor) {
      throw new ForbiddenException("Немає доступу до зустрічі");
    }
    const rows = await this.participantsRepository.find({
      where: { meetingId },
      relations: { user: true },
      order: { userId: "ASC" },
    });
    return rows.map((r) => ({
      userId: r.userId,
      email: r.user?.email,
      name: r.user?.name,
      role: r.role,
    }));
  }

  async getByInviteToken(token: string) {
    await this.pruneExpiredMeetings();
    const meeting = await this.meetingsRepository.findOne({ where: { inviteToken: token } });
    if (!meeting) {
      throw new NotFoundException("Зустріч не знайдена");
    }
    const baseUrl = this.configService.get<string>("APP_BASE_URL", "http://localhost:5173").replace(/\/$/, "");
    const local = DateTime.fromJSDate(meeting.startTimeUtc, { zone: "utc" }).setZone(meeting.timezone);
    return {
      id: meeting.id,
      title: meeting.title,
      startTimeUtc: meeting.startTimeUtc.toISOString(),
      startTimeLocal: local.toISO(),
      timezone: meeting.timezone,
      durationMinutes: meeting.durationMinutes,
      inviteLink: `${baseUrl}/join/${meeting.inviteToken}`,
      roomId: meeting.id,
    };
  }

  async joinRoomAsync(roomId: string, userId: string, socketId: string, accessCode?: string) {
    await this.pruneExpiredMeetings();
    const meeting = await this.meetingsRepository.findOne({ where: { id: roomId } });
    if (!meeting) {
      return { ok: false as const, message: "Зустріч не знайдена" };
    }

    let participant = await this.participantsRepository.findOne({ where: { meetingId: roomId, userId } });
    if (!participant) {
      const code = accessCode?.trim();
      const openJoin = meeting.allowOpenJoin !== false;
      if (!openJoin || !code || code !== meeting.inviteToken) {
        return { ok: false as const, message: "Доступ заборонено: введіть код зустрічі або отримайте запрошення" };
      }
      try {
        participant = await this.ensureGuestParticipant(meeting, userId);
      } catch (error) {
        const message = error instanceof BadRequestException ? error.message : "Не вдалося приєднатися";
        return { ok: false as const, message: String(message) };
      }
    }

    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map();
      this.rooms.set(roomId, room);
    }

    const displacedSocketIds: string[] = [];
    for (const [existingSocketId, member] of room.entries()) {
      if (member.userId === userId) {
        room.delete(existingSocketId);
        displacedSocketIds.push(existingSocketId);
      }
    }

    if (room.size >= 30) {
      return { ok: false as const, message: "Room capacity is 30 participants" };
    }

    room.set(socketId, { userId, role: participant.role });

    const participants = Array.from(room.entries())
      .filter(([id]) => id !== socketId)
      .map(([sid, meta]) => ({
        socketId: sid,
        userId: meta.userId,
        role: meta.role,
      }));

    return { ok: true as const, participants, role: participant.role, displacedSocketIds };
  }

  async removeMeeting(meetingId: string, actorUserId: string) {
    const meeting = await this.meetingsRepository.findOne({ where: { id: meetingId } });
    if (!meeting) {
      throw new NotFoundException("Meeting not found");
    }
    if (meeting.creatorId !== actorUserId) {
      throw new ForbiddenException("Only meeting creator can delete this meeting");
    }

    await this.participantsRepository.delete({ meetingId });
    await this.meetingsRepository.delete({ id: meetingId });
    this.rooms.delete(meetingId);
    return { ok: true, deletedId: meetingId };
  }

  leaveRoom(roomId: string, socketId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.delete(socketId);
    if (room.size === 0) {
      this.rooms.delete(roomId);
    }
  }
}

