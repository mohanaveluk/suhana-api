import { accountMayUseApi } from './account-state.util';

describe('accountMayUseApi', () => {
  it('allows an active, verified account', () => {
    expect(accountMayUseApi({ is_active: 1, is_deleted: false, is_email_verified: true })).toBe(true);
  });

  it('allows a new registration that has not verified its email yet', () => {
    expect(accountMayUseApi({ is_active: 0, is_deleted: false, is_email_verified: false })).toBe(true);
  });

  it('refuses a deleted account', () => {
    expect(accountMayUseApi({ is_active: 0, is_deleted: true, is_email_verified: true })).toBe(false);
    expect(accountMayUseApi({ is_active: 1, is_deleted: true, is_email_verified: true })).toBe(false);
  });

  it('refuses a verified account that was deactivated or disabled', () => {
    expect(accountMayUseApi({ is_active: 0, is_deleted: false, is_email_verified: true })).toBe(false);
  });
});
