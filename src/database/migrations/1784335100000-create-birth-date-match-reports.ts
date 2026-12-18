import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * birth_date_match_reports — saved AI birth-date readings (`birthDateMatchInfo` on
 * GET /matches/user/:id), so a pair's score stays the same between views and API restarts.
 * New table only: no existing data is touched and nothing is backfilled (readings are created
 * the first time a pair is viewed). Idempotent; no FK (module convention).
 * Must stay in step with BirthDateMatchReport (user/entity/birth-date-match-report.entity.ts).
 */
export class CreateBirthDateMatchReports1784335100000 implements MigrationInterface {
  name = 'CreateBirthDateMatchReports1784335100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`birth_date_match_reports\` (
        \`id\` varchar(36) NOT NULL,
        \`user_one_id\` varchar(36) NOT NULL,
        \`user_two_id\` varchar(36) NOT NULL,
        \`input_key\` varchar(64) NOT NULL,
        \`report\` json NOT NULL,
        \`is_active\` tinyint NOT NULL DEFAULT 1,
        \`invalidated_at\` datetime NULL DEFAULT NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        INDEX \`IDX_BIRTH_DATE_MATCH_PAIR\` (\`user_one_id\`, \`user_two_id\`, \`input_key\`, \`is_active\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `birth_date_match_reports`');
  }
}
