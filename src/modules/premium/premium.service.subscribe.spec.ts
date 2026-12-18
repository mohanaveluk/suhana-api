import { PremiumService } from './premium.service';
import { addMonths } from 'src/shared/membership/membership-tiers';

const plans: Record<string, any> = {
  'plan-essential': { id: 'plan-essential', tier: 'essential', name: 'Essential' },
  'plan-signature': { id: 'plan-signature', tier: 'signature', name: 'Signature' },
  'plan-prestige': { id: 'plan-prestige', tier: 'prestige', name: 'Prestige' },
};

function setup() {
  const planRepo: any = { findOne: jest.fn(async ({ where }: any) => plans[where.id] ?? null) };
  const user: any = { id: 'u1', membership: 'signature' };
  const userRepo: any = { findOne: jest.fn().mockResolvedValue(user), save: jest.fn(async (x: any) => x) };
  const subscriptionRepo: any = {
    update: jest.fn(),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => ({ id: 'sub-1', ...x })),
  };
  return { svc: new PremiumService(planRepo, userRepo, subscriptionRepo), subscriptionRepo, user };
}

const monthsBetween = (a: Date, b: Date) =>
  (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());

describe('PremiumService.subscribe — billing period', () => {
  it('monthly: ends 1 month after today', async () => {
    const { svc, subscriptionRepo } = setup();
    const res: any = await svc.subscribe('u1', 'plan-prestige', 'monthly');
    const row = subscriptionRepo.save.mock.calls[0][0];
    expect(monthsBetween(row.startDate, row.endDate)).toBe(1);
    expect(row).toMatchObject({ tier: 'prestige', status: 'active', source: 'purchase' });
    expect(res).toMatchObject({ membership: 'prestige', billingPeriod: 'monthly' });
    expect(res.endDate).toEqual(row.endDate);
  });

  it('yearly: ends 1 year after today', async () => {
    const { svc, subscriptionRepo } = setup();
    await svc.subscribe('u1', 'plan-signature', 'yearly');
    const row = subscriptionRepo.save.mock.calls[0][0];
    expect(monthsBetween(row.startDate, row.endDate)).toBe(12);
  });

  it('no period (older clients): the legacy term per tier', async () => {
    const { svc, subscriptionRepo } = setup();
    const res: any = await svc.subscribe('u1', 'plan-signature');
    const row = subscriptionRepo.save.mock.calls[0][0];
    expect(monthsBetween(row.startDate, row.endDate)).toBe(6);
    expect(res.billingPeriod).toBeNull();
  });

  it('Essential never ends, whatever the period', async () => {
    const { svc, subscriptionRepo, user } = setup();
    const res: any = await svc.subscribe('u1', 'plan-essential', 'monthly');
    expect(subscriptionRepo.save.mock.calls[0][0].endDate).toBeNull();
    expect(res.billingPeriod).toBeNull();
    expect(user.membership).toBe('essential');
  });

  it('expires the previous active subscription first', async () => {
    const { svc, subscriptionRepo } = setup();
    await svc.subscribe('u1', 'plan-prestige', 'yearly');
    expect(subscriptionRepo.update).toHaveBeenCalledWith({ userId: 'u1', status: 'active' }, { status: 'expired' });
  });
});

describe('addMonths', () => {
  it('clamps to the end of a shorter month', () => {
    expect(addMonths(new Date(2027, 0, 31, 10, 30), 1)).toEqual(new Date(2027, 1, 28, 10, 30));
    expect(addMonths(new Date(2028, 0, 31), 1)).toEqual(new Date(2028, 1, 29));
    expect(addMonths(new Date(2028, 1, 29), 12)).toEqual(new Date(2029, 1, 28));
  });
  it('ordinary dates and year rollover', () => {
    expect(addMonths(new Date(2026, 11, 18), 1)).toEqual(new Date(2027, 0, 18));
    expect(addMonths(new Date(2026, 11, 18), 12)).toEqual(new Date(2027, 11, 18));
  });
});
