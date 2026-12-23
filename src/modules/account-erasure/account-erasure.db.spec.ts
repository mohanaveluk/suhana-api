import { join } from 'path';
import { DataSource, EntityMetadata } from 'typeorm';
import { AccountErasureService } from './account-erasure.service';
import { ERASURE_STEPS } from './erasure-plan';

/**
 * Runs the real SQL against a real MySQL. Skipped unless ERASURE_TEST_DB_PORT points at a
 * THROWAWAY server: the test drops and recreates its own database, `aurora_erasure_test`.
 *
 *   ERASURE_TEST_DB_PORT=3399 npx jest account-erasure.db
 */
const port = Number(process.env.ERASURE_TEST_DB_PORT);
const DB = 'aurora_erasure_test';
const describeDb = port && port !== 3306 ? describe : describe.skip;

const uuid = (kind: string, n: number) => `${kind.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DAY = 86_400_000;
const NOW = new Date('2026-06-30T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const BUCKET = 'https://storage.googleapis.com/inv-images/';

/** The member being erased, and one who must not be touched. */
const GONE = { kind: 'a', email: 'gone@example.test', marker: 'GONEDATA' };
const STAYS = { kind: 'b', email: 'stays@example.test', marker: 'STAYDATA' };
type Person = typeof GONE;

describeDb('AccountErasureService on a throwaway database', () => {
  jest.setTimeout(120_000);
  let db: DataSource;
  let deleted: string[];
  let objects: string[];
  let service: AccountErasureService;
  let index: Map<string, number>;
  /** Real column lengths: some entities leave the length to the database. */
  let lengths: Map<string, number>;

  const id = (p: Person, table: string) => uuid(p.kind, index.get(table));
  const userId = (p: Person) => id(p, 'user');
  const profileId = (p: Person) => id(p, 'profiles');

  const storage: any = {
    ownObjectPath: (url?: string) => (url?.startsWith(BUCKET) ? url.slice(BUCKET.length) : null),
    publicUrl: (path: string) => BUCKET + path,
    listObjects: async (prefix: string) => objects.filter((o) => o.startsWith(prefix)),
    deleteObject: async (path: string) => { deleted.push(path); },
  };
  const logger: any = { log: jest.fn(), error: jest.fn() };

  /** One row per table and person; ids point at that person's rows, texts carry their marker. */
  function row(meta: EntityMetadata, p: Person): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const c of meta.columns) {
      const name = c.databaseName;
      const type = db.driver.normalizeType(c);
      const fk = meta.foreignKeys.find((f) => f.columnNames.includes(name));
      if (c.isGenerated && c.generationStrategy === 'increment') out[name] = (p.kind === 'a' ? 100 : 200) + index.get(meta.tableName);
      else if (c.isPrimary && !fk && lengths.get(`${meta.tableName}.${name}`) < 36) out[name] = p.kind;
      else if (c.isPrimary && !fk && !/user|provider/i.test(name)) out[name] = type === 'int' || type === 'bigint' ? 900 + (p.kind === 'a' ? 1 : 2) : id(p, meta.tableName);
      else if (fk) {
        const target = fk.referencedEntityMetadata;
        const generatedInt = target.primaryColumns[0].generationStrategy === 'increment';
        out[name] = generatedInt ? (p.kind === 'a' ? 100 : 200) + index.get(target.tableName) : id(p, target.tableName);
      }
      else if (/^(session_key|uguid|user_?guid|(from|to|reported|blocked|visitor|visited|submitted|target|uploaded|created|verified|initiated|sender|receiver)?_?(by)?_?(user)?_?id|createdBy|updatedBy|created_by|updated_by|uploaded_by|verified_by|user(One|Two)?Id|user_(one|two)_id|(blocked|reported)(By)?UserId|matchedUserId|matched_user_id|participant(One|Two)Id|senderId|receiverId|initiatedBy|(submitted|target|reported)_(by_)?user_id|userGuid)$/i.test(name)) out[name] = userId(p);
      else if (/profile_?id$/i.test(name)) out[name] = profileId(p);
      else if (name === 'provider_id') out[name] = id(p, 'discovery_providers');
      else if (name === 'review_id') out[name] = id(p, 'user_review');
      else if (name === 'source_id') out[name] = id(p, 'horoscope_compatibility_reports');
      else if (/email$/i.test(name)) out[name] = p.email;
      else if (meta.tableName === 'log_tbl' && name === 'message') out[name] = `${p.marker} ${userId(p)}`;
      else if (typeof c.default === 'string' && c.default) out[name] = c.default.replace(/^'|'$/g, '');
      else if (type === 'json') out[name] = JSON.stringify({ note: p.marker });
      else if (c.enum) out[name] = c.enum[0];
      else if (/int|decimal|float|double/.test(type)) out[name] = 1;
      else if (/date|time/.test(type)) out[name] = daysAgo(400);
      else if (name === 'profile_code') out[name] = p.kind === 'a' ? 'GONECODE' : 'STAYCODE';
      else out[name] = `${p.marker}-${meta.tableName}`.slice(0, Math.min(200, lengths.get(`${meta.tableName}.${name}`) ?? 200));
    }
    return out;
  }

  const insert = (table: string, values: Record<string, unknown>) => db.query(`INSERT INTO \`${table}\` SET ?`, [values]);
  const count = async (table: string, where = '1=1', values: unknown[] = []) =>
    Number((await db.query(`SELECT COUNT(*) n FROM \`${table}\` WHERE ${where}`, values))[0].n);

  /** Every place in the whole database where a text appears. */
  async function traces(text: string): Promise<string[]> {
    const found: string[] = [];
    for (const meta of db.entityMetadatas) {
      const cols = meta.columns.map((c) => `CAST(\`${c.databaseName}\` AS CHAR)`).join(", '|', ");
      const n = await count(meta.tableName, `CONCAT_WS('|', ${cols}) LIKE ?`, [`%${text}%`]);
      if (n) found.push(`${meta.tableName} x${n}`);
    }
    return found;
  }

  beforeAll(async () => {
    const admin = await new DataSource({ type: 'mysql', host: '127.0.0.1', port, username: 'root', password: '' }).initialize();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    await admin.destroy();
    db = await new DataSource({
      type: 'mysql', host: '127.0.0.1', port, username: 'root', password: '', database: DB,
      entities: [join(__dirname, '../../**/*.entity.ts')], synchronize: true, extra: { connectionLimit: 3 },
    }).initialize();
    index = new Map(db.entityMetadatas.map((m, i) => [m.tableName, i + 1]));
    const sizes = await db.query(
      'SELECT TABLE_NAME t, COLUMN_NAME c, CHARACTER_MAXIMUM_LENGTH n FROM information_schema.columns WHERE table_schema = ? AND CHARACTER_MAXIMUM_LENGTH IS NOT NULL', [DB]);
    lengths = new Map(sizes.map((s) => [`${s.t}.${s.c}`, Number(s.n)]));
    service = new AccountErasureService(db, storage, logger);
  });
  afterAll(async () => { await db?.destroy(); });

  beforeEach(async () => {
    process.env.ACCOUNT_ERASURE_ENABLED = 'true';
    delete process.env.ACCOUNT_RETENTION_DAYS;
    deleted = [];
    logger.error.mockClear();
    const runner = db.createQueryRunner();
    try {
    await runner.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const meta of db.entityMetadatas) {
      await runner.query(`DELETE FROM \`${meta.tableName}\``);
      for (const p of [GONE, STAYS]) {
        const values = row(meta, p);
        await runner.query(`INSERT INTO \`${meta.tableName}\` SET ?`, [values]).catch((e) => { throw new Error(`${meta.tableName}: ${e.message} ${JSON.stringify(values)}`); });
      }
    }
    await runner.query("UPDATE roles SET name = 'user'");
    await runner.query("UPDATE user_reports SET status = 'DISMISSED'");
    await runner.query('UPDATE `user` SET suspended_at = NULL, deleted_at = NULL, is_deleted = 0, is_active = 1');
    await runner.query('UPDATE `user` SET is_deleted = 1, is_active = 0, deleted_at = ? WHERE id = ?', [daysAgo(31), userId(GONE)]);
    await runner.query('SET FOREIGN_KEY_CHECKS = 1');
    } finally {
      await runner.release();
    }
    objects = [
      `matrimony/gallery/${profileId(GONE)}/1.jpg`, `matrimony/voice-introduction/${profileId(GONE)}/v.mp3`,
      `social-media/${profileId(GONE)}-2026.jpg`, `matrimony/gallery/${profileId(STAYS)}/1.jpg`,
      `discovery/providers/${id(GONE, 'discovery_providers')}/1.jpg`, `discovery/providers/${id(STAYS, 'discovery_providers')}/1.jpg`,
    ];
  });

  it('dry run counts and changes nothing, even when erasure is switched off', async () => {
    process.env.ACCOUNT_ERASURE_ENABLED = 'false';
    const before = await traces(GONE.marker);
    const r = await service.run({ now: NOW });
    expect(r).toMatchObject({ dryRun: true, due: 1, erased: 0, failed: 0 });
    expect(r.previews[0]).toMatchObject({ accountId: userId(GONE), files: 4, rows: { user: 1, profiles: 1, messages: 1 } });
    // Every planned table really is reached by this test's data.
    expect(ERASURE_STEPS.map((s) => s.table).filter((t) => !r.previews[0].rows[t])).toEqual([]);
    expect(await traces(GONE.marker)).toEqual(before);
    expect(deleted).toEqual([]);
    await expect(service.run({ dryRun: false, now: NOW })).rejects.toThrow('switched off');
  });

  it('erases every trace of the member and leaves the other member alone', async () => {
    const staysBefore = await traces(STAYS.marker);
    const r = await service.run({ dryRun: false, now: NOW });
    expect(logger.error.mock.calls).toEqual([]);
    expect(r).toMatchObject({ erased: 1, failed: 0 });

    const uncollectable = Object.keys(require('./erasure-plan').TABLES_WITHOUT_MEMBER_DATA);
    const left = (list: string[]) => list.filter((t) => !uncollectable.includes(t.split(' ')[0]));
    expect(left(await traces(GONE.marker))).toEqual([]);
    expect(left(await traces(GONE.email))).toEqual([]);
    expect(left(await traces('GONECODE'))).toEqual([]);
    expect(left(await traces(profileId(GONE)))).toEqual([]);
    expect(left(await traces(userId(GONE)))).toEqual(['audit_log x1']); // the erasure record itself
    expect(await traces(STAYS.marker)).toEqual(staysBefore);
    expect(deleted.sort()).toEqual(objects.filter((o) => !o.includes(profileId(STAYS)) && !o.includes(id(STAYS, 'discovery_providers'))).sort());

    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ due: 0, erased: 0 });
  });

  it('removes shared rows, and keeps a report the member made without naming them', async () => {
    const shared = { ...row(db.getMetadata('Conversation'), STAYS), id: uuid('c', 1), participantTwoId: userId(GONE) };
    await insert('conversations', shared);
    const message = row(db.getMetadata('Message'), STAYS);
    await insert('messages', { ...message, id: uuid('c', 2), conversationId: uuid('c', 1), receiverId: userId(GONE), content: 'to the erased member' });
    await insert('matches', { ...row(db.getMetadata('Match'), STAYS), id: uuid('c', 3), matchedUserId: userId(GONE) });
    await insert('interests', { ...row(db.getMetadata('Interest'), STAYS), id: uuid('c', 4), toUserId: userId(GONE) });
    await insert('user_reports', { ...row(db.getMetadata('UserReport'), STAYS), id: uuid('c', 5), reportedByUserId: userId(GONE), status: 'OPEN' });
    await insert('match_fixed', { ...row(db.getMetadata('MatchFixed'), STAYS), id: uuid('c', 6), matchedUserId: userId(GONE), partnerName: GONE.marker, allowStoryPublish: 1 });

    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ erased: 1, failed: 0 });
    for (const [table, n] of [['conversations', 1], ['messages', 2], ['matches', 3], ['interests', 4]] as const) {
      expect([table, await count(table, 'id = ?', [uuid('c', n)])]).toEqual([table, 0]);
    }
    const [report] = await db.query('SELECT reportedByUserId, reportedUserId, status FROM user_reports WHERE id = ?', [uuid('c', 5)]);
    expect(report).toEqual({ reportedByUserId: 'erased', reportedUserId: userId(STAYS), status: 'OPEN' });
    const [story] = await db.query('SELECT matchedUserId, partnerName, allowStoryPublish FROM match_fixed WHERE id = ?', [uuid('c', 6)]);
    expect(story).toEqual({ matchedUserId: null, partnerName: null, allowStoryPublish: 0 });
  });

  it('deletes only attachments that are theirs, and clears forwarded copies', async () => {
    const mine = `${BUCKET}chat-attachments/mine.jpg`;
    const notMine = `${BUCKET}chat-attachments/not-mine.jpg`;
    const someoneElses = `${BUCKET}matrimony/gallery/${profileId(STAYS)}/1.jpg`;
    const base = row(db.getMetadata('Message'), GONE);
    const other = row(db.getMetadata('Message'), STAYS);
    const send = (n: number, m: Record<string, unknown>, url: string, when: number) =>
      insert('messages', { ...m, id: uuid('d', n), attachmentUrl: url, content: url, type: 'attachment', timestamp: daysAgo(when), deletedAt: null });
    await send(1, base, mine, 90);
    await send(2, other, mine, 80); // forwarded by the other member into their own conversation
    await send(3, other, notMine, 90);
    await send(4, base, notMine, 80); // the erased member forwarded someone else's file
    await db.query('UPDATE profiles SET horoscopeDocUrl = ? WHERE id = ?', [someoneElses, profileId(GONE)]);

    const { previews } = await service.run({ now: NOW });
    expect(previews[0].filesNotOwned).toBe(1);
    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ erased: 1, failed: 0 });
    expect(deleted).toContain('chat-attachments/mine.jpg');
    expect(deleted).not.toContain('chat-attachments/not-mine.jpg');
    expect(deleted.some((d) => d.includes(profileId(STAYS)))).toBe(false);
    const [copy] = await db.query('SELECT content, attachmentUrl, deletedAt FROM messages WHERE id = ?', [uuid('d', 2)]);
    expect(copy).toMatchObject({ content: '', attachmentUrl: null });
    expect(copy.deletedAt).not.toBeNull();
    expect(await count('messages', 'attachmentUrl = ?', [notMine])).toBe(1);
  });

  it.each([
    ['still inside the 30 days', 'UPDATE `user` SET deleted_at = ? WHERE id = ?', [daysAgo(29)]],
    ['not deleted', 'UPDATE `user` SET is_deleted = 0, deleted_at = ? WHERE id = ?', [daysAgo(99)]],
    ['an open report about them', "UPDATE user_reports SET status = 'OPEN', reportedUserId = ?", []],
    ['an admin', "UPDATE roles SET name = 'admin' WHERE 1 = 1 OR ? = ''", []],
    ['a super admin', "UPDATE user_account_roles SET role = 'SUPER_ADMIN' WHERE user_id = ?", []],
  ])('leaves the account alone: %s', async (_, sql, values) => {
    await db.query(sql, [...values, userId(GONE)]);
    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ erased: 0, failed: 0 });
    expect(await count('user', 'id = ?', [userId(GONE)])).toBe(1);
    expect(deleted).toEqual([]);
  });

  it('starts the period now for accounts deleted before dates were stored', async () => {
    await db.query('UPDATE `user` SET deleted_at = NULL WHERE id = ?', [userId(GONE)]);
    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ erased: 0 });
    expect((await service.overview(NOW)).accounts).toMatchObject([{ state: 'WAITING', deletedAt: NOW }]);
    expect(await service.run({ dryRun: false, now: new Date(NOW.getTime() + 31 * DAY) })).toMatchObject({ erased: 1 });
  });

  it('keeps the account when a file can’t be deleted, and finishes on the next run', async () => {
    const failing = jest.spyOn(storage, 'deleteObject').mockRejectedValueOnce(new Error('storage down'));
    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ erased: 0, failed: 1 });
    expect(await count('user', 'id = ?', [userId(GONE)])).toBe(1);
    expect(await count('messages', 'senderId = ?', [userId(GONE)])).toBe(1);
    failing.mockRestore();
    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ erased: 1, failed: 0 });
  });

  it('does nothing while another server is running it', async () => {
    const other = db.createQueryRunner();
    await other.query("SELECT GET_LOCK('aurora_account_erasure', 0)");
    expect(await service.run({ dryRun: false, now: NOW })).toMatchObject({ skipped: true, erased: 0 });
    await other.query("SELECT RELEASE_LOCK('aurora_account_erasure')");
    await other.release();
  });
});
