/**
 * Shapes a `users` row before it is sent to someone other than its owner.
 *
 * Several endpoints (profile listing/search, profile by id/code, AI search,
 * matches) used to return the TypeORM `User` entity as-is, which exposed the
 * email address, verification code + expiry, `temp_guid` (the secret that
 * authorises `PATCH /profiles/new`), role and login metadata. Only the
 * password and mobile were masked.
 *
 * Returns a shallow copy and never mutates the entity, so a caller that still
 * needs the real values (e.g. to send an email) is unaffected.
 */

/** Never sent to anyone, including admins and the owner. */
const SECRET_KEYS = [
  'password',
  'verification_code',
  'verification_code_expiry',
  'password_history',
  'refresh_tokens',
  'login_history',
] as const;

/** Not sent to other members or guests; admins still get them. */
const PRIVATE_KEYS = [
  'email',
  'temp_guid',
  'role',
  'role_id',
  'address_line1',
  'address_line2',
  'postal_code',
  'last_login',
  'timezone',
  'subscriptions',
  'is_deleted',
] as const;

/** Mobile was always masked with this placeholder; kept so clients see the same shape. */
export const MASKED_MOBILE = '**********';

export type UserAudience = 'public' | 'admin';

export function toSafeUser<T extends object | null | undefined>(user: T, audience: UserAudience = 'public'): T {
  if (!user || typeof user !== 'object') return user;
  const copy: Record<string, unknown> = { ...(user as Record<string, unknown>) };
  for (const key of SECRET_KEYS) delete copy[key];
  if (audience === 'public') {
    for (const key of PRIVATE_KEYS) delete copy[key];
  }
  if ('mobile' in copy) copy.mobile = MASKED_MOBILE;
  // Matches embed the matched user's profile under `user.profile`; a nested user there is handled the same way.
  const profile = copy.profile as Record<string, unknown> | undefined;
  if (profile && typeof profile === 'object' && profile.user) {
    copy.profile = { ...profile, user: toSafeUser(profile.user as object, audience) };
  }
  return copy as T;
}
