import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Report languages (Tamil first):
 * - user_preferences.report_language — the language a member reads AI reports in. NULL means
 *   never chosen (the apps then offer it once); existing rows keep NULL, so nothing changes
 *   for anyone until they pick a language.
 * - ai_report_translations — saved translations of AI reports, one per report + language.
 * Additive only (new nullable column, new table); idempotent; no FK (module convention).
 * Must stay in step with UserPreferences and AiReportTranslation.
 */
export class ReportLanguages1784335300000 implements MigrationInterface {
  name = 'ReportLanguages1784335300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = await queryRunner.query(
      `SELECT COUNT(*) AS count FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_preferences' AND COLUMN_NAME = 'report_language'`,
    );
    if (Number(count) === 0) {
      await queryRunner.query(
        'ALTER TABLE `user_preferences` ADD `report_language` varchar(10) NULL DEFAULT NULL',
      );
    }
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`ai_report_translations\` (
        \`id\` varchar(36) NOT NULL,
        \`source_type\` varchar(20) NOT NULL,
        \`source_id\` varchar(36) NOT NULL,
        \`language\` varchar(10) NOT NULL,
        \`report\` json NOT NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`UQ_AI_REPORT_TRANSLATION\` (\`source_type\`, \`source_id\`, \`language\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `ai_report_translations`');
    const [{ count }] = await queryRunner.query(
      `SELECT COUNT(*) AS count FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_preferences' AND COLUMN_NAME = 'report_language'`,
    );
    if (Number(count) > 0) {
      await queryRunner.query('ALTER TABLE `user_preferences` DROP COLUMN `report_language`');
    }
  }
}
