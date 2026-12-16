import { NotFoundException } from '@nestjs/common';
import { ProfilesService } from './profiles.service';

/** Members either side has blocked don't see each other in search or on profile pages. */
describe('ProfilesService — blocks', () => {
  let qb: any;
  let blockCount: number;
  let service: ProfilesService;

  beforeEach(() => {
    blockCount = 0;
    qb = {};
    for (const m of ['leftJoinAndSelect', 'where', 'andWhere', 'addOrderBy', 'skip', 'take']) {
      qb[m] = jest.fn().mockReturnValue(qb);
    }
    qb.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
    const blockQb: any = {};
    for (const m of ['where', 'andWhere']) blockQb[m] = jest.fn(() => blockQb);
    blockQb.getCount = jest.fn(async () => blockCount);
    const profileRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      findOne: jest.fn().mockResolvedValue({ id: 'p1', firstName: 'Asha', photos: [], user: { id: 'them' } }),
      manager: { getRepository: () => ({ createQueryBuilder: () => blockQb }) },
    };
    const personality = { getPersonalityTypes: jest.fn().mockResolvedValue(new Map()) };
    const logger = { error: jest.fn(), debug: jest.fn(), log: jest.fn() };
    service = new ProfilesService(
      profileRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      logger as any, {} as any, {} as any, {} as any, personality as any, {} as any,
    );
  });

  const blockFilter = () =>
    qb.andWhere.mock.calls.find((c: any[]) => String(c[0]).includes('user_blocks'));

  it('search filters out blocked members for a signed-in member', async () => {
    await service.findAll({} as any, { id: 'me' });
    const call = blockFilter();
    expect(call).toBeDefined();
    expect(call[0]).toContain('u.id');
    expect(call[1]).toEqual({ blockViewerId: 'me' });
  });

  it('guests and admins get no block filter', async () => {
    await service.findAll({} as any);
    expect(blockFilter()).toBeUndefined();
    await service.findAll({} as any, { id: 'admin', isAdmin: true });
    expect(blockFilter()).toBeUndefined();
  });

  it('a blocked profile is a 404, by id and by code', async () => {
    blockCount = 1;
    await expect(service.findById('p1', 'me')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.findByCode('AUR1', 'me')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('without a block, or for a guest, the profile is returned', async () => {
    await expect(service.findById('p1', 'me')).resolves.toMatchObject({ firstName: 'Asha' });
    blockCount = 1;
    await expect(service.findById('p1')).resolves.toMatchObject({ firstName: 'Asha' });
  });
});
