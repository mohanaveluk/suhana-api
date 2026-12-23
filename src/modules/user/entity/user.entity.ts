import { MEMBERSHIP_TIERS } from 'src/shared/membership/membership-tiers';
import { Entity, PrimaryGeneratedColumn, Column, OneToMany, ManyToOne, JoinColumn, ManyToMany, JoinTable, Index, OneToOne, UpdateDateColumn } from 'typeorm';
import { PasswordArchive } from './password-archive.entity';
import { RoleEntity } from './roles.entity';
import { UserLoginHistory } from 'src/modules/auth/entity/user-login-history.entity';
import { RefreshToken } from './refresh-token.entity';
import { Profile } from './profile.entity';
import { on } from 'events';
import { UserSubscription } from './user-subscription.entity';

@Entity('user')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  first_name: string;

  @Column({nullable: true})
  last_name: string;

  @Column({ unique: true })
  email: string;

  @Column({nullable: false})
  password: string;

  @Column({nullable: true})
  mobile: string;

  /** Null only for provider-only accounts (Aurora Discover "For Providers"); members always have it. */
  @Column({ type: 'enum', enum: ['bride', 'groom'], nullable: true })
  gender: string;

  /** MEMBER (bride/groom, default) or PROVIDER (registered via "For Providers"). Migration 1784334700000. */
  @Column({ type: 'varchar', length: 16, name: 'account_type', default: 'MEMBER' })
  account_type: string;

  @Column({ type: 'enum', enum: MEMBERSHIP_TIERS, default: 'essential' })
  membership: string;

  @Column({ default: false })
  is_email_verified: boolean;

  // Set to 1 only after the user proves ownership of `mobile` via OTP.
  // Reset to 0 whenever `mobile` changes — a new number is unproven.
  @Column({
    name: 'is_mobile_verified',
    type: 'tinyint',
    default: 0,
  })
  isMobileVerified: number;

  @Column({ nullable: true })
  verification_code: string;

  @Column({ nullable: true })
  verification_code_expiry: Date;
  
  @Column({ default: false })
  is_verified: boolean;

  @Column({ type: 'datetime' })
  created_at: Date
  
  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  created_at_utc: Date

  @Column({ type: 'datetime', nullable: true })
  updated_at: Date

  @Column({ type: 'datetime', nullable: true })
  updated_at_utc: Date
  
  @UpdateDateColumn()
  last_active: Date;
  
  @Column({ default: '1' })
  is_active: number
  
  @ManyToOne(() => RoleEntity, role => role.users)
  @JoinColumn({ name: 'role_id' })
  role: RoleEntity;

  @Column({ nullable: true })
  role_id: number;

  @Column({ nullable: true })
  profile_image: string;

  @Column({ default: false, name: 'is_deleted' })
  is_deleted: boolean;

  /** When the account was deleted; the retention period (AccountErasureService) counts from here. */
  @Column({ type: 'datetime', nullable: true, default: null })
  deleted_at: Date | null;

  /** Set while an admin has suspended the account. Signing in never lifts it. */
  @Column({ type: 'datetime', nullable: true, default: null })
  suspended_at: Date | null;

  @Column({ nullable: true })
  last_login: Date;

  @Column({ length: 255, nullable: true })
  address_line1: string;

  @Column({ length: 255, nullable: true })
  address_line2: string;

  @Column({ length: 100, nullable: true })
  city: string;

  @Column({ length: 100, nullable: true })
  state: string;

  @Column({ length: 20, nullable: true })
  postal_code: string;

  @Column({ length: 100, nullable: true })
  country: string;

  @Column({type: 'uuid', nullable: true, comment: 'to store the temp guid to validate during the registration'})
  temp_guid?: string

  @Column({ length: 20, nullable: true, default: 'America/New_York' })
  timezone: string;

  @OneToMany(() => PasswordArchive, passwordArchive => passwordArchive.user)
  password_history: PasswordArchive[];


  @OneToMany(() => RefreshToken, refreshToken => refreshToken.user)
  refresh_tokens: RefreshToken[];

  @OneToMany(() => UserLoginHistory, userLoginHistory => userLoginHistory.user)
  login_history: UserLoginHistory[];

  @OneToOne(() => Profile, (profile) => profile.user, { cascade: true, eager: true })
  @JoinColumn()
  profile: Profile;

  @OneToMany(() => UserSubscription, subscription => subscription.user)
  subscriptions: UserSubscription[];

}