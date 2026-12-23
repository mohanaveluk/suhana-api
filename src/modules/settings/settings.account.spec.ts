import { SettingsService } from './settings.service';

function setup(user: any) {
  const userRepo: any = { findOne: jest.fn().mockResolvedValue(user), save: jest.fn(async (x) => x) };
  const audit: any = { emit: jest.fn() };
  return { service: new SettingsService({} as any, userRepo, audit), userRepo, audit };
}

describe('SettingsService – closing an account', () => {
  it('delete hides the account and starts the retention period', async () => {
    const { service, userRepo, audit } = setup({ id: 'u1', is_active: 1, is_deleted: false });
    await expect(service.deleteAccount('u1')).resolves.toEqual({ message: 'Account deleted successfully.' });
    expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ is_active: 0, is_deleted: true, deleted_at: expect.any(Date) }));
    expect(audit.emit).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'ACCOUNT_DELETED', entityId: 'u1' }));
  });

  it('deactivate is not a suspension or a deletion', async () => {
    const { service, userRepo } = setup({ id: 'u1', is_active: 1, is_deleted: false, suspended_at: null, deleted_at: null });
    await service.deactivateAccount('u1');
    expect(userRepo.save).toHaveBeenCalledWith({ id: 'u1', is_active: 0, is_deleted: false, suspended_at: null, deleted_at: null });
  });
});
