import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { ChildProcess, spawn } from "child_process";
import { randomUUID } from "crypto";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { Repository } from "typeorm";
import { FilesService } from "../files/files.service";
import { MeetingParticipantEntity } from "./entities/meeting-participant.entity";
import { MeetingRecordingEntity } from "./entities/meeting-recording.entity";

type ActiveSession = {
  process: ChildProcess;
  recordingId: string;
  filePath: string;
  tmpDir: string;
};

@Injectable()
export class MeetingRecordingService {
  private readonly logger = new Logger(MeetingRecordingService.name);
  private readonly active = new Map<string, ActiveSession>();

  constructor(
    @InjectRepository(MeetingRecordingEntity)
    private readonly recordingRepository: Repository<MeetingRecordingEntity>,
    @InjectRepository(MeetingParticipantEntity)
    private readonly participantsRepository: Repository<MeetingParticipantEntity>,
    private readonly filesService: FilesService,
    private readonly configService: ConfigService,
  ) {}

  private async assertCanManageRecording(meetingId: string, userId: string) {
    const row = await this.participantsRepository.findOne({ where: { meetingId, userId } });
    if (!row || (row.role !== "admin" && row.role !== "moderator")) {
      throw new ForbiddenException("Потрібна роль адміністратора або модератора");
    }
  }

  async startRecording(meetingId: string, userId: string) {
    await this.assertCanManageRecording(meetingId, userId);

    const existing = await this.recordingRepository.findOne({
      where: { meetingId, status: "active" },
    });
    if (existing) {
      throw new BadRequestException("Запис уже активний");
    }

    const row = this.recordingRepository.create({
      meetingId,
      status: "active",
      startedAt: new Date(),
      startedByUserId: userId,
    });
    const saved = await this.recordingRepository.save(row);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "teams-rec-"));
    const filePath = path.join(tmpDir, `recording-${saved.id}.mp4`);
    const ffmpegPath = this.configService.get<string>("FFMPEG_PATH", "ffmpeg");

    const args = [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=1280x720:rate=24",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "28",
      "-pix_fmt",
      "yuv420p",
      filePath,
    ];

    try {
      const proc = spawn(ffmpegPath, args, { stdio: "ignore" });
      const session: ActiveSession = { process: proc, recordingId: saved.id, filePath, tmpDir };

      proc.on("error", async (err) => {
        this.logger.error(`ffmpeg spawn: ${err.message}`);
        this.active.delete(meetingId);
        await this.recordingRepository.update(saved.id, {
          status: "failed",
          errorMessage: err.message,
          endedAt: new Date(),
        });
      });

      this.active.set(meetingId, session);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.recordingRepository.update(saved.id, {
        status: "failed",
        errorMessage: msg,
        endedAt: new Date(),
      });
      throw e;
    }

    return this.recordingRepository.findOne({ where: { id: saved.id } });
  }

  async stopRecording(meetingId: string, userId: string) {
    await this.assertCanManageRecording(meetingId, userId);

    const session = this.active.get(meetingId);
    if (!session) {
      throw new NotFoundException("Немає активного запису (FFmpeg не запущено або вже зупинено)");
    }

    await new Promise<void>((resolve, reject) => {
      const proc = session.process;
      const t = setTimeout(() => {
        proc.kill("SIGKILL");
      }, 8000);
      proc.once("close", () => {
        clearTimeout(t);
        resolve();
      });
      proc.once("error", reject);
      proc.kill(process.platform === "win32" ? "SIGTERM" : "SIGINT");
    });

    let fileUrl: string | null = null;
    let errorMessage: string | null = null;
    try {
      const buf = await fs.readFile(session.filePath);
      const name = `recordings/${session.recordingId}-${randomUUID()}.mp4`;
      const uploaded = await this.filesService.uploadBuffer(buf, name, "video/mp4");
      fileUrl = uploaded.url;
    } catch (e) {
      errorMessage = e instanceof Error ? e.message : String(e);
      this.logger.error(`upload recording: ${errorMessage}`);
    }

    await this.recordingRepository.update(session.recordingId, {
      status: fileUrl ? "finished" : "failed",
      endedAt: new Date(),
      fileUrl,
      errorMessage: errorMessage ?? undefined,
    });

    this.active.delete(meetingId);
    await fs.rm(session.tmpDir, { recursive: true, force: true });

    return this.recordingRepository.findOne({ where: { id: session.recordingId } });
  }

  async listRecordings(meetingId: string, userId: string) {
    const row = await this.participantsRepository.findOne({ where: { meetingId, userId } });
    if (!row) {
      throw new ForbiddenException("Немає доступу до зустрічі");
    }
    return this.recordingRepository.find({
      where: { meetingId },
      order: { startedAt: "DESC" },
    });
  }
}
