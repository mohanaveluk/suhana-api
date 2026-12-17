import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ChatService } from './chat.service';

const convo = () => ({ id: 'c1', participantOneId: 'groom', participantTwoId: 'bride', unreadCount: 0, isUnlocked: true });

function setup(found: ReturnType<typeof convo> | null = convo(), blocks: Array<{ blockedByUserId: string; blockedUserId: string }> = []) {
  const qb: any = {};
  for (const m of ['update', 'set', 'where']) qb[m] = jest.fn(() => qb);
  qb.execute = jest.fn().mockResolvedValue({ affected: 1 });
  // Active blocks, as user_blocks rows; the helpers read them through the entity manager.
  const blockQb: any = {};
  for (const m of ['select', 'where', 'andWhere']) blockQb[m] = jest.fn(() => blockQb);
  blockQb.getCount = jest.fn(async () => blocks.length);
  blockQb.getMany = jest.fn(async () => blocks);
  const convQb: any = {};
  for (const m of ['where', 'orderBy']) convQb[m] = jest.fn(() => convQb);
  convQb.getMany = jest.fn(async () => (found ? [found] : []));
  const convRepo: any = {
    findOne: jest.fn().mockResolvedValue(found),
    save: jest.fn(async (x: any) => x),
    createQueryBuilder: jest.fn(() => convQb),
    manager: { getRepository: jest.fn(() => ({ createQueryBuilder: jest.fn(() => blockQb) })) },
  };
  const msgRepo: any = {
    find: jest.fn().mockResolvedValue([{ id: 'm1', content: 'hi' }]),
    findOne: jest.fn().mockResolvedValue({ id: 'm1', conversationId: 'c1', senderId: 'groom' }),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => ({ ...x, id: 'new' })),
    delete: jest.fn().mockResolvedValue({}),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn(() => qb),
  };
  const userRepo: any = { findOne: jest.fn().mockResolvedValue({ id: 'groom', profile: null }) };
  const service = new ChatService(convRepo, msgRepo, userRepo, {} as any);
  return { service, convRepo, msgRepo, qb };
}

describe('ChatService — only the two participants can use a conversation', () => {
  /** Every conversation route, called as someone who is not in the conversation. */
  const asOutsider: Array<[string, (s: ChatService) => Promise<unknown>]> = [
    ['getMessages', (s) => s.getMessages('c1', 'intruder')],
    ['sendMessage', (s) => s.sendMessage('c1', 'intruder', 'hello')],
    ['sendAttachment', (s) => s.sendAttachment('c1', 'intruder', 'https://x/f.jpg')],
    ['markAsRead', (s) => s.markAsRead('c1', 'intruder')],
    ['setTyping', (s) => s.setTyping('c1', 'intruder', true)],
    ['getTyping', (s) => s.getTyping('c1', 'intruder')],
    ['deleteMessage', (s) => s.deleteMessage('c1', 'm1', 'intruder')],
    ['deleteMessages', (s) => s.deleteMessages('c1', ['m1'], 'intruder', 'me')],
  ];

  it.each(asOutsider)('%s by an outsider is a 404 and touches nothing', async (_name, call) => {
    const { service, convRepo, msgRepo, qb } = setup();
    await expect(call(service)).rejects.toBeInstanceOf(NotFoundException);
    expect(msgRepo.find).not.toHaveBeenCalled();
    expect(msgRepo.save).not.toHaveBeenCalled();
    expect(msgRepo.delete).not.toHaveBeenCalled();
    expect(msgRepo.update).not.toHaveBeenCalled();
    expect(qb.execute).not.toHaveBeenCalled();
    expect(convRepo.save).not.toHaveBeenCalled();
  });

  it.each(asOutsider)('%s on an unknown conversation is a 404', async (_name, call) => {
    const { service } = setup(null);
    await expect(call(service)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('either participant can read the messages', async () => {
    for (const who of ['groom', 'bride']) {
      const { service } = setup();
      await expect(service.getMessages('c1', who)).resolves.toMatchObject([{ id: 'm1', content: 'hi', isDeleted: false }]);
    }
  });

  it('a participant’s message goes to the other participant', async () => {
    const { service } = setup();
    const saved: any = await service.sendMessage('c1', 'bride', 'hello');
    expect(saved).toMatchObject({ conversationId: 'c1', senderId: 'bride', receiverId: 'groom', content: 'hello' });
  });

  it('a participant can mark the conversation read', async () => {
    const { service, qb } = setup();
    await service.markAsRead('c1', 'bride');
    expect(qb.execute).toHaveBeenCalled();
  });

  it('typing is visible to the other participant only', async () => {
    const { service } = setup();
    await service.setTyping('c1', 'groom', true);
    await expect(service.getTyping('c1', 'bride')).resolves.toMatchObject({ isTyping: true });
    await expect(service.getTyping('c1', 'groom')).resolves.toMatchObject({ isTyping: false });
  });

  it('a participant still cannot delete the other participant’s message', async () => {
    const { service } = setup();
    await expect(service.deleteMessage('c1', 'm1', 'bride')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ChatService — blocks', () => {
  const block = [{ blockedByUserId: 'bride', blockedUserId: 'groom' }];

  it.each([
    ['sendMessage', (s: ChatService) => s.sendMessage('c1', 'groom', 'hello')],
    ['sendAttachment', (s: ChatService) => s.sendAttachment('c1', 'groom', 'https://x/f.jpg')],
    ['startConversation', (s: ChatService) => s.startConversation('groom', 'bride')],
    ['requireCanMessage', (s: ChatService) => s.requireCanMessage('c1', 'groom')],
  ])('%s is refused when either member has blocked the other', async (_name, call) => {
    const { service, msgRepo, convRepo } = setup(convo(), block);
    await expect(call(service)).rejects.toBeInstanceOf(ForbiddenException);
    expect(msgRepo.save).not.toHaveBeenCalled();
    expect(convRepo.save).not.toHaveBeenCalled();
  });

  it('the history can still be read', async () => {
    const { service } = setup(convo(), block);
    await expect(service.getMessages('c1', 'groom')).resolves.toHaveLength(1);
  });

  it('the conversation is hidden from both members’ lists', async () => {
    for (const who of ['groom', 'bride']) {
      const { service } = setup(convo(), block);
      await expect(service.getConversations(who)).resolves.toEqual([]);
    }
  });

  it('without a block the conversation is listed', async () => {
    const { service } = setup(convo(), []);
    const list: any[] = await service.getConversations('groom');
    expect(list.map((c) => c.partnerId)).toEqual(['bride']);
  });
});

describe('ChatService — message actions', () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const msg = (over: Record<string, unknown> = {}) => ({
    id: 'm1', conversationId: 'c1', senderId: 'groom', receiverId: 'bride', content: 'hello', type: 'text',
    attachmentUrl: null, isRead: false, timestamp: minutesAgo(5), deletedAt: null, deletedForSender: false,
    deletedForReceiver: false, replyToId: null, isForwarded: false, ...over,
  });

  it('never physically deletes: delete for everyone sets deletedAt', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg()]);
    await service.deleteMessage('c1', 'm1', 'groom', 'everyone');
    expect(msgRepo.delete).not.toHaveBeenCalled();
    expect(msgRepo.update).toHaveBeenCalledWith({ id: expect.anything() }, { deletedAt: expect.any(Date) });
  });

  it('delete for everyone is refused an hour after sending', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg({ timestamp: minutesAgo(61) })]);
    await expect(service.deleteMessage('c1', 'm1', 'groom', 'everyone')).rejects.toBeInstanceOf(ForbiddenException);
    expect(msgRepo.update).not.toHaveBeenCalled();
  });

  it('delete for me hides a message from the caller only, whoever sent it', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg({ id: 'a', senderId: 'groom' }), msg({ id: 'b', senderId: 'bride', receiverId: 'groom' })]);
    await service.deleteMessages('c1', ['a', 'b'], 'groom', 'me');
    expect(msgRepo.update).toHaveBeenCalledWith({ id: expect.anything() }, { deletedForSender: true });
    expect(msgRepo.update).toHaveBeenCalledWith({ id: expect.anything() }, { deletedForReceiver: true });
  });

  it('deleting several for everyone is all-or-nothing', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg({ id: 'a' }), msg({ id: 'b', senderId: 'bride', receiverId: 'groom' })]);
    await expect(service.deleteMessages('c1', ['a', 'b'], 'groom', 'everyone')).rejects.toBeInstanceOf(ForbiddenException);
    expect(msgRepo.update).not.toHaveBeenCalled();
  });

  it('a message id from another conversation is a 404', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([]);
    await expect(service.deleteMessages('c1', ['elsewhere'], 'groom', 'me')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deleted messages come back without their content, and hidden ones are filtered by the query', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg({ deletedAt: new Date(), content: 'secret', attachmentUrl: 'https://x/f.pdf' })]);
    const [m] = await service.getMessages('c1', 'bride');
    expect(m).toMatchObject({ isDeleted: true, content: '', attachmentUrl: null });
    expect(m).not.toHaveProperty('deletedForSender');
    expect(msgRepo.find.mock.calls[0][0].where).toEqual([
      { conversationId: 'c1', senderId: 'bride', deletedForSender: false },
      { conversationId: 'c1', receiverId: 'bride', deletedForReceiver: false },
    ]);
  });

  it('a reply carries the quoted message', async () => {
    const { service, msgRepo } = setup();
    msgRepo.findOne.mockResolvedValue(msg({ id: 'q', content: 'Where do you live?' }));
    const saved = await service.sendMessage('c1', 'bride', 'Chennai', 'text', 'q');
    expect(saved).toMatchObject({ replyToId: 'q', replyTo: { id: 'q', content: 'Where do you live?', isDeleted: false } });
  });

  it('a reply to a message outside the conversation, or a deleted one, is refused', async () => {
    const { service, msgRepo } = setup();
    msgRepo.findOne.mockResolvedValue(null);
    await expect(service.sendMessage('c1', 'bride', 'x', 'text', 'nope')).rejects.toBeInstanceOf(BadRequestException);
    msgRepo.findOne.mockResolvedValue(msg({ deletedAt: new Date() }));
    await expect(service.sendMessage('c1', 'bride', 'x', 'text', 'm1')).rejects.toBeInstanceOf(BadRequestException);
    expect(msgRepo.save).not.toHaveBeenCalled();
  });

  it('forwarding copies the message into the other conversation, marked forwarded', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg({ type: 'attachment', content: 'https://x/f.pdf', attachmentUrl: 'https://x/f.pdf' })]);
    const out = await service.forwardMessages('groom', ['m1'], ['c1']);
    expect(out.forwarded).toBe(1);
    expect(msgRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      senderId: 'groom', receiverId: 'bride', type: 'attachment', attachmentUrl: 'https://x/f.pdf', isForwarded: true,
    }));
  });

  it('deleted, hidden or unseen messages cannot be forwarded', async () => {
    const { service, msgRepo } = setup();
    msgRepo.find.mockResolvedValue([msg({ deletedAt: new Date() })]);
    await expect(service.forwardMessages('groom', ['m1'], ['c1'])).rejects.toBeInstanceOf(BadRequestException);
    msgRepo.find.mockResolvedValue([msg({ deletedForSender: true })]);
    await expect(service.forwardMessages('groom', ['m1'], ['c1'])).rejects.toBeInstanceOf(NotFoundException);
    msgRepo.find.mockResolvedValue([msg()]);
    await expect(service.forwardMessages('stranger', ['m1'], ['c1'])).rejects.toBeInstanceOf(NotFoundException);
    expect(msgRepo.save).not.toHaveBeenCalled();
  });
});
