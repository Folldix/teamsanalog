import { IsIn } from "class-validator";

export class UpdateParticipantRoleDto {
  @IsIn(["moderator", "guest"])
  role!: "moderator" | "guest";
}
