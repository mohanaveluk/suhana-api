/**
 * Whether an account that already holds a token may keep using the API.
 *
 * Refused: deleted and suspended accounts, and verified accounts that were
 * switched off by the member.
 *
 * Allowed: new registrations that have not verified their email yet. They
 * are created with is_active = 0 and receive a token at registration, which
 * the registration wizard uses before verification; verification sets
 * is_active = 1. Login itself still requires an active, verified account.
 */
export function accountMayUseApi(user: {
  is_active?: number | null;
  is_deleted?: boolean | null;
  is_email_verified?: boolean | null;
  suspended_at?: Date | null;
}): boolean {
  if (user.is_deleted || user.suspended_at) return false;
  if (Number(user.is_active) === 0 && user.is_email_verified) return false;
  return true;
}

/**
 * Whether the member switched the account off themselves, so that signing in switches it back on
 * ("You can reactivate at any time"). Never true for deleted, suspended or unverified accounts.
 */
export function canReactivateBySignIn(user: {
  is_active?: number | null;
  is_deleted?: boolean | null;
  is_email_verified?: boolean | null;
  suspended_at?: Date | null;
}): boolean {
  return Number(user.is_active) === 0 && !!user.is_email_verified && !user.is_deleted && !user.suspended_at;
}
