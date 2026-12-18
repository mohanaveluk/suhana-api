/**
 * Aurora membership tiers. Essential is the free entry tier; Signature and Prestige are paid.
 * Stored as these lowercase ids in user.membership, user_subscriptions.tier and premium_plans.tier.
 * The website (`features/membership/membership-tiers.ts`) and the mobile app
 * (`features/membership/membership_tier.dart`) mirror the labels and taglines — keep them in step.
 */
export const MEMBERSHIP_TIERS = ['essential', 'signature', 'prestige'] as const;
export type MembershipTier = (typeof MEMBERSHIP_TIERS)[number];

/** Tiers that unlock premium features (e.g. the AI horoscope report, members' phone numbers). */
export const PREMIUM_TIERS: ReadonlySet<string> = new Set<MembershipTier>(['signature', 'prestige']);

export const TIER_LABELS: Record<MembershipTier, string> = {
  essential: 'Essential',
  signature: 'Signature',
  prestige: 'Prestige',
};

export const TIER_TAGLINES: Record<MembershipTier, string> = {
  essential: 'Explore compatible profiles and connect.',
  signature: 'Enjoy enhanced visibility and communication.',
  prestige: 'Experience priority and personalised matchmaking.',
};

/**
 * Names used before December 2026 (Free/Silver/Gold/Platinum). Still accepted as input for one
 * release so an old web page or app build doesn't break; never written or returned.
 */
export const LEGACY_TIER_ALIASES: Record<string, MembershipTier> = {
  free: 'essential',
  silver: 'essential',
  gold: 'signature',
  platinum: 'prestige',
};

/** A tier id (current or legacy, any case) as the current id, or null if unknown. */
export function normalizeTier(value: unknown): MembershipTier | null {
  const v = String(value ?? '').trim().toLowerCase();
  if ((MEMBERSHIP_TIERS as readonly string[]).includes(v)) return v as MembershipTier;
  return LEGACY_TIER_ALIASES[v] ?? null;
}

/** "Signature and Prestige" — for messages about premium-only features. */
export const PREMIUM_TIERS_TEXT = 'Signature and Prestige';

/** How long a bought subscription runs: 1 month or 1 year from the purchase date. */
export const BILLING_PERIODS = ['monthly', 'yearly'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];
export const BILLING_PERIOD_MONTHS: Record<BillingPeriod, number> = { monthly: 1, yearly: 12 };

/**
 * [date] plus [months] calendar months, clamped to the last day of the target month
 * (31 Jan + 1 month = 28/29 Feb, not 3 Mar). Time of day is kept.
 */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}
