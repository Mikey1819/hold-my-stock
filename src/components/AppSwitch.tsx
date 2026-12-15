import React from 'react';
import { Platform, Switch } from 'react-native';

import { usePalette } from '@/hooks/use-palette';

interface AppSwitchProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel?: string;
}

/**
 * Cross-platform Switch with crisp white thumb across all 6 accent colors
 * (passes activeThumbColor on react-native-web where thumbColor alone only styles unchecked state).
 */
export function AppSwitch({
  value,
  onValueChange,
  accessibilityLabel,
}: AppSwitchProps) {
  const c = usePalette();
  const webExtra =
    Platform.OS === 'web'
      ? ({ activeThumbColor: '#FFFFFF' } as Record<string, unknown>)
      : {};

  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      accessibilityLabel={accessibilityLabel}
      thumbColor="#FFFFFF"
      ios_backgroundColor={c.border}
      trackColor={{ false: c.border, true: c.accent }}
      {...webExtra}
    />
  );
}
