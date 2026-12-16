import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';

import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import type { StockNewsItem } from '@/types/trade';
import { formatRelativeTime } from '@/utils/format';

interface NewsCardProps {
  item: StockNewsItem;
  showTicker?: boolean;
}

export function NewsCard({ item, showTicker = true }: NewsCardProps) {
  const c = usePalette();
  const { fontScale, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);

  const openArticle = async () => {
    try {
      await WebBrowser.openBrowserAsync(item.link);
    } catch {
      // Ignore if browser cannot open link
    }
  };

  return (
    <Pressable
      onPress={openArticle}
      style={({ pressed }) => [
        styles.card,
        cardElev,
        {
          backgroundColor: c.surface,
          borderColor: c.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      <View style={styles.metaRow}>
        <View style={styles.metaLeft}>
          {showTicker && (
            <View style={[styles.tickerPill, { backgroundColor: c.accentSoft }]}>
              <Text style={[styles.tickerText, { color: c.accent }]}>
                {item.symbol}
              </Text>
            </View>
          )}
          <Text
            numberOfLines={1}
            style={[styles.metaText, { color: c.textSecondary }]}>
            {item.publisher} · {formatRelativeTime(item.publishedAt)}
          </Text>
        </View>
        <Ionicons name="open-outline" size={14} color={c.textMuted} />
      </View>

      <Text
        style={[
          styles.title,
          {
            color: c.text,
            fontSize: Math.round(15 * fontScale),
            lineHeight: Math.round(20 * fontScale),
          },
        ]}>
        {item.title}
      </Text>

      {item.summary ? (
        <Text
          numberOfLines={2}
          style={[
            styles.summary,
            {
              color: c.textSecondary,
              fontSize: Math.round(13 * fontScale),
              lineHeight: Math.round(18 * fontScale),
            },
          ]}>
          {item.summary}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 10,
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  tickerPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  tickerText: {
    fontSize: 11,
    fontWeight: '800',
  },
  metaText: {
    fontSize: 12,
    flexShrink: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  summary: {
    fontSize: 13,
    lineHeight: 18,
  },
});
