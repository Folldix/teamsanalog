import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

export class SendMessageDto {
  @IsUUID()
  chatId!: string;

  @IsString()
  @MaxLength(5000)
  content!: string;

  @IsOptional()
  @IsString()
  fileUrl?: string;
}
