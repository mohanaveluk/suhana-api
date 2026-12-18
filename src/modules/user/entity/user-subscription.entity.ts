import { MEMBERSHIP_TIERS } from 'src/shared/membership/membership-tiers';
import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn,
  ManyToOne, JoinColumn,
} from 'typeorm';
import { User } from './user.entity';
import { PremiumPlan } from './premium-plan.entity';

@Entity('user_subscriptions')
export class UserSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column()
  planId: string;

  @ManyToOne(() => PremiumPlan)
  @JoinColumn({ name: 'planId' })
  plan: PremiumPlan;

  @Column({ type: 'enum', enum: MEMBERSHIP_TIERS })
  tier: string;

  @Column({ type: 'enum', enum: ['active', 'expired', 'cancelled'], default: 'active' })
  status: string;

  @Column({ type: 'date' })
  startDate: Date;

  @Column({ type: 'date', nullable: true })
  endDate: Date;

  /** 'purchase' (bought or granted by an admin) or 'launch' (the free-launch Signature offer). */
  @Column({ type: 'varchar', length: 16, default: 'purchase' })
  source: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
