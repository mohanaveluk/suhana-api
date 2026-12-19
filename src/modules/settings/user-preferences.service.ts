import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserPreferences } from './entity/user-preferences.entity';
import { PreferencesResponseDto, UpdatePreferencesDto } from './dto/preferences.dto';
import { isReportLanguage } from '../../shared/astrology/astrology-terms';
import {
  DEFAULT_APPEARANCE_MODE, DEFAULT_NAVIGATION_THEME, isAppearanceMode, normalizeNavigationThemeId,
} from './preferences/preferences.constants';

/**
 * Per-user appearance preferences (navigation theme + light/dark/system).
 * The caller's user id always comes from the JWT (controller) — never from the body.
 */
@Injectable()
export class UserPreferencesService {
  constructor(
    @InjectRepository(UserPreferences)
    private readonly repo: Repository<UserPreferences>,
  ) {}

  /** The saved report language, or null when never chosen. */
  async reportLanguage(userId: string): Promise<string | null> {
    const row = await this.repo.findOne({ where: { userId }, select: ['id', 'reportLanguage'] });
    return isReportLanguage(row?.reportLanguage) ? row!.reportLanguage : null;
  }

  /** Saved preferences, or the defaults when the user has none (no row is created). */
  async get(userId: string): Promise<PreferencesResponseDto> {
    const row = await this.repo.findOne({ where: { userId } });
    return this.toResponse(row);
  }

  /**
   * Partial update. One atomic `INSERT … ON DUPLICATE KEY UPDATE` keyed on the unique
   * user_id, so two concurrent first saves can't create two rows or fail on the unique
   * index; only the supplied columns are overwritten. Returns what is now stored.
   */
  async update(userId: string, dto: UpdatePreferencesDto): Promise<PreferencesResponseDto> {
    const patch: Partial<Pick<UserPreferences, 'navigationTheme' | 'appearanceMode' | 'reportLanguage'>> = {};
    // Retired ids from an old client are stored as their successor, never as-is.
    if (dto.navigationTheme != null) {
      const id = normalizeNavigationThemeId(dto.navigationTheme);
      if (id) patch.navigationTheme = id;
    }
    if (dto.appearanceMode != null) patch.appearanceMode = dto.appearanceMode;
    if (isReportLanguage(dto.reportLanguage)) patch.reportLanguage = dto.reportLanguage;

    const overwrite: string[] = [];
    if (patch.navigationTheme !== undefined) overwrite.push('navigation_theme');
    if (patch.appearanceMode !== undefined) overwrite.push('appearance_mode');
    if (patch.reportLanguage !== undefined) overwrite.push('report_language');
    if (!overwrite.length) return this.get(userId);

    await this.repo
      .createQueryBuilder()
      .insert()
      .into(UserPreferences)
      .values({
        userId,
        navigationTheme: patch.navigationTheme ?? DEFAULT_NAVIGATION_THEME,
        appearanceMode: patch.appearanceMode ?? DEFAULT_APPEARANCE_MODE,
        reportLanguage: patch.reportLanguage ?? null,
      })
      .orUpdate(overwrite, ['user_id'])
      .updateEntity(false)
      .execute();

    return this.get(userId);
  }

  private toResponse(row: UserPreferences | null): PreferencesResponseDto {
    return {
      // Retired ids map to their successor; anything unrecognised falls back to the default.
      navigationTheme: normalizeNavigationThemeId(row?.navigationTheme) ?? DEFAULT_NAVIGATION_THEME,
      appearanceMode: isAppearanceMode(row?.appearanceMode) ? row!.appearanceMode as any : DEFAULT_APPEARANCE_MODE,
      reportLanguage: isReportLanguage(row?.reportLanguage) ? row!.reportLanguage : null,
      updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
    };
  }
}
