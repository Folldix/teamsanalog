import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { SendMessageDto } from "./dto/send-message.dto";
import { ChatService } from "./chat.service";

@WebSocketGateway({ cors: { origin: "*" }, namespace: "/chat" })
export class ChatGateway {
  @WebSocketServer()
  server!: Server;

  constructor(private readonly chatService: ChatService) {}

  @SubscribeMessage("join-chat")
  joinChat(@MessageBody() chatId: string, @ConnectedSocket() client: Socket) {
    client.join(chatId);
    client.emit("joined-chat", { chatId });
  }

  @SubscribeMessage("send-message")
  async sendMessage(
    @MessageBody() payload: SendMessageDto & { userId: string },
    @ConnectedSocket() client: Socket,
  ) {
    const saved = await this.chatService.sendMessage(payload.userId, payload);
    this.server.to(payload.chatId).emit("new-message", saved);
    client.emit("message-sent", { id: saved?.id });
  }
}
