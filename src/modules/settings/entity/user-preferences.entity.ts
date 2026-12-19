import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

/**
 * One row per Aurora user (user.id) — appearance preferences shared by every app role
 * (member, provider, admin): one identity, one look. Stores ids only; see
 * `preferences/preferences.constants.ts`. No row = defaults. Must stay in step with
 * migration 1784334900000-create-user-preferences (report_language: 1784335300000-report-languages).
 */
@Entity('user_preferences')
@Unique('UQ_USER_PREFERENCES_USER', ['userId'])
export class UserPreferences {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'user_id', type: 'varchar', length: 36 })
  userId: string;

  @Column({ name: 'navigation_theme', type: 'varchar', length: 40, default: 'aurora-classic' })
  navigationTheme: string;

  @Column({ name: 'appearance_mode', type: 'varchar', length: 10, default: 'system' })
  appearanceMode: string;

  /** Language AI reports are read in ('en', 'ta'…); null = never chosen. */
  @Column({ name: 'report_language', type: 'varchar', length: 10, nullable: true, default: null })
  reportLanguage: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 6 })
  updatedAt: Date;
}
