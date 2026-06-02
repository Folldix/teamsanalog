import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { JoinRoomDto } from "./dto/join-room.dto";
import { MeetingsService } from "./meetings.service";

type SignalPayload = {
  roomId: string;
  targetSocketId: string;
  senderUserId: string;
  payload: unknown;
};

@WebSocketGateway({ cors: { origin: "*" }, namespace: "/meetings" })
export class MeetingsGateway {
  @WebSocketServer()
  server!: Server;

  constructor(private readonly meetingsService: MeetingsService) {}

  @SubscribeMessage("join-room")
  async joinRoom(@MessageBody() body: JoinRoomDto, @ConnectedSocket() client: Socket) {
    const roomState = await this.meetingsService.joinRoomAsync(
      body.roomId,
      body.userId,
      client.id,
      body.accessCode,
    );
    if (!roomState.ok) {
      client.emit("room-error", { message: roomState.message });
      return;
    }

    for (const socketId of roomState.displacedSocketIds) {
      this.server.to(body.roomId).emit("participant-left", { socketId, userId: body.userId });
      this.server.sockets.sockets.get(socketId)?.disconnect(true);
    }

    client.join(body.roomId);
    client.data.roomId = body.roomId;
    client.data.userId = body.userId;

    client.emit("room-joined", {
      roomId: body.roomId,
      participants: roomState.participants,
      role: roomState.role,
      limit: 30,
    });
    client.to(body.roomId).emit("participant-joined", {
      socketId: client.id,
      userId: body.userId,
      role: roomState.role,
    });
  }

  @SubscribeMessage("webrtc-offer")
  offer(@MessageBody() body: SignalPayload, @ConnectedSocket() client: Socket) {
    this.server.to(body.targetSocketId).emit("webrtc-offer", {
      roomId: body.roomId,
      senderSocketId: client.id,
      senderUserId: body.senderUserId,
      payload: body.payload,
    });
  }

  @SubscribeMessage("webrtc-answer")
  answer(@MessageBody() body: SignalPayload, @ConnectedSocket() client: Socket) {
    this.server.to(body.targetSocketId).emit("webrtc-answer", {
      roomId: body.roomId,
      senderSocketId: client.id,
      senderUserId: body.senderUserId,
      payload: body.payload,
    });
  }

  @SubscribeMessage("webrtc-ice-candidate")
  iceCandidate(@MessageBody() body: SignalPayload, @ConnectedSocket() client: Socket) {
    this.server.to(body.targetSocketId).emit("webrtc-ice-candidate", {
      roomId: body.roomId,
      senderSocketId: client.id,
      senderUserId: body.senderUserId,
      payload: body.payload,
    });
  }

  @SubscribeMessage("screen-share-started")
  screenShareStarted(@MessageBody() body: { roomId: string; userId: string }) {
    this.server.to(body.roomId).emit("screen-share-started", body);
  }

  @SubscribeMessage("screen-share-stopped")
  screenShareStopped(@MessageBody() body: { roomId: string; userId: string }) {
    this.server.to(body.roomId).emit("screen-share-stopped", body);
  }

  handleDisconnect(client: Socket) {
    const roomId = client.data.roomId as string | undefined;
    const userId = client.data.userId as string | undefined;
    if (!roomId || !userId) {
      return;
    }
    this.meetingsService.leaveRoom(roomId, client.id);
    client.to(roomId).emit("participant-left", { socketId: client.id, userId });
  }
}
