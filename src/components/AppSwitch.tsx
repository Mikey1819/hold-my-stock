import React from 'react';
import { Platform, Pressable, StyleSheet, Switch, View } from 'react-native';

import { usePalette } from '@/hooks/use-palette';

interface AppSwitchProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel?: string;
}

/**
 * Cross-platform Switch with crisp white thumb across all 6 accent colors.
 * On web, uses a deterministic accessible pill toggle to avoid react-native-web's
 * Switch thumb-position and activeThumbColor glitches when toggling ON -> OFF.
 */
export function AppSwitch({
  value,
  onValueChange,
  accessibilityLabel,
}: AppSwitchProps) {
  const c = usePalette();

  if (Platform.OS === 'web') {
    return (
      <Pressable
        onPress={() => onValueChange(!value)}
        role="switch"
        aria-checked={value}
        accessibilityRole="switch"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ checked: value }}
        style={[
          styles.webTrack,
          {
            backgroundColor: value ? c.accent : c.border,
          },
        ]}>
        <View
          style={[
            styles.webThumb,
            {
              transform: [{ translateX: value ? 20 : 0 }],
            },
          ]}
        />
      </Pressable>
    );
  }

  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      accessibilityLabel={accessibilityLabel}
      thumbColor="#FFFFFF"
      ios_backgroundColor={c.border}
      trackColor={{ false: c.border, true: c.accent }}
    />
  );
}

const styles = StyleSheet.create({
  webTrack: {
    width: 46,
    height: 26,
    borderRadius: 13,
    padding: 3,
    justifyContent: 'center',
  },
  webThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    boxShadow: '0 1px 3px rgba(0,0,0,0.35)',
  },
});
