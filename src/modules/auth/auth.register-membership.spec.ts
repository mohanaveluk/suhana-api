// nanoid is ESM-only; AuthService imports it for unrelated features.
jest.mock('nanoid', () => ({ nanoid: () => 'id', customAlphabet: () => () => 'id' }));

import { AuthService } from './auth.service';

/** Just enough collaborators for AuthService.register. */
function setup({ unverified = null as any, grantFails = false, existing = null as any, roles = ['PROVIDER'] as string[], tier = 'signature' } = {}) {
  const role = { id: 2, name: 'registered' };
  const userRepo: any = {
    findOne: jest.fn(async ({ where }: any) =>
      where.is_email_verified === false ? unverified : where.id ? existing : null),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => ({ id: 'u-new', ...x })),
  };
  const profileRepo: any = { create: jest.fn((x: any) => x), findOne: jest.fn().mockResolvedValue(null), exists: jest.fn().mockResolvedValue(false), count: jest.fn().mockResolvedValue(0) };
  const rolesRepo: any = { findOne: jest.fn().mockResolvedValue(role) };
  const dateService: any = { getCurrentDateTime: jest.fn(async () => new Date()), getCurrentDateTimeInUTC: jest.fn(async () => new Date()) };
  const tokenService: any = { generateTokens: jest.fn().mockResolvedValue({ accessToken: 'jwt' }) };
  const logger: any = { error: jest.fn(), debug: jest.fn(), log: jest.fn(), warn: jest.fn() };
  const accountRoles: any = { grant: jest.fn(), rolesOf: jest.fn(async () => roles) };
  const premium: any = {
    defaultTier: jest.fn(() => tier),
    grantDefaultMembership: grantFails
      ? jest.fn().mockRejectedValue(new Error('db down'))
      : jest.fn().mockResolvedValue({ id: 'sub-1' }),
  };
  const n: any = null;
  const svc = new AuthService(
    userRepo, profileRepo, n, rolesRepo, n, n, n,
    n, dateService, tokenService, n, n, n, n, n, logger, n, accountRoles, premium,
  );
  jest.spyOn(svc, 'generateUniqueProfileCode').mockResolvedValue('ABC123');
  return { svc, userRepo, premium, logger };
}

const dto: any = {
  email: 'new.member@example.com', password: 'Secret#123', firstName: 'Asha', lastName: 'Rao',
  gender: 'bride', mobile: '', timezone: 'Asia/Kolkata',
};

describe('AuthService.register — starting membership (DEFAULT_MEMBERSHIP_TIER)', () => {
  it('a new member starts on the default tier (Signature at launch) with a subscription row', async () => {
    const { svc, userRepo, premium } = setup();
    const res: any = await svc.register({ ...dto }, 'aurora.test');
    expect(userRepo.save.mock.calls[0][0].membership).toBe('signature');
    expect(premium.grantDefaultMembership).toHaveBeenCalledWith(userRepo.save.mock.calls[0][0].id);
    expect(res.user.membership).toBe('signature');
  });

  it('registering again with an unverified email also gets the default tier', async () => {
    const unverified = { id: 'u-old', email: dto.email, membership: 'platinum' };
    const { svc, userRepo, premium } = setup({ unverified });
    await svc.register({ ...dto }, 'aurora.test');
    expect(userRepo.save.mock.calls[0][0].membership).toBe('signature');
    expect(premium.grantDefaultMembership).toHaveBeenCalledWith('u-old');
  });

  it('a business account joining as a member also gets the default tier', async () => {
    const existing = { id: 'u-biz', is_email_verified: true, first_name: 'Ravi', last_name: 'K', temp_guid: 'g' };
    const { svc, premium } = setup({ existing });
    await svc.joinAsMember('u-biz', { gender: 'groom' } as any);
    expect(premium.grantDefaultMembership).toHaveBeenCalledWith('u-biz');
  });

  it('already a member: join changes nothing, no subscription added', async () => {
    const existing = { id: 'u-mem', is_email_verified: true, temp_guid: 'g' };
    const { svc, premium } = setup({ existing, roles: ['MEMBER'] });
    await svc.joinAsMember('u-mem', { gender: 'groom' } as any);
    expect(premium.grantDefaultMembership).not.toHaveBeenCalled();
  });

  it('a failed subscription write during join is logged, join still succeeds', async () => {
    const existing = { id: 'u-biz', is_email_verified: true, temp_guid: 'g' };
    const { svc, logger } = setup({ existing, grantFails: true });
    const res = await svc.joinAsMember('u-biz', { gender: 'groom' } as any);
    expect(res.tempGuid).toBe('g');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Launch membership'), 'AuthService');
  });

  it('paid mode: DEFAULT_MEMBERSHIP_TIER=essential → a new member starts on Essential', async () => {
    const { svc, userRepo, premium } = setup({ tier: 'essential' });
    const res: any = await svc.register({ ...dto }, 'aurora.test');
    expect(userRepo.save.mock.calls[0][0].membership).toBe('essential');
    expect(premium.grantDefaultMembership).toHaveBeenCalledWith(userRepo.save.mock.calls[0][0].id);
    expect(res.user.membership).toBe('essential');
  });

  it('a failed subscription write is logged and never fails registration', async () => {
    const { svc, logger } = setup({ grantFails: true });
    const res: any = await svc.register({ ...dto }, 'aurora.test');
    expect(res.message).toMatch(/registered successfully/);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Launch membership'), 'AuthService');
  });
});
