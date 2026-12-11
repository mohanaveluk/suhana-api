import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ChatService } from './chat.service';

const convo = () => ({ id: 'c1', participantOneId: 'groom', participantTwoId: 'bride', unreadCount: 0, isUnlocked: true });

function setup(found: ReturnType<typeof convo> | null = convo()) {
  const qb: any = {};
  for (const m of ['update', 'set', 'where']) qb[m] = jest.fn(() => qb);
  qb.execute = jest.fn().mockResolvedValue({ affected: 1 });
  const convRepo: any = { findOne: jest.fn().mockResolvedValue(found), save: jest.fn(async (x: any) => x) };
  const msgRepo: any = {
    find: jest.fn().mockResolvedValue([{ id: 'm1', content: 'hi' }]),
    findOne: jest.fn().mockResolvedValue({ id: 'm1', conversationId: 'c1', senderId: 'groom' }),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => ({ ...x, id: 'new' })),
    delete: jest.fn().mockResolvedValue({}),
    createQueryBuilder: jest.fn(() => qb),
  };
  const service = new ChatService(convRepo, msgRepo, {} as any, {} as any);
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
  ];

  it.each(asOutsider)('%s by an outsider is a 404 and touches nothing', async (_name, call) => {
    const { service, convRepo, msgRepo, qb } = setup();
    await expect(call(service)).rejects.toBeInstanceOf(NotFoundException);
    expect(msgRepo.find).not.toHaveBeenCalled();
    expect(msgRepo.save).not.toHaveBeenCalled();
    expect(msgRepo.delete).not.toHaveBeenCalled();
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
      await expect(service.getMessages('c1', who)).resolves.toEqual([{ id: 'm1', content: 'hi' }]);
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
