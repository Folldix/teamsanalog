import { IsString, MaxLength, MinLength } from "class-validator";

export class JoinByCodeDto {
  @IsString()
  @MinLength(4)
  @MaxLength(64)
  accessCode!: string;
}
