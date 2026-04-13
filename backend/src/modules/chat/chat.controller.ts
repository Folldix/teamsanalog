import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { Request } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { CreateGroupChatDto } from "./dto/create-group-chat.dto";
import { CreatePrivateChatDto } from "./dto/create-private-chat.dto";
import { SendMessageDto } from "./dto/send-message.dto";
import { ChatService } from "./chat.service";

type AuthedRequest = Request & { user: { userId: string } };

@Controller("chat")
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get()
  getMyChats(@Req() req: AuthedRequest) {
    return this.chatService.getMyChats(req.user.userId);
  }

  @Post("private")
  createPrivate(@Req() req: AuthedRequest, @Body() body: CreatePrivateChatDto) {
    return this.chatService.createPrivateChat(req.user.userId, body.targetUserId);
  }

  @Post("group")
  createGroup(@Req() req: AuthedRequest, @Body() body: CreateGroupChatDto) {
    return this.chatService.createGroupChat(req.user.userId, body);
  }

  @Get(":chatId/messages")
  history(@Req() req: AuthedRequest, @Param("chatId") chatId: string) {
    return this.chatService.getChatHistory(req.user.userId, chatId);
  }

  @Post("message")
  sendMessage(@Req() req: AuthedRequest, @Body() body: SendMessageDto) {
    return this.chatService.sendMessage(req.user.userId, body);
  }
}
