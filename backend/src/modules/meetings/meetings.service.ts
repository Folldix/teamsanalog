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
import { Repository } from "typeorm";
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

  async schedule(creatorId: string, dto: ScheduleMeetingDto) {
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

    await this.dispatchInvites(saved, invitedUsers, inviteLink, localStart);

    return this.serializeMeeting(saved, inviteLink, localStart);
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
      creatorId: meeting.creatorId,
      roomId: meeting.id,
    };
  }

  async listForUser(userId: string) {
    const meetings = await this.meetingsRepository
      .createQueryBuilder("m")
      .distinct(true)
      .leftJoin("m.participants", "p")
      .where("m.creatorId = :userId OR p.userId = :userId", { userId })
      .orderBy("m.startTimeUtc", "ASC")
      .getMany();

    const baseUrl = this.configService.get<string>("APP_BASE_URL", "http://localhost:5173").replace(/\/$/, "");

    return meetings.map((m) => {
      const local = DateTime.fromJSDate(m.startTimeUtc, { zone: "utc" }).setZone(m.timezone);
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
        creatorId: m.creatorId,
        roomId: m.id,
      };
    });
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

  async updateParticipantRole(
    meetingId: string,
    actorUserId: string,
    targetUserId: string,
    role: "moderator" | "guest",
  ) {
    const actor = await this.participantsRepository.findOne({ where: { meetingId, userId: actorUserId } });
    if (!actor || actor.role !== "admin") {
      throw new ForbiddenException("Лише адміністратор може змінювати ролі");
    }
    const target = await this.participantsRepository.findOne({ where: { meetingId, userId: targetUserId } });
    if (!target) {
      throw new NotFoundException("Учасник не знайдений");
    }
    if (target.role === "admin") {
      throw new BadRequestException("Роль організатора не змінюється");
    }
    target.role = role;
    await this.participantsRepository.save(target);
    return { userId: target.userId, role: target.role };
  }

  async getByInviteToken(token: string) {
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

  async joinRoomAsync(roomId: string, userId: string, socketId: string) {
    const meeting = await this.meetingsRepository.findOne({ where: { id: roomId } });
    if (!meeting) {
      return { ok: false as const, message: "Зустріч не знайдена" };
    }

    const participant = await this.participantsRepository.findOne({ where: { meetingId: roomId, userId } });
    if (!participant) {
      return { ok: false as const, message: "Доступ заборонено: ви не учасник зустрічі" };
    }

    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map();
      this.rooms.set(roomId, room);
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

    return { ok: true as const, participants, role: participant.role };
  }

  moderatorMute(roomId: string, actorUserId: string, targetUserId: string) {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false as const, message: "Кімната не знайдена" };
    }

    const actorSockets = [...room.entries()].filter(([, m]) => m.userId === actorUserId);
    if (actorSockets.length === 0) {
      return { ok: false as const, message: "Ви не в кімнаті" };
    }
    const actorRole = actorSockets[0][1].role;
    if (actorRole !== "admin" && actorRole !== "moderator") {
      return { ok: false as const, message: "Лише адміністратор або модератор може вимикати мікрофон" };
    }
    if (targetUserId === actorUserId) {
      return { ok: false as const, message: "Не можна вимкнути мікрофон собі через цю команду" };
    }

    const targetSocketIds = [...room.entries()]
      .filter(([, m]) => m.userId === targetUserId)
      .map(([sid]) => sid);
    if (targetSocketIds.length === 0) {
      return { ok: false as const, message: "Користувач не в кімнаті" };
    }

    return { ok: true as const, targetSocketIds };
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
