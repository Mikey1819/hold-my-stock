import React, { useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { SettingsProvider, useSettings } from '@/hooks/use-settings';
import { TradesProvider } from '@/hooks/use-trades';
// Ensure Android background watchlist price-check task is defined in global scope at load time
import '@/services/watchlistMonitor';

try {
  SplashScreen.preventAutoHideAsync().catch(() => {});
} catch {
  // Non-fatal if splash screen module is unavailable
}

function AppShell() {
  const { resolvedScheme, palette: colors } = useSettings();
  const router = useRouter();
  const isDark = resolvedScheme === 'dark';

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.style.colorScheme = resolvedScheme;
    }
  }, [resolvedScheme]);

  // Open the specific trade when user taps a price-hit or sell-date notification on their phone
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let sub: { remove: () => void } | null = null;

    try {
      const handleResponse = (response: Notifications.NotificationResponse | null) => {
        try {
          const tradeId = response?.notification?.request?.content?.data?.tradeId;
          if (typeof tradeId === 'string' && tradeId.length > 0) {
            router.push({ pathname: '/trade/[id]', params: { id: tradeId } });
          }
        } catch {
          // Ignore malformed notification payloads
        }
      };

      if (typeof Notifications.getLastNotificationResponse === 'function') {
        handleResponse(Notifications.getLastNotificationResponse());
      } else if (typeof Notifications.getLastNotificationResponseAsync === 'function') {
        void Notifications.getLastNotificationResponseAsync()
          .then(handleResponse)
          .catch(() => {});
      }

      if (typeof Notifications.addNotificationResponseReceivedListener === 'function') {
        sub = Notifications.addNotificationResponseReceivedListener(handleResponse);
      }
    } catch {
      // Never block app launch if notifications listener setup fails
    }

    return () => {
      try {
        sub?.remove();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [router]);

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
            headerStyle: {
              backgroundColor: colors.surface,
            },
            headerTintColor: colors.text,
            headerShadowVisible: false,
            headerTitleStyle: { fontWeight: '800', fontSize: 17 },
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
          <Stack.Screen
            name="moomoo-callback"
            options={{
              title: 'Moomoo Sign-In',
              headerBackTitle: 'Settings',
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
          { backgroundColor: isDark ? '#040609' : '#E3E8F0' },
        ]}>
        <View
          style={[
            styles.webPhoneFrame,
            {
              backgroundColor: colors.bg,
              borderColor: colors.border,
              shadowColor: '#000000',
              shadowOpacity: isDark ? 0.55 : 0.14,
              shadowRadius: 28,
              shadowOffset: { width: 0, height: 10 },
            },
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
    try {
      SplashScreen.hideAsync().catch(() => {});
    } catch {
      // Non-fatal
    }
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
