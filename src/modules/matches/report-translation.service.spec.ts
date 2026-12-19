import { ReportTranslationService } from './report-translation.service';

/** A fake model that "translates" by prefixing each item with TA: and records the calls. */
function fakeAi(transform: (items: string[]) => unknown = (items) => ({ items: items.map((s) => `TA:${s}`) })) {
  const calls: { system: string; items: string[] }[] = [];
  const ai: any = {
    resolveProvider: jest.fn(() => 'gemini'),
    modelFor: jest.fn(() => 'model'),
    generate: jest.fn(async (_p: string, req: any) => {
      const items = JSON.parse(req.prompt).items;
      calls.push({ system: req.system, items });
      return JSON.stringify(transform(items));
    }),
  };
  return { ai, calls };
}

function repo() {
  const rows: any[] = [];
  return {
    rows,
    findOne: jest.fn(async ({ where }: any) =>
      rows.find((r) => r.sourceType === where.sourceType && r.sourceId === where.sourceId && r.language === where.language) ?? null),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => { rows.push(x); return x; }),
  };
}

const horoscope = {
  kundliMatching: {
    varna: { score: 1, maxScore: 1, description: 'Good spiritual match.' },
    totalScore: 28, maxScore: 36, compatibilityPercentage: 78, compatibilityCategory: 'Compatible',
  },
  doshaAnalysis: { manglik: { detected: false, severity: 'None', marriageImpact: 'No impact.', remedies: ['Pray together.'] } },
  compatibilityDashboard: { overallScore: 80, category: 'Strong Match', summary: 'A warm pairing.' },
  sideByComparison: { personOne: { name: 'Priya', rasi: 'Makara', nakshatra: 'Rohini', doshas: ['None'], gunaScore: 28 } },
  matchStrengths: ['Trust', 'Shared values'],
  finalRecommendation: { category: 'Strong Match', justification: 'They balance each other.' },
};

describe('ReportTranslationService', () => {
  it('translates free text, keeps every number, name and category value, and labels the categories', async () => {
    const { ai } = fakeAi();
    const svc = new ReportTranslationService(repo() as any, ai);
    const out: any = await svc.translate('horoscope', 'r1', horoscope, 'ta');

    expect(out.kundliMatching.varna.description).toBe('TA:Good spiritual match.');
    expect(out.doshaAnalysis.manglik.marriageImpact).toBe('TA:No impact.');
    expect(out.doshaAnalysis.manglik.remedies).toEqual(['TA:Pray together.']);
    expect(out.matchStrengths).toEqual(['TA:Trust', 'TA:Shared values']);
    expect(out.finalRecommendation.justification).toBe('TA:They balance each other.');
    // Untouched: scores, names, astrology values, the English categories the screens colour by.
    expect(out.kundliMatching.totalScore).toBe(28);
    expect(out.kundliMatching.compatibilityPercentage).toBe(78);
    expect(out.kundliMatching.compatibilityCategory).toBe('Compatible');
    expect(out.compatibilityDashboard.category).toBe('Strong Match');
    expect(out.doshaAnalysis.manglik.severity).toBe('None');
    expect(out.sideByComparison.personOne).toMatchObject({ name: 'Priya', rasi: 'Makara', nakshatra: 'Rohini', doshas: ['None'] });
    // …and their translations for display.
    expect(out._labels).toMatchObject({ Compatible: 'TA:Compatible', 'Strong Match': 'TA:Strong Match', None: 'TA:None' });
    expect(out._language).toBe('ta');
    // The original report is not changed.
    expect(horoscope.compatibilityDashboard.summary).toBe('A warm pairing.');
  });

  it('gives the model the Tamil astrology names', async () => {
    const { ai, calls } = fakeAi();
    await new ReportTranslationService(repo() as any, ai).translate('birth_date', 'b1', { summary: 'Makara moon.' }, 'ta');
    expect(calls[0].system).toContain('Tamil');
    expect(calls[0].system).toContain('Makara (Capricorn) = மகரம்');
  });

  it('saves a translation once and reuses it', async () => {
    const r = repo();
    const { ai } = fakeAi();
    const svc = new ReportTranslationService(r as any, ai);
    await svc.translate('horoscope', 'r1', horoscope, 'ta');
    const calls = ai.generate.mock.calls.length;
    const again: any = await new ReportTranslationService(r as any, ai).translate('horoscope', 'r1', horoscope, 'ta');
    expect(ai.generate.mock.calls.length).toBe(calls);
    expect(again.compatibilityDashboard.summary).toBe('TA:A warm pairing.');
    expect(r.rows).toHaveLength(1);
  });

  it('two requests at once make one translation', async () => {
    const r = repo();
    const { ai } = fakeAi();
    const svc = new ReportTranslationService(r as any, ai);
    await Promise.all([svc.translate('birth_date', 'b1', { summary: 'Hi.' }, 'ta'), svc.translate('birth_date', 'b1', { summary: 'Hi.' }, 'ta')]);
    expect(ai.generate).toHaveBeenCalledTimes(1);
  });

  it('English and unknown languages return the report unchanged without calling the model', async () => {
    const { ai } = fakeAi();
    const svc = new ReportTranslationService(repo() as any, ai);
    expect(await svc.translate('horoscope', 'r1', horoscope, 'en')).toBe(horoscope);
    expect(await svc.translate('horoscope', 'r1', horoscope, 'xx')).toBe(horoscope);
    expect(ai.generate).not.toHaveBeenCalled();
  });

  it('throws (and saves nothing) when the model returns the wrong number of items', async () => {
    const r = repo();
    const { ai } = fakeAi((items) => ({ items: items.slice(1) }));
    await expect(new ReportTranslationService(r as any, ai).translate('horoscope', 'r1', horoscope, 'ta')).rejects.toThrow();
    expect(r.rows).toHaveLength(0);
  });

  it('long reports are split into several calls and put back in order', async () => {
    const { ai } = fakeAi();
    const long = { items: Array.from({ length: 12 }, (_, i) => `${i} ${'word '.repeat(80)}`) };
    const out: any = await new ReportTranslationService(repo() as any, ai).translate('horoscope', 'x', long, 'ta');
    expect(ai.generate.mock.calls.length).toBeGreaterThan(1);
    out.items.forEach((s: string, i: number) => expect(s.startsWith(`TA:${i} `)).toBe(true));
  });

  it('info marks translated reports with the AI note', () => {
    const svc = new ReportTranslationService(repo() as any);
    expect(svc.info('ta', 'ta')).toMatchObject({ language: 'ta', translated: true, note: expect.stringContaining('Translated by AI') });
    expect(svc.info('ta', 'en')).toMatchObject({ language: 'en', requested: 'ta', translated: false, note: null });
    expect(svc.info('en', 'en').languages.map((l) => l.code)).toEqual(['en', 'ta', 'te', 'kn', 'ml', 'hi']);
  });
});

describe('ReportTranslationService — chart data stays as it is', () => {
  it('keeps planet placements and house data, translating only the compatibility sentence', async () => {
    const { ai } = fakeAi();
    const report = {
      horoscopeGeneration: { personOne: { planetPositions: { sun: 'Leo (Retrograde)' }, housePlacements: { '1': 'Mars' }, birthChart: 'Chart' } },
      planetaryCompatibility: { planets: { sun: { personOne: 'Leo', personTwo: 'Aries', compatibility: 'Warm and friendly.' } } },
      advancedAstrologyDetails: { planetPositions: { sun: { personOne: 'Leo', personTwo: 'Aries' } }, rasiAnalysis: { personOne: 'Calm nature.' } },
    };
    const out: any = await new ReportTranslationService(repo() as any, ai).translate('horoscope', 'p', report, 'ta');
    expect(out.horoscopeGeneration).toEqual(report.horoscopeGeneration);
    expect(out.planetaryCompatibility.planets.sun).toEqual({ personOne: 'Leo', personTwo: 'Aries', compatibility: 'TA:Warm and friendly.' });
    expect(out.advancedAstrologyDetails.planetPositions).toEqual(report.advancedAstrologyDetails.planetPositions);
    expect(out.advancedAstrologyDetails.rasiAnalysis.personOne).toBe('TA:Calm nature.');
  });
});

describe('ReportTranslationService — busy provider', () => {
  it('retries once when the provider is briefly overloaded', async () => {
    const { ai } = fakeAi();
    const real = ai.generate.getMockImplementation();
    ai.generate.mockRejectedValueOnce(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}')).mockImplementation(real);
    const out: any = await new ReportTranslationService(repo() as any, ai).translate('birth_date', 'b', { summary: 'Hi.' }, 'te');
    expect(out.summary).toBe('TA:Hi.');
    expect(ai.generate).toHaveBeenCalledTimes(2);
  });

  it('does not retry other failures', async () => {
    const { ai } = fakeAi();
    ai.generate.mockRejectedValue(new Error('invalid api key'));
    await expect(new ReportTranslationService(repo() as any, ai).translate('birth_date', 'b', { summary: 'Hi.' }, 'te')).rejects.toThrow();
    expect(ai.generate).toHaveBeenCalledTimes(1);
  });
});
