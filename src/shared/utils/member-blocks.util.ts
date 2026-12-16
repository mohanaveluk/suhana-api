import { EntityManager } from 'typeorm';
import { UserBlock } from 'src/modules/user/entity/user-block.entity';

/**
 * Member blocks apply in both directions: once either member blocks the other,
 * neither sees the other in search or on profile pages, and neither can message
 * the other. Only rows with isActive = 1 count (0 = unblocked).
 *
 * Kept as plain helpers (EntityManager / SQL) so any module can use them without
 * registering the UserBlock repository.
 */

/**
 * SQL condition for a query builder: no active block in either direction between
 * the viewer (bound as `:blockViewerId`) and the account in `accountColumn`.
 * Bind the viewer with `{ blockViewerId: viewerId }`.
 */
export function notBlockedWithViewerSql(accountColumn: string): string {
  return (
    'NOT EXISTS (SELECT 1 FROM user_blocks mb WHERE mb.isActive = 1 AND (' +
    `(mb.blockedByUserId = :blockViewerId AND mb.blockedUserId = ${accountColumn}) OR ` +
    `(mb.blockedUserId = :blockViewerId AND mb.blockedByUserId = ${accountColumn})))`
  );
}

/** True when either account has an active block on the other. */
export async function isBlockedBetween(manager: EntityManager, a: string, b: string): Promise<boolean> {
  if (!a || !b || a === b) return false;
  const count = await manager
    .getRepository(UserBlock)
    .createQueryBuilder('b')
    .where('b.isActive = 1')
    .andWhere(
      '((b.blockedByUserId = :a AND b.blockedUserId = :b) OR (b.blockedByUserId = :b AND b.blockedUserId = :a))',
      { a, b },
    )
    .getCount();
  return count > 0;
}

/** Account ids on the other side of any active block involving [userId]. */
export async function blockedAccountIds(manager: EntityManager, userId: string): Promise<string[]> {
  const rows = await manager
    .getRepository(UserBlock)
    .createQueryBuilder('b')
    .select(['b.blockedByUserId', 'b.blockedUserId'])
    .where('b.isActive = 1')
    .andWhere('(b.blockedByUserId = :userId OR b.blockedUserId = :userId)', { userId })
    .getMany();
  return [...new Set(rows.map((r) => (r.blockedByUserId === userId ? r.blockedUserId : r.blockedByUserId)))];
}
