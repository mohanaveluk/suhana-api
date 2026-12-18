import { MASKED_MOBILE, toSafeUser } from './safe-user.util';

describe('toSafeUser', () => {
  const user = () => ({
    id: 'u1',
    first_name: 'Asha',
    email: 'asha@example.com',
    mobile: '9999999999',
    password: 'hash',
    verification_code: '123456',
    verification_code_expiry: new Date(),
    temp_guid: 'secret-guid',
    role: { name: 'admin' },
    role_id: 1,
    membership: 'signature',
    isMobileVerified: 1,
  });

  it('drops contact details and secrets for the public audience', () => {
    const safe = toSafeUser(user()) as Record<string, unknown>;
    for (const key of ['email', 'password', 'verification_code', 'verification_code_expiry', 'temp_guid', 'role', 'role_id']) {
      expect(safe).not.toHaveProperty(key);
    }
    expect(safe.mobile).toBe(MASKED_MOBILE);
    expect(safe).toMatchObject({ id: 'u1', first_name: 'Asha', membership: 'signature', isMobileVerified: 1 });
  });

  it('keeps email and temp_guid for admins but never the secrets', () => {
    const safe = toSafeUser(user(), 'admin') as Record<string, unknown>;
    expect(safe.email).toBe('asha@example.com');
    expect(safe.temp_guid).toBe('secret-guid');
    expect(safe).not.toHaveProperty('password');
    expect(safe).not.toHaveProperty('verification_code');
    expect(safe.mobile).toBe(MASKED_MOBILE);
  });

  it('does not mutate the entity', () => {
    const original = user();
    toSafeUser(original);
    expect(original.email).toBe('asha@example.com');
    expect(original.mobile).toBe('9999999999');
  });

  it('sanitises a user nested under profile.user', () => {
    const safe = toSafeUser({ ...user(), profile: { id: 'p1', user: user() } }) as any;
    expect(safe.profile.id).toBe('p1');
    expect(safe.profile.user).not.toHaveProperty('email');
  });

  it('passes null and undefined through', () => {
    expect(toSafeUser(null)).toBeNull();
    expect(toSafeUser(undefined)).toBeUndefined();
  });
});
