import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Chat message actions: soft delete ("delete for everyone" / "delete for me"),
 * replies and forwarding. Adds five columns to `messages`; all are nullable or
 * default to false, so existing messages are unchanged and nothing is backfilled.
 * Messages are never physically deleted any more.
 * Idempotent (each column is added only if missing); no FKs (module convention).
 * Must stay in step with Message (user/entity/message.entity.ts).
 */
export class AddMessageActions1784335000000 implements MigrationInterface {
  name = 'AddMessageActions1784335000000';

  private readonly columns: Array<[string, string]> = [
    ['deletedAt', 'datetime NULL DEFAULT NULL'],
    ['deletedForSender', 'tinyint NOT NULL DEFAULT 0'],
    ['deletedForReceiver', 'tinyint NOT NULL DEFAULT 0'],
    ['replyToId', 'varchar(36) NULL DEFAULT NULL'],
    ['isForwarded', 'tinyint NOT NULL DEFAULT 0'],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [name, definition] of this.columns) {
      if (!(await queryRunner.hasColumn('messages', name))) {
        await queryRunner.query(`ALTER TABLE \`messages\` ADD \`${name}\` ${definition}`);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [name] of [...this.columns].reverse()) {
      if (await queryRunner.hasColumn('messages', name)) {
        await queryRunner.query(`ALTER TABLE \`messages\` DROP COLUMN \`${name}\``);
      }
    }
  }
}
