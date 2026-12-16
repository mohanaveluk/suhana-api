/**
 * Personalised theming — the only values the API accepts and stores.
 *
 * The colours themselves live in the Angular app (`features/preferences/themes/theme.config.ts`);
 * the database keeps only these ids. Keep this file in step with that config: adding a theme
 * means adding its id here AND its definition there; retiring one means mapping it in
 * LEGACY_NAVIGATION_THEME_MAP (here and there) so no user is ever left with an invalid theme.
 */
export const NAVIGATION_THEME_IDS = [
  // The original Aurora look — the default.
  'aurora-classic',
  'aurora-signature',
  'sapphire-elegance',
  'turquoise-royale',
  'lavender-romance',
  'blush-celebration',
  'emerald-luxe',
  'midnight-sapphire',
  'champagne-luxe',
  'peacock-heritage',
  'obsidian-silver',
  // Classic collection (the first theme set), kept alongside the ten.
  'royal-plum',
  'rosewood-elegance',
  'emerald-heritage',
  'peacock-teal',
  'terracotta-grace',
  'midnight-royal',
  'mocha-champagne',
] as const;
export type NavigationThemeId = (typeof NAVIGATION_THEME_IDS)[number];

/**
 * Retired id → successor. Empty today: every id ever stored is still an approved theme.
 * When a theme is retired, map it here AND in the app's LEGACY_THEME_ID_MAP, and add a
 * migration that rewrites stored rows. Reads and writes already apply this map.
 */
export const LEGACY_NAVIGATION_THEME_MAP: Readonly<Record<string, NavigationThemeId>> = {};
export const LEGACY_NAVIGATION_THEME_IDS = Object.keys(LEGACY_NAVIGATION_THEME_MAP);

export const APPEARANCE_MODES = ['light', 'dark', 'system'] as const;
export type AppearanceMode = (typeof APPEARANCE_MODES)[number];

export const DEFAULT_NAVIGATION_THEME: NavigationThemeId = 'aurora-classic';
export const DEFAULT_APPEARANCE_MODE: AppearanceMode = 'system';

export const isNavigationThemeId = (v: unknown): v is NavigationThemeId =>
  typeof v === 'string' && (NAVIGATION_THEME_IDS as readonly string[]).includes(v);
export const isAppearanceMode = (v: unknown): v is AppearanceMode =>
  typeof v === 'string' && (APPEARANCE_MODES as readonly string[]).includes(v);

/** Approved ids pass, retired ids map to their successor, anything else → null. */
export function normalizeNavigationThemeId(v: unknown): NavigationThemeId | null {
  if (isNavigationThemeId(v)) return v;
  if (typeof v === 'string' && LEGACY_NAVIGATION_THEME_MAP[v]) return LEGACY_NAVIGATION_THEME_MAP[v];
  return null;
}
