import { IsUUID } from "class-validator";

export class ModeratorMuteDto {
  @IsUUID()
  roomId!: string;

  @IsUUID()
  targetUserId!: string;
}
