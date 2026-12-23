import { readdirSync } from 'fs';
import { join } from 'path';
import { getMetadataArgsStorage } from 'typeorm';
import { bindErasureSql, ERASURE_STEPS, TABLES_WITHOUT_MEMBER_DATA } from './erasure-plan';

/** Loads every entity file, so a table added later is seen here without editing this test. */
function loadEntities(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) loadEntities(path);
    else if (entry.name.endsWith('.entity.ts')) require(path);
  }
}

describe('erasure plan', () => {
  loadEntities(join(__dirname, '..', '..'));
  const tables = getMetadataArgsStorage().tables.map((t) => t.name).filter(Boolean);
  const erased = new Set(ERASURE_STEPS.map((s) => s.table));

  it('covers every table: member data is erased, everything else is explained', () => {
    const missing = tables.filter((t) => !erased.has(t) && !TABLES_WITHOUT_MEMBER_DATA[t]);
    // Failing? Add the new table to ERASURE_STEPS, or to TABLES_WITHOUT_MEMBER_DATA with the reason.
    expect(missing).toEqual([]);
  });

  it('names only tables that exist, and none in both lists', () => {
    const known = new Set(tables);
    expect([...erased, ...Object.keys(TABLES_WITHOUT_MEMBER_DATA)].filter((t) => !known.has(t))).toEqual([]);
    expect(Object.keys(TABLES_WITHOUT_MEMBER_DATA).filter((t) => erased.has(t))).toEqual([]);
  });

  it('every step is limited to the member, and the account row goes last', () => {
    for (const step of ERASURE_STEPS) expect(step.where).toMatch(/:(userId|profileId|email)\b/);
    expect(ERASURE_STEPS.slice(-2).map((s) => s.table)).toEqual(['user', 'profiles']);
  });

  it('binds values in order and never puts them in the SQL', () => {
    const [sql, values] = bindErasureSql('a = :userId OR b = :profileId OR c = :email OR d = :userId', {
      userId: 'U', profileId: null, email: "x'@y",
    });
    expect(sql).toBe('a = ? OR b = ? OR c = ? OR d = ?');
    expect(values).toEqual(['U', null, "x'@y", 'U']);
  });
});
