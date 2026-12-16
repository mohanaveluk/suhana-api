import { NotFoundException } from '@nestjs/common';
import { ShortlistService } from './shortlist.service';
import { MASKED_MOBILE } from 'src/shared/utils/safe-user.util';

/** A `users` row as TypeORM loads it, including the columns that must never leave the API. */
const accountRow = (id: string) => ({
  id,
  first_name: id,
  is_active: 1,
  email: `${id}@example.test`,
  mobile: '9876543210',
  password: '$2b$10$hash',
  verification_code: '123456',
  verification_code_expiry: new Date(),
  temp_guid: 'secret-guid',
  address_line1: '1 Private Street',
  postal_code: '600001',
  role_id: 2,
  profile: { id: `${id}-profile`, firstName: id, city: 'Chennai', photos: [] },
});

const matchRow = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  userId: 'me',
  matchedUserId: 'them',
  status: 'shortlisted',
  currentStep: 1,
  matchPercentage: 80,
  user: accountRow('me'),
  matchedUser: accountRow('them'),
  ...over,
});

const LEAKED_KEYS = [
  'password', 'email', 'verification_code', 'verification_code_expiry', 'temp_guid',
  'address_line1', 'postal_code', 'role_id',
];

function expectSafe(user: Record<string, unknown>) {
  for (const key of LEAKED_KEYS) expect(user).not.toHaveProperty(key);
  expect(user.mobile).toBe(MASKED_MOBILE);
}

function setup() {
  const matchRepo: any = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => x),
  };
  return { service: new ShortlistService(matchRepo), matchRepo };
}

describe('ShortlistService — responses never carry account secrets or contact details', () => {
  it.each([
    ['getShortlisted', 'shortlisted'],
    ['getInterested', 'interested'],
    ['getConnected', 'connected'],
  ] as const)('%s strips both users and keeps the card fields', async (method, status) => {
    const { service, matchRepo } = setup();
    matchRepo.find.mockResolvedValue([matchRow({ status })]);

    const [row] = (await service[method]('me')) as any[];

    expect(matchRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'me', status } }));
    expectSafe(row.matchedUser);
    expectSafe(row.user);
    expect(row).toMatchObject({ id: 'm1', status, matchedUserId: 'them', matchPercentage: 80 });
    expect(row.matchedUser).toMatchObject({ id: 'them', first_name: 'them', is_active: 1 });
    expect(row.matchedUser.profile).toMatchObject({ firstName: 'them', city: 'Chennai' });
  });

  it('does not change the loaded entities (callers keep the real values)', async () => {
    const { service, matchRepo } = setup();
    const entity = matchRow();
    matchRepo.find.mockResolvedValue([entity]);
    await service.getShortlisted('me');
    expect(entity.matchedUser.email).toBe('them@example.test');
  });

  it('shortlisting an existing match returns a safe row', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(matchRow({ status: 'suggested', currentStep: 0 }));
    const row: any = await service.shortlistUser('me', 'them');
    expect(row).toMatchObject({ status: 'shortlisted', currentStep: 1 });
    expectSafe(row.matchedUser);
    expectSafe(row.user);
  });

  it('shortlisting a new member still works when no users are loaded', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    const row: any = await service.shortlistUser('me', 'them');
    expect(row).toMatchObject({ userId: 'me', matchedUserId: 'them', status: 'shortlisted', currentStep: 1 });
    expect(row.matchedUser).toBeUndefined();
  });

  it('removing from the shortlist returns a safe row', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(matchRow());
    const row: any = await service.deShortlistUser('me', 'them');
    expect(row).toMatchObject({ status: 'suggested', currentStep: 0 });
    expectSafe(row.matchedUser);
  });

  it('removing an unknown member is a 404', async () => {
    const { service, matchRepo } = setup();
    matchRepo.findOne.mockResolvedValue(null);
    await expect(service.deShortlistUser('me', 'nobody')).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['shortlist', 'expressInterest', 'connect', 'skip', 'reconsider', 'resetToSuggested'] as const)(
    'status change %s returns a safe row',
    async (method) => {
      const { service, matchRepo } = setup();
      matchRepo.findOne.mockResolvedValue(matchRow());
      const row: any = await service[method]('m1', 'me');
      expect(matchRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm1', userId: 'me' } }));
      expectSafe(row.matchedUser);
      expectSafe(row.user);
    },
  );

  it.each(['shortlist', 'expressInterest', 'connect', 'skip', 'reconsider', 'resetToSuggested'] as const)(
    'status change %s on another member’s match is a 404 and changes nothing',
    async (method) => {
      const { service, matchRepo } = setup();
      matchRepo.findOne.mockResolvedValue(null); // no row with this id owned by the caller
      await expect(service[method]('m1', 'intruder')).rejects.toBeInstanceOf(NotFoundException);
      expect(matchRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm1', userId: 'intruder' } }));
      expect(matchRepo.save).not.toHaveBeenCalled();
    },
  );
});
