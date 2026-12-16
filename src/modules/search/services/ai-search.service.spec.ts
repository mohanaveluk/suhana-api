import { AiSearchService } from './ai-search.service';
import { IntentSource } from '../enums/search.enums';
import { SearchIntent } from '../models/search-intent.model';

/**
 * Default-gender behaviour of AiSearchService.search(): a signed-in member who
 * does not name a gender is shown the opposite one. Everything around the
 * intent (SQL, ranking, analytics, the AI provider) is mocked — no network.
 */
describe('AiSearchService default gender', () => {
  const makeService = (opts: { parsedIntent: SearchIntent; ownGender?: string | null; lookupFails?: boolean }) => {
    const profileRepo = {
      findOne: jest.fn(async () => {
        if (opts.lookupFails) throw new Error('db down');
        return opts.ownGender === undefined ? null : { id: 'p1', gender: opts.ownGender };
      }),
    };
    const parser = {
      parse: jest.fn(() => ({
        intent: { ...opts.parsedIntent },
        confidence: 100,
        source: IntentSource.LOCAL,
        matchedFacets: [],
        corrections: {},
      })),
    };
    const cache = { getIntent: jest.fn(async () => null), setIntent: jest.fn(async () => undefined) };
    const ranking = { rank: jest.fn(() => []) };
    const analytics = { record: jest.fn(async () => undefined) };
    const aiProvider = { isAvailable: jest.fn(() => false), extractIntent: jest.fn() };
    const logger = { error: jest.fn(), log: jest.fn(), warn: jest.fn() };
    const personality = { getPersonalityTypes: jest.fn(async () => new Map()) };

    const service = new AiSearchService(
      profileRepo as any, {} as any, parser as any, {} as any, ranking as any,
      cache as any, analytics as any, aiProvider as any, logger as any, personality as any,
    );
    const runQuery = jest
      .spyOn(service as any, 'runQuery')
      .mockResolvedValue({ profiles: [], total: 0 });
    return { service, runQuery, profileRepo, logger };
  };

  const intentPassedToQuery = (runQuery: jest.SpyInstance): SearchIntent => runQuery.mock.calls[0][0];

  it('shows brides to a groom whose query names no gender', async () => {
    const { service, runQuery } = makeService({ parsedIntent: { religion: 'Hindu' }, ownGender: 'groom' });
    const res = await service.search({ query: 'Hindu software engineers' } as any, { userId: 'u1' });

    expect(intentPassedToQuery(runQuery).gender).toBe('bride');
    expect(res.searchIntent.gender).toBe('bride');
  });

  it('shows grooms to a bride', async () => {
    const { service, runQuery } = makeService({ parsedIntent: {}, ownGender: 'Bride' });
    await service.search({ query: 'doctors in Texas' } as any, { userId: 'u1' });
    expect(intentPassedToQuery(runQuery).gender).toBe('groom');
  });

  it('keeps a gender the member typed explicitly', async () => {
    const { service, runQuery, profileRepo } = makeService({ parsedIntent: { gender: 'groom' }, ownGender: 'groom' });
    await service.search({ query: 'grooms in Texas' } as any, { userId: 'u1' });

    expect(intentPassedToQuery(runQuery).gender).toBe('groom');
    expect(profileRepo.findOne).not.toHaveBeenCalled();
  });

  it('adds no gender for guests', async () => {
    const { service, runQuery, profileRepo } = makeService({ parsedIntent: { religion: 'Hindu' } });
    await service.search({ query: 'Hindu' } as any, {});

    expect(intentPassedToQuery(runQuery).gender).toBeUndefined();
    expect(profileRepo.findOne).not.toHaveBeenCalled();
  });

  it('adds no gender when the member has no profile gender yet', async () => {
    const { service, runQuery } = makeService({ parsedIntent: {}, ownGender: null });
    await service.search({ query: 'Hindu' } as any, { userId: 'u1' });
    expect(intentPassedToQuery(runQuery).gender).toBeUndefined();
  });

  it('still searches when the gender lookup fails', async () => {
    const { service, runQuery, logger } = makeService({ parsedIntent: {}, ownGender: 'groom', lookupFails: true });
    await service.search({ query: 'Hindu' } as any, { userId: 'u1' });

    expect(intentPassedToQuery(runQuery).gender).toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
  });
});
