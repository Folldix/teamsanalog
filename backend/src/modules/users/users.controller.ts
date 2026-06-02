import { Controller, Get, Query, Req, UseGuards } from "@nestjs/common";
import { Request } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { UsersService } from "./users.service";

type AuthedRequest = Request & { user: { userId: string } };

@Controller("users")
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  async list(@Req() req: AuthedRequest, @Query("q") q?: string) {
    const users = await this.usersService.listPublic(req.user.userId, q);
    return users.map((user) => ({ id: user.id, name: user.name, email: user.email }));
  }
}
