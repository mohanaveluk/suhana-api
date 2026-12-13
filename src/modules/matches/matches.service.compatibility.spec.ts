import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MatchesService } from './matches.service';
import { computeCompatibilityRules } from 'src/shared/matches/matches.helper';

const profile = (over: Record<string, unknown> = {}) => ({
  id: 'p-them',
  age: 29,
  religion: 'Hindu',
  motherTongue: 'Tamil',
  city: 'Chennai',
  state: 'Tamil Nadu',
  educationLevel: 'Masters',
  familyType: 'Nuclear',
  familyValues: 'Moderate',
  annualIncome: '10-15 LPA',
  user: { id: 'them' },
  ...over,
});

function setup(opts: { blocked?: boolean } = {}) {
  const myProfile = profile({ id: 'p-me', age: 27, user: undefined });
  const userRepo: any = {
    findOne: jest.fn().mockResolvedValue({ id: 'me', profile: myProfile }),
  };
  const blockQuery: any = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(opts.blocked ? 1 : 0),
  };
  const profileRepo: any = {
    findOne: jest.fn().mockResolvedValue(profile()),
    manager: { getRepository: () => ({ createQueryBuilder: () => blockQuery }) },
  };
  const none: any = {};
  const service = new MatchesService(
    none, userRepo, profileRepo, none, none, none, none, none, none, none,
  );
  return { service, userRepo, profileRepo, myProfile };
}

describe('MatchesService.getCompatibilityWithProfile', () => {
  it('returns the rule-based score with labelled factors, the same rules generated matches use', async () => {
    const { service, myProfile } = setup();
    const result = await service.getCompatibilityWithProfile('me', 'p-them');

    const expected = computeCompatibilityRules(myProfile as any, profile() as any);
    expect(result.profileId).toBe('p-them');
    expect(result.matchPercentage).toBe(expected.total);
    expect(result.breakdown).toContainEqual({
      key: 'familyValues',
      label: 'Family values',
      score: expected.breakdown.familyValues,
    });
    expect(result.breakdown).toHaveLength(Object.keys(expected.breakdown).length);
    expect(Array.isArray(result.badges)).toBe(true);
  });

  it('looks the member up by profile id among active accounts only', async () => {
    const { service, profileRepo } = setup();
    await service.getCompatibilityWithProfile('me', 'p-them');
    expect(profileRepo.findOne).toHaveBeenCalledWith({
      where: { id: 'p-them', user: { is_active: 1 } },
      relations: ['user'],
    });
  });

  it('is a 404 for an unknown or inactive member', async () => {
    const { service, profileRepo } = setup();
    profileRepo.findOne.mockResolvedValue(null);
    await expect(service.getCompatibilityWithProfile('me', 'nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('is the same 404 when either member has blocked the other', async () => {
    const { service } = setup({ blocked: true });
    await expect(service.getCompatibilityWithProfile('me', 'p-them')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses to compare the caller with themselves', async () => {
    const { service, profileRepo } = setup();
    profileRepo.findOne.mockResolvedValue(profile({ user: { id: 'me' } }));
    await expect(service.getCompatibilityWithProfile('me', 'p-me')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('is a 404 when the caller has no profile yet', async () => {
    const { service, userRepo } = setup();
    userRepo.findOne.mockResolvedValue({ id: 'me', profile: null });
    await expect(service.getCompatibilityWithProfile('me', 'p-them')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
