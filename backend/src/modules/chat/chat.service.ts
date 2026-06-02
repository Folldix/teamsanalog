import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { UserEntity } from "../users/entities/user.entity";
import { CreateGroupChatDto } from "./dto/create-group-chat.dto";
import { SendMessageDto } from "./dto/send-message.dto";
import { ChatMessageEntity } from "./entities/chat-message.entity";
import { ChatParticipantEntity } from "./entities/chat-participant.entity";
import { ChatRoomEntity } from "./entities/chat-room.entity";

@Injectable()
export class ChatService {
  constructor(
    @InjectRepository(ChatRoomEntity)
    private readonly chatsRepository: Repository<ChatRoomEntity>,
    @InjectRepository(ChatParticipantEntity)
    private readonly participantsRepository: Repository<ChatParticipantEntity>,
    @InjectRepository(ChatMessageEntity)
    private readonly messagesRepository: Repository<ChatMessageEntity>,
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
  ) {}

  private serializePublicUser(user?: UserEntity | null) {
    return user ? { id: user.id, name: user.name, email: user.email } : undefined;
  }

  private serializeMessage(message: ChatMessageEntity) {
    return {
      id: message.id,
      chatId: message.chatId,
      senderId: message.senderId,
      content: message.content,
      fileUrl: message.fileUrl,
      createdAt: message.createdAt,
      sender: this.serializePublicUser(message.sender),
    };
  }

  private serializeChat(chat: ChatRoomEntity) {
    return {
      id: chat.id,
      type: chat.type,
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      participants: chat.participants?.map((participant) => ({
        id: participant.id,
        chatId: participant.chatId,
        userId: participant.userId,
        user: this.serializePublicUser(participant.user),
      })),
    };
  }

  async createPrivateChat(currentUserId: string, targetUserId: string) {
    if (currentUserId === targetUserId) {
      throw new ForbiddenException("Cannot create private chat with yourself");
    }

    const existing = await this.chatsRepository
      .createQueryBuilder("chat")
      .innerJoin("chat.participants", "participant")
      .where("chat.type = :type", { type: "private" })
      .andWhere("participant.user_id IN (:...ids)", { ids: [currentUserId, targetUserId] })
      .groupBy("chat.id")
      .having("COUNT(DISTINCT participant.user_id) = 2")
      .getOne();

    if (existing) {
      return existing;
    }

    const users = await this.usersRepository.find({ where: { id: In([currentUserId, targetUserId]) } });
    if (users.length !== 2) {
      throw new NotFoundException("User not found");
    }

    const chat = await this.chatsRepository.save(this.chatsRepository.create({ type: "private" }));
    await this.participantsRepository.save([
      this.participantsRepository.create({ chatId: chat.id, userId: currentUserId }),
      this.participantsRepository.create({ chatId: chat.id, userId: targetUserId }),
    ]);
    return chat;
  }

  async createGroupChat(currentUserId: string, dto: CreateGroupChatDto) {
    const ids = [...new Set([currentUserId, ...dto.participantIds])];
    const users = await this.usersRepository.find({ where: { id: In(ids) } });
    if (users.length !== ids.length) {
      throw new NotFoundException("One or more participants are not found");
    }

    const chat = await this.chatsRepository.save(
      this.chatsRepository.create({
        type: "group",
        title: dto.title,
      }),
    );
    await this.participantsRepository.save(
      ids.map((userId) => this.participantsRepository.create({ chatId: chat.id, userId })),
    );
    return chat;
  }

  async getMyChats(currentUserId: string) {
    const chats = await this.chatsRepository
      .createQueryBuilder("chat")
      .innerJoin("chat.participants", "participant", "participant.user_id = :userId", { userId: currentUserId })
      .leftJoinAndSelect("chat.participants", "allParticipants")
      .leftJoinAndSelect("allParticipants.user", "participantUser")
      .orderBy("chat.updated_at", "DESC")
      .getMany();
    return chats.map((chat) => this.serializeChat(chat));
  }

  async sendMessage(currentUserId: string, dto: SendMessageDto) {
    const isParticipant = await this.participantsRepository.findOne({
      where: { chatId: dto.chatId, userId: currentUserId },
    });
    if (!isParticipant) {
      throw new ForbiddenException("No access to this chat");
    }

    const message = await this.messagesRepository.save(
      this.messagesRepository.create({
        chatId: dto.chatId,
        senderId: currentUserId,
        content: dto.content,
        fileUrl: dto.fileUrl,
      }),
    );
    await this.chatsRepository.update({ id: dto.chatId }, { updatedAt: new Date() });
    const saved = await this.messagesRepository.findOne({
      where: { id: message.id },
      relations: { sender: true },
    });
    if (!saved) {
      throw new NotFoundException("Message not found");
    }
    return this.serializeMessage(saved);
  }

  async getChatHistory(currentUserId: string, chatId: string) {
    const isParticipant = await this.participantsRepository.findOne({
      where: { chatId, userId: currentUserId },
    });
    if (!isParticipant) {
      throw new ForbiddenException("No access to this chat");
    }

    const messages = await this.messagesRepository.find({
      where: { chatId },
      relations: { sender: true },
      order: { createdAt: "ASC" },
      take: 200,
    });
    return messages.map((message) => this.serializeMessage(message));
  }
}
