import { type AppColors } from '@/constants/theme';
import { useSettings } from '@/hooks/use-settings';

export function usePalette(): AppColors {
  return useSettings().palette;
}
