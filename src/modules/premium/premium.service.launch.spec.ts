import { NotFoundException } from '@nestjs/common';
import { LAUNCH_MEMBERSHIP_TIER, PremiumService } from './premium.service';

const goldPlan = { id: 'plan-gold', tier: 'gold', name: 'Gold' };

function setup({ plans = [goldPlan] as any[], active = null as any } = {}) {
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
  return { svc: new PremiumService(planRepo, userRepo, subscriptionRepo), planRepo, userRepo, subscriptionRepo };
}

describe('PremiumService.grantLaunchMembership', () => {
  it('the launch tier is Gold', () => expect(LAUNCH_MEMBERSHIP_TIER).toBe('gold'));

  it('adds an active Gold subscription with no end date and sets membership', async () => {
    const { svc, subscriptionRepo, userRepo } = setup();
    const sub: any = await svc.grantLaunchMembership('u1');
    expect(subscriptionRepo.save).toHaveBeenCalledTimes(1);
    expect(sub).toMatchObject({ userId: 'u1', planId: 'plan-gold', tier: 'gold', status: 'active', endDate: null });
    expect(sub.startDate).toBeInstanceOf(Date);
    expect(userRepo.update).toHaveBeenCalledWith({ id: 'u1' }, { membership: 'gold' });
  });

  it('keeps an existing active subscription (no second row)', async () => {
    const active = { id: 'sub-0', userId: 'u1', tier: 'platinum', status: 'active' };
    const { svc, subscriptionRepo, userRepo } = setup({ active });
    expect(await svc.grantLaunchMembership('u1')).toBe(active);
    expect(subscriptionRepo.save).not.toHaveBeenCalled();
    expect(userRepo.update).not.toHaveBeenCalled();
  });

  it('creates the default plans when there are none', async () => {
    const { svc, planRepo } = setup({ plans: [] });
    const sub: any = await svc.grantLaunchMembership('u1');
    expect(planRepo.save).toHaveBeenCalledTimes(4);
    expect(sub).toMatchObject({ tier: 'gold', planId: 'plan-gold' });
  });

  it('plans exist but no Gold plan: throws, nothing saved', async () => {
    const { svc, subscriptionRepo } = setup({ plans: [{ id: 'plan-free', tier: 'free' }] });
    await expect(svc.grantLaunchMembership('u1')).rejects.toBeInstanceOf(NotFoundException);
    expect(subscriptionRepo.save).not.toHaveBeenCalled();
  });
});
