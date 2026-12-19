import { NotFoundException } from '@nestjs/common';
import { MatchesService } from './matches.service';
import { AiTextService } from 'src/shared/ai/ai-text.service';

const accountRow = (id: string) => ({ id, first_name: id, profile: { id: `${id}-profile`, firstName: id, photos: [] } });
const matchRow = () => ({
  id: 'm1', userId: 'me', matchedUserId: 'them', status: 'suggested', currentStep: 0,
  user: accountRow('me'), matchedUser: accountRow('them'),
});

const profiles: Record<string, any> = {
  me: {
    firstName: 'Priya', gender: 'bride', dateOfBirth: '1996-08-14', city: 'Chennai', state: 'Tamil Nadu', country: 'India',
    horoscope: { timeOfBirth: '2:30 PM', rashi: 'Simha' },
  },
  them: {
    firstName: 'Arjun', gender: 'groom', dateOfBirth: new Date(1994, 2, 2),
    horoscope: { timeOfBirth: '06:15:00', placeOfBirth: 'Madurai' },
  },
};

const reading = {
  compatibilityScore: 78, summary: 'A warm pairing.', emotionalCompatibility: 'Steady.',
  communicationStyle: 'Open.', strengths: ['Trust'], challenges: ['Pace'],
};

let blocked = 0;
const blockRepo: any = {
  createQueryBuilder: () => ({ where() { return this; }, andWhere() { return this; }, getCount: async () => blocked }),
};

function setup(analyzeMatch: jest.Mock = jest.fn().mockResolvedValue(reading), reportRepo?: any) {
  const matchRepo: any = { findOne: jest.fn().mockResolvedValue(matchRow()) };
  const profileRepo: any = {
    findOne: jest.fn(async ({ where }: any) => profiles[where.user.id] ?? null),
    manager: { getRepository: () => blockRepo },
  };
  const userRepo: any = { findOne: jest.fn(async ({ where }: any) => (where.id === 'them' ? { id: 'them' } : null)) };
  const logger: any = { error: jest.fn() };
  const horoscope: any = { analyzeMatch };
  const none: any = {};
  const service = new MatchesService(
    matchRepo, userRepo, profileRepo, none, none, none, none, none, logger, none, horoscope, undefined, reportRepo,
  );
  return { service, matchRepo, profileRepo, analyzeMatch, logger };
}

describe('MatchesService.getMatchesByUsers — birthDateMatchInfo', () => {
  it('without the flag: the match as before, birthDateMatchInfo null, no AI call', async () => {
    const { service, analyzeMatch } = setup();
    const res: any = await service.getMatchesByUsers('me', 'them');
    expect(res).toMatchObject({ id: 'm1', birthDateMatchInfo: null });
    expect(analyzeMatch).not.toHaveBeenCalled();
  });

  it('with the flag: sends the logged-in member as person A and the partner as person B', async () => {
    const { service, analyzeMatch } = setup();
    const res: any = await service.getMatchesByUsers('me', 'them', true);
    expect(res).toMatchObject({ id: 'm1', birthDateMatchInfo: reading });
    expect(analyzeMatch).toHaveBeenCalledWith({
      personA: { name: 'Priya', birthDate: '1996-08-14', birthTime: '14:30', birthPlace: 'Chennai, Tamil Nadu, India', zodiacSign: 'Simha' },
      personB: { name: 'Arjun', birthDate: '1994-03-02', birthTime: '06:15', birthPlace: 'Madurai' },
      tradition: 'vedic',
    });
  });

  it('reuses the reading for the same pair instead of calling the AI again', async () => {
    const { service, analyzeMatch } = setup();
    await service.getMatchesByUsers('me', 'them', true);
    await service.getMatchesByUsers('me', 'them', true);
    expect(analyzeMatch).toHaveBeenCalledTimes(1);
  });

  it('when the AI call fails (e.g. out of credit) the match is still returned with birthDateMatchInfo null', async () => {
    const { service, logger } = setup(jest.fn().mockRejectedValue(new Error('credit balance is too low')));
    const res: any = await service.getMatchesByUsers('me', 'them', true);
    expect(res).toMatchObject({ id: 'm1', birthDateMatchInfo: null });
    expect(logger.error).toHaveBeenCalled();
  });

  it('a busy provider (503) is tried once more', async () => {
    const busy = new Error('Failed to generate horoscope match: {"error":{"code":503,"status":"UNAVAILABLE"}}');
    const { service, analyzeMatch } = setup(jest.fn().mockRejectedValueOnce(busy).mockResolvedValue(reading));
    const res: any = await service.getMatchesByUsers('me', 'them', true);
    expect(res.birthDateMatchInfo).toEqual(reading);
    expect(analyzeMatch).toHaveBeenCalledTimes(2);
  }, 10000);

  it('other failures (e.g. out of credit) are not retried', async () => {
    const { service, analyzeMatch } = setup(jest.fn().mockRejectedValue(new Error('credit balance is too low')));
    await service.getMatchesByUsers('me', 'them', true);
    expect(analyzeMatch).toHaveBeenCalledTimes(1);
  });

  it('a member without a date of birth gives null without calling the AI', async () => {
    const { service, analyzeMatch } = setup();
    const saved = profiles.them.dateOfBirth;
    profiles.them.dateOfBirth = null;
    try {
      const res: any = await service.getMatchesByUsers('me', 'them', true);
      expect(res.birthDateMatchInfo).toBeNull();
      expect(analyzeMatch).not.toHaveBeenCalled();
    } finally {
      profiles.them.dateOfBirth = saved;
    }
  });

  it('no saved match without the flag is still a 404 (unchanged)', async () => {
    const { service, matchRepo, analyzeMatch } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    await expect(service.getMatchesByUsers('me', 'them')).rejects.toBeInstanceOf(NotFoundException);
    expect(analyzeMatch).not.toHaveBeenCalled();
  });

  it('no saved match with the flag still gives the birth date reading', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    const res: any = await service.getMatchesByUsers('me', 'them', true);
    expect(res).toMatchObject({ id: null, matchedUserId: 'them', birthDateMatchInfo: reading });
  });

  it('no saved match: an unknown/inactive or blocked member, or yourself, is a 404', async () => {
    const { service, matchRepo, analyzeMatch } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    await expect(service.getMatchesByUsers('me', 'ghost', true)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getMatchesByUsers('me', 'me', true)).rejects.toBeInstanceOf(NotFoundException);
    blocked = 1;
    try {
      await expect(service.getMatchesByUsers('me', 'them', true)).rejects.toBeInstanceOf(NotFoundException);
    } finally { blocked = 0; }
    expect(analyzeMatch).not.toHaveBeenCalled();
  });

  it('two brides (or two grooms) get no reading and no AI call', async () => {
    const saved = profiles.them.gender;
    profiles.them.gender = profiles.me.gender;
    try {
      const { service, analyzeMatch } = setup();
      const res: any = await service.getMatchesByUsers('me', 'them', true);
      expect(res.birthDateMatchInfo).toBeNull();
      expect(analyzeMatch).not.toHaveBeenCalled();
    } finally { profiles.them.gender = saved; }
  });
});

describe('MatchesService.getMatchesByUsers — saved birth date readings', () => {
  const repo = () => {
    const rows: any[] = [];
    return {
      rows,
      findOne: jest.fn(async ({ where }: any) =>
        rows.find(r => r.userOneId === where.userOneId && r.userTwoId === where.userTwoId
          && r.inputKey === where.inputKey && r.isActive !== false) ?? null),
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => { rows.push(x); return x; }),
    };
  };

  it('a saved reading is returned without calling the AI', async () => {
    const r = repo();
    const first = setup(undefined, r);
    await first.service.getMatchesByUsers('me', 'them', true);
    expect(r.save).toHaveBeenCalledTimes(1);
    expect(r.rows[0]).toMatchObject({ userOneId: 'me', userTwoId: 'them', report: reading });
    expect(r.rows[0].inputKey).toMatch(/^[0-9a-f]{64}$/);

    // A fresh service (e.g. after an API restart) reuses the saved reading.
    const second = setup(jest.fn().mockResolvedValue({ ...reading, compatibilityScore: 12 }), r);
    const res: any = await second.service.getMatchesByUsers('me', 'them', true);
    expect(res.birthDateMatchInfo.compatibilityScore).toBe(78);
    expect(second.analyzeMatch).not.toHaveBeenCalled();
  });

  it('the partner opening the same match gets the same saved reading', async () => {
    const r = repo();
    await setup(undefined, r).service.getMatchesByUsers('me', 'them', true);
    const other = setup(jest.fn(), r);
    const res: any = await other.service.getMatchesByUsers('them', 'me', true);
    expect(res.birthDateMatchInfo).toEqual(reading);
    expect(other.analyzeMatch).not.toHaveBeenCalled();
  });

  it('changed birth details miss the saved reading and generate a new one', async () => {
    const r = repo();
    await setup(undefined, r).service.getMatchesByUsers('me', 'them', true);
    const saved = profiles.me.horoscope.rashi;
    profiles.me.horoscope.rashi = 'Kanya';
    try {
      const next = setup(jest.fn().mockResolvedValue({ ...reading, compatibilityScore: 64 }), r);
      const res: any = await next.service.getMatchesByUsers('me', 'them', true);
      expect(res.birthDateMatchInfo.compatibilityScore).toBe(64);
      expect(r.rows).toHaveLength(2);
    } finally {
      profiles.me.horoscope.rashi = saved;
    }
  });

  it('a failed AI call saves nothing', async () => {
    const r = repo();
    await setup(jest.fn().mockRejectedValue(new Error('out of credit')), r).service.getMatchesByUsers('me', 'them', true);
    expect(r.save).not.toHaveBeenCalled();
  });
});

describe('AiTextService.resolveProvider', () => {
  const service = (env: Record<string, string | undefined>) =>
    new AiTextService({ get: (k: string) => env[k] } as any);

  it('reads the provider from the env variable, accepting common aliases', () => {
    expect(service({ HOROSCOPE_AI_PROVIDER: 'gemini' }).resolveProvider('HOROSCOPE_AI_PROVIDER')).toBe('gemini');
    expect(service({ HOROSCOPE_AI_PROVIDER: ' OpenAI ' }).resolveProvider('HOROSCOPE_AI_PROVIDER')).toBe('chatgpt');
    expect(service({ HOROSCOPE_AI_PROVIDER: 'anthropic' }).resolveProvider('HOROSCOPE_AI_PROVIDER')).toBe('claude');
  });

  it('a per-call choice wins; unknown or missing values fall back to claude', () => {
    expect(service({ HOROSCOPE_AI_PROVIDER: 'gemini' }).resolveProvider('HOROSCOPE_AI_PROVIDER', 'chatgpt')).toBe('chatgpt');
    expect(service({ HOROSCOPE_AI_PROVIDER: 'llama' }).resolveProvider('HOROSCOPE_AI_PROVIDER')).toBe('claude');
    expect(service({}).resolveProvider('HOROSCOPE_AI_PROVIDER')).toBe('claude');
  });

  it('model comes from the env variable when set, else the default', () => {
    expect(service({ HOROSCOPE_GEMINI_MODEL: 'gemini-x' }).modelFor('gemini', 'HOROSCOPE_GEMINI_MODEL')).toBe('gemini-x');
    expect(service({}).modelFor('claude', 'HOROSCOPE_CLAUDE_MODEL')).toBe('claude-sonnet-4-5');
  });
});

describe('MatchesService.getMatchesByUsers — report language', () => {
  const withTranslation = (translate: jest.Mock, prefs?: any) => {
    const base = setup();
    const translation: any = {
      translate,
      info: (requested: string, language: string) => ({ requested, language, translated: language !== 'en' }),
    };
    (base.service as any).reportTranslation = translation;
    (base.service as any).preferencesRepo = prefs;
    return base.service;
  };

  it('?lang=ta returns the translated reading with its language', async () => {
    const translate = jest.fn(async (_s, _id, report) => ({ ...report, summary: 'தமிழ்' }));
    const res: any = await withTranslation(translate).getMatchesByUsers('me', 'them', true, 'ta');
    expect(res.birthDateMatchInfo).toMatchObject({ compatibilityScore: 78, summary: 'தமிழ்' });
    expect(res.reportLanguage).toMatchObject({ language: 'ta', translated: true });
  });

  it('uses the saved report language when no ?lang is sent', async () => {
    const translate = jest.fn(async (_s, _id, report) => report);
    const prefs = { findOne: jest.fn().mockResolvedValue({ reportLanguage: 'ta' }) };
    await withTranslation(translate, prefs).getMatchesByUsers('me', 'them', true);
    expect(translate).toHaveBeenCalledWith('birth_date', null, reading, 'ta');
  });

  it('English needs no translation', async () => {
    const translate = jest.fn();
    const res: any = await withTranslation(translate).getMatchesByUsers('me', 'them', true, 'en');
    expect(translate).not.toHaveBeenCalled();
    expect(res.reportLanguage).toMatchObject({ language: 'en' });
  });

  it('falls back to English when translating fails', async () => {
    const translate = jest.fn().mockRejectedValue(new Error('quota'));
    const res: any = await withTranslation(translate).getMatchesByUsers('me', 'them', true, 'ta');
    expect(res.birthDateMatchInfo).toEqual(reading);
    expect(res.reportLanguage).toMatchObject({ language: 'en', requested: 'ta' });
  });
});
