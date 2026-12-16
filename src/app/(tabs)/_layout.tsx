import React from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const BRAND_MARK = require('../../../assets/images/brand-mark.png');

function TabIcon({
  name,
  color,
  focused,
  accentSoft,
  size = 21,
}: {
  name: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  focused: boolean;
  accentSoft: string;
  size?: number;
}) {
  return (
    <View
      style={[
        styles.iconPill,
        focused ? { backgroundColor: accentSoft } : null,
      ]}>
      <Ionicons name={name} size={size} color={color} />
    </View>
  );
}

export default function TabsLayout() {
  const c = usePalette();
  const router = useRouter();
  const { settings, updateSettings } = useSettings();

  const headerActions = () => (
    <View style={styles.headerActions}>
      <Pressable
        onPress={() => void updateSettings({ hideAmounts: !settings.hideAmounts })}
        hitSlop={6}
        style={[
          styles.headerIconBtn,
          {
            backgroundColor: settings.hideAmounts ? c.warningBg : c.surfaceAlt,
            borderColor: settings.hideAmounts ? c.warning : c.border,
          },
        ]}
        accessibilityLabel={
          settings.hideAmounts ? 'Show dollar amounts' : 'Hide dollar amounts'
        }>
        <Ionicons
          name={settings.hideAmounts ? 'eye-off-outline' : 'eye-outline'}
          size={18}
          color={settings.hideAmounts ? c.warning : c.textSecondary}
        />
      </Pressable>

      <Pressable
        onPress={() => router.push('/settings')}
        hitSlop={6}
        style={[
          styles.headerIconBtn,
          { backgroundColor: c.surfaceAlt, borderColor: c.border },
        ]}
        accessibilityLabel="Settings and Backup">
        <Ionicons name="options-outline" size={18} color={c.accent} />
      </Pressable>
    </View>
  );

  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: c.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: c.border,
        },
        headerTintColor: c.text,
        headerShadowVisible: false,
        headerTitleStyle: {
          fontWeight: '800',
          fontSize: 18,
          letterSpacing: -0.3,
        },
        headerRight: headerActions,
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: {
          backgroundColor: c.tabBar,
          borderTopColor: c.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: Platform.OS === 'ios' ? 86 : 74,
          paddingBottom: Platform.OS === 'ios' ? 22 : 10,
          paddingTop: 6,
        },
        tabBarItemStyle: {
          paddingVertical: 0,
        },
        tabBarIconStyle: {
          marginBottom: 1,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
          marginBottom: 1,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'HoldMyStock',
          headerTitle: () => (
            <View style={styles.brandHeader}>
              <Image
                source={BRAND_MARK}
                style={[styles.brandIcon, { borderColor: c.border }]}
                accessibilityLabel="HoldMyStock app icon"
              />
              <Text style={[styles.brandTitle, { color: c.text }]}>
                HoldMyStock
              </Text>
            </View>
          ),
          tabBarLabel: 'Holdings',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'briefcase' : 'briefcase-outline'}
              color={typeof color === 'string' ? color : c.textMuted}
              focused={focused}
              accentSoft={c.accentSoft}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="radar"
        options={{
          title: 'News & Events',
          tabBarLabel: 'Radar',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'radio' : 'radio-outline'}
              color={typeof color === 'string' ? color : c.textMuted}
              focused={focused}
              accentSoft={c.accentSoft}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="add"
        options={{
          title: 'Log a Buy',
          tabBarLabel: 'Log Buy',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'add-circle' : 'add-circle-outline'}
              color={typeof color === 'string' ? color : c.textMuted}
              focused={focused}
              accentSoft={c.accentSoft}
              size={23}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="calculator"
        options={{
          title: 'Profit Calculator',
          tabBarLabel: 'Calc',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'calculator' : 'calculator-outline'}
              color={typeof color === 'string' ? color : c.textMuted}
              focused={focused}
              accentSoft={c.accentSoft}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'Closed Trades',
          tabBarLabel: 'History',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'time' : 'time-outline'}
              color={typeof color === 'string' ? color : c.textMuted}
              focused={focused}
              accentSoft={c.accentSoft}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  brandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  brandIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  brandTitle: {
    fontWeight: '800',
    fontSize: 18,
    letterSpacing: -0.3,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 14,
  },
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPill: {
    paddingHorizontal: 13,
    paddingVertical: 3,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
