import { In, Not } from 'typeorm';
import { MatchesService } from './matches.service';

/** AI-Powered Matches leaves out members with an active block either way. */
function setup(blockedIds: string[]) {
  const blockQuery: any = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(
      blockedIds.map((id) => ({ blockedByUserId: 'me', blockedUserId: id })),
    ),
  };
  const manager = { getRepository: () => ({ createQueryBuilder: () => blockQuery }) };
  const matchRepo: any = { find: jest.fn().mockResolvedValue([]), manager };
  const candidateQuery: any = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
  };
  const profileRepo: any = {
    createQueryBuilder: jest.fn().mockReturnValue(candidateQuery),
    manager,
  };
  const none: any = {};
  const service = new MatchesService(
    matchRepo, none, profileRepo, none, none, none, none, none, none, none,
  );
  return { service, matchRepo, candidateQuery };
}

describe('MatchesService block filtering', () => {
  it('getMatches leaves out stored matches with blocked members', async () => {
    const { service, matchRepo } = setup(['them']);
    await service.getMatches('me');
    expect(matchRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'me', matchedUserId: Not(In(['them'])) },
      }),
    );
  });

  it('getMatches with no blocks keeps the plain filter', async () => {
    const { service, matchRepo } = setup([]);
    await service.getMatches('me');
    expect(matchRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'me' } }),
    );
  });

  it('new candidates are never members with a block either way', () => {
    const { service, candidateQuery } = setup([]);
    (service as any).baseCandidateQuery('me', 'groom');
    const blockClause = candidateQuery.andWhere.mock.calls.find(
      ([sql]: [string]) => sql.includes('user_blocks'),
    );
    expect(blockClause).toBeDefined();
    expect(blockClause[0]).toContain('mb.blockedByUserId = :blockViewerId');
    expect(blockClause[0]).toContain('mb.blockedUserId = :blockViewerId');
    expect(blockClause[1]).toEqual({ blockViewerId: 'me' });
  });
});
