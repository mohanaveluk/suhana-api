import { COUNTRY_STATES } from './country-states.data';
import { SqlRunner, syncCountryStates } from './sync-country-states';

/** Tiny in-memory stand-in for the `country` and `states` tables. */
function fakeDb(countries: Array<{ id: string; iso: string }>, states: Array<{ code: string; name: string; countryId: string }>) {
  let n = 0;
  const db: SqlRunner & { countries: typeof countries; states: typeof states } = {
    countries,
    states,
    async query(sql: string, p: any[] = []) {
      if (sql.startsWith('SELECT `id` FROM `country`')) return countries.filter((c) => c.iso === p[0]).map((c) => ({ id: c.id }));
      if (sql.startsWith('INSERT INTO `country`')) { countries.push({ id: `c${++n}`, iso: p[1] }); return; }
      if (sql.startsWith('SELECT `code`, `name` FROM `states`')) return states.filter((s) => s.countryId === p[0]);
      if (sql.startsWith('INSERT INTO `states`')) { states.push({ code: p[0], name: p[1], countryId: p[2] }); return; }
      throw new Error(`unexpected SQL: ${sql}`);
    },
  };
  return db;
}

describe('country-states data', () => {
  it('has unique ISO codes and unique state codes/names per country', () => {
    expect(new Set(COUNTRY_STATES.map((c) => c.isoCode)).size).toBe(COUNTRY_STATES.length);
    for (const c of COUNTRY_STATES) {
      expect(c.isoCode).toMatch(/^[A-Z]{2}$/);
      expect(new Set(c.states.map(([code]) => code)).size).toBe(c.states.length);
      expect(new Set(c.states.map(([, name]) => name.toLowerCase())).size).toBe(c.states.length);
      for (const [code, name] of c.states) {
        expect(code.length).toBeLessThanOrEqual(10);
        expect(name.length).toBeLessThanOrEqual(100);
      }
    }
  });

  it('lists India (36) and the United States (50 states + DC)', () => {
    expect(COUNTRY_STATES.find((c) => c.isoCode === 'IN')!.states).toHaveLength(36);
    expect(COUNTRY_STATES.find((c) => c.isoCode === 'US')!.states).toHaveLength(51);
  });
});

describe('syncCountryStates', () => {
  it('adds only the missing states and leaves existing rows alone (like production today)', async () => {
    const india = COUNTRY_STATES.find((c) => c.isoCode === 'IN')!;
    const db = fakeDb(
      [{ id: 'in', iso: 'IN' }, { id: 'us', iso: 'US' }],
      india.states.map(([code, name]) => ({ code, name, countryId: 'in' })),
    );
    const res = await syncCountryStates(db);
    expect(res).toEqual({ countriesAdded: [], statesAdded: { IN: 0, US: 51 } });
    expect(db.states.filter((s) => s.countryId === 'us')).toHaveLength(51);
    expect(db.states.filter((s) => s.countryId === 'in')).toHaveLength(36);
  });

  it('creates a missing country and is idempotent', async () => {
    const db = fakeDb([], []);
    const entries = [{ isoCode: 'GB', name: 'United Kingdom', states: [['ENG', 'England'], ['SCT', 'Scotland']] as const }];
    expect(await syncCountryStates(db, entries)).toEqual({ countriesAdded: ['GB'], statesAdded: { GB: 2 } });
    expect(await syncCountryStates(db, entries)).toEqual({ countriesAdded: [], statesAdded: { GB: 0 } });
    expect(db.countries).toHaveLength(1);
    expect(db.states).toHaveLength(2);
  });

  it('matches an existing state by name even when its code differs', async () => {
    const db = fakeDb([{ id: 'us', iso: 'US' }], [{ code: 'TEX', name: 'texas', countryId: 'us' }]);
    const res = await syncCountryStates(db);
    expect(res.statesAdded.US).toBe(50);
  });
});
