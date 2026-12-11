import { blockedAccountIds, isBlockedBetween } from 'src/shared/utils/member-blocks.util';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Conversation, Message, Profile, User } from '../user/entity';

@Injectable()
export class ChatService {
  private readonly typingState = new Map<string, { userId: string; expiresAt: number }>();

  private readonly icebreakers = [
    "What's the one thing you can't live without?",
    'If you could travel anywhere tomorrow, where would you go?',
    "What's your idea of a perfect weekend?",
    "What's your favourite book or movie?",
    'Do you prefer mountains or beaches?',
    "What's the most adventurous thing you've done?",
    "What's your go-to comfort food?",
    'If you could have dinner with anyone, who would it be?',
  ];

  constructor(
    @InjectRepository(Conversation) private readonly convRepo: Repository<Conversation>,
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Profile) private readonly profileRepo: Repository<Profile>,
  ) {}

  async getConversations(userId: string) {
    const convos = await this.convRepo
      .createQueryBuilder('c')
      .where('c.participantOneId = :userId OR c.participantTwoId = :userId', { userId })
      .orderBy('c.createdAt', 'DESC')
      .getMany();

    // Conversations with a member either side has blocked are hidden from both.
    const blocked = new Set(await blockedAccountIds(this.convRepo.manager, userId));
    const visible = convos.filter((c) => !blocked.has(c.participantOneId === userId ? c.participantTwoId : c.participantOneId));

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

    const result = await Promise.all(
      visible.map(async (c) => {
        const partnerId = c.participantOneId === userId ? c.participantTwoId : c.participantOneId;

        const [lastMessage, partner] = await Promise.all([
          this.msgRepo.findOne({
            where: { conversationId: c.id },
            order: { timestamp: 'DESC' },
          }),
          this.userRepo.findOne({
            where: {  id: partnerId  },
            relations: ['profile', 'profile.photos'],
          }),
        ]);

        let partnerProfile = partner?.profile ? {...partner?.profile, userId: partnerId} : null;
        return {
          ...c,
          lastMessage,
          partnerProfile: partnerProfile,
          partnerId,
          participants: [c.participantOneId, c.participantTwoId],
          isOnline: partner?.last_active ? partner.last_active > fiveMinutesAgo : false,
        };
      }),
    );

    return result;
  }

  /**
   * Loads a conversation the caller takes part in. Every `/chat/conversations/:id/*` route goes
   * through this: before it, any signed-in member holding a conversation id could read its
   * messages, post into it, mark it read or set typing. Someone else's conversation gets the same
   * 404 as an unknown id.
   */
  async requireParticipant(conversationId: string, userId: string): Promise<Conversation> {
    const convo = await this.convRepo.findOne({ where: { id: conversationId } });
    if (!convo || (convo.participantOneId !== userId && convo.participantTwoId !== userId)) {
      throw new NotFoundException('Conversation not found');
    }
    return convo;
  }

  /**
   * [requireParticipant] plus: neither member has blocked the other. Used before anything is sent
   * (text, attachment upload). Reading the history stays allowed.
   */
  async requireCanMessage(conversationId: string, userId: string): Promise<Conversation> {
    const convo = await this.requireParticipant(conversationId, userId);
    const partnerId = convo.participantOneId === userId ? convo.participantTwoId : convo.participantOneId;
    if (await isBlockedBetween(this.convRepo.manager, userId, partnerId)) {
      throw new ForbiddenException("You can't message this member.");
    }
    return convo;
  }

  async getMessages(conversationId: string, userId: string) {
    await this.requireParticipant(conversationId, userId);

    return this.msgRepo.find({
      where: { conversationId },
      order: { timestamp: 'ASC' },
    });
  }

  async startConversation(userId: string, receiverId: string) {
    if (await isBlockedBetween(this.convRepo.manager, userId, receiverId)) {
      throw new ForbiddenException("You can't message this member.");
    }
    return this.startConversationByProfiles(userId, receiverId);
  }

  async startConversationByProfiles(profileIdA: string, profileIdB: string, seedMessage?: string) {
    const existing = await this.convRepo
      .createQueryBuilder('c')
      .where('(c.participantOneId = :profileIdA AND c.participantTwoId = :profileIdB) OR (c.participantOneId = :profileIdB AND c.participantTwoId = :profileIdA)', { profileIdA, profileIdB })
      .getOne();

    if (existing) return existing;

    const convo = await this.convRepo.save(
      this.convRepo.create({ participantOneId: profileIdA, participantTwoId: profileIdB, isUnlocked: true }),
    );

    if (seedMessage) {
      await this.msgRepo.save(
        this.msgRepo.create({ conversationId: convo.id, senderId: profileIdA, receiverId: profileIdB, content: seedMessage, type: 'text' }),
      );
      convo.unreadCount = 1;
      await this.convRepo.save(convo);
    }

    return convo;
  }

  async sendMessage(conversationId: string, senderId: string, content: string, type = 'text') {
    const convo = await this.requireCanMessage(conversationId, senderId);

    const receiverId = convo.participantOneId === senderId ? convo.participantTwoId : convo.participantOneId;

    const message = this.msgRepo.create({
      conversationId,
      senderId: senderId,
      receiverId,
      content,
      type,
    });

    convo.unreadCount += 1;
    await this.convRepo.save(convo);

    return this.msgRepo.save(message);
  }

  async markAsRead(conversationId: string, userId: string) {
    await this.requireParticipant(conversationId, userId);

    await this.msgRepo
      .createQueryBuilder()
      .update(Message)
      .set({ isRead: true })
      .where('conversationId = :conversationId AND receiverId = :userId AND isRead = false', { conversationId, userId })
      .execute();

    const convo = await this.convRepo.findOne({ where: { id: conversationId } });
    if (convo) {
      convo.unreadCount = 0;
      await this.convRepo.save(convo);
    }

    return { message: 'Messages marked as read' };
  }

  async sendAttachment(conversationId: string, senderId: string, fileUrl: string) {
    const convo = await this.requireCanMessage(conversationId, senderId);

    const receiverId = convo.participantOneId === senderId ? convo.participantTwoId : convo.participantOneId;

    const message = this.msgRepo.create({
      conversationId,
      senderId: senderId,
      receiverId,
      content: fileUrl,
      type: 'attachment',
      attachmentUrl: fileUrl,
    });

    convo.unreadCount += 1;
    await this.convRepo.save(convo);

    const messageResponse = await this.msgRepo.save(message);
    return messageResponse;
  }

  async setTyping(conversationId: string, userId: string, isTyping: boolean) {
    await this.requireParticipant(conversationId, userId);

    if (isTyping) {
      this.typingState.set(conversationId, { userId, expiresAt: Date.now() + 5000 });
    } else {
      this.typingState.delete(conversationId);
    }

    return { conversationId, userId, isTyping };
  }

  async getTyping(conversationId: string, requestUserId: string) {
    await this.requireParticipant(conversationId, requestUserId);
    const state = this.typingState.get(conversationId);

    if (!state || Date.now() > state.expiresAt) {
      this.typingState.delete(conversationId);
      return { conversationId, isTyping: false };
    }

    if (state.userId === requestUserId) {
      return { conversationId, isTyping: false };
    }

    return { conversationId, isTyping: true };
  }

  async deleteMessage(conversationId: string, messageId: string, userId: string) {
    await this.requireParticipant(conversationId, userId);
    const message = await this.msgRepo.findOne({ where: { id: messageId, conversationId } });
    if (!message) throw new NotFoundException('Message not found');
    if (message.senderId !== userId) throw new ForbiddenException('Cannot delete another user\'s message');
    await this.msgRepo.delete(messageId);
    return { message: 'Message deleted' };
  }

  getIcebreakers() {
    return this.icebreakers;
  }
}
