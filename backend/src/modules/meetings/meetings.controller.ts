import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Request } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { JoinByCodeDto } from "./dto/join-by-code.dto";
import { ScheduleMeetingDto } from "./dto/schedule-meeting.dto";
import { MeetingRecordingService } from "./meeting-recording.service";
import { MeetingsService } from "./meetings.service";

type AuthedRequest = Request & { user: { userId: string } };

@Controller("meetings")
export class MeetingsController {
  constructor(
    private readonly meetingsService: MeetingsService,
    private readonly meetingRecordingService: MeetingRecordingService,
  ) {}

  @Post("schedule")
  @UseGuards(JwtAuthGuard)
  schedule(@Req() req: AuthedRequest, @Body() body: ScheduleMeetingDto) {
    return this.meetingsService.schedule(req.user.userId, body);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  mine(@Req() req: AuthedRequest) {
    return this.meetingsService.listForUser(req.user.userId);
  }

  @Post("join-by-code")
  @UseGuards(JwtAuthGuard)
  joinByCode(@Req() req: AuthedRequest, @Body() body: JoinByCodeDto) {
    return this.meetingsService.joinByAccessCode(req.user.userId, body.accessCode);
  }

  @Get("invite/:token")
  invite(@Param("token") token: string) {
    return this.meetingsService.getByInviteToken(token);
  }

  @Get(":meetingId")
  @UseGuards(JwtAuthGuard)
  getOne(@Req() req: AuthedRequest, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    return this.meetingsService.getMeetingForUser(meetingId, req.user.userId);
  }

  @Get(":meetingId/participants")
  @UseGuards(JwtAuthGuard)
  participants(@Req() req: AuthedRequest, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    return this.meetingsService.getParticipants(meetingId, req.user.userId);
  }

  @Delete(":meetingId")
  @UseGuards(JwtAuthGuard)
  remove(@Req() req: AuthedRequest, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    return this.meetingsService.removeMeeting(meetingId, req.user.userId);
  }

  @Post(":meetingId/recording/start")
  @UseGuards(JwtAuthGuard)
  startRecording(@Req() req: AuthedRequest, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    return this.meetingRecordingService.startRecording(meetingId, req.user.userId);
  }

  @Post(":meetingId/recording/stop")
  @UseGuards(JwtAuthGuard)
  stopRecording(@Req() req: AuthedRequest, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    return this.meetingRecordingService.stopRecording(meetingId, req.user.userId);
  }

  @Get(":meetingId/recordings")
  @UseGuards(JwtAuthGuard)
  listRecordings(@Req() req: AuthedRequest, @Param("meetingId", ParseUUIDPipe) meetingId: string) {
    return this.meetingRecordingService.listRecordings(meetingId, req.user.userId);
  }
}
