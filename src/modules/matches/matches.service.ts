import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  blockedAccountIds,
  isBlockedBetween,
  notBlockedWithViewerSql,
} from 'src/shared/utils/member-blocks.util';
import { toSafeUser } from 'src/shared/utils/safe-user.util';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository, SelectQueryBuilder } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import Anthropic from '@anthropic-ai/sdk';
import { BirthDateMatchReport, HoroscopeCompatibilityReport, Match, Profile, User, UserSubscription } from '../user/entity';
import { UserPreferences } from '../settings/entity/user-preferences.entity';
import { isReportLanguage } from '../../shared/astrology/astrology-terms';
import { ReportLanguageInfo, ReportSource, ReportTranslationService } from './report-translation.service';
import { createHash } from 'crypto';
import { Interest } from '../interests/entity/interest.entity';
import { EDUCATION_TIER } from './matches-lookup';
import { scoreAgeGap, scoreIncome, scoreMotherTongue, computeCompatibilityRules, generateBadges } from '../../shared/matches/matches.helper';
import { Badge } from 'src/shared/matches/matches.model';
import { InterestsService } from '../interests/interests.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { AUDIT_EVENT, AuditEventPayload } from '../audit/audit.event';
import { AuditEventType } from '../audit/enums/audit-event-type.enum';
import { match } from 'assert';
import { HoroscopeMatchResult, HoroscopeService } from '../horoscope/horoscope.service';
import { MatchHoroscopeDto, PersonDetailsDto } from '../horoscope/dto/match-horoscope.dto';
import { AiProviderName, AiTextService } from 'src/shared/ai/ai-text.service';
import { MembershipTier, PREMIUM_TIERS, PREMIUM_TIERS_TEXT, TIER_LABELS } from 'src/shared/membership/membership-tiers';

type TextBlock = Anthropic.Messages.TextBlock;

/** Display names for the keys `computeCompatibilityRules` returns. */
const COMPATIBILITY_LABELS: Record<string, string> = {
  education: 'Education',
  location: 'Location',
  familyValues: 'Family values',
  religion: 'Religion',
  motherTongue: 'Mother tongue',
  ageGap: 'Age',
  income: 'Income',
  career: 'Career',
};

/** How long a birth-date match result is reused for the same pair and birth details. */
const BIRTH_DATE_MATCH_TTL_MS = 24 * 60 * 60 * 1000;
/** After a failed AI call (e.g. out of credit), wait this long before trying the same pair again. */
const BIRTH_DATE_MATCH_RETRY_MS = 5 * 60 * 1000;
/** Give up on the AI call after this long; the match is still returned, with birthDateMatchInfo null. */
const BIRTH_DATE_MATCH_TIMEOUT_MS = 30 * 1000;
const BIRTH_DATE_MATCH_CACHE_MAX = 500;

/**
 * Profile fields the AI horoscope report is built from (see extractHoroscopeData and the prompt's
 * name). Keys of ProfilesService.snapshotProfile. When any of them changes, the member's cached
 * reports are invalidated and the next view generates a new one; other profile edits keep the cache.
 */
const HOROSCOPE_REPORT_INPUTS = [
  'firstName',
  'gender',
  'dateOfBirth',
  'horoscopeDateOfBirth',
  'timeOfBirth',
  'placeOfBirth',
  'rashi',
  'nakshatra',
  'manglikStatus',
] as const;

/** Env variable that picks the AI provider for the Kundli report: claude | gemini | chatgpt. */
const HOROSCOPE_AI_PROVIDER_ENV = 'HOROSCOPE_AI_PROVIDER';
const HOROSCOPE_MODEL_ENV: Record<AiProviderName, string> = {
  claude: 'HOROSCOPE_CLAUDE_MODEL',
  gemini: 'HOROSCOPE_GEMINI_MODEL',
  chatgpt: 'HOROSCOPE_OPENAI_MODEL',
};

@Injectable()
export class MatchesService {
  private readonly MAX_CANDIDATES = 4; // Max profiles to consider when generating matches
  private PREMIUM_TIERS = PREMIUM_TIERS;
  private FEATURE_GATE_MSG =
    `AI-powered compatibility report is available for ${PREMIUM_TIERS_TEXT} members only. ` +
    'Please upgrade your membership to access this feature.';

  constructor(
    @InjectRepository(Match) private readonly matchRepo: Repository<Match>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Profile)
    private readonly profileRepo: Repository<Profile>,
    @InjectRepository(Interest)
    private readonly interestRepo: Repository<Interest>,
    @InjectRepository(UserSubscription)
    private readonly userSubscriptionRepo: Repository<UserSubscription>,
    @InjectRepository(HoroscopeCompatibilityReport)
    private readonly horoscopeReportRepo: Repository<HoroscopeCompatibilityReport>,
    private readonly interestService: InterestsService,
    private readonly auditLogService: AuditLogService,
    private readonly logger: CustomLoggerService,
    private readonly anthropic: Anthropic,
    @Optional() private readonly horoscopeService?: HoroscopeService,
    @Optional() private readonly aiText?: AiTextService,
    @Optional() @InjectRepository(BirthDateMatchReport)
    private readonly birthDateReportRepo?: Repository<BirthDateMatchReport>,
    @Optional() private readonly reportTranslation?: ReportTranslationService,
    @Optional() @InjectRepository(UserPreferences)
    private readonly preferencesRepo?: Repository<UserPreferences>,
  ) {}

  /** Birth-date match results by pair + birth details; `null` remembers a recent failure. */
  private readonly birthDateMatchCache = new Map<
    string,
    { value: SavedBirthDateMatch | null; expiresAt: number }
  >();
  private readonly birthDateMatchInFlight = new Map<string, Promise<SavedBirthDateMatch | null>>();

  async generateMatches(userId: string, count = 4) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user?.profile) throw new NotFoundException('User profile not found');

    const oppositeGender = user.gender === 'bride' ? 'groom' : 'bride';

    const candidates = await this.pickCandidates(
      userId,
      oppositeGender,
      user.profile.preferences,
      count,
    );

    // Single batch query — find which candidates already have a stored match record.
    // Guard the empty case: In([]) can behave oddly across drivers, and there is
    // nothing to look up when no candidates were pulled.
    const candidateUserIds = candidates.map((c) => c.user.id);
    const existingMatches = candidateUserIds.length
      ? await this.matchRepo.find({
          where: { userId, matchedUserId: In(candidateUserIds) },
        })
      : [];
    const existingMatchMap = new Map(
      existingMatches.map((m) => [m.matchedUserId, m]),
    );

    // Upsert each candidate: update the existing row in place, or insert a new one.
    // This prevents duplicate (userId, matchedUserId) rows. AI enrichment runs ONLY
    // for brand-new matches — existing rows keep their cached explanation/badges and
    // just get their rule-based scores + suggestedAt refreshed.
    const savedMatches = await Promise.all(
      candidates.map(async (candidate) => {
        const candidateUserId = candidate.user.id;
        const baseScores = computeCompatibilityRules(user.profile, candidate);
        const existing = existingMatchMap.get(candidateUserId);

        if (existing) {
          existing.matchPercentage = baseScores.total;
          existing.compatibilityBreakdown = baseScores.breakdown;
          existing.suggestedAt = new Date();
          return this.matchRepo.save(existing);
        }

        const enriched = await this.enrichWithAI(
          user.profile,
          candidate,
          baseScores,
        );
        return this.matchRepo.save(
          this.matchRepo.create({
            userId,
            matchedUserId: candidateUserId,
            matchPercentage: baseScores.total,
            compatibilityBreakdown: baseScores.breakdown,
            explanationText: enriched.explanation,
            badges: enriched.badges,
            status: 'suggested',
          }),
        );
      }),
    );

    // Consolidate all match IDs (updated + newly inserted)
    const allMatchIds = savedMatches.map((m) => m.id);

    const matchesWithRelations = await this.matchRepo.find({
      where: { id: In(allMatchIds) },
      relations: [
        'matchedUser',
        'matchedUser.profile',
        'matchedUser.profile.photos',
      ],
      order: { matchPercentage: 'DESC' },
    });

    // Attach the interest status (pending/accepted/declined) between the current
    // user and each matched user, looked up in either direction.
    const interestStatusMap = await this.buildInterestStatusMap(
      userId,
      matchesWithRelations.map((m) => m.matchedUserId),
    );

    return this.formatMatches(matchesWithRelations, interestStatusMap);
  }

  /**
   * Eligible opposite-gender candidates, excluding the requester and anyone with
   * an active block either way. Unordered, unlimited.
   */
  private baseCandidateQuery(
    userId: string,
    gender: string,
  ): SelectQueryBuilder<Profile> {
    return this.profileRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.photos', 'photos')
      .leftJoinAndSelect('p.user', 'u')
      .where('p.gender = :gender', { gender })
      .andWhere('p.status = :status', { status: 'active' })
      .andWhere('p.is_searchable = :isSearchable', { isSearchable: 1 })
      .andWhere('u.id != :userId', { userId })
      .andWhere('u.is_active = :ustatus', { ustatus: 1 })
      .andWhere(notBlockedWithViewerSql('u.id'), { blockViewerId: userId });
  }

  /**
   * Pick up to `count` candidates: members who satisfy the requester's saved partner
   * preferences first (in random order), then random eligible members to fill any gap.
   * Any preference that is missing/empty is simply not applied.
   */
  private async pickCandidates(
    userId: string,
    gender: string,
    prefs: Profile['preferences'] | null | undefined,
    count: number,
  ): Promise<Profile[]> {
    const picked: Profile[] = [];

    const qb = this.baseCandidateQuery(userId, gender);
    const applied = this.applyPreferenceFilters(qb, prefs);
    const heightRange = this.parseHeightRange(prefs);

    if (applied || heightRange) {
      // Height is a free-text column ("5'7\"", "170 cm"), so it is checked in memory;
      // over-fetch so that filtering it out still leaves enough rows.
      const pool = await qb
        .orderBy('RAND()')
        .take(heightRange ? count * 6 : count)
        .getMany();
      for (const c of pool) {
        if (picked.length >= count) break;
        if (!heightRange || this.heightWithin(c.height, heightRange)) picked.push(c);
      }
    }

    if (picked.length < count) {
      const fill = this.baseCandidateQuery(userId, gender);
      if (picked.length) {
        fill.andWhere('p.id NOT IN (:...pickedIds)', {
          pickedIds: picked.map((c) => c.id),
        });
      }
      picked.push(
        ...(await fill
          .orderBy('RAND()')
          .take(count - picked.length)
          .getMany()),
      );
    }

    return picked;
  }

  /** Adds a WHERE clause for every preference that is actually set. Returns whether any were applied. */
  private applyPreferenceFilters(
    qb: SelectQueryBuilder<Profile>,
    prefs: Profile['preferences'] | null | undefined,
  ): boolean {
    if (!prefs) return false;
    let applied = false;
    // Text preferences are compared in normalised form on both sides, so
    // "Master's" / "masters" / "MASTER" all line up with a stored "Master's".
    // 'Any' (offered by the register and edit-profile pickers) means no
    // preference for that field, so a list containing it applies no filter.
    const list = (v?: string[]) => {
      if (!Array.isArray(v)) return [];
      const values = [...new Set(v.map((x) => this.normalizePrefText(x)).filter(Boolean))];
      return values.includes('any') ? [] : values;
    };

    const min = Number(prefs.ageRange?.min);
    const max = Number(prefs.ageRange?.max);
    if (Number.isFinite(min) && min > 0) {
      qb.andWhere('p.age >= :prefAgeMin', { prefAgeMin: min });
      applied = true;
    }
    if (Number.isFinite(max) && max > 0) {
      qb.andWhere('p.age <= :prefAgeMax', { prefAgeMax: max });
      applied = true;
    }

    const religions = list(prefs.religions);
    if (religions.length) {
      qb.andWhere(`${this.sqlNorm('p.religion')} IN (:...prefReligions)`, { prefReligions: religions });
      applied = true;
    }
    const castes = list(prefs.castes);
    if (castes.length) {
      qb.andWhere(`${this.sqlNorm('p.caste')} IN (:...prefCastes)`, { prefCastes: castes });
      applied = true;
    }
    // Preference values may be a level ("Master's") or a field ("Architecture").
    const education = list(prefs.education);
    if (education.length) {
      qb.andWhere(
        `(${this.sqlNorm('p.educationLevel')} IN (:...prefEducation) OR ${this.sqlNorm('p.educationField')} IN (:...prefEducation))`,
        { prefEducation: education },
      );
      applied = true;
    }
    const occupations = list(prefs.occupations);
    if (occupations.length) {
      qb.andWhere(`${this.sqlNorm('p.occupationTitle')} IN (:...prefOccupations)`, { prefOccupations: occupations });
      applied = true;
    }
    const locations = list(prefs.locations);
    if (locations.length) {
      qb.andWhere(
        `(${this.sqlNorm('p.city')} IN (:...prefLocations) OR ${this.sqlNorm('p.state')} IN (:...prefLocations) OR ${this.sqlNorm('p.country')} IN (:...prefLocations))`,
        { prefLocations: locations },
      );
      applied = true;
    }
    const familyType = (prefs.familyType ?? '').trim().toLowerCase();
    if (familyType === 'joint' || familyType === 'nuclear') {
      qb.andWhere('p.familyType = :prefFamilyType', { prefFamilyType: familyType });
      applied = true;
    }
    // foodPreference is intentionally not applied: profiles have no dedicated food column to compare against.
    return applied;
  }

  /** lower-case, trimmed, and cut at the first apostrophe: "Master's" -> "master". */
  private normalizePrefText(value: unknown): string {
    return String(value ?? '')
      .toLowerCase()
      .split(/['\u2018\u2019\u02bc`]/)[0]
      .trim();
  }

  /** SQL twin of normalizePrefText for a column. */
  private sqlNorm(column: string): string {
    return `LOWER(TRIM(SUBSTRING_INDEX(REPLACE(REPLACE(${column}, '\u2019', ''''), '\u2018', ''''), '''', 1)))`;
  }

  /** Height text -> centimetres. Understands 5'7", 5'7, 170 cm and bare numbers (>100 = cm, else feet). */
  private heightToCm(raw?: string | null): number | null {
    if (!raw) return null;
    const text = String(raw).trim().toLowerCase();
    const ft = text.match(/^(\d)\s*(?:'|ft|feet|\.)\s*(\d{1,2})?/);
    if (ft) return Math.round((Number(ft[1]) * 12 + Number(ft[2] ?? 0)) * 2.54);
    const num = text.match(/^(\d+(?:\.\d+)?)/);
    if (!num) return null;
    const n = Number(num[1]);
    return n > 100 ? n : null;
  }

  private parseHeightRange(
    prefs: Profile['preferences'] | null | undefined,
  ): { min: number | null; max: number | null } | null {
    const min = this.heightToCm(prefs?.heightRange?.min);
    const max = this.heightToCm(prefs?.heightRange?.max);
    return min === null && max === null ? null : { min, max };
  }

  /** Unknown/unparseable candidate heights are kept — absence of data is not a mismatch. */
  private heightWithin(
    raw: string | null | undefined,
    range: { min: number | null; max: number | null },
  ): boolean {
    const cm = this.heightToCm(raw);
    if (cm === null) return true;
    return (range.min === null || cm >= range.min) && (range.max === null || cm <= range.max);
  }

  /**
   * Build a map of `otherUserId -> interest status` for the given user against a set
   * of other users. An interest between the pair is matched in EITHER direction
   * (current user as sender or receiver). When more than one interest exists for a
   * pair, the most recent one wins.
   */
  private async buildInterestStatusMap(
    userId: string,
    otherUserIds: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (!otherUserIds.length) return map;

    const interests = await this.interestRepo.find({
      where: [
        { fromUserId: userId, toUserId: In(otherUserIds) },
        { toUserId: userId, fromUserId: In(otherUserIds) },
      ],
      order: { createdAt: 'DESC' },
    });

    for (const interest of interests) {
      // The counterpart user relative to the current user
      const otherId =
        interest.fromUserId === userId
          ? interest.toUserId
          : interest.fromUserId;
      // Ordered by createdAt DESC, so the first entry seen is the latest — keep it.
      if (!map.has(otherId)) map.set(otherId, interest.status);
    }
    return map;
  }

  async generateRandomMatches(userId: string, count = 4) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user?.profile) throw new NotFoundException('User profile not found');

    const oppositeGender = user.gender === 'bride' ? 'groom' : 'bride';

    // Same selection as generateMatches: preference-matched profiles first, random fill after.
    // (candidate.user.id is available because the shared query joins 'p.user'.)
    const candidates = await this.pickCandidates(
      userId,
      oppositeGender,
      user.profile.preferences,
      count,
    );

    const matchIds: string[] = [];
    for (const candidate of candidates) {
      // candidate.user.id is the FK that matchedUserId references (User.id, not Profile.id)
      const candidateUserId = candidate.user.id;
      const compatibility = this.computeCompatibility(user.profile, candidate);

      // Check if match already exists
      const existing = await this.matchRepo.findOne({
        where: { userId, matchedUserId: candidateUserId },
      });

      if (existing) {
        existing.matchPercentage = compatibility.total;
        existing.compatibilityBreakdown = compatibility.breakdown;
        existing.explanationText = compatibility.explanation;
        existing.badges = compatibility.badges;
        const saved = await this.matchRepo.save(existing);
        matchIds.push(saved.id);
      } else {
        const match = this.matchRepo.create({
          userId,
          matchedUserId: candidateUserId,
          matchPercentage: compatibility.total,
          compatibilityBreakdown: compatibility.breakdown,
          explanationText: compatibility.explanation,
          badges: compatibility.badges,
          status: 'suggested',
        });
        const saved = await this.matchRepo.save(match);
        matchIds.push(saved.id);
      }
    }

    // Re-fetch saved matches with full relations so formatMatches has profile data
    const matchesWithRelations = await this.matchRepo.find({
      where: { id: In(matchIds) },
      relations: [
        'matchedUser',
        'matchedUser.profile',
        'matchedUser.profile.photos',
      ],
      order: { matchPercentage: 'DESC' },
    });

    return this.formatMatches(matchesWithRelations);
  }

  async getMatches(userId: string) {
    // Stored matches stay in the table after a block; leave those members out.
    const blocked = await blockedAccountIds(this.matchRepo.manager, userId);
    const matches = await this.matchRepo.find({
      where: blocked.length
        ? { userId, matchedUserId: Not(In(blocked)) }
        : { userId },
      relations: [
        'matchedUser',
        'matchedUser.profile',
        'matchedUser.profile.photos',
      ],
      order: { suggestedAt: 'DESC' },
      take: this.MAX_CANDIDATES,
    });

    // Attach the interest status (pending/accepted/declined) between the current
    // user and each matched user, looked up in either direction.
    const interestStatusMap = await this.buildInterestStatusMap(
      userId,
      matches.map((m) => m.matchedUserId),
    );

    // Attach each matched profile's trust indicator, derived from how often that
    // profile was edited in the last 14 days (frequent edits are a red flag).
    const trustIndicatorMap = await this.buildTrustIndicatorMap(matches);

    return this.formatMatches(matches, interestStatusMap, trustIndicatorMap);
  }

  /**
   * Build a map of `matchedUserId -> trustIndicator` for the given matches.
   *
   * Delegates to AuditLogService.getProfileIndicatorByUserId, which counts
   * PROFILE_UPDATED events on the profile over the last 14 days and grades it
   * GREEN_FLAG / YELLOW_FLAG / RED_FLAG.
   *
   * One query per distinct profile, issued concurrently. A failure for a single
   * profile yields null for that entry rather than failing the whole match list —
   * a trust badge is supplementary and must not take down the matches response.
   */
  private async buildTrustIndicatorMap(
    matches: Match[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (!matches.length) return map;

    // Dedupe by profile — the same profile can appear under several match rows.
    const targets = new Map<string, { userId: string; profileId: string }>();
    for (const m of matches) {
      const profileId = m.matchedUser?.profile?.id;
      if (!profileId || targets.has(profileId)) continue;
      targets.set(profileId, { userId: m.matchedUserId, profileId });
    }
    if (!targets.size) return map;

    const results = await Promise.all(
      [...targets.values()].map(async ({ userId, profileId }) => {
        try {
          const trust = await this.auditLogService.getProfileIndicatorByUserId(
            userId,
            profileId,
          );
          return { userId, trustIndicator: trust?.trustIndicator ?? null };
        } catch {
          return { userId, trustIndicator: null };
        }
      }),
    );

    for (const r of results) {
      if (r.trustIndicator) map.set(r.userId, r.trustIndicator);
    }
    return map;
  }

  /**
   * Rule-based compatibility between the caller and one member, by **profile** id.
   * Uses the same deterministic rules `generateMatches` stores as `matchPercentage`;
   * nothing is saved and no AI is called. For clients that only display the score
   * (the mobile app). Unknown, inactive or blocked either way → the same 404.
   */
  async getCompatibilityWithProfile(userId: string, profileId: string) {
    const [viewer, target] = await Promise.all([
      this.userRepo.findOne({ where: { id: userId }, relations: ['profile'] }),
      this.profileRepo.findOne({
        where: { id: profileId, user: { is_active: 1 } },
        relations: ['user'],
      }),
    ]);
    if (!viewer?.profile) {
      throw new NotFoundException('Create your profile to see compatibility.');
    }
    if (!target?.user) throw new NotFoundException('Profile not found');
    if (target.user.id === userId) {
      throw new BadRequestException('Choose another member to compare with.');
    }
    if (await isBlockedBetween(this.profileRepo.manager, userId, target.user.id)) {
      throw new NotFoundException('Profile not found');
    }

    const { total, breakdown } = computeCompatibilityRules(viewer.profile, target);
    return {
      profileId: target.id,
      matchPercentage: total,
      breakdown: Object.entries(breakdown).map(([key, score]) => ({
        key,
        label: COMPATIBILITY_LABELS[key] ?? key,
        score,
      })),
      badges: generateBadges(breakdown),
    };
  }

  /**
   * The saved match between the caller and `matchedUserId`. With `includeBirthDateMatch`, also
   * asks HoroscopeService.analyzeMatch for a birth-date (horoscope) reading of the pair and returns
   * it as `birthDateMatchInfo`. That is `null` when not asked for, when either member has no date
   * of birth, or when the AI call fails (out of credit, timeout…) — the match itself is always returned.
   */
  async getMatchesByUsers(userId: string, matchedUserId: string, includeBirthDateMatch = false, lang?: string) {
    const match = await this.matchRepo.findOne({
      where: [
        { userId: userId, matchedUserId: matchedUserId },
        { userId: matchedUserId, matchedUserId: userId },
      ],
      relations: [
        'matchedUser',
        'matchedUser.profile',
        'matchedUser.profile.photos',
      ],
      order: { suggestedAt: 'DESC' },
    });
    if (!match) {
      // Without the flag: unchanged (404). With it, "View match" can be opened for any member
      // (search, profile), not only saved AI matches — so return just the birth date reading,
      // after the same checks a profile view gets (active, not blocked, not yourself).
      if (!includeBirthDateMatch || !(await this.canViewMember(userId, matchedUserId))) {
        throw new NotFoundException('Match not found');
      }
      return {
        id: null,
        matchedUserId,
        ...(await this.birthDateMatchInLanguage(userId, matchedUserId, lang)),
      };
    }

    if (!includeBirthDateMatch) {
      return { ...this.formatMatch(match), birthDateMatchInfo: null };
    }
    return { ...this.formatMatch(match), ...(await this.birthDateMatchInLanguage(userId, matchedUserId, lang)) };
  }

  /** The birth-date reading in the member's report language, with what language it came back in. */
  private async birthDateMatchInLanguage(userId: string, matchedUserId: string, lang?: string) {
    const language = await this.resolveReportLanguage(userId, lang);
    const saved = await this.getBirthDateMatchInfo(userId, matchedUserId);
    const { report, reportLanguage } = await this.inReportLanguage(
      'birth_date', saved?.id ?? null, saved?.value ?? null, language,
    );
    return { birthDateMatchInfo: report as HoroscopeMatchResult | null, reportLanguage };
  }

  /**
   * `lang` when it is a supported report language, else the member's saved report language,
   * else English.
   */
  async resolveReportLanguage(userId: string, lang?: string | null): Promise<string> {
    if (isReportLanguage(lang)) return lang;
    try {
      const row = await this.preferencesRepo?.findOne({ where: { userId }, select: ['id', 'reportLanguage'] });
      return isReportLanguage(row?.reportLanguage) ? row!.reportLanguage! : 'en';
    } catch {
      return 'en';
    }
  }

  /**
   * `report` in `language` (translated and saved once per report + language). When translating
   * fails the English report is returned and `reportLanguage.language` says 'en'.
   */
  private async inReportLanguage(
    source: ReportSource,
    sourceId: string | null,
    report: Record<string, any> | null,
    language: string,
  ): Promise<{ report: Record<string, any> | null; reportLanguage: ReportLanguageInfo | null }> {
    const info = (actual: string) => this.reportTranslation?.info(language, actual) ?? null;
    // Nothing to translate: no report, English asked for, or the AI's answer wasn't valid JSON.
    if (!report || language === 'en' || !this.reportTranslation || 'raw' in report) {
      return { report, reportLanguage: info('en') };
    }
    try {
      return { report: await this.reportTranslation.translate(source, sourceId, report, language), reportLanguage: info(language) };
    } catch (err) {
      this.logger.error(
        `Translating ${source} report to ${language} failed: ${err instanceof Error ? err.message : String(err)}`,
        MatchesService.name,
      );
      return { report, reportLanguage: info('en') };
    }
  }

  /** Another active member who hasn't blocked (and isn't blocked by) the caller. */
  private async canViewMember(userId: string, otherUserId: string): Promise<boolean> {
    if (!otherUserId || otherUserId === userId) return false;
    const other = await this.userRepo.findOne({ where: { id: otherUserId, is_active: 1 } });
    if (!other) return false;
    return !(await isBlockedBetween(this.profileRepo.manager, userId, otherUserId));
  }

  /**
   * HoroscopeService.analyzeMatch for the logged-in member (person A) and the partner (person B),
   * built from their profiles. Never throws: any failure gives `null`. A reading is saved in
   * birth_date_match_reports per pair + birth details, so the same score is shown every time (for
   * both members, across API restarts) until either member's birth details change. Also kept in
   * memory for a day to spare the database lookup.
   */
  private async getBirthDateMatchInfo(
    userId: string,
    matchedUserId: string,
  ): Promise<SavedBirthDateMatch | null> {
    if (!this.horoscopeService) return null;
    try {
      const [me, partner] = await Promise.all([
        this.profileRepo.findOne({ where: { user: { id: userId } } }),
        this.profileRepo.findOne({ where: { user: { id: matchedUserId } } }),
      ]);
      if (!me || !partner) return null;
      // Same rule as the website and app: only a bride and a groom are matched (no AI call otherwise).
      const myGender = String(me.gender ?? '').trim().toLowerCase();
      const theirGender = String(partner.gender ?? '').trim().toLowerCase();
      if (myGender && myGender === theirGender) return null;

      const dto: MatchHoroscopeDto = {
        personA: this.toPersonDetails(me),
        personB: this.toPersonDetails(partner),
        tradition: 'vedic',
      };
      if (!dto.personA.birthDate || !dto.personB.birthDate) return null;

      // Fixed pair order + a hash of both members' details as sent to the AI: one reading for
      // both members, and a new one only when someone's birth details change.
      const [oneId, twoId] = [userId, matchedUserId].sort();
      const detailsById: Record<string, PersonDetailsDto> = {
        [userId]: dto.personA,
        [matchedUserId]: dto.personB,
      };
      const inputKey = createHash('sha256')
        .update(JSON.stringify([detailsById[oneId], detailsById[twoId], dto.tradition]))
        .digest('hex');
      const key = `${oneId}|${twoId}|${inputKey}`;
      const now = Date.now();
      const cached = this.birthDateMatchCache.get(key);
      if (cached && cached.expiresAt > now) return cached.value;

      let pending = this.birthDateMatchInFlight.get(key);
      if (!pending) {
        pending = this.loadOrCreateBirthDateMatch(oneId, twoId, inputKey, dto).then((value) => {
          this.rememberBirthDateMatch(key, value);
          return value;
        });
        this.birthDateMatchInFlight.set(key, pending);
        pending.finally(() => this.birthDateMatchInFlight.delete(key)).catch(() => undefined);
      }
      return await pending;
    } catch (err) {
      this.logger.error(
        `birthDateMatchInfo failed for ${userId} → ${matchedUserId}: ${err instanceof Error ? err.message : String(err)}`,
        MatchesService.name,
      );
      return null;
    }
  }

  /** The saved reading for this pair + details, or a new one from the AI (saved when it succeeds). */
  private async loadOrCreateBirthDateMatch(
    userOneId: string,
    userTwoId: string,
    inputKey: string,
    dto: MatchHoroscopeDto,
  ): Promise<SavedBirthDateMatch | null> {
    if (this.birthDateReportRepo) {
      const saved = await this.birthDateReportRepo.findOne({
        where: { userOneId, userTwoId, inputKey, isActive: true },
        order: { createdAt: 'DESC' },
      });
      if (saved?.report) return { id: saved.id ?? null, value: saved.report as HoroscopeMatchResult };
    }

    const value = await this.runBirthDateMatch(dto);
    if (!value) return null;
    if (this.birthDateReportRepo) {
      try {
        const row = await this.birthDateReportRepo.save(
          this.birthDateReportRepo.create({ userOneId, userTwoId, inputKey, report: value }),
        );
        return { id: row?.id ?? null, value };
      } catch (err) {
        // Still show the reading; it just gets generated again next time.
        this.logger.error(
          `Saving birth date match failed: ${err instanceof Error ? err.message : String(err)}`,
          MatchesService.name,
        );
      }
    }
    return { id: null, value };
  }

  private async runBirthDateMatch(dto: MatchHoroscopeDto): Promise<HoroscopeMatchResult | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timed out after ${BIRTH_DATE_MATCH_TIMEOUT_MS / 1000}s`)),
          BIRTH_DATE_MATCH_TIMEOUT_MS,
        );
      });
      const result = await Promise.race([this.analyzeMatchWithRetry(dto), timeout]);
      return result && typeof result === 'object' ? result : null;
    } catch (err) {
      this.logger.error(
        `analyzeMatch failed: ${err instanceof Error ? err.message : String(err)}`,
        MatchesService.name,
      );
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * analyzeMatch, tried once more after a short pause when the provider says it is busy
   * (503 / UNAVAILABLE / overloaded / 429) — those usually clear within seconds. Other errors
   * (e.g. out of credit) fail straight away.
   */
  private async analyzeMatchWithRetry(dto: MatchHoroscopeDto): Promise<HoroscopeMatchResult> {
    try {
      return await this.horoscopeService!.analyzeMatch(dto);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/\b(503|429)\b|UNAVAILABLE|overloaded|high demand|RESOURCE_EXHAUSTED/i.test(message)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return this.horoscopeService!.analyzeMatch(dto);
    }
  }

  private rememberBirthDateMatch(key: string, value: SavedBirthDateMatch | null) {
    if (this.birthDateMatchCache.size >= BIRTH_DATE_MATCH_CACHE_MAX) {
      const oldest = this.birthDateMatchCache.keys().next().value;
      if (oldest !== undefined) this.birthDateMatchCache.delete(oldest);
    }
    this.birthDateMatchCache.set(key, {
      value,
      expiresAt: Date.now() + (value ? BIRTH_DATE_MATCH_TTL_MS : BIRTH_DATE_MATCH_RETRY_MS),
    });
  }

  /** A profile as HoroscopeService's PersonDetailsDto; fields the member hasn't filled in are left out. */
  private toPersonDetails(profile: Profile): PersonDetailsDto {
    // Typed as Date, but MySQL DATE columns can arrive as "YYYY-MM-DD" strings.
    const dob: unknown = profile.dateOfBirth ?? profile.horoscope?.dateOfBirth ?? null;
    const birthDate =
      dob instanceof Date
        ? `${dob.getFullYear()}-${String(dob.getMonth() + 1).padStart(2, '0')}-${String(dob.getDate()).padStart(2, '0')}`
        : typeof dob === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dob)
          ? dob.slice(0, 10)
          : '';

    const place =
      profile.horoscope?.placeOfBirth?.trim() ||
      [profile.city, profile.state, profile.country].filter((s) => s && String(s).trim()).join(', ');

    const details: PersonDetailsDto = {
      name: profile.firstName || 'Member',
      birthDate,
    };
    const birthTime = this.toHourMinute(profile.horoscope?.timeOfBirth);
    if (birthTime) details.birthTime = birthTime;
    if (place) details.birthPlace = place;
    if (profile.horoscope?.rashi) details.zodiacSign = profile.horoscope.rashi;
    return details;
  }

  /** "6:05", "06:05:00", "6:05 PM" → "06:05" / "18:05"; anything else → undefined. */
  private toHourMinute(value?: string | null): string | undefined {
    const m = value?.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/);
    if (!m) return undefined;
    let hour = Number(m[1]);
    const minute = Number(m[2]);
    const meridiem = m[3]?.toLowerCase();
    if (meridiem) {
      if (hour < 1 || hour > 12) return undefined;
      hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
    }
    if (hour > 23 || minute > 59) return undefined;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  async getAIMatchesByUsers(userId: string, matchedUserId: string, lang?: string) {
    const subscription = await this.userSubscriptionRepo.findOne({
      where: { userId, status: 'active' },
    });

    // No active subscription found at all
    if (!subscription) {
      throw new ForbiddenException(this.FEATURE_GATE_MSG);
    }

    // Tier is not in the allowed premium set
    if (!this.PREMIUM_TIERS.has(subscription.tier)) {
      throw new ForbiddenException(this.FEATURE_GATE_MSG);
    }

    // Active + premium tier, but endDate has lapsed (data integrity safety net)
    if (subscription.endDate && subscription.endDate < new Date()) {
      throw new ForbiddenException(
        `Your ${TIER_LABELS[subscription.tier as MembershipTier] ?? subscription.tier} membership expired on ` +
          `${subscription.endDate.toDateString()}. ` +
          `Please renew to access AI-powered compatibility reports.`,
      );
    }

    const [[currentUser, matchedUser], match] = await Promise.all([
      Promise.all([
        this.userRepo.findOne({
          where: { id: userId },
          relations: ['profile', 'profile.photos'],
        }),
        this.userRepo.findOne({
          where: { id: matchedUserId },
          relations: ['profile', 'profile.photos'],
        }),
      ]),
      this.matchRepo.findOne({
        where: { userId, matchedUserId },
        relations: [
          'matchedUser',
          'matchedUser.profile',
          'matchedUser.profile.photos',
        ],
      }),
    ]);

    if (!currentUser?.profile)
      throw new NotFoundException('Current user profile not found');
    if (!matchedUser?.profile)
      throw new NotFoundException('Matched user profile not found');

    const userOneHoroscope = this.extractHoroscopeData(currentUser.profile);
    const userTwoHoroscope = this.extractHoroscopeData(matchedUser.profile);

    const cached = await this.findCachedReport(
      userId,
      matchedUserId,
      userOneHoroscope,
      userTwoHoroscope,
    );

    let horoscopeReport: Record<string, any>;
    let reportId: string | null = null;
    if (cached) {
      horoscopeReport = cached.report;
      reportId = cached.id ?? null;
    } else {
      horoscopeReport = await this.analyzeHoroscopeCompatibility(
        { name: currentUser.profile.firstName, ...userOneHoroscope },
        { name: matchedUser.profile.firstName, ...userTwoHoroscope },
      );

      // A failed AI call returns nothing; don't cache that as the pair's report.
      if (horoscopeReport) reportId = (await this.horoscopeReportRepo.save(
        this.horoscopeReportRepo.create({
          userOneId: userId,
          userTwoId: matchedUserId,
          userOneDateOfBirth: userOneHoroscope.dateOfBirth,
          userOneTimeOfBirth: userOneHoroscope.timeOfBirth,
          userOnePlaceOfBirth: userOneHoroscope.placeOfBirth,
          userTwoDateOfBirth: userTwoHoroscope.dateOfBirth,
          userTwoTimeOfBirth: userTwoHoroscope.timeOfBirth,
          userTwoPlaceOfBirth: userTwoHoroscope.placeOfBirth,
          report: horoscopeReport,
        }),
      ))?.id ?? null;
    }

    const language = await this.resolveReportLanguage(userId, lang);
    const inLanguage = await this.inReportLanguage('horoscope', reportId, horoscopeReport, language);

    return {
      profiles: {
        userOne: this.formatProfileWithHoroscope(currentUser),
        userTwo: this.formatProfileWithHoroscope(matchedUser),
      },
      match: match ? this.formatMatch(match) : null,
      horoscopeReport: inLanguage.report,
      reportLanguage: inLanguage.reportLanguage,
      fromCache: !!cached,
    };
  }

  private async findCachedReport(
    userId: string,
    matchedUserId: string,
    userOneHoroscope: ReturnType<typeof this.extractHoroscopeData>,
    userTwoHoroscope: ReturnType<typeof this.extractHoroscopeData>,
  ) {
    return this.horoscopeReportRepo.findOne({
      where: [
        {
          userOneId: userId,
          userTwoId: matchedUserId,
          userOneDateOfBirth: userOneHoroscope.dateOfBirth,
          userOneTimeOfBirth: userOneHoroscope.timeOfBirth,
          userOnePlaceOfBirth: userOneHoroscope.placeOfBirth,
          userTwoDateOfBirth: userTwoHoroscope.dateOfBirth,
          userTwoTimeOfBirth: userTwoHoroscope.timeOfBirth,
          userTwoPlaceOfBirth: userTwoHoroscope.placeOfBirth,
          isActive: true,
        },
        {
          userOneId: matchedUserId,
          userTwoId: userId,
          userOneDateOfBirth: userTwoHoroscope.dateOfBirth,
          userOneTimeOfBirth: userTwoHoroscope.timeOfBirth,
          userOnePlaceOfBirth: userTwoHoroscope.placeOfBirth,
          userTwoDateOfBirth: userOneHoroscope.dateOfBirth,
          userTwoTimeOfBirth: userOneHoroscope.timeOfBirth,
          userTwoPlaceOfBirth: userOneHoroscope.placeOfBirth,
          isActive: true,
        },
      ],
    });
  }

  /**
   * Horoscope compatibility for many partners at once, from the report cache ONLY — never generates a
   * new (AI) report. Uses the same validity rules as findCachedReport (active row + unchanged birth
   * details). For list views such as the My Interests dashboard.
   */
  async getCachedHoroscopeSummaries(
    me: { userId: string; profile: Profile },
    partners: { userId: string; profile: Profile }[],
  ): Promise<Map<string, CachedHoroscopeSummary>> {
    const out = new Map<string, CachedHoroscopeSummary>();
    if (!partners.length) return out;
    const ids = [...new Set(partners.map(p => p.userId))];

    const rows = await this.horoscopeReportRepo
      .createQueryBuilder('r')
      .where('r.isActive = :active', { active: true })
      .andWhere(
        '((r.userOneId = :me AND r.userTwoId IN (:...ids)) OR (r.userTwoId = :me AND r.userOneId IN (:...ids)))',
        { me: me.userId, ids },
      )
      .orderBy('r.createdAt', 'DESC')
      .getMany();

    // Both sides of each comparison come from the same driver/column types, so a plain string form is enough.
    const day = (v: unknown) =>
      v == null ? null
        : v instanceof Date ? `${v.getFullYear()}-${v.getMonth() + 1}-${v.getDate()}`
        : String(v).slice(0, 10);
    const sameBirth = (stored: [unknown, unknown, unknown], h: ReturnType<typeof this.extractHoroscopeData>) =>
      day(stored[0]) === day(h.dateOfBirth) && (stored[1] ?? null) === h.timeOfBirth && (stored[2] ?? null) === h.placeOfBirth;

    const mine = this.extractHoroscopeData(me.profile);
    for (const partner of partners) {
      const theirs = this.extractHoroscopeData(partner.profile);
      const report = rows.find(r =>
        (r.userOneId === me.userId && r.userTwoId === partner.userId
          && sameBirth([r.userOneDateOfBirth, r.userOneTimeOfBirth, r.userOnePlaceOfBirth], mine)
          && sameBirth([r.userTwoDateOfBirth, r.userTwoTimeOfBirth, r.userTwoPlaceOfBirth], theirs))
        || (r.userOneId === partner.userId && r.userTwoId === me.userId
          && sameBirth([r.userOneDateOfBirth, r.userOneTimeOfBirth, r.userOnePlaceOfBirth], theirs)
          && sameBirth([r.userTwoDateOfBirth, r.userTwoTimeOfBirth, r.userTwoPlaceOfBirth], mine)));

      if (!report) {
        out.set(partner.userId, {
          status: mine.dateOfBirth && theirs.dateOfBirth ? 'not_analyzed' : 'not_available',
        });
        continue;
      }
      const km = report.report?.kundliMatching ?? {};
      const category: string = report.report?.finalRecommendation?.category || km.compatibilityCategory || '';
      out.set(partner.userId, {
        status: 'analyzed',
        totalScore: typeof km.totalScore === 'number' ? km.totalScore : undefined,
        maxScore: typeof km.maxScore === 'number' ? km.maxScore : 36,
        category: category || undefined,
      });
    }
    return out;
  }

  // ─── Horoscope cache invalidation ──────────────────────────────────────────

  /**
   * Rides the existing profile-update audit event rather than a bespoke one —
   * ProfilesService.update() already emits PROFILE_UPDATED with before/after
   * snapshots for every changed field, horoscopeDocUrl included.
   *
   * Reacts when the horoscope document or any other input of the report
   * (HOROSCOPE_REPORT_INPUTS: name, gender, date/time/place of birth, rashi,
   * nakshatra, manglik status) actually changed: a cached compatibility report was
   * generated from the previous details, so every report involving this member is
   * stale and must not be served again — the next getAIMatchesByUsers call will
   * regenerate it. Edits to anything else (education, city…) keep the cache.
   *
   * Async + best-effort: a failure here must never surface against the profile
   * update request that triggered it, and every other profile edit is a cheap
   * no-op (two property reads) rather than a cache hit.
   */
  @OnEvent(AUDIT_EVENT, { async: true })
  async handleProfileAuditEvent(payload: AuditEventPayload): Promise<void> {
    if (payload.eventType !== AuditEventType.PROFILE_UPDATED || !payload.userId)
      return;

    const previousDocUrl = payload.oldValue?.horoscopeDocUrl ?? null;
    const newDocUrl = payload.newValue?.horoscopeDocUrl ?? null;
    const changedInputs = this.changedHoroscopeInputs(payload.oldValue, payload.newValue);
    if (previousDocUrl === newDocUrl && changedInputs.length === 0) return;

    try {
      await this.invalidateHoroscopeCache(payload.userId);
    } catch (err) {
      this.logger.error(
        `invalidateHoroscopeCache failed for user ${payload.userId}: ${err instanceof Error ? err.message : String(err)}`,
        MatchesService.name,
      );
    }
  }

  /**
   * Which HOROSCOPE_REPORT_INPUTS differ between the before/after profile snapshots. Values are
   * compared loosely so a save that only changes the representation isn't a change: dates by
   * calendar day ("1996-08-14" vs a Date), text trimmed and case-insensitive, empty = missing.
   * A field absent from both snapshots (older events) counts as unchanged.
   */
  private changedHoroscopeInputs(
    oldValue?: Record<string, any> | null,
    newValue?: Record<string, any> | null,
  ): string[] {
    if (!oldValue || !newValue) return [];
    const norm = (v: unknown): string => {
      if (v == null) return '';
      if (v instanceof Date) {
        return isNaN(v.getTime())
          ? ''
          : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
      }
      const s = String(v).trim();
      // ISO date or date-time → the day it names.
      if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(s)) {
        if (s.length === 10) return s;
        const d = new Date(s);
        return isNaN(d.getTime()) ? s.slice(0, 10) : norm(d);
      }
      return s.toLowerCase();
    };
    return HOROSCOPE_REPORT_INPUTS.filter(
      (key) => (key in oldValue || key in newValue) && norm(oldValue[key]) !== norm(newValue[key]),
    );
  }

  /**
   * Marks every active cached report involving `userId` (on either side of the
   * pair) as inactive. findCachedReport only ever matches isActive = true rows,
   * so this effectively forces a fresh AI evaluation on the next request without
   * destroying the stale report's audit trail.
   */
  async invalidateHoroscopeCache(userId: string): Promise<void> {
    await this.horoscopeReportRepo
      .createQueryBuilder()
      .update(HoroscopeCompatibilityReport)
      .set({ isActive: false, invalidatedAt: new Date() })
      .where('isActive = :isActive', { isActive: true })
      .andWhere('(userOneId = :userId OR userTwoId = :userId)', { userId })
      .execute();

    // Saved birth-date readings involving this member are stale too.
    if (this.birthDateReportRepo) {
      await this.birthDateReportRepo
        .createQueryBuilder()
        .update(BirthDateMatchReport)
        .set({ isActive: false, invalidatedAt: new Date() })
        .where('is_active = :isActive', { isActive: true })
        .andWhere('(user_one_id = :userId OR user_two_id = :userId)', { userId })
        .execute();
    }
    for (const key of [...this.birthDateMatchCache.keys()]) {
      if (key.split('|').slice(0, 2).includes(userId)) this.birthDateMatchCache.delete(key);
    }
  }

  private extractHoroscopeData(profile: Profile) {
    return {
      gender: profile.gender ?? null,
      dateOfBirth: profile.dateOfBirth ?? null,
      timeOfBirth: profile.horoscope?.timeOfBirth ?? null,
      placeOfBirth: profile.horoscope?.placeOfBirth ?? null,
      rashi: profile.horoscope?.rashi ?? null,
      nakshatra: profile.horoscope?.nakshatra ?? null,
      manglikStatus: profile.horoscope?.manglikStatus ?? null,
      documentUrl: profile.horoscopeDocUrl ?? null,
    };
  }

  private formatProfileWithHoroscope(user: User) {
    const p = user.profile;
    return {
      userId: user.id,
      profileId: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      age: p.age,
      gender: p.gender,
      religion: p.religion,
      motherTongue: p.motherTongue,
      dateOfBirth: p.dateOfBirth,
      height: p.height,
      weight: p.weight,
      complexion: p.complexion,
      aboutMe: p.aboutMe,
      familyDetails: {
        familyType: p.familyType,
        fatherOccupation: p.fatherOccupation,
        motherOccupation: p.motherOccupation,
        siblings: p.siblings,
        familyValues: p.familyValues,
      },
      education: {
        level: p.educationLevel,
        field: p.educationField,
        institution: p.institution,
      },
      occupation: {
        title: p.occupationTitle,
        company: p.company,
        annualIncome: p.annualIncome,
        workingStatus: p.workingStatus,
      },
      horoscope: {
        timeOfBirth: p.horoscope?.timeOfBirth ?? null,
        placeOfBirth: p.horoscope?.placeOfBirth ?? null,
        rashi: p.horoscope?.rashi ?? null,
        nakshatra: p.horoscope?.nakshatra ?? null,
        manglikStatus: p.horoscope?.manglikStatus ?? null,
        documentUrl: p.horoscopeDocUrl ?? null,
      },
      location: {
        city: p.city,
        state: p.state,
        country: p.country,
        willingToRelocate: p.willingToRelocate,
      },
      photos: (p.photos || []).map((ph) => ({
        id: ph.id,
        url: ph.url,
        isPrimary: ph.isPrimary,
        isVerified: ph.isVerified,
      })),
    };
  }

  private async analyzeHoroscopeCompatibility(
    userOne: {
      name: string;
      gender: any;
      dateOfBirth: any;
      timeOfBirth: any;
      placeOfBirth: any;
      rashi: any;
      nakshatra: any;
      manglikStatus: any;
      documentUrl: any;
    },
    userTwo: {
      name: string;
      gender: any;
      dateOfBirth: any;
      timeOfBirth: any;
      placeOfBirth: any;
      rashi: any;
      nakshatra: any;
      manglikStatus: any;
      documentUrl: any;
    },
    /** claude | gemini | chatgpt; defaults to the HOROSCOPE_AI_PROVIDER env variable, then claude. */
    providerOverride?: AiProviderName,
  ) {
    const bride = [userOne, userTwo].find(
      (user) => user?.gender?.toString()?.toLowerCase() === 'bride',
    );

    const groom = [userOne, userTwo].find(
      (user) => user?.gender?.toString()?.toLowerCase() === 'groom',
    );

    if (!bride || !groom) {
      throw new Error(
        'Unable to determine bride and groom from the provided users.',
      );
    }

    const prompt = this.buildHoroscopePromptRegular(bride, groom);

    // Same prompt and the same JSON answer from whichever provider is configured.
    const provider: AiProviderName = this.aiText
      ? this.aiText.resolveProvider(HOROSCOPE_AI_PROVIDER_ENV, providerOverride)
      : 'claude';

    try {
      let text = '';
      if (provider === 'claude') {
        const response = await this.anthropic.messages.create({
          model: this.aiText?.modelFor('claude', HOROSCOPE_MODEL_ENV.claude) ?? 'claude-sonnet-4-5',
          max_tokens: 8192,
          system: prompt.systemPrompt,
          messages: [{ role: 'user', content: prompt.userPrompt }],
        });

        text =
          response.content[0].type === 'text' ? response.content[0].text : '';
      } else {
        text = await this.aiText!.generate(provider, {
          system: prompt.systemPrompt,
          prompt: prompt.userPrompt,
          maxTokens: 8192,
          json: true,
          model: this.aiText!.modelFor(provider, HOROSCOPE_MODEL_ENV[provider]),
        });
      }
      try {
        let content = text
          .replace(/^```json\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        return JSON.parse(content);
      } catch {
        return { raw: text };
      }
    } catch (error) {
      console.error(`Error occurred while creating the message (${provider}):`, error);
      //this.logger.error('Error occurred while creating the message:', error);
    }
  }

  /** The caller's own match only; another member's match id gets the same 404 as an unknown one. */
  async getMatchById(id: string, userId: string) {
    const match = await this.matchRepo.findOne({
      where: { id, userId },
      relations: [
        'matchedUser',
        'matchedUser.profile',
        'matchedUser.profile.photos',
      ],
    });
    if (!match) throw new NotFoundException('Match not found');
    return this.formatMatch(match);
  }

  /**
   * Only the member who owns the match may change it. Without this check, anyone holding another
   * member's match id could change it and, below, send an interest (and email) in that member's name.
   */
  async updateStatus(id: string, status: string, domain: string, userId: string) {
    const match = await this.matchRepo.findOne({ where: { id, userId } });
    if (!match) throw new NotFoundException('Match not found');

    match.status = status;
    if (status === 'shortlisted')
      match.currentStep = Math.max(match.currentStep, 1);
    if (status === 'interested')
      match.currentStep = Math.max(match.currentStep, 2);
    if (status === 'connected') match.currentStep = 3;

    const response = await this.matchRepo.save(match);

    const interest = await this.interestRepo.findOne({
      where: [
        { fromUserId: response.userId, toUserId: response.matchedUserId },
        { fromUserId: response.matchedUserId, toUserId: response.userId },
      ],
    });

    if (!interest) {
      const newInterest = this.interestRepo.create({
        fromUserId: response.userId,
        toUserId: response.matchedUserId,
        message:
          'I would love to connect and get to know you better. Looking forward to hearing from you!',
      });
      //this.interestRepo.save(newInterest);
      await this.interestService.send(
        response.userId,
        response.matchedUserId,
        'I would love to connect and get to know you better. Looking forward to hearing from you!',
        domain,
      );
    }

    // `Match` loads both users eagerly; never return their account rows as stored.
    return { ...response, user: toSafeUser(response.user), matchedUser: toSafeUser(response.matchedUser) };
  }

  private computeCompatibility(userProfile: Profile, candidate: Profile) {
    const breakdown = {
      lifestyle: this.randomScore(60, 98),
      education: this.scoreEducation(userProfile, candidate),
      location: this.scoreLocation(userProfile, candidate),
      familyValues: this.scoreFamilyValues(userProfile, candidate),
      interests: this.randomScore(55, 95),
      career: this.randomScore(60, 95),
      emotional: this.randomScore(65, 98),
    };

    const weights = {
      lifestyle: 0.15,
      education: 0.15,
      location: 0.1,
      familyValues: 0.2,
      interests: 0.15,
      career: 0.1,
      emotional: 0.15,
    };
    const total = Math.round(
      Object.entries(breakdown).reduce(
        (sum, [key, val]) =>
          sum + val * (weights[key as keyof typeof weights] || 0.1),
        0,
      ),
    );

    const badges = this.generateBadges(breakdown);
    const explanation = this.generateExplanation(total, breakdown, candidate);

    return { total, breakdown, badges, explanation };
  }

  private scoreEducation(a: Profile, b: Profile): number {
    return a.educationLevel === b.educationLevel
      ? this.randomScore(80, 98)
      : this.randomScore(50, 80);
  }

  private scoreLocation(a: Profile, b: Profile): number {
    if (a.city === b.city) return this.randomScore(85, 98);
    if (a.state === b.state) return this.randomScore(65, 85);
    return this.randomScore(40, 65);
  }

  private scoreFamilyValues(a: Profile, b: Profile): number {
    return a.familyType === b.familyType
      ? this.randomScore(75, 98)
      : this.randomScore(50, 75);
  }

  private randomScore(min: number, max: number): number {
    return Math.round(min + Math.random() * (max - min));
  }

  private generateBadges(breakdown: Record<string, number>) {
    const badges: { label: string; icon: string; score: number }[] = [];
    if (breakdown.familyValues >= 80)
      badges.push({
        label: 'Family Aligned',
        icon: 'family_restroom',
        score: breakdown.familyValues,
      });
    if (breakdown.education >= 80)
      badges.push({
        label: 'Edu Match',
        icon: 'school',
        score: breakdown.education,
      });
    if (breakdown.location >= 80)
      badges.push({
        label: 'Nearby',
        icon: 'location_on',
        score: breakdown.location,
      });
    if (breakdown.emotional >= 85)
      badges.push({
        label: 'Soul Connect',
        icon: 'psychology',
        score: breakdown.emotional,
      });
    if (breakdown.lifestyle >= 85)
      badges.push({
        label: 'Lifestyle Sync',
        icon: 'spa',
        score: breakdown.lifestyle,
      });
    return badges;
  }

  private generateExplanation(
    total: number,
    breakdown: Record<string, number>,
    candidate: Profile,
  ): string {
    const best = Object.entries(breakdown).sort(([, a], [, b]) => b - a)[0];
    const labels: Record<string, string> = {
      lifestyle: 'lifestyle compatibility',
      education: 'educational alignment',
      location: 'geographic proximity',
      familyValues: 'family values match',
      interests: 'shared interests',
      career: 'career compatibility',
      emotional: 'emotional resonance',
    };
    return `${total}% overall match with ${candidate.firstName}. Strong ${labels[best[0]] || best[0]} at ${best[1]}%.`;
  }

  /* 
  Hybrid formatting approach: for lists of matches, we use formatMatches to include profile summaries. For single match retrieval, we use formatMatch to provide detailed profile info. This optimizes performance while ensuring rich data where needed.
  */

  async enrichWithAI(
    userProfile: Profile,
    candidate: Profile,
    baseScores: { total: number; breakdown: Record<string, number> },
  ): Promise<{ explanation: string; badges: Badge[] }> {
    try {
      const response = await this.anthropic.messages.create({
        model: 'claude-haiku-4-5', // ← use Haiku: 10x cheaper, fast enough
        max_tokens: 200,
        messages: [
          {
            role: 'user',
            content: `
  Matrimony match scored ${baseScores.total}%.
  Person A: ${userProfile.age}yr ${userProfile.religion}, 
    ${userProfile.educationLevel}, ${userProfile.educationField}, ${userProfile.workingStatus}, ${userProfile.city}.
  Person B: ${candidate.age}yr ${candidate.religion}, 
    ${candidate.educationLevel}, ${candidate.educationField}, ${candidate.workingStatus}, ${candidate.city}.
  Scores: ${JSON.stringify(baseScores.breakdown)}.
  
  Return ONLY JSON:
  {
    "explanation": "<one warm, specific sentence about why they match>",
    "badges": [{"label":"...", "icon":"...",  "score": number}]  // max 3 badges
  }
    
  make sure you add the close tags like }, ] whereever it is required to make the putput as json format.`,
          },
        ],
      });

      const text =
        response.content[0].type === 'text' ? response.content[0].text : '';
      let content = text
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      console.log('AI enrichment response:', content);
      return JSON.parse(content);
    } catch (error) {
      // AI failure must never break matching
      console.error('AI enrichment failed:', error);
      return {
        explanation: `${baseScores.total}% compatibility based on shared values and background.`,
        badges: generateBadges(baseScores.breakdown),
      };
    }
  }

  //End of hybrid formatting approach

  private buildHoroscopePromptRegular(bride: any, groom: any) {
    const systemPrompt = `You are a world-class Vedic Astrology Expert with deep expertise in Kundli matching, Ashtakoot analysis, and Dosha assessment for matrimonial compatibility.
                          Analyze the horoscope details provided and return ONLY a single valid JSON object — no markdown, no commentary, no text outside the JSON.
                          Use balanced, constructive language. Avoid fear-based predictions. All scores must be integers.`;
    const userPrompt = `Act as a Vedic Astrology Expert for Aurora Matrimony.

        Perform a full 11-feature horoscope compatibility analysis for the two individuals below and return the result as a single JSON object matching the exact structure provided.
        {
          "bride": {
            "name": "${bride.name}",
            "gender": "${bride.gender ?? 'Not provided'}",
            "dateOfBirth": "${bride.dateOfBirth ?? 'Not provided'}",
            "timeOfBirth": "${bride.timeOfBirth ?? 'Not provided'}",
            "placeOfBirth": "${bride.placeOfBirth ?? 'Not provided'}",
            "rashi": "${bride.rashi ?? 'Not provided'}",
            "nakshatra": "${bride.nakshatra ?? 'Not provided'}",
            "manglikStatus": "${bride.manglikStatus ?? 'Not provided'}"
          },
          "groom": {
            "name": "${groom.name}",
            "gender": "${groom.gender ?? 'Not provided'}",
            "dateOfBirth": "${groom.dateOfBirth ?? 'Not provided'}",
            "timeOfBirth": "${groom.timeOfBirth ?? 'Not provided'}",
            "placeOfBirth": "${groom.placeOfBirth ?? 'Not provided'}",
            "rashi": "${groom.rashi ?? 'Not provided'}",
            "nakshatra": "${groom.nakshatra ?? 'Not provided'}",
            "manglikStatus": "${groom.manglikStatus ?? 'Not provided'}"
          }
        }
        === INSTRUCTIONS ===

        FEATURE 1 — Kundli Matching (Ashtakoot):
        Calculate all 8 gunas. Assign scores. Compute total out of 36 and compatibility percentage.
        Compatibility categories: Highly Compatible (>31), Compatible (26-31), Moderately Compatible (18-25), Needs Understanding (12-17), Challenging Match (<12).

        FEATURE 2 — Dosha Analysis:
        Detect Manglik, Nadi, Bhakoot, Kaal Sarp, and Shani doshas. For each: detected status, severity, marriage impact, and remedies array. Use balanced, constructive language only.

        FEATURE 3 — Planetary Compatibility:
        For each of the 9 planets, provide both persons' placements and a compatibility summary.
        Analyse 7 aspects: emotional, communication, marriageStability, romance, familyValues, personality, financial — each with a percentage score and explanation.
        Provide marriage prospects text and a confidence score (0-100).

        FEATURE 4 — Compatibility Dashboard:
        Convert all findings into user-friendly relationship insights.
        Provide overall score (0-100), category, and a plain-language summary.
        Then score each of the 7 aspects (emotional, communication, romance, marriageStability, familyValues, financial, personality) with a % and explanation.

        FEATURE 5 — Match Strengths:
        Generate 5-10 concise strength statements (plain strings, no symbols).

        FEATURE 6 — Areas for Mutual Understanding:
        Generate 3-5 constructive, non-negative observations (plain strings).

        FEATURE 7 — AI Match Summary:
        Write a premium matrimony-style paragraph summary (3-5 sentences). Non-technical, user-friendly.

        FEATURE 8 — Side-by-Side Comparison:
        Return both persons' key astrological profile fields for direct comparison.

        FEATURE 9 — Advanced Astrology Details:
        Return all 9 planet positions for both persons, house placements, and Navamsa / Nakshatra / Rasi analyses.

        FEATURE 10 — Final Recommendation:
        Choose one category: "Excellent Match" | "Highly Recommended Match" | "Strong Match" | "Good Match" | "Moderate Match" | "Requires Further Consideration".
        Provide a 2-3 sentence justification.

        Return ONLY this JSON structure (fill every field — do not omit any key):
        {
          "kundliMatching": {
            "varna":       { "score": 0, "maxScore": 1, "description": "" },
            "vashya":      { "score": 0, "maxScore": 2, "description": "" },
            "tara":        { "score": 0, "maxScore": 3, "description": "" },
            "yoni":        { "score": 0, "maxScore": 4, "description": "" },
            "grahaMaitri": { "score": 0, "maxScore": 5, "description": "" },
            "gana":        { "score": 0, "maxScore": 6, "description": "" },
            "bhakoot":     { "score": 0, "maxScore": 7, "description": "" },
            "nadi":        { "score": 0, "maxScore": 8, "description": "" },
            "totalScore": 0, "maxScore": 36, "compatibilityPercentage": 0, "compatibilityCategory": ""
          },
          "doshaAnalysis": {
            "manglik":  { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
            "nadi":     { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
            "bhakoot":  { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
            "kaalSarp": { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
            "shani":    { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] }
          },
          
          "compatibilityDashboard": {
            "overallScore": 0, "category": "", "summary": "",
            "emotional":         { "score": 0, "explanation": "" },
            "communication":     { "score": 0, "explanation": "" },
            "romance":           { "score": 0, "explanation": "" },
            "marriageStability": { "score": 0, "explanation": "" },
            "familyValues":      { "score": 0, "explanation": "" },
            "financial":         { "score": 0, "explanation": "" },
            "personality":       { "score": 0, "explanation": "" }
          },
          "matchStrengths": [],
          "areasForUnderstanding": [],
          "aiMatchSummary": "",
          "sideByComparison": {
            "personOne": { "name": "", "rasi": "", "nakshatra": "", "lagna": "", "gunaScore": 0, "manglikStatus": "", "doshas": [], "compatibilityScore": 0 },
            "personTwo": { "name": "", "rasi": "", "nakshatra": "", "lagna": "", "gunaScore": 0, "manglikStatus": "", "doshas": [], "compatibilityScore": 0 }
          },
          "advancedAstrologyDetails": {
            "navamsaAnalysis":  { "personOne": "", "personTwo": "" },
            "nakshatraAnalysis":{ "personOne": "", "personTwo": "" },
            "rasiAnalysis":     { "personOne": "", "personTwo": "" }
          },
          "finalRecommendation": { "category": "", "justification": "" }
        }`;

    return { systemPrompt, userPrompt };
  }

  private buildHoroscopePromptDocument(bride: any, groom: any) {
    const systemPrompt = `You are a world-class Vedic Astrology Expert with deep expertise in Kundli matching, Ashtakoot analysis, and Dosha assessment for matrimonial compatibility.
      Analyze the horoscope details provided and return ONLY a single valid JSON object — no markdown, no commentary, no text outside the JSON.
      Use balanced, constructive language. Avoid fear-based predictions. All scores must be integers.`;

    const userPrompt = `Act as a Vedic Astrology Expert for Aurora Matrimony.

      Perform a full 11-feature horoscope compatibility analysis for the two individuals below and return the result as a single JSON object matching the exact structure provided.

      {
        "bride": {
          "name": "${bride.name}",
          "gender": "${bride.gender ?? 'Not provided'}",
          "dateOfBirth": "${bride.dateOfBirth ?? 'Not provided'}",
          "timeOfBirth": "${bride.timeOfBirth ?? 'Not provided'}",
          "placeOfBirth": "${bride.placeOfBirth ?? 'Not provided'}",
          "rashi": "${bride.rashi ?? 'Not provided'}",
          "nakshatra": "${bride.nakshatra ?? 'Not provided'}",
          "manglikStatus": "${bride.manglikStatus ?? 'Not provided'}",
          "documentUrl": "${bride.documentUrl ?? 'Not provided'}"
        },
        "groom": {
          "name": "${groom.name}",
          "gender": "${groom.gender ?? 'Not provided'}",
          "dateOfBirth": "${groom.dateOfBirth ?? 'Not provided'}",
          "timeOfBirth": "${groom.timeOfBirth ?? 'Not provided'}",
          "placeOfBirth": "${groom.placeOfBirth ?? 'Not provided'}",
          "rashi": "${groom.rashi ?? 'Not provided'}",
          "nakshatra": "${groom.nakshatra ?? 'Not provided'}",
          "manglikStatus": "${groom.manglikStatus ?? 'Not provided'}",
          "documentUrl": "${groom.documentUrl ?? 'Not provided'}"
        }
      }
              
      === INSTRUCTIONS ===
      The Horoscope Doc image/pdf contains two horoscope charts:

      1. RASI chart (ராசி)
      2. NAVAMSAM / AMSAM chart (நவாம்சம்)

      Tasks:

      1. Locate both horoscope charts.
      2. Read all Tamil, English, or mixed-language planet names inside each box.
      3. Identify the planet abbreviations and convert them to English names.
      4. Record the positions of all planets in both the RASI and NAVAMSAM charts.
      5. Note any special configurations or yogas present in the charts.

      FEATURE 1 — Horoscope Generation:
      Generate Birth Chart, Navamsa Chart, Lagna, Rasi, Nakshatra, and all 9 planet positions for each person.

      FEATURE 2 — Kundli Matching (Ashtakoot):
      Calculate all 8 gunas. Assign scores. Compute total out of 36 and compatibility percentage.
      Compatibility categories: Highly Compatible (>31), Compatible (26-31), Moderately Compatible (18-25), Needs Understanding (12-17), Challenging Match (<12).

      FEATURE 3 — Dosha Analysis:
      Detect Manglik, Nadi, Bhakoot, Kaal Sarp, and Shani doshas. For each: detected status, severity, marriage impact, and remedies array. Use balanced, constructive language only.

      FEATURE 4 — Planetary Compatibility:
      For each of the 9 planets, provide both persons' placements and a compatibility summary.
      Analyse 7 aspects: emotional, communication, marriageStability, romance, familyValues, personality, financial — each with a percentage score and explanation.
      Provide marriage prospects text and a confidence score (0-100).

      FEATURE 5 — Compatibility Dashboard:
      Convert all findings into user-friendly relationship insights.
      Provide overall score (0-100), category, and a plain-language summary.
      Then score each of the 7 aspects (emotional, communication, romance, marriageStability, familyValues, financial, personality) with a % and explanation.

      FEATURE 6 — Match Strengths:
      Generate 5-10 concise strength statements (plain strings, no symbols).

      FEATURE 7 — Areas for Mutual Understanding:
      Generate 3-5 constructive, non-negative observations (plain strings).

      FEATURE 8 — AI Match Summary:
      Write a premium matrimony-style paragraph summary (3-5 sentences). Non-technical, user-friendly.

      FEATURE 9 — Side-by-Side Comparison:
      Return both persons' key astrological profile fields for direct comparison.

      FEATURE 10 — Advanced Astrology Details:
      Return all 9 planet positions for both persons, house placements, and Navamsa / Nakshatra / Rasi analyses.

      FEATURE 11 — Final Recommendation:
      Choose one category: "Excellent Match" | "Highly Recommended Match" | "Strong Match" | "Good Match" | "Moderate Match" | "Requires Further Consideration".
      Provide a 2-3 sentence justification.

      Return ONLY this JSON structure (fill every field — do not omit any key):
      {
        "horoscopeGeneration": {
          "personOne": {
            "lagna": "", "rasi": "", "nakshatra": "", "navamsaLagna": "", "birthChart": "",
            "planetPositions": { "sun": "", "moon": "", "mars": "", "mercury": "", "jupiter": "", "venus": "", "saturn": "", "rahu": "", "ketu": "" },
            "housePlacements": {}
          },
          "personTwo": {
            "lagna": "", "rasi": "", "nakshatra": "", "navamsaLagna": "", "birthChart": "",
            "planetPositions": { "sun": "", "moon": "", "mars": "", "mercury": "", "jupiter": "", "venus": "", "saturn": "", "rahu": "", "ketu": "" },
            "housePlacements": {}
          }
        },
        "kundliMatching": {
          "varna":       { "score": 0, "maxScore": 1, "description": "" },
          "vashya":      { "score": 0, "maxScore": 2, "description": "" },
          "tara":        { "score": 0, "maxScore": 3, "description": "" },
          "yoni":        { "score": 0, "maxScore": 4, "description": "" },
          "grahaMaitri": { "score": 0, "maxScore": 5, "description": "" },
          "gana":        { "score": 0, "maxScore": 6, "description": "" },
          "bhakoot":     { "score": 0, "maxScore": 7, "description": "" },
          "nadi":        { "score": 0, "maxScore": 8, "description": "" },
          "totalScore": 0, "maxScore": 36, "compatibilityPercentage": 0, "compatibilityCategory": ""
        },
        "doshaAnalysis": {
          "manglik":  { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
          "nadi":     { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
          "bhakoot":  { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
          "kaalSarp": { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] },
          "shani":    { "detected": false, "severity": "", "marriageImpact": "", "remedies": [] }
        },
        "planetaryCompatibility": {
          "planets": {
            "sun":     { "personOne": "", "personTwo": "", "compatibility": "" },
            "moon":    { "personOne": "", "personTwo": "", "compatibility": "" },
            "mars":    { "personOne": "", "personTwo": "", "compatibility": "" },
            "mercury": { "personOne": "", "personTwo": "", "compatibility": "" },
            "jupiter": { "personOne": "", "personTwo": "", "compatibility": "" },
            "venus":   { "personOne": "", "personTwo": "", "compatibility": "" },
            "saturn":  { "personOne": "", "personTwo": "", "compatibility": "" },
            "rahu":    { "personOne": "", "personTwo": "", "compatibility": "" },
            "ketu":    { "personOne": "", "personTwo": "", "compatibility": "" }
          },
          "aspects": {
            "emotional":        { "score": 0, "explanation": "" },
            "communication":    { "score": 0, "explanation": "" },
            "marriageStability":{ "score": 0, "explanation": "" },
            "romance":          { "score": 0, "explanation": "" },
            "familyValues":     { "score": 0, "explanation": "" },
            "personality":      { "score": 0, "explanation": "" },
            "financial":        { "score": 0, "explanation": "" }
          },
          "marriageProspects": "", "confidenceScore": 0
        },
        "compatibilityDashboard": {
          "overallScore": 0, "category": "", "summary": "",
          "emotional":         { "score": 0, "explanation": "" },
          "communication":     { "score": 0, "explanation": "" },
          "romance":           { "score": 0, "explanation": "" },
          "marriageStability": { "score": 0, "explanation": "" },
          "familyValues":      { "score": 0, "explanation": "" },
          "financial":         { "score": 0, "explanation": "" },
          "personality":       { "score": 0, "explanation": "" }
        },
        "matchStrengths": [],
        "areasForUnderstanding": [],
        "aiMatchSummary": "",
        "sideByComparison": {
          "personOne": { "name": "", "rasi": "", "nakshatra": "", "lagna": "", "gunaScore": 0, "manglikStatus": "", "doshas": [], "compatibilityScore": 0 },
          "personTwo": { "name": "", "rasi": "", "nakshatra": "", "lagna": "", "gunaScore": 0, "manglikStatus": "", "doshas": [], "compatibilityScore": 0 }
        },
        "advancedAstrologyDetails": {
          "planetPositions": {
            "sun":     { "personOne": "", "personTwo": "" },
            "moon":    { "personOne": "", "personTwo": "" },
            "mars":    { "personOne": "", "personTwo": "" },
            "mercury": { "personOne": "", "personTwo": "" },
            "jupiter": { "personOne": "", "personTwo": "" },
            "venus":   { "personOne": "", "personTwo": "" },
            "saturn":  { "personOne": "", "personTwo": "" },
            "rahu":    { "personOne": "", "personTwo": "" },
            "ketu":    { "personOne": "", "personTwo": "" }
          },
          "housePlacements":  { "personOne": {}, "personTwo": {} },
          "navamsaAnalysis":  { "personOne": "", "personTwo": "" },
          "nakshatraAnalysis":{ "personOne": "", "personTwo": "" },
          "rasiAnalysis":     { "personOne": "", "personTwo": "" }
        },
        "finalRecommendation": { "category": "", "justification": "" }
      }`;
    return { systemPrompt, userPrompt };
  }

  private formatMatches(
    matches: Match[],
    interestStatusMap?: Map<string, string>,
    trustIndicatorMap?: Map<string, string>,
  ) {
    return matches.map((m) =>
      this.formatMatch(
        m,
        interestStatusMap?.get(m.matchedUserId),
        trustIndicatorMap?.get(m.matchedUserId),
      ),
    );
  }

  private formatMatch(
    match: Match,
    interestStatus?: string,
    trustIndicator?: string,
  ) {
    const profile = match.matchedUser?.profile;
    return {
      // Another member's account: strip email, verification code, temp_guid and other secrets.
      user: toSafeUser(match.matchedUser),
      id: match.id,
      matchPercentage: match.matchPercentage,
      compatibilityBreakdown: match.compatibilityBreakdown,
      explanationText: match.explanationText,
      badges: match.badges,
      status: match.status,
      interestStatus: interestStatus ?? null,
      // GREEN_FLAG | YELLOW_FLAG | RED_FLAG — based on how often the matched
      // profile was edited in the last 14 days. Null when not evaluated.
      trustIndicator: trustIndicator ?? null,
      isMobileVerified: match.matchedUser?.isMobileVerified ?? false,
      currentStep: match.currentStep,
      suggestedAt: match.suggestedAt,
      matchedUserId: match.matchedUserId,
      userId: match.userId,
      profile: profile
        ? {
            userId: profile.id,
            firstName: profile.firstName,
            lastName: profile.lastName,
            age: profile.age,
            gender: profile.gender,
            religion: profile.religion,
            motherTongue: profile.motherTongue,
            height: profile.height,
            aboutMe: profile.aboutMe,
            voiceIntroductionUrl: profile.voiceIntroductionUrl ?? '',
            videoIntroUrl: profile.videoIntroUrl ?? '',
            location: {
              city: profile.city,
              state: profile.state,
              country: profile.country,
              willingToRelocate: profile.willingToRelocate,
            },
            education: {
              level: profile.educationLevel,
              field: profile.educationField,
              institution: profile.institution,
            },
            occupation: {
              title: profile.occupationTitle,
              company: profile.company,
              annualIncome: profile.annualIncome,
              workingStatus: profile.workingStatus,
            },
            familyDetails: {
              familyType: profile.familyType,
              fatherOccupation: profile.fatherOccupation,
              motherOccupation: profile.motherOccupation,
              siblings: profile.siblings,
              familyValues: profile.familyValues,
            },
            photos: (profile.photos || []).map((ph) => ({
              id: ph.id,
              url: ph.url,
              isPrimary: ph.isPrimary,
              isVerified: ph.isVerified,
            })),
          }
        : null,
    };
  }
}

/** A birth-date reading and the id of its saved row (null when it could not be saved). */
interface SavedBirthDateMatch {
  id: string | null;
  value: HoroscopeMatchResult;
}

/** Cached horoscope result for one pair (see MatchesService.getCachedHoroscopeSummaries). */
export interface CachedHoroscopeSummary {
  /** analyzed: a valid cached report exists · not_analyzed: both have birth details, no report yet · not_available: birth details missing */
  status: 'analyzed' | 'not_analyzed' | 'not_available';
  totalScore?: number;
  maxScore?: number;
  /** The report's own recommendation category (e.g. "Excellent Match"). */
  category?: string;
}
