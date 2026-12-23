import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Account erasure, suspension and member-report handling (approved 2026-12-21).
 * Only adds columns; nothing is removed or renamed.
 *
 * - user.deleted_at    when the member deleted the account; starts the retention period.
 * - user.suspended_at  set while an admin has suspended the account.
 * - user_reports.*     what an admin decided about a report.
 *
 * Accounts already switched off (is_active = 0, verified, not deleted) get suspended_at, because
 * nothing records whether the member or an admin did it. They stay refused at sign-in, as today;
 * only accounts deactivated from now on switch back on when the member signs in.
 * Accounts already deleted get their deleted_at from AccountErasureService, on the day it is enabled.
 *
 * Idempotent; must stay in step with User and UserReport.
 */
export class AddAccountErasureAndReportHandling1784335500000 implements MigrationInterface {
  name = 'AddAccountErasureAndReportHandling1784335500000';

  private readonly columns: Array<[table: string, column: string, definition: string]> = [
    ['user', 'deleted_at', 'datetime NULL DEFAULT NULL'],
    ['user', 'suspended_at', 'datetime NULL DEFAULT NULL'],
    ['user_reports', 'status', "varchar(16) NOT NULL DEFAULT 'OPEN'"],
    ['user_reports', 'action_taken', 'varchar(16) NULL DEFAULT NULL'],
    ['user_reports', 'admin_note', 'varchar(1000) NULL DEFAULT NULL'],
    ['user_reports', 'handled_by', 'varchar(36) NULL DEFAULT NULL'],
    ['user_reports', 'handled_at', 'datetime NULL DEFAULT NULL'],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, column, definition] of this.columns) {
      if (!(await queryRunner.hasColumn(table, column))) {
        await queryRunner.query(`ALTER TABLE \`${table}\` ADD \`${column}\` ${definition}`);
      }
    }
    await queryRunner.query(
      'UPDATE `user` SET suspended_at = NOW(), last_active = last_active ' +
        'WHERE is_active = 0 AND is_email_verified = 1 AND is_deleted = 0 AND suspended_at IS NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [table, column] of [...this.columns].reverse()) {
      if (await queryRunner.hasColumn(table, column)) {
        await queryRunner.query(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``);
      }
    }
  }
}
