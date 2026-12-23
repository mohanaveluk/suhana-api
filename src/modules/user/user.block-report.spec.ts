import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UserService } from './user.service';

function setup(opts: { block?: any; report?: any; targetExists?: boolean; users?: any[]; blocks?: any[] } = {}) {
  const userRepo: any = {
    findOne: jest.fn().mockResolvedValue(opts.targetExists === false ? null : { id: 'them' }),
    find: jest.fn().mockResolvedValue(opts.users ?? []),
  };
  const blockRepo: any = {
    findOne: jest.fn().mockResolvedValue(opts.block ?? null),
    find: jest.fn().mockResolvedValue(opts.blocks ?? []),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => x),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const reportRepo: any = {
    findOne: jest.fn().mockResolvedValue(opts.report ?? null),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => x),
  };
  const service = new UserService({} as any, userRepo, {} as any, blockRepo, reportRepo, {} as any);
  return { service, userRepo, blockRepo, reportRepo };
}

describe('UserService — block', () => {
  it('blocks a member', async () => {
    const { service, blockRepo } = setup();
    await expect(service.blockUser('me', 'them')).resolves.toMatchObject({ status: 'success' });
    expect(blockRepo.save).toHaveBeenCalledWith({ blockedByUserId: 'me', blockedUserId: 'them' });
  });

  it('blocking again after an unblock re-activates the old row', async () => {
    const row = { id: 'b1', blockedByUserId: 'me', blockedUserId: 'them', isActive: 0 };
    const { service, blockRepo } = setup({ block: row });
    await expect(service.blockUser('me', 'them')).resolves.toMatchObject({ status: 'success' });
    expect(blockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1', isActive: 1 }));
    expect(blockRepo.create).not.toHaveBeenCalled();
  });

  it('blocking twice is harmless', async () => {
    const { service, blockRepo } = setup({ block: { id: 'b1', isActive: 1 } });
    await expect(service.blockUser('me', 'them')).resolves.toMatchObject({ status: 'success' });
    expect(blockRepo.save).not.toHaveBeenCalled();
  });

  it('refuses self and unknown members', async () => {
    await expect(setup().service.blockUser('me', 'me')).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ targetExists: false }).service.blockUser('me', 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('unblock lifts only the caller’s own block', async () => {
    const { service, blockRepo } = setup();
    await service.unblockUser('me', 'them');
    expect(blockRepo.update).toHaveBeenCalledWith(
      { blockedByUserId: 'me', blockedUserId: 'them', isActive: 1 },
      { isActive: 0 },
    );
  });

  it('lists blocked members with name and code only', async () => {
    const at = new Date('2026-12-10T10:00:00Z');
    const { service, blockRepo } = setup({
      blocks: [{ blockedUserId: 'them', updatedAt: at }],
      users: [{
        id: 'them', first_name: 'x', email: 'secret@example.com', password: 'hash', mobile: '999',
        profile: { id: 'p1', firstName: 'Priya', lastName: 'S', profileCode: 'AUR123', dateOfBirth: '1998-01-01', photos: [{ url: 'u' }] },
      }],
    });
    const list = await service.getBlockedUsers('me');
    expect(blockRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { blockedByUserId: 'me', isActive: 1 } }));
    expect(list).toEqual([
      { accountId: 'them', profileId: 'p1', firstName: 'Priya', lastName: 'S', profileCode: 'AUR123', blockedAt: at },
    ]);
  });
});

describe('UserService — report', () => {
  it('a second member can report the same person', async () => {
    const { service, reportRepo } = setup();
    await expect(service.reportUser('second', 'them', 'Fake profile')).resolves.toMatchObject({ status: 'success' });
    expect(reportRepo.findOne).toHaveBeenCalledWith({ where: { reportedByUserId: 'second', reportedUserId: 'them' } });
    expect(reportRepo.save).toHaveBeenCalledWith({ reportedByUserId: 'second', reportedUserId: 'them', reason: 'Fake profile' });
  });

  it('tells the moderator about a new report, without personal details, and only once', async () => {
    const { userRepo, blockRepo, reportRepo } = setup();
    const events: any = { emit: jest.fn() };
    const service = new UserService({} as any, userRepo, {} as any, blockRepo, reportRepo, {} as any, events);
    await service.reportUser('second', 'them', 'Fake profile');
    reportRepo.findOne.mockResolvedValue({ id: 'r1' });
    await service.reportUser('second', 'them', 'Fake profile');
    expect(events.emit.mock.calls).toEqual([['member.reported']]);
  });

  it('the same reporter cannot report the same member twice', async () => {
    const { service, reportRepo } = setup({ report: { id: 'r1' } });
    await expect(service.reportUser('me', 'them', 'Again')).resolves.toMatchObject({ status: 'error' });
    expect(reportRepo.save).not.toHaveBeenCalled();
  });

  it('validates the reason and the member', async () => {
    await expect(setup().service.reportUser('me', 'them', '  ')).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup().service.reportUser('me', 'them', 'x'.repeat(2001))).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ targetExists: false }).service.reportUser('me', 'x', 'Spam')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup().service.reportUser('me', 'me', 'Spam')).rejects.toBeInstanceOf(BadRequestException);
  });
});
