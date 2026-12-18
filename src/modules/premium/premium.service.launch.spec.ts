import { NotFoundException } from '@nestjs/common';
import { DEFAULT_MEMBERSHIP_TIER_ENV, LAUNCH_DEFAULT_TIER, PremiumService } from './premium.service';

const signaturePlan = { id: 'plan-signature', tier: 'signature', name: 'Signature' };
const essentialPlan = { id: 'plan-essential', tier: 'essential', name: 'Essential' };

function setup({ plans = [signaturePlan, essentialPlan] as any[], active = null as any, defaultTier = undefined as string | undefined } = {}) {
  const planRepo: any = {
    rows: plans,
    findOne: jest.fn(async ({ where }: any) => planRepo.rows.find((p: any) => p.tier === where.tier) ?? null),
    find: jest.fn(async () => planRepo.rows),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => {
      const row = { id: `plan-${x.tier}`, ...x };
      planRepo.rows.push(row);
      return row;
    }),
  };
  const userRepo: any = { update: jest.fn() };
  const subscriptionRepo: any = {
    findOne: jest.fn().mockResolvedValue(active),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => ({ id: 'sub-1', ...x })),
  };
  const config: any = { get: jest.fn((key: string) => (key === DEFAULT_MEMBERSHIP_TIER_ENV ? defaultTier : undefined)) };
  return { svc: new PremiumService(planRepo, userRepo, subscriptionRepo, config), planRepo, userRepo, subscriptionRepo };
}

describe('PremiumService.defaultTier (DEFAULT_MEMBERSHIP_TIER)', () => {
  it('unset → Signature (free launch)', () => {
    expect(LAUNCH_DEFAULT_TIER).toBe('signature');
    expect(setup().svc.defaultTier()).toBe('signature');
  });
  it('essential when paid plans start', () => expect(setup({ defaultTier: 'essential' }).svc.defaultTier()).toBe('essential'));
  it('case and legacy names are accepted', () => {
    expect(setup({ defaultTier: ' Prestige ' }).svc.defaultTier()).toBe('prestige');
    expect(setup({ defaultTier: 'gold' }).svc.defaultTier()).toBe('signature');
    expect(setup({ defaultTier: 'free' }).svc.defaultTier()).toBe('essential');
  });
  it('an unknown value falls back to Signature', () => expect(setup({ defaultTier: 'diamond' }).svc.defaultTier()).toBe('signature'));
});

describe('PremiumService.grantDefaultMembership', () => {
  it('launch: active Signature subscription with no end date, source launch, membership set', async () => {
    const { svc, subscriptionRepo, userRepo } = setup();
    const sub: any = await svc.grantDefaultMembership('u1');
    expect(subscriptionRepo.save).toHaveBeenCalledTimes(1);
    expect(sub).toMatchObject({ userId: 'u1', planId: 'plan-signature', tier: 'signature', status: 'active', endDate: null, source: 'launch' });
    expect(sub.startDate).toBeInstanceOf(Date);
    expect(userRepo.update).toHaveBeenCalledWith({ id: 'u1' }, { membership: 'signature' });
  });

  it('paid mode: Essential subscription, source default', async () => {
    const { svc, userRepo } = setup({ defaultTier: 'essential' });
    const sub: any = await svc.grantDefaultMembership('u1');
    expect(sub).toMatchObject({ tier: 'essential', planId: 'plan-essential', source: 'default', endDate: null });
    expect(userRepo.update).toHaveBeenCalledWith({ id: 'u1' }, { membership: 'essential' });
  });

  it('keeps an existing active subscription (no second row)', async () => {
    const active = { id: 'sub-0', userId: 'u1', tier: 'prestige', status: 'active' };
    const { svc, subscriptionRepo, userRepo } = setup({ active });
    expect(await svc.grantDefaultMembership('u1')).toBe(active);
    expect(subscriptionRepo.save).not.toHaveBeenCalled();
    expect(userRepo.update).not.toHaveBeenCalled();
  });

  it('creates the three default plans when there are none', async () => {
    const { svc, planRepo } = setup({ plans: [] });
    const sub: any = await svc.grantDefaultMembership('u1');
    expect(planRepo.save).toHaveBeenCalledTimes(3);
    expect(planRepo.rows.map((p: any) => p.tier)).toEqual(['essential', 'signature', 'prestige']);
    expect(sub).toMatchObject({ tier: 'signature', planId: 'plan-signature' });
  });

  it('plans exist but not the wanted tier: throws, nothing saved', async () => {
    const { svc, subscriptionRepo } = setup({ plans: [essentialPlan] });
    await expect(svc.grantDefaultMembership('u1')).rejects.toBeInstanceOf(NotFoundException);
    expect(subscriptionRepo.save).not.toHaveBeenCalled();
  });
});
