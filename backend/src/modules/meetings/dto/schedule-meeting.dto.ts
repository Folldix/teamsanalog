import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from "class-validator";

/** Локальний час без зміщення (інтерпретується в `timezone`). Наприклад 2026-04-15T14:30:00 */
export class ScheduleMeetingDto {
  @IsString()
  title!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?/)
  startTimeLocal!: string;

  /** IANA, наприклад Europe/Kyiv, UTC */
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  timezone!: string;

  @Type(() => Number)
  @IsInt()
  @Min(15)
  durationMinutes!: number;

  @IsBoolean()
  isRecorded!: boolean;

  @IsBoolean()
  allowOpenJoin!: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(29)
  @IsUUID("4", { each: true })
  invitedUserIds: string[] = [];
}
