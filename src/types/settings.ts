import { normalizeUsTicker } from '../utils/pricing';
import { DEFAULT_THESIS_TAGS } from './trade';

export type ThemePreference = 'system' | 'dark' | 'oled' | 'light';
export type AccentId = 'teal' | 'emerald' | 'ocean' | 'violet' | 'amber' | 'rose';
export type TextSizePreference = 'compact' | 'normal' | 'large';
export type HoldingsSortMode = 'sell_date' | 'best_pnl' | 'newest';
export type SellHorizonMonths = 1 | 3 | 6 | 12 | 24;
export type ReminderLeadDays = 0 | 1 | 3 | 7;
export type DueSoonWindowDays = 7 | 14 | 30;
export type TargetUpsidePreset = null | 15 | 20 | 30 | 50;
export type ChartRangePreference = 'auto' | '1mo' | '3mo' | '6mo' | '1y';

export const CHART_RANGE_PREF_OPTIONS: { id: ChartRangePreference; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
];

export const DEFAULT_QUICK_TICKERS: string[] = [
  'AAPL',
  'NVDA',
  'MSFT',
  'AMZN',
  'TSLA',
  'SPY',
];

export const TARGET_UPSIDE_OPTIONS: { pct: TargetUpsidePreset; label: string }[] = [
  { pct: null, label: 'Manual' },
  { pct: 15, label: '+15%' },
  { pct: 20, label: '+20%' },
  { pct: 30, label: '+30%' },
  { pct: 50, label: '+50%' },
];

export interface UserSettings {
  theme: ThemePreference;
  accent: AccentId;
  textSize: TextSizePreference;
  hideAmounts: boolean;
  defaultSellHorizonMonths: SellHorizonMonths;
  defaultTargetUpsidePct: TargetUpsidePreset;
  defaultReminderEnabled: boolean;
  reminderHour: number; // 0..23 local hour
  reminderLeadDays: ReminderLeadDays;
  dueSoonWindowDays: DueSoonWindowDays;
  showChartsOnDetail: boolean;
  defaultChartRange: ChartRangePreference;
  showPortfolioAllocation: boolean;
  defaultSort: HoldingsSortMode;
  thesisTags: string[];
  quickTickers: string[];
  displayName: string;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'system',
  accent: 'teal',
  textSize: 'normal',
  hideAmounts: false,
  defaultSellHorizonMonths: 6,
  defaultTargetUpsidePct: null,
  defaultReminderEnabled: true,
  reminderHour: 9,
  reminderLeadDays: 1,
  dueSoonWindowDays: 14,
  showChartsOnDetail: true,
  defaultChartRange: 'auto',
  showPortfolioAllocation: true,
  defaultSort: 'sell_date',
  thesisTags: [...DEFAULT_THESIS_TAGS],
  quickTickers: [...DEFAULT_QUICK_TICKERS],
  displayName: '',
};

export const REMINDER_LEAD_OPTIONS: { days: ReminderLeadDays; label: string }[] = [
  { days: 0, label: 'Same day' },
  { days: 1, label: '1d before' },
  { days: 3, label: '3d before' },
  { days: 7, label: '1w before' },
];

export const DUE_SOON_OPTIONS: { days: DueSoonWindowDays; label: string }[] = [
  { days: 7, label: '7 days' },
  { days: 14, label: '14 days' },
  { days: 30, label: '30 days' },
];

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
const VALID_LEAD_DAYS = new Set<ReminderLeadDays>([0, 1, 3, 7]);
const VALID_DUE_SOON = new Set<DueSoonWindowDays>([7, 14, 30]);
const VALID_CHART_RANGES = new Set<ChartRangePreference>(['auto', '1mo', '3mo', '6mo', '1y']);
const VALID_TARGET_UPSIDE = new Set<number>([15, 20, 30, 50]);
const TICKER_REGEX = /^[A-Z]{1,6}(?:-[A-Z])?$/;

export function normalizeUserSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_USER_SETTINGS,
      thesisTags: [...DEFAULT_USER_SETTINGS.thesisTags],
      quickTickers: [...DEFAULT_USER_SETTINGS.quickTickers],
    };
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

  const rawLead = Number(r.reminderLeadDays) as ReminderLeadDays;
  const reminderLeadDays = VALID_LEAD_DAYS.has(rawLead)
    ? rawLead
    : DEFAULT_USER_SETTINGS.reminderLeadDays;

  const rawDueSoon = Number(r.dueSoonWindowDays) as DueSoonWindowDays;
  const dueSoonWindowDays = VALID_DUE_SOON.has(rawDueSoon)
    ? rawDueSoon
    : DEFAULT_USER_SETTINGS.dueSoonWindowDays;

  const defaultChartRange = VALID_CHART_RANGES.has(
    r.defaultChartRange as ChartRangePreference
  )
    ? (r.defaultChartRange as ChartRangePreference)
    : DEFAULT_USER_SETTINGS.defaultChartRange;

  const rawUpside = r.defaultTargetUpsidePct;
  const defaultTargetUpsidePct: TargetUpsidePreset =
    typeof rawUpside === 'number' && VALID_TARGET_UPSIDE.has(rawUpside)
      ? (rawUpside as TargetUpsidePreset)
      : null;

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

  let quickTickers = [...DEFAULT_USER_SETTINGS.quickTickers];
  if (Array.isArray(r.quickTickers)) {
    const cleanedTickers = Array.from(
      new Set(
        r.quickTickers
          .filter((t): t is string => typeof t === 'string')
          .map((t) => normalizeUsTicker(t))
          .filter((t) => TICKER_REGEX.test(t))
      )
    ).slice(0, 12);
    if (cleanedTickers.length > 0) quickTickers = cleanedTickers;
  }

  return {
    theme,
    accent,
    textSize,
    hideAmounts: Boolean(r.hideAmounts),
    defaultSellHorizonMonths,
    defaultTargetUpsidePct,
    defaultReminderEnabled:
      typeof r.defaultReminderEnabled === 'boolean'
        ? r.defaultReminderEnabled
        : DEFAULT_USER_SETTINGS.defaultReminderEnabled,
    reminderHour,
    reminderLeadDays,
    dueSoonWindowDays,
    showChartsOnDetail:
      typeof r.showChartsOnDetail === 'boolean'
        ? r.showChartsOnDetail
        : DEFAULT_USER_SETTINGS.showChartsOnDetail,
    defaultChartRange,
    showPortfolioAllocation:
      typeof r.showPortfolioAllocation === 'boolean'
        ? r.showPortfolioAllocation
        : DEFAULT_USER_SETTINGS.showPortfolioAllocation,
    defaultSort,
    thesisTags,
    quickTickers,
    displayName:
      typeof r.displayName === 'string' ? r.displayName.trim().slice(0, 40) : '',
  };
}
