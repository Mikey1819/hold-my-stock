import { useColorScheme } from 'react-native';

import { type AppColors, Palette } from '@/constants/theme';

export function usePalette(): AppColors {
  const scheme = useColorScheme();
  return scheme === 'dark' ? Palette.dark : Palette.light;
}
