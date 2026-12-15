import { DEFAULT_THESIS_TAGS } from './trade';

export type ThemePreference = 'system' | 'dark' | 'oled' | 'light';
export type AccentId = 'teal' | 'emerald' | 'ocean' | 'violet' | 'amber' | 'rose';
export type TextSizePreference = 'compact' | 'normal' | 'large';
export type HoldingsSortMode = 'sell_date' | 'best_pnl' | 'newest';
export type SellHorizonMonths = 1 | 3 | 6 | 12 | 24;

export interface UserSettings {
  theme: ThemePreference;
  accent: AccentId;
  textSize: TextSizePreference;
  hideAmounts: boolean;
  defaultSellHorizonMonths: SellHorizonMonths;
  defaultReminderEnabled: boolean;
  reminderHour: number; // 0..23 local hour
  defaultSort: HoldingsSortMode;
  thesisTags: string[];
  displayName: string;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'system',
  accent: 'teal',
  textSize: 'normal',
  hideAmounts: false,
  defaultSellHorizonMonths: 6,
  defaultReminderEnabled: true,
  reminderHour: 9,
  defaultSort: 'sell_date',
  thesisTags: [...DEFAULT_THESIS_TAGS],
  displayName: '',
};

export const TEXT_SCALE_FACTORS: Record<TextSizePreference, number> = {
  compact: 0.92,
  normal: 1.0,
  large: 1.12,
};

export const REMINDER_HOUR_OPTIONS = [
  { hour: 8, label: '8:00 AM' },
  { hour: 9, label: '9:00 AM' },
  { hour: 12, label: '12:00 PM' },
  { hour: 18, label: '6:00 PM' },
  { hour: 21, label: '9:00 PM (Pre-US Open)' },
] as const;

const VALID_THEMES = new Set<ThemePreference>(['system', 'dark', 'oled', 'light']);
const VALID_ACCENTS = new Set<AccentId>([
  'teal',
  'emerald',
  'ocean',
  'violet',
  'amber',
  'rose',
]);
const VALID_TEXT_SIZES = new Set<TextSizePreference>(['compact', 'normal', 'large']);
const VALID_SORTS = new Set<HoldingsSortMode>(['sell_date', 'best_pnl', 'newest']);
const VALID_HORIZONS = new Set<SellHorizonMonths>([1, 3, 6, 12, 24]);

export function normalizeUserSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_USER_SETTINGS, thesisTags: [...DEFAULT_USER_SETTINGS.thesisTags] };
  }
  const r = raw as Record<string, unknown>;

  const theme = VALID_THEMES.has(r.theme as ThemePreference)
    ? (r.theme as ThemePreference)
    : DEFAULT_USER_SETTINGS.theme;

  const accent = VALID_ACCENTS.has(r.accent as AccentId)
    ? (r.accent as AccentId)
    : DEFAULT_USER_SETTINGS.accent;

  const textSize = VALID_TEXT_SIZES.has(r.textSize as TextSizePreference)
    ? (r.textSize as TextSizePreference)
    : DEFAULT_USER_SETTINGS.textSize;

  const defaultSort = VALID_SORTS.has(r.defaultSort as HoldingsSortMode)
    ? (r.defaultSort as HoldingsSortMode)
    : DEFAULT_USER_SETTINGS.defaultSort;

  const horizonNum = Number(r.defaultSellHorizonMonths) as SellHorizonMonths;
  const defaultSellHorizonMonths = VALID_HORIZONS.has(horizonNum)
    ? horizonNum
    : DEFAULT_USER_SETTINGS.defaultSellHorizonMonths;

  const rawHour = Number(r.reminderHour);
  const reminderHour =
    Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23
      ? rawHour
      : DEFAULT_USER_SETTINGS.reminderHour;

  let thesisTags = [...DEFAULT_USER_SETTINGS.thesisTags];
  if (Array.isArray(r.thesisTags)) {
    const cleaned = Array.from(
      new Set(
        r.thesisTags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim())
          .filter((t) => t.length > 0 && t.length <= 32)
      )
    );
    if (cleaned.length > 0) thesisTags = cleaned;
  }

  return {
    theme,
    accent,
    textSize,
    hideAmounts: Boolean(r.hideAmounts),
    defaultSellHorizonMonths,
    defaultReminderEnabled:
      typeof r.defaultReminderEnabled === 'boolean'
        ? r.defaultReminderEnabled
        : DEFAULT_USER_SETTINGS.defaultReminderEnabled,
    reminderHour,
    defaultSort,
    thesisTags,
    displayName:
      typeof r.displayName === 'string' ? r.displayName.trim().slice(0, 40) : '',
  };
}
