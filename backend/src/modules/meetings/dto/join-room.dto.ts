import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

export class JoinRoomDto {
  /** UUID зустрічі (кімната WebRTC). */
  @IsUUID()
  roomId!: string;

  @IsUUID()
  userId!: string;

  /** Код доступу (invite_token) для незапрошених учасників. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  accessCode?: string;
}
