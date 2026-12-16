import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import type { StockEvent } from '@/types/trade';

interface EventCardProps {
  event: StockEvent;
  onPress?: () => void;
  onRemind?: () => void;
  reminded?: boolean;
}

export function EventCard({ event, onPress, onRemind, reminded }: EventCardProps) {
  const c = usePalette();
  const { fontScale, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);

  const badge =
    event.kind === 'earnings'
      ? { label: 'EARNINGS', color: c.earnings, bg: c.earningsBg, icon: 'bar-chart-outline' as const }
      : event.kind === 'estimated_sell'
        ? { label: 'PLANNED SELL', color: c.accent, bg: c.accentSoft, icon: 'flag-outline' as const }
        : {
            label: event.kind === 'ex_dividend' ? 'EX-DIVIDEND' : 'DIVIDEND PAY',
            color: c.dividend,
            bg: c.dividendBg,
            icon: 'cash-outline' as const,
          };

  const daysAway = Math.ceil((event.dateMs - Date.now()) / (24 * 60 * 60 * 1000));
  const countdownText =
    daysAway < 0
      ? `${Math.abs(daysAway)}d ago`
      : daysAway === 0
        ? 'Today'
        : daysAway === 1
          ? 'Tomorrow'
          : `In ${daysAway}d`;

  const inner = (
    <View style={styles.cardRow}>
      <View style={[styles.statusRail, { backgroundColor: badge.color }]} />
      <View style={styles.cardBody}>
        <View style={styles.topRow}>
          <View style={[styles.badge, { backgroundColor: badge.bg }]}>
            <Ionicons name={badge.icon} size={12} color={badge.color} />
            <Text style={[styles.badgeText, { color: badge.color }]}>
              {badge.label}
            </Text>
          </View>

          <Text style={[styles.dateText, { color: c.textSecondary }]}>
            {event.dateDisplay} · <Text style={{ color: c.text, fontWeight: '700' }}>{countdownText}</Text>
          </Text>
        </View>

        <Text
          style={[
            styles.title,
            { color: c.text, fontSize: Math.round(15 * fontScale) },
          ]}>
          {event.title}
        </Text>

        {event.subtitle ? (
          <Text
            style={[
              styles.subtitle,
              {
                color: c.textSecondary,
                fontSize: Math.round(13 * fontScale),
                lineHeight: Math.round(18 * fontScale),
              },
            ]}>
            {event.subtitle}
          </Text>
        ) : null}

        <View style={styles.bottomRow}>
          {event.beforeEstimatedSell ? (
            <View style={[styles.warnChip, { backgroundColor: c.warningBg }]}>
              <Ionicons name="alert-circle-outline" size={13} color={c.warning} />
              <Text style={[styles.warnText, { color: c.warning }]}>
                Happens before your sell date
              </Text>
            </View>
          ) : (
            <View />
          )}

          {onRemind && event.kind !== 'estimated_sell' && (
            <Pressable
              onPress={onRemind}
              hitSlop={6}
              style={[
                styles.remindBtn,
                {
                  backgroundColor: reminded ? c.accentSoft : c.surfaceAlt,
                  borderColor: reminded ? c.accent : c.border,
                },
              ]}>
              <Ionicons
                name={reminded ? 'notifications' : 'notifications-outline'}
                size={14}
                color={reminded ? c.accent : c.textSecondary}
              />
              <Text
                style={[
                  styles.remindText,
                  { color: reminded ? c.accent : c.textSecondary },
                ]}>
                {reminded ? 'Alert Set' : 'Remind 1d Before'}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );

  if (!onPress) {
    return (
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        {inner}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        cardElev,
        {
          backgroundColor: c.surface,
          borderColor: c.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      {inner}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 10,
  },
  cardRow: {
    flexDirection: 'row',
  },
  statusRail: {
    width: 3,
    borderRadius: 999,
    marginVertical: 12,
    marginLeft: 10,
  },
  cardBody: {
    flex: 1,
    padding: 14,
    paddingLeft: 10,
    gap: 6,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  dateText: {
    fontSize: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  bottomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
    gap: 8,
  },
  warnChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  warnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  remindBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  remindText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
