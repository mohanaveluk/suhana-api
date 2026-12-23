import { COUNTRY_STATES, CountryStatesEntry } from './country-states.data';

/** The one QueryRunner method the sync needs (keeps it easy to unit-test). */
export interface SqlRunner {
  query(sql: string, params?: unknown[]): Promise<any>;
}

export interface SyncResult {
  countriesAdded: string[];
  statesAdded: Record<string, number>;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Adds every country in `COUNTRY_STATES` that is missing from `country` (matched by ISO code),
 * and every state missing from `states` for that country (matched by code OR name, case-
 * insensitive). Never updates or deletes rows. Safe to run any number of times.
 */
export async function syncCountryStates(
  db: SqlRunner,
  entries: ReadonlyArray<CountryStatesEntry> = COUNTRY_STATES,
): Promise<SyncResult> {
  const result: SyncResult = { countriesAdded: [], statesAdded: {} };

  for (const entry of entries) {
    const iso = entry.isoCode.toUpperCase();
    let rows: Array<{ id: string }> = await db.query(
      'SELECT `id` FROM `country` WHERE UPPER(`iso_code`) = ? LIMIT 1',
      [iso],
    );
    if (!rows.length) {
      await db.query(
        'INSERT INTO `country` (`id`, `name`, `iso_code`, `is_active`) VALUES (UUID(), ?, ?, 1)',
        [entry.name, iso],
      );
      result.countriesAdded.push(iso);
      rows = await db.query('SELECT `id` FROM `country` WHERE UPPER(`iso_code`) = ? LIMIT 1', [iso]);
    }
    const countryId = rows[0].id;

    const existing: Array<{ code: string | null; name: string }> = await db.query(
      'SELECT `code`, `name` FROM `states` WHERE `country_id` = ?',
      [countryId],
    );
    const codes = new Set(existing.map((s) => norm(s.code ?? '')));
    const names = new Set(existing.map((s) => norm(s.name)));

    let added = 0;
    for (const [code, name] of entry.states) {
      if (codes.has(norm(code)) || names.has(norm(name))) continue;
      await db.query(
        'INSERT INTO `states` (`id`, `code`, `name`, `country_id`) VALUES (UUID(), ?, ?, ?)',
        [code, name, countryId],
      );
      codes.add(norm(code));
      names.add(norm(name));
      added++;
    }
    result.statesAdded[iso] = added;
  }
  return result;
}
