import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Membership tiers renamed (December 2026): Free + Silver → Essential (the free entry tier),
 * Gold → Signature, Platinum → Prestige. Three tiers instead of four.
 *
 *  1. user.membership, user_subscriptions.tier and premium_plans.tier: rows renamed (the enum
 *     columns briefly allow both name sets), then narrowed to the new names. user.membership
 *     now defaults to 'essential' (was 'platinum').
 *  2. premium_plans: the Free and Silver plans merge into one Essential plan (price 0, Forever);
 *     subscriptions on the merged-away plan move to it. Names/features use the new tier names.
 *     Prices of the paid plans are unchanged.
 *  3. user_subscriptions.source ('purchase' | 'launch'): which rows came from the launch offer,
 *     so they can be given an end date or kept when paid plans start. Existing no-end-date
 *     Signature rows (launch Gold, Dec 2026) are marked 'launch'.
 *  4. Launch backfill: every member (MEMBER role or account_type) without an active subscription
 *     gets an active Signature subscription with no end date (source 'launch').
 *  5. user.membership is set to each member's active subscription tier, so the two agree.
 *
 * Idempotent. down() restores the old enum names (Essential → free, Signature → gold, Prestige →
 * platinum) and drops `source`; it keeps the merged plan and the backfilled rows (as gold).
 * Must stay in step with shared/membership/membership-tiers.ts and the three entities.
 */
export class RenameMembershipTiers1784335200000 implements MigrationInterface {
  name = 'RenameMembershipTiers1784335200000';

  private readonly all = "'free','silver','gold','platinum','essential','signature','prestige'";
  private readonly current = "'essential','signature','prestige'";
  private readonly legacy = "'free','silver','gold','platinum'";

  public async up(q: QueryRunner): Promise<void> {
    // 1a. Allow both name sets while rows are renamed.
    await this.setEnums(q, this.all, 'essential');

    for (const [table, column] of [
      ['user', 'membership'],
      ['user_subscriptions', 'tier'],
      ['premium_plans', 'tier'],
    ]) {
      await q.query(`
        UPDATE \`${table}\` SET \`${column}\` = CASE \`${column}\`
          WHEN 'free' THEN 'essential' WHEN 'silver' THEN 'essential'
          WHEN 'gold' THEN 'signature' WHEN 'platinum' THEN 'prestige' ELSE \`${column}\` END
        WHERE \`${column}\` IN (${this.legacy})`);
    }

    // 2. One Essential plan: keep the cheapest (the former Free plan), move subscriptions onto it.
    const essentials: { id: string }[] = await q.query(
      "SELECT id FROM `premium_plans` WHERE tier = 'essential' ORDER BY price ASC, name = 'Free' DESC",
    );
    if (essentials.length) {
      const keep = essentials[0].id;
      const drop = essentials.slice(1).map((p) => p.id);
      if (drop.length) {
        await q.query(`UPDATE \`user_subscriptions\` SET planId = ? WHERE planId IN (${drop.map(() => '?').join(',')})`, [keep, ...drop]);
        await q.query(`DELETE FROM \`premium_plans\` WHERE id IN (${drop.map(() => '?').join(',')})`, drop);
      }
      await q.query(
        "UPDATE `premium_plans` SET name = 'Essential', price = 0, duration = 'Forever', isPopular = 0, features = ? WHERE id = ?",
        [JSON.stringify(['Create profile', 'Browse limited profiles', 'View 2 matches/day', 'Basic search filters', 'Email support']), keep],
      );
    }
    await q.query("UPDATE `premium_plans` SET name = 'Signature', features = ? WHERE tier = 'signature'", [
      JSON.stringify(['All Essential features', 'Unlimited matches', 'Priority in search results', 'Video call unlock', 'Horoscope matching', 'Dedicated relationship advisor']),
    ]);
    await q.query("UPDATE `premium_plans` SET name = 'Prestige', features = ? WHERE tier = 'prestige'", [
      JSON.stringify(['All Signature features', 'Profile boost every week', 'Featured profile badge', 'Background verification', 'Personal matchmaker', 'VIP events access', 'Money-back guarantee']),
    ]);

    // 1b. Only the new names from here on.
    await this.setEnums(q, this.current, 'essential');

    // 3. Where each subscription came from.
    const hasSource: unknown[] = await q.query(
      "SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_subscriptions' AND COLUMN_NAME = 'source'",
    );
    if (!hasSource.length) {
      await q.query("ALTER TABLE `user_subscriptions` ADD `source` varchar(16) NOT NULL DEFAULT 'purchase'");
    }
    await q.query(
      "UPDATE `user_subscriptions` SET source = 'launch' WHERE tier = 'signature' AND endDate IS NULL AND source = 'purchase'",
    );

    // 4. Launch backfill (only when a Signature plan exists; a fresh database gets plans and
    //    subscriptions from the API instead).
    const signature: { id: string }[] = await q.query("SELECT id FROM `premium_plans` WHERE tier = 'signature' LIMIT 1");
    if (signature.length) {
      await q.query(
        `INSERT INTO \`user_subscriptions\` (id, userId, planId, tier, status, startDate, endDate, source)
         SELECT UUID(), u.id, ?, 'signature', 'active', CURDATE(), NULL, 'launch'
         FROM \`user\` u
         WHERE u.is_deleted = 0
           AND (u.account_type = 'MEMBER'
                OR EXISTS (SELECT 1 FROM \`user_account_roles\` r WHERE r.user_id = u.id AND r.role = 'MEMBER'))
           AND NOT EXISTS (SELECT 1 FROM \`user_subscriptions\` s WHERE s.userId = u.id AND s.status = 'active')`,
        [signature[0].id],
      );
    }

    // 5. user.membership follows the active subscription.
    await q.query(
      `UPDATE \`user\` u JOIN \`user_subscriptions\` s ON s.userId = u.id AND s.status = 'active'
       SET u.membership = s.tier`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await this.setEnums(q, this.all, 'platinum');
    for (const [table, column] of [
      ['user', 'membership'],
      ['user_subscriptions', 'tier'],
      ['premium_plans', 'tier'],
    ]) {
      await q.query(`
        UPDATE \`${table}\` SET \`${column}\` = CASE \`${column}\`
          WHEN 'essential' THEN 'free' WHEN 'signature' THEN 'gold' WHEN 'prestige' THEN 'platinum' ELSE \`${column}\` END
        WHERE \`${column}\` IN (${this.current})`);
    }
    await q.query("UPDATE `premium_plans` SET name = CASE tier WHEN 'free' THEN 'Free' WHEN 'gold' THEN 'Gold' WHEN 'platinum' THEN 'Platinum' ELSE name END");
    await this.setEnums(q, this.legacy, 'platinum');
    const hasSource: unknown[] = await q.query(
      "SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_subscriptions' AND COLUMN_NAME = 'source'",
    );
    if (hasSource.length) await q.query('ALTER TABLE `user_subscriptions` DROP COLUMN `source`');
  }

  private async setEnums(q: QueryRunner, values: string, userDefault: string): Promise<void> {
    await q.query(`ALTER TABLE \`user\` MODIFY \`membership\` enum(${values}) NOT NULL DEFAULT '${userDefault}'`);
    await q.query(`ALTER TABLE \`user_subscriptions\` MODIFY \`tier\` enum(${values}) NOT NULL`);
    await q.query(`ALTER TABLE \`premium_plans\` MODIFY \`tier\` enum(${values}) NOT NULL`);
  }
}
