import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { BILLING_PERIODS, BillingPeriod } from 'src/shared/membership/membership-tiers';

export class SubscribeDto {
  @ApiPropertyOptional({
    enum: BILLING_PERIODS,
    example: 'monthly',
    description:
      'monthly → the subscription ends 1 month after today, yearly → 1 year. Omitted (older clients): ' +
      'the legacy term per tier (Signature 6 months, Prestige 12 months). Ignored for Essential, which never ends.',
  })
  @IsOptional()
  @IsIn(BILLING_PERIODS as unknown as string[])
  billingPeriod?: BillingPeriod;
}
