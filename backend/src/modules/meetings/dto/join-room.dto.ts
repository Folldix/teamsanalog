import { IsUUID } from "class-validator";

export class JoinRoomDto {
  /** UUID зустрічі (кімната WebRTC). */
  @IsUUID()
  roomId!: string;

  @IsUUID()
  userId!: string;
}
