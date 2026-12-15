import React, { useEffect } from 'react';
import { Platform, StyleSheet, useColorScheme, View } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Palette } from '@/constants/theme';
import { TradesProvider } from '@/hooks/use-trades';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  const colors = isDark ? Palette.dark : Palette.light;

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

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

  const appTree = (
    <ErrorBoundary>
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
                title: 'Backup & Updates',
                headerBackTitle: 'Back',
              }}
            />
          </Stack>
        </TradesProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );

  // On desktop / side-panel web preview, frame as a clean centered phone viewport
  if (Platform.OS === 'web') {
    return (
      <View
        style={[
          styles.webOuter,
          { backgroundColor: isDark ? '#060A0E' : '#E2E8F0' },
        ]}>
        <View
          style={[
            styles.webPhoneFrame,
            { backgroundColor: colors.bg, borderColor: colors.border },
          ]}>
          {appTree}
        </View>
      </View>
    );
  }

  return appTree;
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
