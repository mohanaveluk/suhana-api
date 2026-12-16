import { ProfilesService } from './profiles.service';

/**
 * GET /profiles access rules: who the viewer is comes from the verified token,
 * never from the `isAuthenticated` / `status` / `limit` query values.
 */
describe('ProfilesService.findAll access rules', () => {
  const profileRow = () => ({
    id: 'p1',
    firstName: 'Asha',
    photos: [],
    user: {
      id: 'u1', first_name: 'Asha', email: 'asha@example.com', mobile: '9999999999',
      password: 'hash', verification_code: '123456', temp_guid: 'secret-guid', isMobileVerified: 1,
    },
  });

  let qb: any;
  let service: ProfilesService;
  let personality: { getPersonalityTypes: jest.Mock };

  beforeEach(() => {
    qb = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'addOrderBy', 'skip', 'take']) {
      qb[m] = jest.fn().mockReturnValue(qb);
    }
    qb.getManyAndCount = jest.fn().mockResolvedValue([[profileRow()], 95]);
    const profileRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    personality = { getPersonalityTypes: jest.fn().mockResolvedValue(new Map([['p1', 'INFJ']])) };
    const logger = { error: jest.fn(), debug: jest.fn(), log: jest.fn() };
    service = new ProfilesService(
      profileRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      logger as any, {} as any, {} as any, {} as any, personality as any, {} as any,
    );
  });

  const statusFilterUsed = () =>
    qb.where.mock.calls.find((c: any[]) => String(c[0]).includes('p.status'))?.[1]?.status;

  it('treats a guest claiming isAuthenticated=true as a guest', async () => {
    const res: any = await service.findAll({ isAuthenticated: 'true', limit: 1000, page: 3 } as any);
    expect(qb.take).toHaveBeenCalledWith(ProfilesService.GUEST_RESULT_LIMIT);
    expect(qb.skip).toHaveBeenCalledWith(0);
    expect(res.totalPages).toBe(1);
    expect(res.profiles[0].user).not.toHaveProperty('email');
    expect(res.profiles[0].user).not.toHaveProperty('temp_guid');
    expect(personality.getPersonalityTypes).not.toHaveBeenCalled();
  });

  it('ignores status=all for guests and members', async () => {
    await service.findAll({ status: 'all' } as any);
    expect(statusFilterUsed()).toBe('active');
    qb.where.mockClear();
    await service.findAll({ status: 'all' } as any, { id: 'viewer' });
    expect(statusFilterUsed()).toBe('active');
  });

  it('gives members paging, a capped limit and no account secrets', async () => {
    const res: any = await service.findAll({ limit: 1000, page: 2 } as any, { id: 'viewer' });
    expect(qb.take).toHaveBeenCalledWith(ProfilesService.MEMBER_MAX_LIMIT);
    expect(qb.skip).toHaveBeenCalledWith(ProfilesService.MEMBER_MAX_LIMIT);
    expect(res.profiles[0].personalityType).toBe('INFJ');
    const user = res.profiles[0].user;
    for (const key of ['email', 'password', 'verification_code', 'temp_guid']) {
      expect(user).not.toHaveProperty(key);
    }
  });

  it('lets admins list every status and see email, still without secrets', async () => {
    const res: any = await service.findAll({ status: 'all', limit: 20 } as any, { id: 'admin', isAdmin: true });
    expect(qb.where).toHaveBeenCalledWith('1 = 1');
    expect(res.profiles[0].user.email).toBe('asha@example.com');
    expect(res.profiles[0].user).not.toHaveProperty('verification_code');
    expect(res.profiles[0].user).not.toHaveProperty('password');
  });

  it('ignores isAdmin without a signed-in viewer', async () => {
    await service.findAll({ status: 'all' } as any, { isAdmin: true });
    expect(statusFilterUsed()).toBe('active');
  });
});
