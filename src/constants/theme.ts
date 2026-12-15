import { Platform } from 'react-native';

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
    light: { accent: '#0F766E', accentSoft: '#CCFBF1', accentText: '#FFFFFF' },
    dark: { accent: '#2DD4BF', accentSoft: '#134E4A', accentText: '#042F2E' },
  },
  {
    id: 'emerald',
    label: 'Emerald',
    light: { accent: '#15803D', accentSoft: '#DCFCE7', accentText: '#FFFFFF' },
    dark: { accent: '#34D399', accentSoft: '#064E3B', accentText: '#022C22' },
  },
  {
    id: 'ocean',
    label: 'Ocean',
    light: { accent: '#1D4ED8', accentSoft: '#DBEAFE', accentText: '#FFFFFF' },
    dark: { accent: '#60A5FA', accentSoft: '#1E3A8A', accentText: '#0B1A3C' },
  },
  {
    id: 'violet',
    label: 'Violet',
    light: { accent: '#6D28D9', accentSoft: '#EDE9FE', accentText: '#FFFFFF' },
    dark: { accent: '#A78BFA', accentSoft: '#4C1D95', accentText: '#1E0A3C' },
  },
  {
    id: 'amber',
    label: 'Amber',
    light: { accent: '#B45309', accentSoft: '#FEF3C7', accentText: '#FFFFFF' },
    dark: { accent: '#FBBF24', accentSoft: '#78350F', accentText: '#2A1202' },
  },
  {
    id: 'rose',
    label: 'Rose',
    light: { accent: '#BE123C', accentSoft: '#FFE4E6', accentText: '#FFFFFF' },
    dark: { accent: '#FB7185', accentSoft: '#881337', accentText: '#2E0511' },
  },
];

export const Palette = {
  light: {
    bg: '#F4F6F8',
    surface: '#FFFFFF',
    surfaceAlt: '#ECEFF3',
    border: '#DFE4EA',
    text: '#0F172A',
    textSecondary: '#526072',
    textMuted: '#7E8C9E',
    accent: '#0F766E',
    accentSoft: '#CCFBF1',
    accentText: '#FFFFFF',
    profit: '#15803D',
    profitBg: '#DCFCE7',
    loss: '#B91C1C',
    lossBg: '#FEE2E2',
    warning: '#B45309',
    warningBg: '#FEF3C7',
    earnings: '#6D28D9',
    earningsBg: '#EDE9FE',
    dividend: '#0369A1',
    dividendBg: '#E0F2FE',
    tabBar: '#FFFFFF',
  },
  dark: {
    bg: '#0B1117',
    surface: '#141D26',
    surfaceAlt: '#1C2733',
    border: '#263445',
    text: '#F1F5F9',
    textSecondary: '#94A3B8',
    textMuted: '#64748B',
    accent: '#2DD4BF',
    accentSoft: '#134E4A',
    accentText: '#042F2E',
    profit: '#4ADE80',
    profitBg: '#14532D',
    loss: '#F87171',
    lossBg: '#7F1D1D',
    warning: '#FBBF24',
    warningBg: '#78350F',
    earnings: '#C4B5FD',
    earningsBg: '#4C1D95',
    dividend: '#7DD3FC',
    dividendBg: '#0C4A6E',
    tabBar: '#101820',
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
          surface: '#0A0E14',
          surfaceAlt: '#131922',
          border: '#1F2937',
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

export const Colors = {
  light: {
    text: Palette.light.text,
    background: Palette.light.bg,
    backgroundElement: Palette.light.surfaceAlt,
    backgroundSelected: Palette.light.border,
    textSecondary: Palette.light.textSecondary,
  },
  dark: {
    text: Palette.dark.text,
    background: Palette.dark.bg,
    backgroundElement: Palette.dark.surfaceAlt,
    backgroundSelected: Palette.dark.border,
    textSecondary: Palette.dark.textSecondary,
  },
} as const;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'system-ui, -apple-system, sans-serif',
    mono: 'ui-monospace, SFMono-Regular, monospace',
  },
});
