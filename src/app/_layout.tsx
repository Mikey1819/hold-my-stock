import React, { useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { SettingsProvider, useSettings } from '@/hooks/use-settings';
import { TradesProvider } from '@/hooks/use-trades';

SplashScreen.preventAutoHideAsync().catch(() => {});

function AppShell() {
  const { resolvedScheme, palette: colors } = useSettings();
  const isDark = resolvedScheme === 'dark';

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.style.colorScheme = resolvedScheme;
    }
  }, [resolvedScheme]);

  const navTheme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? DarkTheme.colors : DefaultTheme.colors),
      primary: colors.accent,
      background: colors.bg,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
    },
  };

  const inner = (
    <ThemeProvider value={navTheme}>
      <TradesProvider>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.surface },
            headerTintColor: colors.text,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: colors.bg },
          }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="trade/[id]"
            options={{
              title: 'Trade Thesis',
              headerBackTitle: 'Back',
            }}
          />
          <Stack.Screen
            name="settings"
            options={{
              title: 'Settings & Backup',
              headerBackTitle: 'Back',
            }}
          />
        </Stack>
      </TradesProvider>
    </ThemeProvider>
  );

  if (Platform.OS === 'web') {
    return (
      <View
        style={[
          styles.webOuter,
          { backgroundColor: isDark ? '#060A0E' : '#DCE3EC' },
        ]}>
        <View
          style={[
            styles.webPhoneFrame,
            { backgroundColor: colors.bg, borderColor: colors.border },
          ]}>
          {inner}
        </View>
      </View>
    );
  }

  return inner;
}

export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <ErrorBoundary>
      <SettingsProvider>
        <AppShell />
      </SettingsProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  webOuter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webPhoneFrame: {
    flex: 1,
    width: '100%',
    maxWidth: 460,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
});
