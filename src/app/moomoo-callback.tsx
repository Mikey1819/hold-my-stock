import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { usePalette } from '@/hooks/use-palette';
import { completeMoomooOAuthCallback } from '@/services/moomooApi';

export default function MoomooCallbackScreen() {
  const c = usePalette();
  const router = useRouter();
  const params = useLocalSearchParams<{
    code?: string;
    state?: string;
    error?: string;
    error_description?: string;
  }>();

  const [status, setStatus] = useState<'working' | 'success' | 'error'>('working');
  const [message, setMessage] = useState('Finishing Moomoo sign-in…');

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams();
    if (params.code) qs.set('code', String(params.code));
    if (params.state) qs.set('state', String(params.state));
    if (params.error) qs.set('error', String(params.error));
    if (params.error_description) {
      qs.set('error_description', String(params.error_description));
    }

    const queryStr = qs.toString();
    if (!queryStr) {
      setStatus('error');
      setMessage('No OAuth callback parameters found.');
      return;
    }

    void completeMoomooOAuthCallback(`?${queryStr}`)
      .then((session) => {
        if (!active) return;
        setStatus('success');
        setMessage(
          session.accounts.length > 0
            ? `Connected ${session.accounts[0].label}! Returning to Settings…`
            : 'Moomoo connected! Returning to Settings…'
        );
        setTimeout(() => {
          router.replace('/settings');
        }, 900);
      })
      .catch((err) => {
        if (!active) return;
        setStatus('error');
        setMessage(
          err instanceof Error
            ? err.message
            : 'Could not complete Moomoo authorization.'
        );
      });

    return () => {
      active = false;
    };
  }, [params.code, params.state, params.error, params.error_description, router]);

  return (
    <>
      <Stack.Screen options={{ title: 'Moomoo Sign-In' }} />
      <View style={[styles.container, { backgroundColor: c.bg }]}>
        <View
          style={[
            styles.card,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          {status === 'working' ? (
            <ActivityIndicator size="large" color={c.accent} />
          ) : status === 'success' ? (
            <Ionicons name="checkmark-circle" size={44} color={c.profit} />
          ) : (
            <Ionicons name="alert-circle" size={44} color={c.loss} />
          )}

          <Text style={[styles.title, { color: c.text }]}>
            {status === 'working'
              ? 'Connecting Moomoo…'
              : status === 'success'
                ? 'Moomoo Connected'
                : 'Connection Failed'}
          </Text>
          <Text style={[styles.body, { color: c.textSecondary }]}>
            {message}
          </Text>

          {status !== 'working' && (
            <Pressable
              onPress={() => router.replace('/settings')}
              style={[styles.btn, { backgroundColor: c.accent }]}>
              <Text style={[styles.btnText, { color: c.accentText }]}>
                Back to Settings
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 16,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  btn: {
    marginTop: 6,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
  },
  btnText: {
    fontSize: 14,
    fontWeight: '800',
  },
});
