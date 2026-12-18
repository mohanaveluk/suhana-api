import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DeepPartial } from 'typeorm';
import { PremiumPlan, User, UserSubscription } from '../user/entity';
import {
  BILLING_PERIOD_MONTHS, BillingPeriod, MembershipTier, PREMIUM_TIERS, addMonths, normalizeTier,
} from 'src/shared/membership/membership-tiers';

/** Env setting: the tier every new member starts on. */
export const DEFAULT_MEMBERSHIP_TIER_ENV = 'DEFAULT_MEMBERSHIP_TIER';

/**
 * Used when DEFAULT_MEMBERSHIP_TIER is unset or invalid. Signature during the free launch (full
 * features, incl. the AI horoscope report); set DEFAULT_MEMBERSHIP_TIER=essential when paid plans
 * start, so new members begin on Essential and upgrade.
 */
export const LAUNCH_DEFAULT_TIER: MembershipTier = 'signature';

@Injectable()
export class PremiumService {
  private readonly tierDurationMonths: Record<MembershipTier, number | null> = {
    essential: null,
    signature: 6,
    prestige: 12,
  };

  constructor(
    @InjectRepository(PremiumPlan) private readonly planRepo: Repository<PremiumPlan>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(UserSubscription) private readonly subscriptionRepo: Repository<UserSubscription>,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /** The tier new members start on: DEFAULT_MEMBERSHIP_TIER (legacy names accepted), else Signature. */
  defaultTier(): MembershipTier {
    const raw = this.config?.get<string>(DEFAULT_MEMBERSHIP_TIER_ENV) ?? process.env[DEFAULT_MEMBERSHIP_TIER_ENV];
    return normalizeTier(raw) ?? LAUNCH_DEFAULT_TIER;
  }

  async getPlans() {
    const plans = await this.planRepo.find({ order: { price: 'ASC' } });
    if (plans.length === 0) {
      // Seed default plans
      return this.seedPlans();
    }
    return plans;
  }

  async getPlanById(id: string) {
    const plan = await this.planRepo.findOne({ where: { id } });
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }

  /**
   * [billingPeriod] monthly/yearly → ends 1 month/1 year from today. Omitted (older clients) →
   * the legacy term per tier ([tierDurationMonths]). Essential never ends.
   */
  async subscribe(userId: string, planId: string, billingPeriod?: BillingPeriod) {
    const plan = await this.getPlanById(planId);
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    // Expire any currently active subscription
    await this.subscriptionRepo.update({ userId, status: 'active' }, { status: 'expired' });

    const startDate = new Date();
    const months = !PREMIUM_TIERS.has(plan.tier)
      ? null
      : billingPeriod
        ? BILLING_PERIOD_MONTHS[billingPeriod]
        : (this.tierDurationMonths[plan.tier as MembershipTier] ?? null);
    const endDate = months === null ? null : addMonths(startDate, months);

    const subscription = await this.subscriptionRepo.save(
      this.subscriptionRepo.create({ userId, planId, tier: plan.tier, status: 'active', startDate, endDate, source: 'purchase' }),
    );

    user.membership = plan.tier;
    await this.userRepo.save(user);

    return {
      message: `Successfully subscribed to ${plan.name} plan`,
      membership: plan.tier,
      billingPeriod: months === null ? null : (billingPeriod ?? null),
      endDate,
      plan,
      subscription,
    };
  }

  /**
   * A new member's starting membership: an active subscription to [tier]'s plan (default:
   * [defaultTier]) with no end date, and user.membership set to match. Features gated on
   * user_subscriptions (e.g. the AI horoscope report) then follow the tier. Marked source 'launch'
   * when the tier is a paid one given away (the free launch), 'default' for Essential. Does nothing
   * if the member already has an active subscription (so registering again with an unverified
   * email never adds a second one). Creates the default plans if none exist yet.
   */
  async grantDefaultMembership(userId: string, tier: MembershipTier = this.defaultTier()) {
    const existing = await this.subscriptionRepo.findOne({ where: { userId, status: 'active' } });
    if (existing) return existing;

    let plan = await this.planRepo.findOne({ where: { tier } });
    if (!plan) {
      await this.getPlans(); // seeds the defaults on an empty table
      plan = await this.planRepo.findOne({ where: { tier } });
    }
    if (!plan) throw new NotFoundException(`No ${tier} plan found`);

    const subscription = await this.subscriptionRepo.save(
      this.subscriptionRepo.create({
        userId,
        planId: plan.id,
        tier: plan.tier,
        status: 'active',
        startDate: new Date(),
        endDate: null as unknown as Date, // no expiry (Essential is free; the launch offer has no end yet)
        source: PREMIUM_TIERS.has(plan.tier) ? 'launch' : 'default',
      }),
    );
    await this.userRepo.update({ id: userId }, { membership: plan.tier });
    return subscription;
  }

  private async seedPlans() {
    const defaults = [
      {
        name: 'Essential', tier: 'essential', price: 0, duration: 'Forever', isPopular: false,
        features: ['Create profile', 'Browse limited profiles', 'View 2 matches/day', 'Basic search filters', 'Email support'],
      },
      {
        name: 'Signature', tier: 'signature', price: 2499, duration: '6 months', isPopular: true,
        features: ['All Essential features', 'Unlimited matches', 'Priority in search results', 'Video call unlock', 'Horoscope matching', 'Dedicated relationship advisor'],
      },
      {
        name: 'Prestige', tier: 'prestige', price: 4999, duration: '12 months', isPopular: false,
        features: ['All Signature features', 'Profile boost every week', 'Featured profile badge', 'Background verification', 'Personal matchmaker', 'VIP events access', 'Money-back guarantee'],
      },
    ];

    const saved: PremiumPlan[] = [];
    for (const d of defaults) {
      const entity = this.planRepo.create(d as DeepPartial<PremiumPlan>);
      saved.push(await this.planRepo.save(entity));
    }
    return saved;
  }
}
