import type { AccentId } from '../types/settings';

export interface AccentSwatch {
  id: AccentId;
  label: string;
  light: { accent: string; accentSoft: string; accentText: string };
  dark: { accent: string; accentSoft: string; accentText: string };
}

export const ACCENT_SWATCHES: AccentSwatch[] = [
  {
    id: 'teal',
    label: 'Teal',
    light: { accent: '#0D7A72', accentSoft: '#E4F7F5', accentText: '#FFFFFF' },
    dark: { accent: '#2DD4BF', accentSoft: '#103130', accentText: '#042524' },
  },
  {
    id: 'emerald',
    label: 'Emerald',
    light: { accent: '#047857', accentSoft: '#E5F7EF', accentText: '#FFFFFF' },
    dark: { accent: '#34D399', accentSoft: '#0B3025', accentText: '#03241A' },
  },
  {
    id: 'ocean',
    label: 'Ocean',
    light: { accent: '#1D4ED8', accentSoft: '#E8F0FE', accentText: '#FFFFFF' },
    dark: { accent: '#60A5FA', accentSoft: '#13284A', accentText: '#071733' },
  },
  {
    id: 'violet',
    label: 'Violet',
    light: { accent: '#6D28D9', accentSoft: '#F0EAFF', accentText: '#FFFFFF' },
    dark: { accent: '#A78BFA', accentSoft: '#25194A', accentText: '#140933' },
  },
  {
    id: 'amber',
    label: 'Gold',
    light: { accent: '#A16207', accentSoft: '#FCF4DF', accentText: '#FFFFFF' },
    dark: { accent: '#F5B942', accentSoft: '#332409', accentText: '#231602' },
  },
  {
    id: 'rose',
    label: 'Rose',
    light: { accent: '#BE123C', accentSoft: '#FCECEF', accentText: '#FFFFFF' },
    dark: { accent: '#FB7185', accentSoft: '#3A1320', accentText: '#2B0611' },
  },
];

export const Palette = {
  light: {
    bg: '#F3F5F8',
    surface: '#FFFFFF',
    surfaceAlt: '#EEF2F6',
    border: '#E2E8F0',
    text: '#0B1324',
    textSecondary: '#475569',
    textMuted: '#5B6B82',
    accent: '#0D7A72',
    accentSoft: '#E4F7F5',
    accentText: '#FFFFFF',
    profit: '#047857',
    profitBg: '#E6F9F0',
    loss: '#BE123C',
    lossBg: '#FFEBEF',
    warning: '#B45309',
    warningBg: '#FEF5E0',
    earnings: '#6D28D9',
    earningsBg: '#F1EBFE',
    dividend: '#0369A1',
    dividendBg: '#E8F6FE',
    tabBar: '#FFFFFF',
  },
  dark: {
    bg: '#090C10',
    surface: '#11161F',
    surfaceAlt: '#18202C',
    border: '#232E3F',
    text: '#F4F7FB',
    textSecondary: '#9AA8BE',
    textMuted: '#8393AC',
    accent: '#2DD4BF',
    accentSoft: '#103130',
    accentText: '#042524',
    profit: '#34D399',
    profitBg: '#0A2920',
    loss: '#FB7185',
    lossBg: '#331019',
    warning: '#FBBF24',
    warningBg: '#2E1E06',
    earnings: '#C4B5FD',
    earningsBg: '#241645',
    dividend: '#7DD3FC',
    dividendBg: '#0C293D',
    tabBar: '#0D1117',
  },
} as const;

export interface AppColors {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  profit: string;
  profitBg: string;
  loss: string;
  lossBg: string;
  warning: string;
  warningBg: string;
  earnings: string;
  earningsBg: string;
  dividend: string;
  dividendBg: string;
  tabBar: string;
}

export function buildPalette(
  scheme: 'light' | 'dark',
  accentId: AccentId = 'teal',
  oled = false
): AppColors {
  const base = Palette[scheme];
  const swatch =
    ACCENT_SWATCHES.find((s) => s.id === accentId) ?? ACCENT_SWATCHES[0];
  const accentSet = swatch[scheme];
  const oledOverrides =
    scheme === 'dark' && oled
      ? {
          bg: '#000000',
          surface: '#0B0E14',
          surfaceAlt: '#141923',
          border: '#1E2736',
          tabBar: '#000000',
        }
      : {};
  return {
    ...base,
    ...oledOverrides,
    accent: accentSet.accent,
    accentSoft: accentSet.accentSoft,
    accentText: accentSet.accentText,
  };
}

/**
 * Subtle cross-platform card elevation: airy porcelain shadow in Light mode,
 * crisp obsidian surface separation without heavy artifacts in Dark mode.
 */
export function getCardElevation(scheme: 'light' | 'dark') {
  if (scheme === 'light') {
    return {
      shadowColor: '#0F172A',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.055,
      shadowRadius: 10,
      elevation: 2,
    };
  }
  return {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.24,
    shadowRadius: 12,
    elevation: 2,
  };
}
