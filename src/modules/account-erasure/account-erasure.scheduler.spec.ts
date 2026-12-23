import { accountErasureConfig } from './account-erasure.config';
import { AccountErasureScheduler } from './account-erasure.scheduler';

describe('accountErasureConfig', () => {
  it('is off, with 30 days, unless switched on exactly', () => {
    expect(accountErasureConfig({})).toEqual({ enabled: false, retentionDays: 30, batchSize: 20 });
    for (const v of ['1', 'TRUE', 'yes', ' true']) expect(accountErasureConfig({ ACCOUNT_ERASURE_ENABLED: v }).enabled).toBe(false);
    expect(accountErasureConfig({ ACCOUNT_ERASURE_ENABLED: 'true', ACCOUNT_RETENTION_DAYS: '45' })).toMatchObject({ enabled: true, retentionDays: 45 });
  });

  it('never shortens the period because of a bad value', () => {
    for (const v of ['0', '-1', '', '1.5', 'abc', '99999']) expect(accountErasureConfig({ ACCOUNT_RETENTION_DAYS: v }).retentionDays).toBe(30);
  });
});

describe('AccountErasureScheduler', () => {
  const env = { ...process.env };
  const setup = () => {
    const erasure: any = { run: jest.fn().mockResolvedValue({ erased: 0, failed: 0, due: 0 }) };
    const logger: any = { log: jest.fn(), error: jest.fn() };
    return { erasure, logger, scheduler: new AccountErasureScheduler(erasure, logger) };
  };
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { process.env = { ...env }; jest.useRealTimers(); });

  it('does nothing while erasure is switched off', () => {
    delete process.env.ACCOUNT_ERASURE_ENABLED;
    const { erasure, scheduler } = setup();
    scheduler.onApplicationBootstrap();
    jest.advanceTimersByTime(3 * 86_400_000);
    expect(erasure.run).not.toHaveBeenCalled();
  });

  it('runs soon after the start, then daily, and stops at shutdown', () => {
    process.env.ACCOUNT_ERASURE_ENABLED = 'true';
    const { erasure, scheduler } = setup();
    scheduler.onApplicationBootstrap();
    jest.advanceTimersByTime(5 * 60_000);
    expect(erasure.run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(2 * 86_400_000);
    expect(erasure.run).toHaveBeenCalledTimes(3);
    scheduler.onApplicationShutdown();
    jest.advanceTimersByTime(5 * 86_400_000);
    expect(erasure.run).toHaveBeenCalledTimes(3);
  });

  it('a failing run never rejects, even when logging fails', async () => {
    const { erasure, logger, scheduler } = setup();
    erasure.run.mockRejectedValue(new Error('db down'));
    logger.error.mockImplementation(() => { throw new Error('log down'); });
    await expect(scheduler.tick()).resolves.toBeUndefined();
  });
});
