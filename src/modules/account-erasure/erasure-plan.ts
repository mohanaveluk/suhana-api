/**
 * What erasing one account removes, table by table. Plain data, so the dry run counts exactly
 * the rows the real run deletes, and erasure-plan.spec.ts can check it against the entities
 * (a new table that holds member data fails that test until it is listed here).
 *
 * Placeholders: :userId, :profileId (null when there is no profile), :email.
 */
export interface ErasureParams {
  userId: string;
  profileId: string | null;
  email: string;
}

export interface ErasureStep {
  table: string;
  where: string;
  /** SET clause when the row belongs to someone else and only this member's details go. */
  set?: string;
  /**
   * Large log tables with no usable index: the rows are looked up first and deleted by id before
   * the transaction, so the scan never locks the table against new log entries.
   */
  scanFirst?: boolean;
}

const MY_CONVERSATIONS = 'SELECT id FROM conversations WHERE participantOneId = :userId OR participantTwoId = :userId';
const MY_HOROSCOPE_REPORTS = 'SELECT id FROM horoscope_compatibility_reports WHERE userOneId = :userId OR userTwoId = :userId';
const MY_BIRTH_REPORTS = 'SELECT id FROM birth_date_match_reports WHERE user_one_id = :userId OR user_two_id = :userId';
const MY_ASSESSMENTS = 'SELECT id FROM personality_assessments WHERE profile_id = :profileId';
const MY_REVIEWS = 'SELECT id FROM (SELECT id FROM user_review WHERE user_id = :userId) mine';
const MY_CHATBOT_SESSIONS = 'SELECT id FROM chatbot_session WHERE user_id = :userId';
const MY_LISTINGS = 'SELECT id FROM discovery_providers WHERE user_id = :userId';

/** Order matters: rows that point at others go first (several foreign keys have no cascade). */
export const ERASURE_STEPS: ErasureStep[] = [
  // Conversations go whole: the other member's copy too (retention decision, 2026-12-21).
  { table: 'calls', where: `initiatedBy = :userId OR conversationId IN (${MY_CONVERSATIONS})` },
  { table: 'messages', where: `senderId = :userId OR receiverId = :userId OR conversationId IN (${MY_CONVERSATIONS})` },
  { table: 'conversations', where: 'participantOneId = :userId OR participantTwoId = :userId' },

  { table: 'interests', where: 'fromUserId = :userId OR toUserId = :userId' },
  { table: 'matches', where: 'userId = :userId OR matchedUserId = :userId' },
  {
    table: 'ai_report_translations',
    where: `source_id IN (${MY_HOROSCOPE_REPORTS}) OR source_id IN (${MY_BIRTH_REPORTS})`,
  },
  { table: 'horoscope_compatibility_reports', where: 'userOneId = :userId OR userTwoId = :userId' },
  { table: 'birth_date_match_reports', where: 'user_one_id = :userId OR user_two_id = :userId' },

  // Success stories: the member's own go; in a partner's story only this member's details go,
  // and it is no longer shown (its free text may name them).
  { table: 'match_fixed', where: 'userId = :userId' },
  {
    table: 'match_fixed',
    where: 'matchedUserId = :userId',
    set:
      'matchedUserId = NULL, matchedUserGuid = NULL, partnerName = NULL, partnerAge = NULL, partnerProfession = NULL, ' +
      'partnerLocation = NULL, partnerPhotoUrl = NULL, verifiedByPartnerId = NULL, allowStoryPublish = 0, allowPhotoPublish = 0',
  },
  { table: 'success_story', where: 'created_by = :userId' },
  {
    table: 'success_story',
    where: 'groom_profile_id = :profileId',
    set: "groom_profile_id = NULL, groom_name = 'Aurora member', status = 'REJECTED'",
  },
  {
    table: 'success_story',
    where: 'bride_profile_id = :profileId',
    set: "bride_profile_id = NULL, bride_name = 'Aurora member', status = 'REJECTED'",
  },

  { table: 'review_like', where: `user_id = :userId OR review_id IN (${MY_REVIEWS})` },
  { table: 'review_reply', where: `user_id = :userId OR review_id IN (${MY_REVIEWS})` },
  { table: 'review_report', where: `reported_by_user_id = :userId OR review_id IN (${MY_REVIEWS})` },
  { table: 'user_review', where: 'user_id = :userId' },
  { table: 'feedback', where: 'submitted_by_user_id = :userId OR target_user_id = :userId' },
  { table: 'blog_likes', where: 'session_key = :userId' },

  // Profile media rows (their files are deleted first, by AccountErasureService).
  { table: 'gallery', where: 'profile_id = :profileId OR uploaded_by = :userId' },
  { table: 'profile_photos', where: 'profileId = :profileId' },
  { table: 'uploaded_images', where: 'user_id = :userId OR profile_id = :profileId' },
  { table: 'media_file', where: 'user_id = :userId OR profile_id = :profileId' },
  { table: 'personality_responses', where: `assessment_id IN (${MY_ASSESSMENTS})` },
  { table: 'personality_assessments', where: 'profile_id = :profileId' },
  {
    table: 'profile_visits',
    where: 'visitor_user_id = :userId OR visited_user_id = :userId OR visited_profile_id = :profileId',
  },

  { table: 'saved_search', where: 'user_id = :userId' },
  { table: 'search_history', where: 'user_id = :userId' },
  { table: 'chatbot_feedback', where: 'user_id = :userId' },
  { table: 'chatbot_message', where: `user_id = :userId OR session_id IN (${MY_CHATBOT_SESSIONS})` },
  { table: 'chatbot_session', where: 'user_id = :userId' },

  // Aurora Discover. A listing the account owned stays as an empty, unpublished row.
  { table: 'discovery_favorites', where: 'user_id = :userId' },
  { table: 'discovery_reviews', where: 'user_id = :userId' },
  { table: 'discovery_listing_claims', where: 'user_id = :userId' },
  { table: 'discovery_provider_members', where: 'user_id = :userId' },
  { table: 'discovery_locations', where: `provider_id IN (${MY_LISTINGS})` },
  { table: 'discovery_provider_media', where: `provider_id IN (${MY_LISTINGS})` },
  { table: 'discovery_astrologer_details', where: `provider_id IN (${MY_LISTINGS})` },
  { table: 'discovery_provider_categories', where: `provider_id IN (${MY_LISTINGS})` },
  { table: 'discovery_provider_languages', where: `provider_id IN (${MY_LISTINGS})` },
  { table: 'discovery_service_details', where: `provider_id IN (${MY_LISTINGS})` },
  { table: 'discovery_services', where: `provider_id IN (${MY_LISTINGS})` },
  {
    table: 'discovery_providers',
    where: 'user_id = :userId',
    set:
      "display_name = 'Removed listing', business_name = NULL, headline = NULL, about = NULL, photo_url = NULL, " +
      'email = NULL, phone = NULL, website = NULL, verification_notes = NULL, review_note = NULL, ' +
      'created_by = NULLIF(created_by, :userId), verified_by = NULLIF(verified_by, :userId), ' +
      'is_active = 0, deleted_at = COALESCE(deleted_at, NOW()), user_id = NULL',
  },

  // Emails, texts, codes and sign-ins.
  {
    table: 'email_history',
    where: 'from_user_id = :userId OR to_user_id = :userId OR toEmail = :email',
  },
  { table: 'sms_messages', where: 'user_id = :userId' },
  { table: 'mobile_verification_otp', where: 'user_id = :userId' },
  { table: 'otc_tbl', where: 'uguid = :userId' },
  { table: 'login_otc_tokens', where: 'email = :email' },
  { table: 'password_reset_tokens', where: 'email = :email' },
  { table: 'auth_handoff_codes', where: 'user_id = :userId' },
  { table: 'newsletter_subscribers', where: 'email = :email' },
  { table: 'contact_tbl', where: 'email = :email' },
  { table: 'user_questions', where: 'asker_email = :email' },
  { table: 'user_login_history', where: 'userId = :userId' },
  { table: 'refresh_token_tbl', where: 'userId = :userId' },
  { table: 'password_archive_tbl', where: 'userId = :userId OR user_id = :userId' },

  { table: 'user_settings', where: 'user_id = :userId' },
  { table: 'user_preferences', where: 'user_id = :userId' },
  { table: 'user_account_roles', where: 'user_id = :userId' },
  { table: 'user_subscriptions', where: 'userId = :userId' },
  { table: 'user_blocks', where: 'blockedByUserId = :userId OR blockedUserId = :userId' },

  // Reports about this member go (an open one holds the erasure back). Reports they made about
  // others stay, without saying who made them, so someone can't be shielded by a deletion.
  { table: 'user_reports', where: 'reportedUserId = :userId' },
  { table: 'user_reports', where: 'reportedByUserId = :userId', set: "reportedByUserId = 'erased'" },

  // Logs hold old profile values (birth details, names) and request bodies.
  {
    table: 'audit_log',
    scanFirst: true,
    where: 'user_id = :userId OR profile_id = :profileId OR entity_id = :userId OR entity_id = :profileId',
  },
  {
    table: 'log_tbl',
    scanFirst: true,
    where:
      "LOCATE(:userId, message) > 0 OR LOCATE(:email, message) > 0 OR LOCATE(:userId, COALESCE(context, '')) > 0 " +
      "OR LOCATE(:email, COALESCE(context, '')) > 0",
  },

  // The account itself, last. `user` holds the foreign key to `profiles`.
  { table: 'user', where: 'id = :userId' },
  { table: 'profiles', where: 'id = :profileId' },
];

/** Tables that hold no member's personal data, or none that can be tied to an account. */
export const TABLES_WITHOUT_MEMBER_DATA: Record<string, string> = {
  app_settings: 'site switches (updated_by is an admin)',
  blog_comments: 'typed name only, no account or email',
  blog_posts: 'editorial content',
  blog_qa: 'editorial content',
  faq: 'editorial content',
  chatbot_knowledge: 'editorial content',
  lookup_cities: 'lookup list',
  lookup_education_levels: 'lookup list',
  lookup_occupation_titles: 'lookup list',
  country: 'lookup list',
  districts: 'lookup list',
  states: 'lookup list',
  discovery_categories: 'lookup list',
  geo_postal_codes: 'lookup list',
  personality_questions: 'question bank',
  personality_question_options: 'question bank',
  premium_plans: 'price list',
  roles: 'role names',
  safety_tips: 'editorial content',
};

/**
 * Turns :name placeholders into ? and a value list for mysql2. A null value becomes SQL NULL,
 * and `column = NULL` matches nothing, so a missing profile can never match other rows.
 */
export function bindErasureSql(sql: string, params: ErasureParams): [string, unknown[]] {
  const values: unknown[] = [];
  const text = sql.replace(/:(userId|profileId|email)\b/g, (_, name: keyof ErasureParams) => {
    values.push(params[name]);
    return '?';
  });
  return [text, values];
}
