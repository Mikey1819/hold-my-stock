import React, { useMemo } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { TradeCard } from '@/components/TradeCard';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import { formatCurrency, formatPercent } from '@/utils/format';
import { calculatePnl } from '@/utils/pricing';

export default function HistoryScreen() {
  const c = usePalette();
  const { settings } = useSettings();
  const router = useRouter();
  const { closedTrades } = useTrades();

  const stats = useMemo(() => {
    let wins = 0;
    let totalPct = 0;
    let totalDollar = 0;
    let hasDollar = false;

    for (const t of closedTrades) {
      if (t.sellPrice === null) continue;
      const pnl = calculatePnl(t.buyPrice, t.sellPrice, t.shares);
      if (pnl.changePercent >= 0) wins += 1;
      totalPct += pnl.changePercent;
      if (pnl.dollarPnl !== null) {
        totalDollar += pnl.dollarPnl;
        hasDollar = true;
      }
    }

    const count = closedTrades.length;
    return {
      count,
      winRate: count > 0 ? (wins / count) * 100 : 0,
      avgPct: count > 0 ? totalPct / count : 0,
      totalDollar: hasDollar ? totalDollar : null,
    };
  }, [closedTrades]);

  return (
    <View style={[styles.container, { backgroundColor: c.bg }]}>
      <FlatList
        data={closedTrades}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          closedTrades.length > 0 ? (
            <View style={styles.statsRow}>
              <View
                style={[
                  styles.statBox,
                  { backgroundColor: c.surface, borderColor: c.border },
                ]}>
                <Text style={[styles.statLabel, { color: c.textSecondary }]}>
                  WIN RATE
                </Text>
                <Text style={[styles.statVal, { color: c.text }]}>
                  {stats.winRate.toFixed(0)}%
                </Text>
                <Text style={[styles.statSub, { color: c.textMuted }]}>
                  {stats.count} closed
                </Text>
              </View>

              <View
                style={[
                  styles.statBox,
                  { backgroundColor: c.surface, borderColor: c.border },
                ]}>
                <Text style={[styles.statLabel, { color: c.textSecondary }]}>
                  AVG RETURN
                </Text>
                <Text
                  style={[
                    styles.statVal,
                    { color: stats.avgPct >= 0 ? c.profit : c.loss },
                  ]}>
                  {formatPercent(stats.avgPct)}
                </Text>
                <Text style={[styles.statSub, { color: c.textMuted }]}>
                  {stats.totalDollar !== null
                    ? settings.hideAmounts
                      ? '•••• (Privacy on)'
                      : formatCurrency(stats.totalDollar, true)
                    : 'Across all closed'}
                </Text>
              </View>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <View style={[styles.iconWrap, { backgroundColor: c.surfaceAlt }]}>
              <Ionicons name="time-outline" size={30} color={c.textMuted} />
            </View>
            <Text style={[styles.emptyTitle, { color: c.text }]}>
              No closed trades yet
            </Text>
            <Text style={[styles.emptyBody, { color: c.textSecondary }]}>
              When you sell a position, close it from its detail page to record
              your exit price and reflect on whether your original buy reason
              held up.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <TradeCard
            trade={item}
            onPress={() =>
              router.push({
                pathname: '/trade/[id]',
                params: { id: item.id },
              })
            }
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  listContent: {
    padding: 16,
    paddingBottom: 32,
    flexGrow: 1,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  statBox: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    gap: 4,
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  statVal: {
    fontSize: 22,
    fontWeight: '800',
  },
  statSub: {
    fontSize: 12,
  },
  emptyCard: {
    marginTop: 32,
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  emptyBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
});
