import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { REPORT_LANGUAGE_CODES } from '../../../shared/astrology/astrology-terms';
import {
  APPEARANCE_MODES, AppearanceMode, LEGACY_NAVIGATION_THEME_IDS, NAVIGATION_THEME_IDS, NavigationThemeId,
} from '../preferences/preferences.constants';

/** Approved ids, plus retired ids (still sent by an old client) which the service maps. */
const ACCEPTED_THEME_IDS: string[] = [...NAVIGATION_THEME_IDS, ...LEGACY_NAVIGATION_THEME_IDS];

/** PATCH body — partial: send only what changed. Unknown ids / modes are rejected (400); retired ids are mapped. */
export class UpdatePreferencesDto {
  @ApiPropertyOptional({ enum: NAVIGATION_THEME_IDS, example: 'royal-plum' })
  @IsOptional()
  @IsIn(ACCEPTED_THEME_IDS, { message: 'navigationTheme must be one of the approved themes' })
  navigationTheme?: NavigationThemeId | string;

  @ApiPropertyOptional({ enum: APPEARANCE_MODES, example: 'dark' })
  @IsOptional()
  @IsIn(APPEARANCE_MODES as unknown as string[], { message: 'appearanceMode must be light, dark or system' })
  appearanceMode?: AppearanceMode;

  @ApiPropertyOptional({ enum: REPORT_LANGUAGE_CODES, example: 'ta', description: 'Language AI reports are read in' })
  @IsOptional()
  @IsIn(REPORT_LANGUAGE_CODES, { message: 'reportLanguage must be one of the supported languages' })
  reportLanguage?: string;
}

export class PreferencesResponseDto {
  @ApiProperty({ enum: NAVIGATION_THEME_IDS }) navigationTheme: NavigationThemeId;
  @ApiProperty({ enum: APPEARANCE_MODES }) appearanceMode: AppearanceMode;
  @ApiProperty({ nullable: true, enum: REPORT_LANGUAGE_CODES, description: 'null until the user picks a report language' })
  reportLanguage: string | null;
  @ApiProperty({ nullable: true, description: 'null when the user has never saved preferences (defaults)' })
  updatedAt: string | null;
}
