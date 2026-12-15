import { Platform } from 'react-native';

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

export type AppColors = (typeof Palette)['light'] | (typeof Palette)['dark'];

// Keep legacy exports compatible with any unused template helpers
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
