import { BadRequestException, ConflictException, ExecutionContext, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { AdminAccountErasureController } from '../account-erasure/admin-account-erasure.controller';
import { RefreshToken } from '../user/entity/refresh-token.entity';
import { User } from '../user/entity/user.entity';
import { UserReport } from '../user/entity/user-report.entity';
import { AdminMemberReportsController } from './admin-member-reports.controller';
import { DecideReportDto } from './member-reports.dto';
import { MemberReportsService } from './member-reports.service';

const REPORT = { id: 'r1', reportedByUserId: 'reporter', reportedUserId: 'them', reason: 'Rude <b>messages</b>', status: 'OPEN', createdAt: new Date() };
const MEMBER = { id: 'them', email: 'them@example.test', first_name: 'Ravi', last_name: 'K', is_active: 1, is_deleted: false, is_email_verified: true, suspended_at: null, deleted_at: null, role: { name: 'user' } };

function setup({ report = {}, member = {} as any, closed = 1 } = {}) {
  const row = { ...REPORT, ...report };
  const user = member === null ? null : { ...MEMBER, ...member };
  const qb: any = { getRawMany: jest.fn().mockResolvedValue([{ id: 'them', n: '3' }]) };
  for (const m of ['select', 'addSelect', 'where', 'groupBy']) qb[m] = jest.fn(() => qb);
  const reportRepo: any = {
    findOne: jest.fn().mockResolvedValue(row), find: jest.fn().mockResolvedValue([row]),
    findAndCount: jest.fn().mockResolvedValue([[row], 1]), count: jest.fn().mockResolvedValue(2), createQueryBuilder: () => qb,
  };
  const userRepo: any = { findOne: jest.fn().mockResolvedValue(user), find: jest.fn().mockResolvedValue(user ? [user] : []), update: jest.fn() };
  const manager = { update: jest.fn().mockResolvedValue({ affected: closed }) };
  const dataSource: any = { transaction: (work: any) => work(manager) };
  const email: any = { sendEmail: jest.fn().mockResolvedValue(true) };
  const audit: any = { emit: jest.fn() };
  const service = new MemberReportsService(reportRepo, userRepo, dataSource, email, audit);
  const changed = (entity: any) => manager.update.mock.calls.filter(([e]) => e === entity).map(([, where, set]) => ({ where, set }));
  return { service, reportRepo, userRepo, manager, email, audit, changed };
}

describe('MemberReportsService – decisions', () => {
  it('dismiss closes only this report and leaves the member alone', async () => {
    const { service, changed, email } = setup();
    await service.decide('admin', 'r1', { decision: 'DISMISS', note: '  nothing wrong ' });
    expect(changed(UserReport)).toEqual([{
      where: { id: 'r1', status: 'OPEN' },
      set: { status: 'DISMISSED', actionTaken: null, adminNote: 'nothing wrong', handledBy: 'admin', handledAt: expect.any(Date) },
    }]);
    expect(changed(User)).toEqual([]);
    expect(email.sendEmail).not.toHaveBeenCalled();
  });

  it('warn emails the member, never naming the reporter or the note', async () => {
    const { service, changed, email } = setup();
    await service.decide('admin', 'r1', { decision: 'WARN', note: 'private note' });
    expect(changed(UserReport)[0]).toMatchObject({ where: { reportedUserId: 'them', status: 'OPEN' }, set: { actionTaken: 'WARN' } });
    expect(changed(User)).toEqual([]);
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'them@example.test' }));
    expect(email.sendEmail.mock.calls[0][0].html).not.toMatch(/reporter|private note|messages<\/b>/);
  });

  it('suspend switches the account off and signs it out everywhere', async () => {
    const { service, changed } = setup();
    await service.decide('admin', 'r1', { decision: 'SUSPEND' });
    expect(changed(User)).toEqual([{ where: { id: 'them' }, set: { is_active: 0, suspended_at: expect.any(Date) } }]);
    expect(changed(RefreshToken)).toEqual([{ where: { userId: 'them', isRevoked: false }, set: { isRevoked: true } }]);
  });

  it('remove deletes the account and starts its retention period', async () => {
    const { service, changed } = setup();
    await service.decide('admin', 'r1', { decision: 'REMOVE' });
    expect(changed(User)[0].set).toEqual({ is_active: 0, suspended_at: expect.any(Date), is_deleted: true, deleted_at: expect.any(Date) });
  });

  it('remove does not restart the period of a member who already deleted the account', async () => {
    const deleted_at = new Date('2026-01-01');
    const { service, changed } = setup({ member: { is_deleted: true, deleted_at } });
    await service.decide('admin', 'r1', { decision: 'REMOVE' });
    expect(changed(User)[0].set.deleted_at).toBe(deleted_at);
    await expect(service.decide('admin', 'r1', { decision: 'WARN' })).rejects.toThrow(ConflictException);
  });

  it('refuses a report that is already handled, also when two admins decide at once', async () => {
    await expect(setup({ report: { status: 'ACTIONED' } }).service.decide('admin', 'r1', { decision: 'WARN' })).rejects.toThrow(ConflictException);
    const race = setup({ closed: 0 });
    await expect(race.service.decide('admin', 'r1', { decision: 'WARN' })).rejects.toThrow(ConflictException);
    expect(race.email.sendEmail).not.toHaveBeenCalled();
    expect(race.audit.emit).not.toHaveBeenCalled();
  });

  it.each(['admin', 'manager'])('refuses to act on a %s account', async (name) => {
    const { service, manager } = setup({ member: { role: { name } } });
    await expect(service.decide('admin', 'r1', { decision: 'REMOVE' })).rejects.toThrow(BadRequestException);
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('refuses to act on yourself, and on an erased account except to dismiss', async () => {
    await expect(setup().service.decide('them', 'r1', { decision: 'SUSPEND' })).rejects.toThrow(BadRequestException);
    const erased = setup({ member: null });
    await expect(erased.service.decide('admin', 'r1', { decision: 'SUSPEND' })).rejects.toThrow(NotFoundException);
    await expect(erased.service.decide('admin', 'r1', { decision: 'DISMISS' })).resolves.toMatchObject({ reported: { state: 'ERASED' } });
  });

  it('accepts only known decisions and a short note', async () => {
    const errors = async (body: object) => (await validate(plainToInstance(DecideReportDto, body))).map((e) => e.property);
    expect(await errors({ decision: 'WARN' })).toEqual([]);
    expect(await errors({ decision: 'ERASE' })).toEqual(['decision']);
    expect(await errors({ decision: 'WARN', note: 'x'.repeat(1001) })).toEqual(['note']);
  });
});

describe('MemberReportsService – list, lifting and alerts', () => {
  it('lists reports with both people, the open count and no secret fields', async () => {
    const { service } = setup({ member: { password: 'hash', verification_code: '123456' } });
    const page = await service.list({ status: 'OPEN' } as any);
    expect(page.openCount).toBe(2);
    expect(page.items[0]).toMatchObject({ totalReportsAboutMember: 3, reported: { name: 'Ravi K', state: 'ACTIVE' }, reporter: { state: 'ERASED' } });
    expect(JSON.stringify(page)).not.toMatch(/hash|123456/);
  });

  it('lifts a suspension, but never restores a deleted account', async () => {
    const on = setup({ member: { suspended_at: new Date(), is_active: 0 } });
    await on.service.liftSuspension('admin', 'them');
    expect(on.userRepo.update).toHaveBeenCalledWith({ id: 'them' }, { suspended_at: null, is_active: 1 });
    await expect(setup().service.liftSuspension('admin', 'them')).rejects.toThrow('isn’t suspended');
    await expect(setup({ member: { suspended_at: new Date(), is_deleted: true } }).service.liftSuspension('admin', 'them')).rejects.toThrow(ConflictException);
  });

  describe('alert', () => {
    const env = { ...process.env };
    afterEach(() => { process.env = { ...env }; });

    it('goes to MODERATION_EMAIL, else ADMIN_EMAIL, and names nobody', async () => {
      const { service, email } = setup();
      process.env.ADMIN_EMAIL = 'admin@example.test';
      process.env.FRONTEND_URL = 'https://site.test/';
      delete process.env.MODERATION_EMAIL;
      await service.alertModerator();
      process.env.MODERATION_EMAIL = 'mod@example.test';
      await service.alertModerator();
      expect(email.sendEmail.mock.calls.map(([m]) => m.to)).toEqual(['admin@example.test', 'mod@example.test']);
      expect(email.sendEmail.mock.calls[0][0].html).toContain('https://site.test/admin/reports');
      expect(JSON.stringify(email.sendEmail.mock.calls)).not.toMatch(/Ravi|Rude/);
    });

    it('never throws, and sends nothing without an address', async () => {
      const { service, email, reportRepo } = setup();
      delete process.env.MODERATION_EMAIL;
      delete process.env.ADMIN_EMAIL;
      await service.alertModerator();
      expect(email.sendEmail).not.toHaveBeenCalled();
      process.env.ADMIN_EMAIL = 'admin@example.test';
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      reportRepo.count.mockRejectedValue(new Error('db down'));
      await expect(service.alertModerator()).resolves.toBeUndefined();
    });
  });
});

describe.each([AdminMemberReportsController, AdminAccountErasureController])('%p is for admins only', (controller) => {
  const handlers = Object.getOwnPropertyNames(controller.prototype).filter((n) => n !== 'constructor');
  const allows = (handler: string, role: string) =>
    new RolesGuard(new Reflector()).canActivate({
      getHandler: () => (controller.prototype as any)[handler], getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext);

  it('needs a sign-in and the admin role on every route', () => {
    expect(Reflect.getMetadata('__guards__', controller)).toEqual([JwtAuthGuard, RolesGuard]);
    for (const h of handlers) expect([h, allows(h, 'user'), allows(h, 'manager'), allows(h, 'admin')]).toEqual([h, false, false, true]);
  });
});
