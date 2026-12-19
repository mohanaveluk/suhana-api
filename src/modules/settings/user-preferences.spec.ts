import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ValidationPipe, BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UserPreferencesService } from './user-preferences.service';
import { UserPreferencesController } from './user-preferences.controller';
import { UpdatePreferencesDto } from './dto/preferences.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ALLOW_PROVIDER_ACCOUNTS_KEY } from 'src/common/decorators/allow-provider-accounts.decorator';
import { LEGACY_NAVIGATION_THEME_MAP, NAVIGATION_THEME_IDS } from './preferences/preferences.constants';

/**
 * In-memory stand-in for the user_preferences table. The query builder mimics MySQL's
 * INSERT … ON DUPLICATE KEY UPDATE on the unique user_id: insert when absent, otherwise
 * overwrite only the listed columns.
 */
function setup(seed: { userId: string; navigationTheme: string; appearanceMode: string }[] = []) {
  const rows = seed.map((r, i) => ({ id: String(i + 1), ...r, createdAt: new Date(), updatedAt: new Date('2026-01-01T00:00:00Z') }));
  const colToProp: Record<string, 'navigationTheme' | 'appearanceMode' | 'reportLanguage'> = {
    navigation_theme: 'navigationTheme', appearance_mode: 'appearanceMode', report_language: 'reportLanguage',
  };
  const upserts: any[] = [];
  const qb = () => {
    let vals: any; let overwrite: string[] = []; let conflict: any;
    const b: any = {
      insert: () => b, into: () => b, updateEntity: () => b,
      values: (v: any) => { vals = v; return b; },
      orUpdate: (o: string[], c: any) => { overwrite = o; conflict = c; return b; },
      execute: async () => {
        upserts.push({ vals: { ...vals }, overwrite: [...overwrite], conflict });
        const existing = rows.find((r) => r.userId === vals.userId);
        if (!existing) {
          rows.push({ id: String(rows.length + 1), ...vals, createdAt: new Date(), updatedAt: new Date() });
        } else {
          for (const col of overwrite) existing[colToProp[col]] = vals[colToProp[col]];
          existing.updatedAt = new Date();
        }
      },
    };
    return b;
  };
  const repo: any = {
    findOne: jest.fn(async ({ where }) => rows.find((r) => r.userId === where.userId) ?? null),
    createQueryBuilder: jest.fn(qb),
  };
  const svc = new UserPreferencesService(repo);
  return { svc, rows, repo, upserts };
}

describe('UserPreferencesService', () => {
  it('returns the defaults (Aurora Signature + System) when the user has no row, without creating one', async () => {
    const { svc, rows } = setup();
    expect(await svc.get('u1')).toEqual({ navigationTheme: 'aurora-classic', appearanceMode: 'system', reportLanguage: null, updatedAt: null });
    expect(rows).toHaveLength(0);
  });

  it('returns saved values', async () => {
    const { svc } = setup([{ userId: 'u1', navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' }]);
    expect(await svc.get('u1')).toMatchObject({ navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' });
    expect((await svc.get('u1')).updatedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('reads a retired / corrupt stored id back as the default instead of failing', async () => {
    const { svc } = setup([{ userId: 'u1', navigationTheme: 'neon-green', appearanceMode: 'sepia' }]);
    expect(await svc.get('u1')).toMatchObject({ navigationTheme: 'aurora-classic', appearanceMode: 'system' });
  });

  it('first save inserts a row, filling the omitted field with its default', async () => {
    const { svc, rows } = setup();
    const res = await svc.update('u1', { appearanceMode: 'dark' });
    expect(res).toMatchObject({ navigationTheme: 'aurora-classic', appearanceMode: 'dark' });
    expect(rows).toHaveLength(1);
  });

  it('partial update changes only the supplied field', async () => {
    const { svc, upserts } = setup([{ userId: 'u1', navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' }]);
    const res = await svc.update('u1', { navigationTheme: 'peacock-heritage' });
    expect(res).toMatchObject({ navigationTheme: 'peacock-heritage', appearanceMode: 'dark' });
    expect(upserts[0].overwrite).toEqual(['navigation_theme']);
    expect(upserts[0].conflict).toEqual(['user_id']);
  });

  it('updates both fields together', async () => {
    const { svc } = setup([{ userId: 'u1', navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' }]);
    expect(await svc.update('u1', { navigationTheme: 'champagne-luxe', appearanceMode: 'light' }))
      .toMatchObject({ navigationTheme: 'champagne-luxe', appearanceMode: 'light' });
  });

  it('an empty patch writes nothing and returns the current values', async () => {
    const { svc, upserts } = setup([{ userId: 'u1', navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' }]);
    expect(await svc.update('u1', {})).toMatchObject({ navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' });
    expect(upserts).toHaveLength(0);
  });

  it('concurrent first saves never create two rows (single upsert keyed on user_id)', async () => {
    const { svc, rows } = setup();
    await Promise.all([svc.update('u1', { navigationTheme: 'sapphire-elegance' }), svc.update('u1', { appearanceMode: 'dark' })]);
    expect(rows.filter((r) => r.userId === 'u1')).toHaveLength(1);
    expect(await svc.get('u1')).toMatchObject({ navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' });
  });

  it("one user's update never touches another user's preferences", async () => {
    const { svc } = setup([
      { userId: 'u1', navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' },
      { userId: 'u2', navigationTheme: 'emerald-luxe', appearanceMode: 'light' },
    ]);
    await svc.update('u1', { navigationTheme: 'midnight-sapphire', appearanceMode: 'system' });
    expect(await svc.get('u2')).toMatchObject({ navigationTheme: 'emerald-luxe', appearanceMode: 'light' });
  });
});

describe('classic theme ids (first collection, kept alongside the ten)', () => {
  const CLASSIC = ['royal-plum', 'rosewood-elegance', 'emerald-heritage', 'peacock-teal', 'terracotta-grace', 'midnight-royal', 'mocha-champagne'];

  it('are approved ids, and no id is mapped away today', () => {
    for (const id of CLASSIC) expect(NAVIGATION_THEME_IDS).toContain(id);
    expect(NAVIGATION_THEME_IDS).toHaveLength(18);
    expect(NAVIGATION_THEME_IDS[0]).toBe('aurora-classic');
    expect(LEGACY_NAVIGATION_THEME_MAP).toEqual({});
  });

  it.each(CLASSIC)('a stored %s reads back unchanged', async (id) => {
    const { svc } = setup([{ userId: 'u1', navigationTheme: id, appearanceMode: 'dark' }]);
    expect(await svc.get('u1')).toMatchObject({ navigationTheme: id, appearanceMode: 'dark' });
  });

  it('saving a classic id stores it as-is', async () => {
    const { svc, rows } = setup();
    expect(await svc.update('u1', { navigationTheme: 'royal-plum' })).toMatchObject({ navigationTheme: 'royal-plum' });
    expect(rows[0].navigationTheme).toBe('royal-plum');
  });
});

describe('UpdatePreferencesDto validation', () => {
  const check = async (body: any) => validate(plainToInstance(UpdatePreferencesDto, body));

  it.each(NAVIGATION_THEME_IDS)('accepts the approved theme %s', async (id) => {
    expect(await check({ navigationTheme: id })).toHaveLength(0);
  });
  it.each(['light', 'dark', 'system'])('accepts mode %s', async (m) => {
    expect(await check({ appearanceMode: m })).toHaveLength(0);
  });
  it('accepts an empty body (everything optional)', async () => {
    expect(await check({})).toHaveLength(0);
  });
  it.each([['navigationTheme', 'neon-green'], ['navigationTheme', '#641D38'], ['navigationTheme', 42], ['appearanceMode', 'sepia'], ['appearanceMode', 'DARK']])(
    'rejects %s = %p',
    async (field, value) => {
      const errors = await check({ [field]: value });
      expect(errors.map((e) => e.property)).toEqual([field]);
    },
  );
  it('the global ValidationPipe turns an invalid value into 400', async () => {
    const pipe = new ValidationPipe({ transform: true });
    await expect(pipe.transform({ appearanceMode: 'sepia' }, { type: 'body', metatype: UpdatePreferencesDto }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('UserPreferencesController', () => {
  it('requires a signed-in user (JwtAuthGuard on the controller)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, UserPreferencesController)).toEqual([JwtAuthGuard]);
  });

  it('is user-level: business-only provider accounts may use it too', () => {
    expect(Reflect.getMetadata(ALLOW_PROVIDER_ACCOUNTS_KEY, UserPreferencesController)).toBe(true);
  });

  it('always uses the id from the JWT, never one from the body', async () => {
    const svc = { get: jest.fn(async () => ({})), update: jest.fn(async () => ({})) };
    const ctl = new UserPreferencesController(svc as any);
    const req = { user: { id: 'me' } };
    await ctl.get(req);
    await ctl.update(req, Object.assign(new UpdatePreferencesDto(), { navigationTheme: 'sapphire-elegance', userId: 'someone-else' } as any));
    expect(svc.get).toHaveBeenCalledWith('me');
    expect(svc.update).toHaveBeenCalledWith('me', expect.objectContaining({ navigationTheme: 'sapphire-elegance' }));
  });

  it('the service ignores a smuggled userId in the body', async () => {
    const { svc, rows } = setup([{ userId: 'victim', navigationTheme: 'sapphire-elegance', appearanceMode: 'dark' }]);
    await svc.update('me', { navigationTheme: 'peacock-heritage', userId: 'victim' } as any);
    expect(rows.find((r) => r.userId === 'victim')).toMatchObject({ navigationTheme: 'sapphire-elegance' });
    expect(rows.find((r) => r.userId === 'me')).toMatchObject({ navigationTheme: 'peacock-heritage' });
  });
});

describe('UserPreferencesService — report language', () => {
  it('saves a supported report language and ignores an unknown one', async () => {
    const { svc } = setup();
    expect(await svc.update('u1', { reportLanguage: 'ta' } as any)).toMatchObject({ reportLanguage: 'ta' });
    expect(await svc.update('u1', { reportLanguage: 'xx' } as any)).toMatchObject({ reportLanguage: 'ta' });
    expect(await svc.update('u1', { reportLanguage: 'en' } as any)).toMatchObject({ reportLanguage: 'en' });
  });
});
