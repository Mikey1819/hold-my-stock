import React from 'react';
import { Platform, Pressable } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { usePalette } from '@/hooks/use-palette';

export default function TabsLayout() {
  const c = usePalette();
  const router = useRouter();

  const settingsButton = () => (
    <Pressable
      onPress={() => router.push('/settings')}
      hitSlop={10}
      style={{ marginRight: 14, padding: 4 }}
      accessibilityLabel="Backup and Updates">
      <Ionicons name="shield-checkmark-outline" size={22} color={c.accent} />
    </Pressable>
  );

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', fontSize: 18 },
        headerRight: settingsButton,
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
