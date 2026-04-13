import { ArrayMinSize, IsArray, IsString, IsUUID, MaxLength } from "class-validator";

export class CreateGroupChatDto {
  @IsString()
  @MaxLength(180)
  title!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsUUID(undefined, { each: true })
  participantIds!: string[];
}
