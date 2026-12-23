// nanoid is ESM-only; AuthService imports it for unrelated features.
jest.mock('nanoid', () => ({ nanoid: () => 'id', customAlphabet: () => () => 'id' }));

import * as bcrypt from 'bcrypt';
import { BadRequestException, GoneException, NotFoundException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { OtpDeliveryService } from 'src/shared/otp/otp-delivery.service';
import { OTP_MAX_ATTEMPTS, OTP_RESEND_MAX } from 'src/shared/otp/otp-policy';

/**
 * Login-OTC and forgot-password flows with SMS delivery. Telnyx is never touched: SmsService is
 * a mock behind the real OtpDeliveryService, so the SMS-vs-email decision is exercised for real.
 */
const logger: any = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

const otpRepo = () => ({
  count: jest.fn().mockResolvedValue(0),
  update: jest.fn().mockResolvedValue({ affected: 1 }),
  create: jest.fn(x => x),
  save: jest.fn(async x => ({ id: 'otp-1', ...x })),
  findOne: jest.fn(),
});

function setup(user: any, { canDeliver = true, smsResult = { success: true, provider: 'telnyx' } } = {}) {
  const userRepo = { findOne: jest.fn().mockResolvedValue(user), save: jest.fn(async x => x) };
  const loginOtcRepo = otpRepo();
  const tokenRepo = otpRepo();
  const emailService = { sendEmail: jest.fn().mockResolvedValue(true) };
  const sms: any = { canDeliverNow: jest.fn().mockResolvedValue(canDeliver), send: jest.fn().mockResolvedValue(smsResult), countRecentToNumber: jest.fn().mockResolvedValue(0) };
  const tokenService = { generateTokens: jest.fn().mockResolvedValue({ accessToken: 'jwt' }) };
  const history = { recordLogin: jest.fn() };
  const otpDelivery = new OtpDeliveryService(sms, logger);
  // Provider-role lookup (only used for app = 'providers'); default: a provider account.
  const accountRoles = { effectiveRoles: jest.fn().mockResolvedValue(['PROVIDER']), grant: jest.fn(), rolesOf: jest.fn() };
  const n: any = null;
  const svc = new AuthService(
    userRepo as any, n, n, n, n, tokenRepo as any, loginOtcRepo as any,
    n, n, tokenService as any, n, n, emailService as any, n, history as any, logger, otpDelivery, accountRoles as any, n,
  );
  return { svc, userRepo, loginOtcRepo, tokenRepo, emailService, sms, accountRoles };
}

const verifiedUser = {
  id: 'u1', email: 'member@example.com', first_name: 'Asha', is_active: 1, is_email_verified: 1,
  mobile: '+12105551234', isMobileVerified: 1,
};
const emailOnlyUser = { ...verifiedUser, isMobileVerified: 0 };
const req: any = { ip: '127.0.0.1', headers: { 'user-agent': 'jest' } };

describe('AuthService – login OTC', () => {
  beforeEach(() => jest.clearAllMocks());

  it('verified mobile → code by SMS, not email; generic response', async () => {
    const { svc, sms, emailService, loginOtcRepo } = setup(verifiedUser);
    const r = await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(r.message).toMatch(/If this account is registered/);
    expect(sms.send).toHaveBeenCalledWith(expect.objectContaining({ to: '+12105551234', smsType: 'LOGIN_OTP' }));
    expect(emailService.sendEmail).not.toHaveBeenCalled();
    expect(loginOtcRepo.update).toHaveBeenCalledWith('otp-1', { channel: 'sms' });
    // stored hashed, never plaintext
    const saved = loginOtcRepo.save.mock.calls[0][0];
    expect(saved.codeHash.startsWith('$2')).toBe(true);
  });

  it('unverified mobile → email (existing behaviour)', async () => {
    const { svc, sms, emailService } = setup(emailOnlyUser);
    await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(sms.send).not.toHaveBeenCalled();
    expect(emailService.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Aurora - Your one-time login code' }));
  });

  it('SMS failure → falls back to email', async () => {
    const { svc, emailService } = setup(verifiedUser, { smsResult: { success: false, errorCode: 'RATE_LIMITED' } as any });
    await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('SMS disabled → email', async () => {
    const { svc, sms, emailService } = setup(verifiedUser, { canDeliver: false });
    await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(sms.send).not.toHaveBeenCalled();
    expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('unknown email → same generic response, nothing sent (no enumeration)', async () => {
    const { svc, sms, emailService } = setup(null);
    const r = await svc.sendLoginOtc('nobody@example.com', 'aurora.test');
    const known = await setup(verifiedUser).svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(r).toEqual(known);
    expect(sms.send).not.toHaveBeenCalled();
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('resend limit → same generic response, nothing sent', async () => {
    const { svc, sms, emailService, loginOtcRepo } = setup(verifiedUser);
    loginOtcRepo.count.mockResolvedValue(OTP_RESEND_MAX);
    const r = await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(r.message).toMatch(/If this account is registered/);
    expect(sms.send).not.toHaveBeenCalled();
    expect(emailService.sendEmail).not.toHaveBeenCalled();
    expect(loginOtcRepo.save).not.toHaveBeenCalled();
  });

  // ── Aurora for Providers: check provider access BEFORE sending a code ──
  it('providers app: no account and member-only account get the SAME "no provider account" answer, no code', async () => {
    for (const [user, roles] of [[null, []], [emailOnlyUser, ['MEMBER']]] as const) {
      const { svc, emailService, loginOtcRepo, accountRoles } = setup(user as any);
      accountRoles.effectiveRoles.mockResolvedValue(roles);
      const err = await svc.sendLoginOtc('member@example.com', 'providers.test', 'providers').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.getResponse()).toMatchObject({ code: 'NO_PROVIDER_ACCOUNT' });
      expect(emailService.sendEmail).not.toHaveBeenCalled();
      expect(loginOtcRepo.save).not.toHaveBeenCalled();
    }
  });

  it('providers app: unverified provider is told to verify first, no code', async () => {
    const { svc, emailService, accountRoles } = setup({ ...emailOnlyUser, is_email_verified: 0 });
    accountRoles.effectiveRoles.mockResolvedValue(['PROVIDER']);
    const err = await svc.sendLoginOtc('member@example.com', 'providers.test', 'providers').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('providers app: suspended accounts still get only the generic answer (status not revealed)', async () => {
    const { svc, emailService, accountRoles } = setup({ ...emailOnlyUser, is_active: 0, suspended_at: new Date() });
    accountRoles.effectiveRoles.mockResolvedValue(['PROVIDER']);
    const r = await svc.sendLoginOtc('member@example.com', 'providers.test', 'providers');
    expect(r.message).toMatch(/If this account is registered/);
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('member app is unaffected: member-only accounts still get a code, no role check', async () => {
    const { svc, emailService, accountRoles } = setup(emailOnlyUser);
    await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(accountRoles.effectiveRoles).not.toHaveBeenCalled();
    expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
  });

  // ── Aurora for Providers reuses this exact mechanism (one identity, one OTP store) ──
  it('providers app: same code/limits/storage, only the email branding differs', async () => {
    const { svc, emailService, loginOtcRepo } = setup(emailOnlyUser);
    const r = await svc.sendLoginOtc('member@example.com', 'providers.test', 'providers');
    expect(r.message).toMatch(/If this account is registered/); // same generic response
    const mail = emailService.sendEmail.mock.calls[0][0];
    expect(mail.subject).toBe('Aurora for Providers - Your one-time login code');
    expect(mail.html).toContain('Aurora for Providers');
    expect(mail.html).not.toContain('Aurora Matrimony');
    // Same login_otc table, hashed code, previous codes invalidated.
    expect(loginOtcRepo.save.mock.calls[0][0].codeHash.startsWith('$2')).toBe(true);
    expect(loginOtcRepo.update).toHaveBeenCalledWith({ email: 'member@example.com', used: false }, { expiresAt: expect.any(Date) });
  });

  it('member app keeps its existing email unchanged (default)', async () => {
    const { svc, emailService } = setup(emailOnlyUser);
    await svc.sendLoginOtc('member@example.com', 'aurora.test');
    const mail = emailService.sendEmail.mock.calls[0][0];
    expect(mail.subject).toBe('Aurora - Your one-time login code');
    expect(mail.html).toContain('Aurora Matrimony');
    expect(mail.html).not.toContain('Aurora for Providers');
  });

  it('suspended accounts get the generic response and no code — for either app', async () => {
    const { svc, emailService, loginOtcRepo } = setup({ ...emailOnlyUser, is_active: 0, suspended_at: new Date() });
    const r = await svc.sendLoginOtc('member@example.com', 'providers.test', 'providers');
    expect(r.message).toMatch(/If this account is registered/);
    expect(emailService.sendEmail).not.toHaveBeenCalled();
    expect(loginOtcRepo.save).not.toHaveBeenCalled();
  });

  it('invalidates the previous code instead of deleting it (so resends can be counted)', async () => {
    const { svc, loginOtcRepo } = setup(verifiedUser);
    await svc.sendLoginOtc('member@example.com', 'aurora.test');
    expect(loginOtcRepo.update).toHaveBeenCalledWith({ email: 'member@example.com', used: false }, { expiresAt: expect.any(Date) });
  });

  describe('validateLoginOtc', () => {
    const record = async (o: any = {}) => ({
      id: 'otp-1', email: 'member@example.com', codeHash: await bcrypt.hash('482731', 4),
      expiresAt: new Date(Date.now() + 60_000), used: false, attemptCount: 0, ...o,
    });

    it('accepts the right code once (one-time use)', async () => {
      const { svc, loginOtcRepo, userRepo } = setup(verifiedUser);
      loginOtcRepo.findOne.mockResolvedValue(await record());
      userRepo.findOne.mockResolvedValue({ ...verifiedUser, role: { name: 'member' } });
      await expect(svc.validateLoginOtc({ email: 'member@example.com', code: '482731' } as any, req)).resolves.toEqual({ accessToken: 'jwt' });
      expect(loginOtcRepo.update).toHaveBeenCalledWith({ id: 'otp-1', used: false }, { used: true });

      loginOtcRepo.update.mockResolvedValueOnce({ affected: 0 }); // concurrent replay lost the race
      await expect(svc.validateLoginOtc({ email: 'member@example.com', code: '482731' } as any, req)).rejects.toThrow(BadRequestException);
    });

    it('counts wrong guesses and burns the code at the limit', async () => {
      const { svc, loginOtcRepo } = setup(verifiedUser);
      loginOtcRepo.findOne.mockResolvedValue(await record({ attemptCount: OTP_MAX_ATTEMPTS - 1 }));
      await expect(svc.validateLoginOtc({ email: 'member@example.com', code: '000000' } as any, req)).rejects.toThrow(/Too many incorrect attempts/);
      expect(loginOtcRepo.update).toHaveBeenCalledWith('otp-1', { attemptCount: OTP_MAX_ATTEMPTS, expiresAt: expect.any(Date) });
    });

    it('rejects even the right code once locked', async () => {
      const { svc, loginOtcRepo } = setup(verifiedUser);
      loginOtcRepo.findOne.mockResolvedValue(await record({ attemptCount: OTP_MAX_ATTEMPTS }));
      await expect(svc.validateLoginOtc({ email: 'member@example.com', code: '482731' } as any, req)).rejects.toThrow(/Too many incorrect attempts/);
    });

    it('410s an expired code', async () => {
      const { svc, loginOtcRepo } = setup(verifiedUser);
      loginOtcRepo.findOne.mockResolvedValue(await record({ expiresAt: new Date(Date.now() - 1000) }));
      await expect(svc.validateLoginOtc({ email: 'member@example.com', code: '482731' } as any, req)).rejects.toThrow(GoneException);
    });
  });
});

describe('AuthService – forgot password', () => {
  beforeEach(() => jest.clearAllMocks());

  it('verified mobile → reset code by SMS', async () => {
    const { svc, sms, emailService } = setup(verifiedUser);
    await svc.forgotPassword('member@example.com');
    expect(sms.send).toHaveBeenCalledWith(expect.objectContaining({ smsType: 'PASSWORD_RESET_OTP' }));
    expect(sms.send.mock.calls[0][0].body).toMatch(/password reset code is \d{6}\. It expires in 5 minutes/);
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('unverified mobile → email (existing behaviour)', async () => {
    const { svc, sms, emailService } = setup(emailOnlyUser);
    await svc.forgotPassword('member@example.com');
    expect(sms.send).not.toHaveBeenCalled();
    expect(emailService.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Aurora - Your password reset code' }));
  });

  it('SMS failure → falls back to email', async () => {
    const { svc, emailService } = setup(verifiedUser, { smsResult: { success: false, errorCode: 'TIMEOUT' } as any });
    await svc.forgotPassword('member@example.com');
    expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('unknown email → silent, nothing sent', async () => {
    const { svc, sms, emailService } = setup(null);
    await expect(svc.forgotPassword('nobody@example.com')).resolves.toBeUndefined();
    expect(sms.send).not.toHaveBeenCalled();
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('wrong reset codes are counted and lock out', async () => {
    const { svc, tokenRepo } = setup(verifiedUser);
    tokenRepo.findOne.mockResolvedValue({
      id: 'otp-1', email: 'member@example.com', otpHash: await bcrypt.hash('482731', 4),
      expiresAt: new Date(Date.now() + 60_000), used: false, attemptCount: OTP_MAX_ATTEMPTS - 1,
    });
    await expect(svc.verifyResetCode('member@example.com', '111111')).rejects.toThrow(/Too many incorrect attempts/);
  });
});

describe('AuthService – retired legacy mobile login', () => {
  it.each(['loginWithMobile', 'validateOTC', 'sendMobileOTC'])('%s answers 410 Gone', async (m) => {
    const { svc } = setup(verifiedUser);
    await expect((svc as any)[m]({ mobile: '+12105551234', code: '123456' })).rejects.toThrow(GoneException);
  });
});

describe('AuthService – accounts that are switched off', () => {
  const password = bcrypt.hashSync('right-password', 4);
  const off = { ...emailOnlyUser, is_active: 0, is_email_verified: true, is_deleted: false, suspended_at: null as Date | null, password };
  const signIn = (svc: AuthService, pw = 'right-password') => svc.login({ email: off.email, password: pw } as any, req);

  it('signing in reactivates an account its member deactivated, before the token is issued', async () => {
    const { svc, userRepo } = setup({ ...off });
    await expect(signIn(svc)).resolves.toEqual({ accessToken: 'jwt' });
    expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ is_active: 1 }));
  });

  it('a wrong password reactivates nothing', async () => {
    const { svc, userRepo } = setup({ ...off });
    await expect(signIn(svc, 'wrong')).rejects.toThrow('Password is incorrect');
    expect(userRepo.save).not.toHaveBeenCalled();
  });

  it.each([['suspended', { suspended_at: new Date() }], ['suspended but still marked active', { suspended_at: new Date(), is_active: 1 }], ['unverified', { is_email_verified: false }]])(
    '%s accounts are refused, even with the right password',
    async (_, change) => {
      const { svc, userRepo } = setup({ ...off, ...change });
      await expect(signIn(svc)).rejects.toThrow('User is disabled');
      expect(userRepo.save).not.toHaveBeenCalled();
    },
  );

  it('a sign-in code works the same way: deactivated yes, suspended no', async () => {
    const code = { id: 'otp-1', email: off.email, codeHash: bcrypt.hashSync('482731', 4), expiresAt: new Date(Date.now() + 60_000), used: false, attemptCount: 0 };
    const ok = setup({ ...off });
    ok.loginOtcRepo.findOne.mockResolvedValue(code);
    await ok.svc.sendLoginOtc(off.email, 'aurora.test');
    expect(ok.emailService.sendEmail).toHaveBeenCalledTimes(1);
    await expect(ok.svc.validateLoginOtc({ email: off.email, code: '482731' } as any, req)).resolves.toEqual({ accessToken: 'jwt' });
    expect(ok.userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ is_active: 1 }));

    const no = setup({ ...off, suspended_at: new Date() });
    no.loginOtcRepo.findOne.mockResolvedValue(code);
    await expect(no.svc.validateLoginOtc({ email: off.email, code: '482731' } as any, req)).rejects.toThrow('User is disabled');
  });

  it('an old verification link does not bring back a deleted or suspended account', async () => {
    for (const change of [{ is_deleted: true }, { suspended_at: new Date() }]) {
      const { svc, userRepo } = setup({ ...off, is_email_verified: false, ...change });
      await expect(svc.verifyEmail({ userGuid: 'u1' } as any)).rejects.toThrow('Invalid verification link');
      expect(userRepo.save).not.toHaveBeenCalled();
    }
  });

  it('an admin switching an account off is a suspension, so signing in cannot undo it', async () => {
    const { svc } = setup({ ...off, is_active: 1 });
    await expect(svc.toggleStatus('u1', false)).resolves.toMatchObject({ is_active: 0, suspended_at: expect.any(Date) });
    await expect(svc.toggleStatus('u1', true)).resolves.toMatchObject({ is_active: 1, suspended_at: null });
  });
});
