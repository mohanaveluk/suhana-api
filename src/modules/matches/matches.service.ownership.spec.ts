import { NotFoundException } from '@nestjs/common';
import { MatchesService } from './matches.service';
import { MASKED_MOBILE } from 'src/shared/utils/safe-user.util';

/** A `users` row as TypeORM loads it, including the columns that must never leave the API. */
const accountRow = (id: string) => ({
  id,
  first_name: id,
  email: `${id}@example.test`,
  mobile: '9876543210',
  password: '$2b$10$hash',
  verification_code: '123456',
  temp_guid: 'secret-guid',
  address_line1: '1 Private Street',
  profile: { id: `${id}-profile`, firstName: id, photos: [] },
});

const matchRow = (over: Record<string, unknown> = {}) => ({
  id: 'm1', userId: 'me', matchedUserId: 'them', status: 'suggested', currentStep: 0,
  user: accountRow('me'), matchedUser: accountRow('them'), ...over,
});

function setup() {
  const matchRepo: any = { findOne: jest.fn(), save: jest.fn(async (x: any) => x) };
  const interestRepo: any = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn((x: any) => x) };
  const interestService: any = { send: jest.fn().mockResolvedValue({}) };
  const none: any = {};
  const service = new MatchesService(
    matchRepo, none, none, interestRepo, none, none, interestService, none, none, none,
  );
  return { service, matchRepo, interestRepo, interestService };
}

describe('MatchesService — only the owner can read or change a match', () => {
  it('updateStatus looks the match up by id and caller', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(matchRow());
    await service.updateStatus('m1', 'shortlisted', 'https://app.test', 'me');
    expect(matchRepo.findOne).toHaveBeenCalledWith({ where: { id: 'm1', userId: 'me' } });
  });

  it('updateStatus on another member’s match is a 404: nothing saved, no interest sent in their name', async () => {
    const { service, matchRepo, interestService } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    await expect(service.updateStatus('m1', 'interested', 'https://app.test', 'intruder'))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(matchRepo.save).not.toHaveBeenCalled();
    expect(interestService.send).not.toHaveBeenCalled();
  });

  it('updateStatus still sends the owner’s interest when none exists (unchanged behaviour)', async () => {
    const { service, matchRepo, interestService } = setup();
    matchRepo.findOne.mockResolvedValue(matchRow());
    await service.updateStatus('m1', 'interested', 'https://app.test', 'me');
    expect(interestService.send).toHaveBeenCalledWith('me', 'them', expect.any(String), 'https://app.test');
  });

  it('updateStatus returns both users without secrets or contact details', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(matchRow());
    const row: any = await service.updateStatus('m1', 'shortlisted', 'https://app.test', 'me');
    for (const user of [row.user, row.matchedUser]) {
      for (const key of ['password', 'email', 'verification_code', 'temp_guid', 'address_line1']) {
        expect(user).not.toHaveProperty(key);
      }
      expect(user.mobile).toBe(MASKED_MOBILE);
    }
    expect(row).toMatchObject({ id: 'm1', status: 'shortlisted', currentStep: 1 });
  });

  it('getMatchById only finds the caller’s own match', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    await expect(service.getMatchById('m1', 'intruder')).rejects.toBeInstanceOf(NotFoundException);
    expect(matchRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm1', userId: 'intruder' } }));
  });
});
