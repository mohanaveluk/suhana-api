import { blockedAccountIds, isBlockedBetween } from 'src/shared/utils/member-blocks.util';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { DeleteScope } from './dto/chat.dto';

/** How long after sending a message its sender may still delete it for everyone. */
export const DELETE_FOR_EVERYONE_WINDOW_MS = 60 * 60 * 1000;

/** A message as clients receive it. */
export type MessageView = Omit<Message, 'conversation' | 'deletedForSender' | 'deletedForReceiver'> & {
  isDeleted: boolean;
  replyTo: ReplyPreview | null;
};

/** The quoted message shown above a reply. */
export interface ReplyPreview {
  id: string;
  senderId: string;
  type: string;
  content: string;
  attachmentUrl: string | null;
  isDeleted: boolean;
}
import { Conversation, Message, Profile, User } from '../user/entity';
import { assertCleanText } from 'src/shared/moderation/text-filter';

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
          // Newest message the caller hasn't deleted for themself.
          this.msgRepo.findOne({
            where: [
              { conversationId: c.id, senderId: userId, deletedForSender: false },
              { conversationId: c.id, receiverId: userId, deletedForReceiver: false },
            ],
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
          lastMessage: lastMessage ? this.view(lastMessage, null) : null,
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

    const messages = await this.msgRepo.find({
      where: [
        { conversationId, senderId: userId, deletedForSender: false },
        { conversationId, receiverId: userId, deletedForReceiver: false },
      ],
      order: { timestamp: 'ASC' },
    });
    return this.withReplies(messages);
  }

  /**
   * What clients see of a message. A message deleted for everyone keeps its row but loses its
   * content and file link; the per-member "delete for me" flags are never sent.
   */
  private view(m: Message, replyTo: ReplyPreview | null): MessageView {
    const { conversation: _c, deletedForSender: _s, deletedForReceiver: _r, ...rest } = m as Message & {
      conversation?: unknown;
    };
    const isDeleted = m.deletedAt != null;
    return {
      ...rest,
      content: isDeleted ? '' : m.content,
      attachmentUrl: isDeleted ? null : m.attachmentUrl ?? null,
      deletedAt: m.deletedAt ?? null,
      replyToId: m.replyToId ?? null,
      isForwarded: !!m.isForwarded,
      isDeleted,
      replyTo: isDeleted ? null : replyTo,
    } as MessageView;
  }

  private preview(m: Message): ReplyPreview {
    const isDeleted = m.deletedAt != null;
    return {
      id: m.id,
      senderId: m.senderId,
      type: m.type,
      content: isDeleted ? '' : (m.content ?? '').slice(0, 200),
      attachmentUrl: isDeleted ? null : m.attachmentUrl ?? null,
      isDeleted,
    };
  }

  /** Views for [messages], with the quoted message of each reply (looked up in one query). */
  private async withReplies(messages: Message[]): Promise<MessageView[]> {
    const ids = [...new Set(messages.map((m) => m.replyToId).filter((id): id is string => !!id))];
    const byId = new Map<string, Message>(messages.map((m) => [m.id, m]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
      for (const m of await this.msgRepo.find({ where: { id: In(missing) } })) byId.set(m.id, m);
    }
    return messages.map((m) => {
      const quoted = m.replyToId ? byId.get(m.replyToId) : undefined;
      return this.view(m, quoted && quoted.conversationId === m.conversationId ? this.preview(quoted) : null);
    });
  }

  /** The message being replied to: must exist in the same conversation and not be deleted. */
  private async replyTarget(conversationId: string, replyToId?: string | null): Promise<Message | null> {
    if (!replyToId) return null;
    const target = await this.msgRepo.findOne({ where: { id: replyToId, conversationId } });
    if (!target) throw new BadRequestException('The message you are replying to was not found.');
    if (target.deletedAt) throw new BadRequestException("You can't reply to a deleted message.");
    return target;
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

  async sendMessage(conversationId: string, senderId: string, content: string, type = 'text', replyToId?: string) {
    assertCleanText({ 'your message': content });
    const convo = await this.requireCanMessage(conversationId, senderId);
    const quoted = await this.replyTarget(conversationId, replyToId);

    const receiverId = convo.participantOneId === senderId ? convo.participantTwoId : convo.participantOneId;

    const message = this.msgRepo.create({
      conversationId,
      senderId: senderId,
      receiverId,
      content,
      type,
      replyToId: quoted?.id ?? null,
    });

    convo.unreadCount += 1;
    await this.convRepo.save(convo);

    const saved = await this.msgRepo.save(message);
    return this.view(saved, quoted ? this.preview(quoted) : null);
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

  async sendAttachment(conversationId: string, senderId: string, fileUrl: string, replyToId?: string) {
    const convo = await this.requireCanMessage(conversationId, senderId);
    const quoted = await this.replyTarget(conversationId, replyToId);

    const receiverId = convo.participantOneId === senderId ? convo.participantTwoId : convo.participantOneId;

    const message = this.msgRepo.create({
      conversationId,
      senderId: senderId,
      receiverId,
      content: fileUrl,
      type: 'attachment',
      attachmentUrl: fileUrl,
      replyToId: quoted?.id ?? null,
    });

    convo.unreadCount += 1;
    await this.convRepo.save(convo);

    const saved = await this.msgRepo.save(message);
    return this.view(saved, quoted ? this.preview(quoted) : null);
  }

  /** Checks a reply target before an attachment is uploaded (so a bad id doesn't store a file). */
  async checkReplyTarget(conversationId: string, replyToId?: string | null) {
    await this.replyTarget(conversationId, replyToId);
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

  /**
   * Deletes one message. Never removes the row (soft delete):
   * - `everyone` (the default, as the website has always sent): sender only, within an hour of
   *   sending; both members then see "This message was deleted".
   * - `me`: hides it from the caller only; works on either member's messages.
   */
  async deleteMessage(conversationId: string, messageId: string, userId: string, scope: DeleteScope = 'everyone') {
    return this.deleteMessages(conversationId, [messageId], userId, scope);
  }

  /** [deleteMessage] for several messages at once (all or nothing). */
  async deleteMessages(conversationId: string, messageIds: string[], userId: string, scope: DeleteScope) {
    await this.requireParticipant(conversationId, userId);
    const ids = [...new Set(messageIds)];
    const messages = await this.msgRepo.find({ where: { id: In(ids), conversationId } });
    if (messages.length !== ids.length) throw new NotFoundException('Message not found');

    if (scope === 'everyone') {
      const now = Date.now();
      for (const m of messages) {
        if (m.senderId !== userId) throw new ForbiddenException('Cannot delete another user\'s message');
        if (!m.deletedAt && now - new Date(m.timestamp).getTime() > DELETE_FOR_EVERYONE_WINDOW_MS) {
          throw new ForbiddenException('Messages can only be deleted for everyone within an hour of sending.');
        }
      }
      const fresh = messages.filter((m) => !m.deletedAt).map((m) => m.id);
      if (fresh.length) {
        await this.msgRepo.update({ id: In(fresh) }, { deletedAt: new Date() });
      }
    } else {
      const sent = messages.filter((m) => m.senderId === userId).map((m) => m.id);
      const received = messages.filter((m) => m.senderId !== userId).map((m) => m.id);
      if (sent.length) await this.msgRepo.update({ id: In(sent) }, { deletedForSender: true });
      if (received.length) await this.msgRepo.update({ id: In(received) }, { deletedForReceiver: true });
    }
    return { message: ids.length === 1 ? 'Message deleted' : 'Messages deleted', deleted: ids.length, for: scope };
  }

  /**
   * Copies messages into other conversations of the caller, marked as forwarded. The caller must
   * be able to see each message and be allowed to message in each target conversation.
   */
  async forwardMessages(userId: string, messageIds: string[], conversationIds: string[]) {
    const ids = [...new Set(messageIds)];
    const found = await this.msgRepo.find({ where: { id: In(ids) } });
    const byId = new Map(found.map((m) => [m.id, m]));
    const sources = ids.map((id) => byId.get(id));
    for (const m of sources) {
      const hidden = !m
        || (m.senderId === userId ? m.deletedForSender : m.receiverId === userId ? m.deletedForReceiver : true);
      if (!m || hidden) throw new NotFoundException('Message not found');
      if (m.deletedAt) throw new BadRequestException("Deleted messages can't be forwarded.");
      if (m.type === 'system') throw new BadRequestException("This message can't be forwarded.");
      if (m.type !== 'attachment') assertCleanText({ 'the message you are forwarding': m.content });
    }
    // The caller must take part in every source conversation.
    for (const convId of new Set(sources.map((m) => m!.conversationId))) {
      await this.requireParticipant(convId, userId);
    }

    const targets = [];
    for (const convId of [...new Set(conversationIds)]) targets.push(await this.requireCanMessage(convId, userId));

    const results: MessageView[] = [];
    for (const convo of targets) {
      const receiverId = convo.participantOneId === userId ? convo.participantTwoId : convo.participantOneId;
      for (const m of sources) {
        const copy = this.msgRepo.create({
          conversationId: convo.id,
          senderId: userId,
          receiverId,
          content: m!.content,
          type: m!.type === 'attachment' ? 'attachment' : 'text',
          attachmentUrl: m!.attachmentUrl ?? null,
          isForwarded: true,
        });
        results.push(this.view(await this.msgRepo.save(copy), null));
      }
      convo.unreadCount += sources.length;
      await this.convRepo.save(convo);
    }
    return { forwarded: results.length, messages: results };
  }

  getIcebreakers() {
    return this.icebreakers;
  }
}
