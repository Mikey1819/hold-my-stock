import React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';

export default function TabsLayout() {
  const c = usePalette();
  const router = useRouter();
  const { settings, updateSettings } = useSettings();

  const headerActions = () => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginRight: 12 }}>
      <Pressable
        onPress={() => void updateSettings({ hideAmounts: !settings.hideAmounts })}
        hitSlop={8}
        style={{ padding: 5 }}
        accessibilityLabel={
          settings.hideAmounts ? 'Show dollar amounts' : 'Hide dollar amounts'
        }>
        <Ionicons
          name={settings.hideAmounts ? 'eye-off-outline' : 'eye-outline'}
          size={21}
          color={settings.hideAmounts ? c.warning : c.textSecondary}
        />
      </Pressable>

      <Pressable
        onPress={() => router.push('/settings')}
        hitSlop={8}
        style={{ padding: 5 }}
        accessibilityLabel="Settings and Backup">
        <Ionicons name="options-outline" size={22} color={c.accent} />
      </Pressable>
    </View>
  );

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', fontSize: 18 },
        headerRight: headerActions,
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: {
          backgroundColor: c.tabBar,
          borderTopColor: c.border,
          height: Platform.OS === 'ios' ? 86 : 72,
          paddingBottom: Platform.OS === 'ios' ? 24 : 12,
          paddingTop: 4,
        },
        tabBarItemStyle: {
          paddingVertical: 0,
        },
        tabBarIconStyle: {
          marginBottom: -2,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
          marginBottom: 2,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'HoldMyStock',
          tabBarLabel: 'Holdings',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'briefcase' : 'briefcase-outline'}
              size={22}
              color={typeof color === 'string' ? color : c.textMuted}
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
            <Ionicons
              name={focused ? 'radio' : 'radio-outline'}
              size={22}
              color={typeof color === 'string' ? color : c.textMuted}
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
            <Ionicons
              name={focused ? 'add-circle' : 'add-circle-outline'}
              size={25}
              color={typeof color === 'string' ? color : c.textMuted}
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
            <Ionicons
              name={focused ? 'calculator' : 'calculator-outline'}
              size={22}
              color={typeof color === 'string' ? color : c.textMuted}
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
            <Ionicons
              name={focused ? 'time' : 'time-outline'}
              size={22}
              color={typeof color === 'string' ? color : c.textMuted}
            />
          ),
        }}
      />
    </Tabs>
  );
}
