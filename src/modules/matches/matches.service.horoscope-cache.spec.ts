import { MatchesService } from './matches.service';
import { AuditEventType } from '../audit/enums/audit-event-type.enum';

/** A profile snapshot as ProfilesService.snapshotProfile builds it (report inputs only). */
const snapshot = (over: Record<string, unknown> = {}) => ({
  firstName: 'Meera',
  gender: 'bride',
  city: 'Chennai',
  dateOfBirth: '1996-08-14',
  horoscopeDateOfBirth: '1996-08-14T00:00:00.000Z',
  timeOfBirth: '14:30',
  placeOfBirth: 'Chennai',
  rashi: 'Simha',
  nakshatra: 'Magha',
  manglikStatus: 'No',
  horoscopeDocUrl: 'https://files.test/doc-1.pdf',
  ...over,
});

function setup() {
  const execute = jest.fn().mockResolvedValue({ affected: 2 });
  const qb: any = {};
  for (const m of ['update', 'set', 'where', 'andWhere']) qb[m] = jest.fn(() => qb);
  qb.execute = execute;
  const horoscopeReportRepo: any = { createQueryBuilder: jest.fn(() => qb) };
  const logger: any = { error: jest.fn() };
  const none: any = {};
  const service = new MatchesService(
    none, none, none, none, none, horoscopeReportRepo, none, none, logger, none,
  );
  const update = (oldValue: any, newValue: any) =>
    service.handleProfileAuditEvent({
      eventType: AuditEventType.PROFILE_UPDATED,
      userId: 'me',
      oldValue,
      newValue,
    } as any);
  return { update, execute, qb };
}

describe('MatchesService — cached horoscope reports follow profile changes', () => {
  it.each([
    ['rashi', { rashi: 'Kanya' }],
    ['nakshatra', { nakshatra: 'Hasta' }],
    ['manglik status', { manglikStatus: 'Yes' }],
    ['date of birth', { dateOfBirth: '1996-08-15' }],
    ['horoscope date of birth', { horoscopeDateOfBirth: '1996-08-15T00:00:00.000Z' }],
    ['time of birth', { timeOfBirth: '14:45' }],
    ['place of birth', { placeOfBirth: 'Madurai' }],
    ['first name', { firstName: 'Meenakshi' }],
    ['horoscope document', { horoscopeDocUrl: 'https://files.test/doc-2.pdf' }],
  ])('changing the %s invalidates the member’s reports', async (_label, change) => {
    const { update, execute, qb } = setup();
    await update(snapshot(), snapshot(change));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(qb.andWhere).toHaveBeenCalledWith('(userOneId = :userId OR userTwoId = :userId)', { userId: 'me' });
  });

  it('an edit that does not touch the report inputs keeps the cached report', async () => {
    const { update, execute } = setup();
    await update(snapshot(), snapshot({ city: 'Coimbatore' }));
    expect(execute).not.toHaveBeenCalled();
  });

  it('the same details in another form (Date vs string, case, spaces) are not a change', async () => {
    const { update, execute } = setup();
    await update(
      snapshot(),
      snapshot({
        dateOfBirth: new Date(1996, 7, 14),
        horoscopeDateOfBirth: new Date('1996-08-14T00:00:00.000Z'),
        rashi: ' simha ',
        manglikStatus: 'no',
      }),
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('a failure to invalidate never surfaces to the profile update', async () => {
    const { update, execute } = setup();
    execute.mockRejectedValue(new Error('db down'));
    await expect(update(snapshot(), snapshot({ rashi: 'Kanya' }))).resolves.toBeUndefined();
  });
});
