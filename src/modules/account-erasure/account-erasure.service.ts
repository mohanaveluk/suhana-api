import { Injectable } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { ImageContext } from '../image/enums/image-context.enum';
import { AuditLog } from '../audit/entity/audit-log.entity';
import { AuditEntityType } from '../audit/enums/audit-entity-type.enum';
import { AuditEventType } from '../audit/enums/audit-event-type.enum';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { accountErasureConfig } from './account-erasure.config';
import { bindErasureSql, ERASURE_STEPS, ErasureParams, ErasureStep } from './erasure-plan';

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCK_NAME = 'aurora_account_erasure';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** WAITING: inside the retention period. DUE: will be erased by the next run. HELD: has an open report. */
export type ErasureState = 'WAITING' | 'DUE' | 'HELD';

export interface DeletedAccount {
  id: string;
  name: string;
  /** Null for accounts deleted before dates were stored; the first real run stamps them. */
  deletedAt: Date | null;
  eraseAfter: Date | null;
  state: ErasureState;
}

export interface ErasureOverview {
  enabled: boolean;
  retentionDays: number;
  waiting: number;
  due: number;
  held: number;
  /** Due for more than two days while the job is on: it has probably stopped running. */
  overdue: number;
  accounts: DeletedAccount[];
}

export interface ErasurePreview {
  accountId: string;
  files: number;
  /** Files its rows point to that are outside its own folders. They are never deleted. */
  filesNotOwned: number;
  rows: Record<string, number>;
}

export interface ErasureRunResult {
  dryRun: boolean;
  /** True when another server was already running the job. */
  skipped: boolean;
  due: number;
  erased: number;
  failed: number;
  previews: ErasurePreview[];
}

interface AccountRow {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  profileId: string | null;
  deleted_at: Date | null;
  open_reports: string | number;
}

/**
 * Erases accounts whose retention period has ended: files first, then every row listed in
 * erasure-plan.ts in one transaction, leaving a single audit line. This cannot be undone, so:
 *
 * - run() is a dry run unless told otherwise, and a real run also needs ACCOUNT_ERASURE_ENABLED=true;
 * - admins are never selected, and an open report about the member holds the account back;
 * - every condition is checked again inside the transaction, with the account row locked;
 * - only files in the member's own folders, or attachments they uploaded, are deleted. Some profile
 *   fields accept any URL, so a URL in a row is never proof that the file is theirs.
 */
@Injectable()
export class AccountErasureService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: CloudStorageService,
    private readonly logger: CustomLoggerService,
  ) {}

  async overview(now = new Date()): Promise<ErasureOverview> {
    const { enabled, retentionDays } = accountErasureConfig();
    const accounts = (await this.deletedAccounts()).map((a): DeletedAccount => {
      const eraseAfter = a.deleted_at ? new Date(new Date(a.deleted_at).getTime() + retentionDays * DAY_MS) : null;
      const ended = !!eraseAfter && eraseAfter <= now;
      return {
        id: a.id,
        name: [a.first_name, a.last_name].filter(Boolean).join(' '),
        deletedAt: a.deleted_at,
        eraseAfter,
        state: Number(a.open_reports) > 0 ? 'HELD' : ended ? 'DUE' : 'WAITING',
      };
    });
    const count = (state: ErasureState) => accounts.filter((a) => a.state === state).length;
    return {
      enabled,
      retentionDays,
      waiting: count('WAITING'),
      due: count('DUE'),
      held: count('HELD'),
      overdue: enabled
        ? accounts.filter((a) => a.state === 'DUE' && a.eraseAfter.getTime() + 2 * DAY_MS < now.getTime()).length
        : 0,
      accounts: accounts.slice(0, 200),
    };
  }

  async run({ dryRun = true, now = new Date() }: { dryRun?: boolean; now?: Date } = {}): Promise<ErasureRunResult> {
    const { enabled, retentionDays, batchSize } = accountErasureConfig();
    if (!dryRun && !enabled) throw new Error('Account erasure is switched off (ACCOUNT_ERASURE_ENABLED)');

    const result: ErasureRunResult = { dryRun, skipped: false, due: 0, erased: 0, failed: 0, previews: [] };
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    let locked = false;
    try {
      if (!dryRun) {
        const [{ got }] = await runner.query('SELECT GET_LOCK(?, 0) AS got', [LOCK_NAME]);
        locked = Number(got) === 1;
        if (!locked) return { ...result, skipped: true };
        // Deleted before dates were stored: their retention period starts now.
        await runner.query(
          'UPDATE `user` SET deleted_at = ?, last_active = last_active WHERE is_deleted = 1 AND deleted_at IS NULL',
          [now],
        );
      }

      const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
      const due = await this.deletedAccounts(cutoff);
      const ready = due.filter((a) => Number(a.open_reports) === 0);
      result.due = ready.length;

      for (const account of ready.slice(0, batchSize)) {
        try {
          if (dryRun) {
            result.previews.push(await this.preview(runner, account));
          } else if (await this.erase(runner, account, cutoff)) {
            result.erased++;
          }
        } catch (err) {
          // One account that fails is tried again next time; the others go on.
          result.failed++;
          this.logger.error(
            `Account erasure${dryRun ? ' dry run' : ''} failed for one account: ${err instanceof Error ? err.message : err}`,
            AccountErasureService.name,
          );
        }
      }
      return result;
    } finally {
      if (locked) await runner.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => undefined);
      await runner.release();
    }
  }

  // ── Selection ─────────────────────────────────────────────────────────────

  private readonly accountSelect = `
    SELECT u.id, u.email, u.first_name, u.last_name, u.profileId, u.deleted_at,
      (SELECT COUNT(*) FROM user_reports ur WHERE ur.reportedUserId = u.id AND ur.status = 'OPEN') AS open_reports
    FROM \`user\` u
    LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.is_deleted = 1
      AND COALESCE(r.name, '') NOT IN ('admin', 'manager')
      AND NOT EXISTS (
        SELECT 1 FROM user_account_roles ar WHERE ar.user_id = u.id AND ar.role IN ('ADMIN', 'SUPER_ADMIN'))`;

  /** Deleted, non-admin accounts, oldest first; with a cutoff, only those deleted on or before it. */
  private deletedAccounts(cutoff?: Date): Promise<AccountRow[]> {
    return this.dataSource.query(
      `${this.accountSelect} ${cutoff ? 'AND u.deleted_at <= ?' : ''} ORDER BY u.deleted_at, u.id`,
      cutoff ? [cutoff] : [],
    );
  }

  /** Guards the SQL below: an empty id or email could otherwise match other members' rows. */
  private paramsFor(account: AccountRow): ErasureParams {
    if (!UUID.test(account.id ?? '')) throw new Error('Unexpected account id');
    if (account.profileId != null && !UUID.test(account.profileId)) throw new Error('Unexpected profile id');
    if (!account.email || account.email.length < 5 || !account.email.includes('@')) throw new Error('Unexpected email');
    return { userId: account.id, profileId: account.profileId ?? null, email: account.email };
  }

  // ── One account ───────────────────────────────────────────────────────────

  private async preview(runner: QueryRunner, account: AccountRow): Promise<ErasurePreview> {
    const params = this.paramsFor(account);
    const { own, notOwned } = await this.filesOf(runner, params);
    const rows: Record<string, number> = {};
    for (const step of ERASURE_STEPS) {
      const [sql, values] = bindErasureSql(`SELECT COUNT(*) AS n FROM \`${step.table}\` WHERE ${step.where}`, params);
      const [{ n }] = await runner.query(sql, values);
      if (Number(n)) rows[step.table] = (rows[step.table] ?? 0) + Number(n);
    }
    return { accountId: account.id, files: own.length, filesNotOwned: notOwned, rows };
  }

  /** Returns false when the account is no longer due (checked with its row locked). */
  private async erase(runner: QueryRunner, account: AccountRow, cutoff: Date): Promise<boolean> {
    const params = this.paramsFor(account);
    const { own } = await this.filesOf(runner, params);
    const purchases = await runner.query(
      "SELECT tier, startDate, endDate, createdAt FROM user_subscriptions WHERE userId = ? AND source = 'purchase'",
      [params.userId],
    );
    if (!(await this.stillDue(params.userId, cutoff, runner))) return false;

    // Files first: while a row remains the next run can find what is left; the reverse would orphan files.
    for (const path of own) await this.storage.deleteObject(path);

    let rows = 0;
    for (const step of ERASURE_STEPS.filter((s) => s.scanFirst)) rows += await this.deleteByScan(runner, step, params);

    await runner.startTransaction();
    try {
      if (!(await this.stillDue(params.userId, cutoff, runner, true))) {
        await runner.rollbackTransaction();
        return false;
      }
      // An attachment this member uploaded may have been forwarded into other conversations.
      const attachmentUrls = own.filter((p) => p.startsWith('chat-attachments/')).map((p) => this.storage.publicUrl(p));
      if (attachmentUrls.length) {
        await runner.query(
          "UPDATE messages SET deletedAt = COALESCE(deletedAt, NOW()), content = '', attachmentUrl = NULL WHERE attachmentUrl IN (?)",
          [attachmentUrls],
        );
      }
      for (const step of ERASURE_STEPS.filter((s) => !s.scanFirst)) {
        const [sql, values] = bindErasureSql(
          step.set
            ? `UPDATE \`${step.table}\` SET ${step.set} WHERE ${step.where}`
            : `DELETE FROM \`${step.table}\` WHERE ${step.where}`,
          params,
        );
        rows += Number((await runner.query(sql, values))?.affectedRows ?? 0);
      }
      const audit = runner.manager.getRepository(AuditLog);
      await audit.save(
        audit.create({
          eventType: AuditEventType.ACCOUNT_ERASED,
          entityType: AuditEntityType.USER,
          entityId: params.userId,
          newValue: { deletedAt: account.deleted_at, rows, files: own.length, purchases },
          description: 'Account and personal data erased after the retention period',
        }),
      );
      await runner.commitTransaction();
      return true;
    } catch (err) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw err;
    }
  }

  private async stillDue(userId: string, cutoff: Date, runner: QueryRunner, lock = false): Promise<boolean> {
    const rows: AccountRow[] = await runner.query(
      `${this.accountSelect} AND u.deleted_at <= ? AND u.id = ?${lock ? ' FOR UPDATE' : ''}`,
      [cutoff, userId],
    );
    return rows.length === 1 && Number(rows[0].open_reports) === 0;
  }

  private async deleteByScan(runner: QueryRunner, step: ErasureStep, params: ErasureParams): Promise<number> {
    const [sql, values] = bindErasureSql(`SELECT id FROM \`${step.table}\` WHERE ${step.where}`, params);
    const ids: Array<string | number> = (await runner.query(sql, values)).map((r: { id: string | number }) => r.id);
    for (let i = 0; i < ids.length; i += 500) {
      await runner.query(`DELETE FROM \`${step.table}\` WHERE id IN (?)`, [ids.slice(i, i + 500)]);
    }
    return ids.length;
  }

  // ── Files ─────────────────────────────────────────────────────────────────

  private folders(profileId: string): string[] {
    const matrimony = [...new Set([...Object.values(ImageContext), 'voice-introduction', 'video-introduction'])];
    return [
      ...matrimony.map((folder) => `matrimony/${folder}/${profileId}/`),
      `social-media/${profileId}-`,
      `profile-media/${profileId}-`,
    ];
  }

  private async filesOf(runner: QueryRunner, params: ErasureParams): Promise<{ own: string[]; notOwned: number }> {
    const own = new Set<string>();
    if (params.profileId) {
      const lists = await Promise.all(this.folders(params.profileId).map((f) => this.storage.listObjects(f)));
      lists.flat().forEach((path) => own.add(path));
    }

    const listings: Array<{ id: string }> = await runner.query('SELECT id FROM discovery_providers WHERE user_id = ?', [params.userId]);
    for (const { id } of listings) {
      if (!UUID.test(id)) throw new Error('Unexpected listing id');
      (await this.storage.listObjects(`discovery/providers/${id}/`)).forEach((path) => own.add(path));
    }

    // Attachments in this member's conversations: theirs if they were the first to send the file,
    // otherwise only when no other conversation still uses it.
    const attachments: Array<{ url: string; first_sender: string; elsewhere: string | number }> = await runner.query(
      `SELECT a.url,
         (SELECT f.senderId FROM messages f WHERE f.attachmentUrl = a.url ORDER BY f.timestamp, f.isForwarded LIMIT 1) AS first_sender,
         (SELECT COUNT(*) FROM messages o JOIN conversations oc ON oc.id = o.conversationId
            WHERE o.attachmentUrl = a.url AND oc.participantOneId <> ? AND oc.participantTwoId <> ?) AS elsewhere
       FROM (SELECT DISTINCT m.attachmentUrl AS url FROM messages m JOIN conversations c ON c.id = m.conversationId
             WHERE m.attachmentUrl IS NOT NULL AND (c.participantOneId = ? OR c.participantTwoId = ?)) a`,
      [params.userId, params.userId, params.userId, params.userId],
    );
    for (const a of attachments) {
      const path = this.storage.ownObjectPath(a.url);
      if (path?.startsWith('chat-attachments/') && (a.first_sender === params.userId || Number(a.elsewhere) === 0)) {
        own.add(path);
      }
    }

    // Older account pictures sit in a shared folder: only when no other account uses the same one.
    const [picture] = await runner.query(
      `SELECT u.profile_image AS url, (SELECT COUNT(*) FROM \`user\` o WHERE o.profile_image = u.profile_image AND o.id <> u.id) AS others
       FROM \`user\` u WHERE u.id = ?`,
      [params.userId],
    );
    const picturePath = this.storage.ownObjectPath(picture?.url);
    if (picturePath?.startsWith('uploads/') && Number(picture.others) === 0) own.add(picturePath);

    const referenced = await this.referencedPaths(runner, params);
    return { own: [...own], notOwned: referenced.filter((p) => !own.has(p)).length };
  }

  /** Paths in our bucket that the member's profile rows mention; only counted, for the dry run. */
  private async referencedPaths(runner: QueryRunner, { userId, profileId }: ErasureParams): Promise<string[]> {
    const rows = [
      ...(await runner.query('SELECT url, variants FROM profile_photos WHERE profileId = ?', [profileId])),
      ...(await runner.query('SELECT image_url, variants FROM gallery WHERE profile_id = ?', [profileId])),
      ...(await runner.query('SELECT public_url FROM media_file WHERE user_id = ?', [userId])),
      ...(await runner.query(
        'SELECT horoscope, horoscopeDocUrl, videoIntroUrl, voiceIntroductionUrl FROM profiles WHERE id = ?',
        [profileId],
      )),
    ];
    const urls = JSON.stringify(rows).match(/https:\/\/storage\.googleapis\.com\/[^"\\]+/g) ?? [];
    return [...new Set(urls.map((u) => this.storage.ownObjectPath(u)).filter((p): p is string => !!p))];
  }
}
