import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * user_preferences — per-user appearance preferences (navigation colour theme +
 * light/dark/system). Ids only; the colours live in the Angular app. One row per
 * user (UNIQUE user_id, the upsert key). No row = defaults, so nothing is backfilled
 * and no existing data is touched. Idempotent; no FK (module convention).
 * Must stay in step with UserPreferences (settings/entity/user-preferences.entity.ts).
 */
export class CreateUserPreferences1784334900000 implements MigrationInterface {
  name = 'CreateUserPreferences1784334900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`user_preferences\` (
        \`id\` bigint NOT NULL AUTO_INCREMENT,
        \`user_id\` varchar(36) NOT NULL,
        \`navigation_theme\` varchar(40) NOT NULL DEFAULT 'aurora-classic',
        \`appearance_mode\` varchar(10) NOT NULL DEFAULT 'system',
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`UQ_USER_PREFERENCES_USER\` (\`user_id\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `user_preferences`');
  }
}
