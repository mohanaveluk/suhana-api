/**
 * Whether an account that already holds a token may keep using the API.
 *
 * Refused: deleted accounts, and verified accounts that were switched off
 * (deactivated by the member or disabled by an admin).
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
}): boolean {
  if (user.is_deleted) return false;
  if (Number(user.is_active) === 0 && user.is_email_verified) return false;
  return true;
}
