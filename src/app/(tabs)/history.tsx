import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { TradeCard } from '@/components/TradeCard';
import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import { computeHistoryAnalytics, getExitAdherence } from '@/utils/analytics';
import { formatCurrency, formatPercent } from '@/utils/format';
import { calculatePnl, getDaysHeld } from '@/utils/pricing';

type HistoryFilter = 'all' | 'winners' | 'losers' | 'early' | 'on_plan';
type HistorySort = 'newest' | 'best' | 'worst' | 'longest';

const SORT_LABELS: Record<HistorySort, string> = {
  newest: 'Newest',
  best: 'Best %',
  worst: 'Worst %',
  longest: 'Longest',
};

export default function HistoryScreen() {
  const c = usePalette();
  const { settings, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const router = useRouter();
  const { closedTrades, seedSampleClosedTrades } = useTrades();

  const [searchText, setSearchText] = useState('');
  const [filterMode, setFilterMode] = useState<HistoryFilter>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<HistorySort>('newest');
  const [seeding, setSeeding] = useState(false);

  const analytics = useMemo(
    () => computeHistoryAnalytics(closedTrades),
    [closedTrades]
  );

  const hasAnyClosedFees = useMemo(
    () =>
      closedTrades.some(
        (t) => (t.buyFees ?? 0) > 0 || (t.sellFees ?? 0) > 0
      ),
    [closedTrades]
  );

  const visibleTrades = useMemo(() => {
    const q = searchText.trim().toLowerCase();

    const filtered = closedTrades.filter((t) => {
      if (q) {
        const hay = [
          t.symbol,
          t.companyName,
          t.buyReason,
          t.sellReflection ?? '',
          ...t.thesisTags,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (selectedTag) {
        const tags = t.thesisTags.length > 0 ? t.thesisTags : ['Untagged'];
        if (!tags.includes(selectedTag)) return false;
      }

      if (t.sellPrice !== null) {
        const pct = calculatePnl(
          t.buyPrice,
          t.sellPrice,
          t.shares,
          t.buyFees ?? null,
          t.sellFees ?? null
        ).changePercent;
        if (filterMode === 'winners' && pct < 0) return false;
        if (filterMode === 'losers' && pct >= 0) return false;
      }

      if (filterMode === 'early' || filterMode === 'on_plan') {
        const adh = getExitAdherence(t);
        if (!adh || adh.bucket !== filterMode) return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'best' || sortMode === 'worst') {
        const pa =
          a.sellPrice !== null
            ? calculatePnl(
                a.buyPrice,
                a.sellPrice,
                a.shares,
                a.buyFees ?? null,
                a.sellFees ?? null
              ).changePercent
            : 0;
        const pb =
          b.sellPrice !== null
            ? calculatePnl(
                b.buyPrice,
                b.sellPrice,
                b.shares,
                b.buyFees ?? null,
                b.sellFees ?? null
              ).changePercent
            : 0;
        return sortMode === 'best' ? pb - pa : pa - pb;
      }
      if (sortMode === 'longest') {
        const da = getDaysHeld(a.buyAt, a.sellAt ?? a.updatedAt);
        const db = getDaysHeld(b.buyAt, b.sellAt ?? b.updatedAt);
        return db - da;
      }
      return (b.sellAt ?? b.updatedAt) - (a.sellAt ?? a.updatedAt);
    });
  }, [closedTrades, searchText, filterMode, selectedTag, sortMode]);

  const cycleSort = () => {
    setSortMode((prev) =>
      prev === 'newest'
        ? 'best'
        : prev === 'best'
          ? 'worst'
          : prev === 'worst'
            ? 'longest'
            : 'newest'
    );
  };

  const handleSeedClosed = async () => {
    setSeeding(true);
    try {
      await seedSampleClosedTrades();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: c.bg }]}>
      <FlatList
        data={visibleTrades}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          closedTrades.length > 0 ? (
            <View style={{ gap: 12, marginBottom: 14 }}>
              {/* Top KPI Strip */}
              <View style={styles.statsRow}>
                <View
                  style={[
                    styles.statBox,
                    cardElev,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  <Text style={[styles.statLabel, { color: c.textSecondary }]}>
                    WIN RATE
                  </Text>
                  <Text style={[styles.statVal, { color: c.text }]}>
                    {analytics.winRate.toFixed(0)}%
                  </Text>
                  <Text style={[styles.statSub, { color: c.textMuted }]}>
                    {analytics.wins}W · {analytics.losses}L ({analytics.avgDaysHeld}d avg)
                  </Text>
                </View>

                <View
                  style={[
                    styles.statBox,
                    cardElev,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  <Text style={[styles.statLabel, { color: c.textSecondary }]}>
                    {hasAnyClosedFees ? 'AVG CLEAN RETURN' : 'AVG RETURN'}
                  </Text>
                  <Text
                    style={[
                      styles.statVal,
                      { color: analytics.avgReturnPct >= 0 ? c.profit : c.loss },
                    ]}>
                    {formatPercent(analytics.avgReturnPct)}
                  </Text>
                  <Text style={[styles.statSub, { color: c.textMuted }]}>
                    {analytics.totalDollarPnl !== null
                      ? settings.hideAmounts
                        ? '•••• (Privacy on)'
                        : `${formatCurrency(analytics.totalDollarPnl, true)}${
                            hasAnyClosedFees ? ' net' : ''
                          }`
                      : `Across ${analytics.count} closed`}
                  </Text>
                </View>
              </View>

              {/* Thesis Tag Scorecard */}
              {analytics.tagStats.length > 0 && (
                <View
                  style={[
                    styles.analyticsCard,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  <View style={styles.cardTitleRow}>
                    <Text style={[styles.sectionLabel, { color: c.accent }]}>
                      WHICH BUY REASONS WORK BEST?
                    </Text>
                    {selectedTag && (
                      <Pressable onPress={() => setSelectedTag(null)}>
                        <Text style={{ color: c.accent, fontSize: 11, fontWeight: '700' }}>
                          Clear tag
                        </Text>
                      </Pressable>
                    )}
                  </View>

                  {analytics.tagStats.slice(0, 5).map((item) => {
                    const active = selectedTag === item.tag;
                    const positive = item.avgReturnPct >= 0;
                    const barWidth = Math.max(
                      12,
                      Math.min(100, Math.round(item.winRate))
                    );
                    return (
                      <Pressable
                        key={item.tag}
                        onPress={() =>
                          setSelectedTag(active ? null : item.tag)
                        }
                        style={[
                          styles.tagRow,
                          {
                            backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                            borderColor: active ? c.accent : 'transparent',
                          },
                        ]}>
                        <View style={styles.tagRowTop}>
                          <Text style={[styles.tagName, { color: c.text }]}>
                            {item.tag}{' '}
                            <Text style={{ color: c.textMuted, fontWeight: '600' }}>
                              ({item.count})
                            </Text>
                          </Text>
                          <Text
                            style={[
                              styles.tagMetric,
                              { color: positive ? c.profit : c.loss },
                            ]}>
                            {formatPercent(item.avgReturnPct)} ·{' '}
                            {item.winRate.toFixed(0)}% win
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.miniTrack,
                            { backgroundColor: c.surface },
                          ]}>
                          <View
                            style={[
                              styles.miniFill,
                              {
                                width: `${barWidth}%`,
                                backgroundColor: positive ? c.profit : c.loss,
                              },
                            ]}
                          />
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {/* Sell-Date Discipline Card */}
              <View
                style={[
                  styles.analyticsCard,
                  { backgroundColor: c.surface, borderColor: c.border },
                ]}>
                <View style={styles.cardTitleRow}>
                  <Text style={[styles.sectionLabel, { color: c.accent }]}>
                    PLANNED VS ACTUAL SELL TIMING
                  </Text>
                  {analytics.targetsSet > 0 && (
                    <Text style={[styles.targetHitText, { color: c.profit }]}>
                      Targets hit: {analytics.targetsHit}/{analytics.targetsSet}
                    </Text>
                  )}
                </View>

                <View style={styles.adherenceRow}>
                  <View style={[styles.adhBox, { backgroundColor: c.accentSoft }]}>
                    <Text style={[styles.adhVal, { color: c.accent }]}>
                      {analytics.adherence.early}
                    </Text>
                    <Text style={[styles.adhLabel, { color: c.textSecondary }]}>
                      Early
                    </Text>
                  </View>
                  <View style={[styles.adhBox, { backgroundColor: c.profitBg }]}>
                    <Text style={[styles.adhVal, { color: c.profit }]}>
                      {analytics.adherence.onPlan}
                    </Text>
                    <Text style={[styles.adhLabel, { color: c.textSecondary }]}>
                      On Plan (±7d)
                    </Text>
                  </View>
                  <View style={[styles.adhBox, { backgroundColor: c.warningBg }]}>
                    <Text style={[styles.adhVal, { color: c.warning }]}>
                      {analytics.adherence.late}
                    </Text>
                    <Text style={[styles.adhLabel, { color: c.textSecondary }]}>
                      Past Target
                    </Text>
                  </View>
                </View>

                <Text style={[styles.insightText, { color: c.textSecondary }]}>
                  {analytics.adherence.insight}
                </Text>
              </View>

              {/* Search, Sort & Filter Row */}
              <View style={styles.searchRow}>
                <View
                  style={[
                    styles.searchBox,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  <Ionicons name="search" size={16} color={c.textMuted} />
                  <TextInput
                    value={searchText}
                    onChangeText={setSearchText}
                    placeholder="Search closed ticker, thesis, reflection..."
                    placeholderTextColor={c.textMuted}
                    style={[styles.searchInput, { color: c.text }]}
                  />
                  {searchText.length > 0 && (
                    <Pressable onPress={() => setSearchText('')}>
                      <Ionicons name="close-circle" size={16} color={c.textMuted} />
                    </Pressable>
                  )}
                </View>

                <Pressable
                  onPress={cycleSort}
                  style={[
                    styles.sortBtn,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  <Ionicons name="swap-vertical" size={15} color={c.accent} />
                  <Text style={[styles.sortText, { color: c.text }]}>
                    {SORT_LABELS[sortMode]}
                  </Text>
                </Pressable>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterChips}>
                {(
                  [
                    ['all', 'All'],
                    ['winners', 'Winners'],
                    ['losers', 'Losers'],
                    ['on_plan', 'On Plan'],
                    ['early', 'Early Exits'],
                  ] as [HistoryFilter, string][]
                ).map(([mode, label]) => {
                  const active = filterMode === mode;
                  return (
                    <Pressable
                      key={mode}
                      onPress={() => setFilterMode(mode)}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? c.accent : c.surface,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.filterChipText,
                          { color: active ? c.accentText : c.textSecondary },
                        ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          closedTrades.length > 0 ? (
            <View style={styles.noMatchWrap}>
              <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                No closed trades match your active filters.
              </Text>
              <Pressable
                onPress={() => {
                  setSearchText('');
                  setFilterMode('all');
                  setSelectedTag(null);
                }}>
                <Text style={{ color: c.accent, fontWeight: '700', marginTop: 6 }}>
                  Reset Filters
                </Text>
              </Pressable>
            </View>
          ) : (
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
                your exit price, track which buy reasons actually make money, and
                measure how well you stick to your planned sell time.
              </Text>
              <Pressable
                onPress={handleSeedClosed}
                disabled={seeding}
                style={[
                  styles.demoBtn,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                {seeding ? (
                  <ActivityIndicator size="small" color={c.accent} />
                ) : (
                  <Text style={[styles.demoBtnText, { color: c.text }]}>
                    Preview Insights with Sample Closed Trades
                  </Text>
                )}
              </Pressable>
            </View>
          )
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
    paddingBottom: 36,
    flexGrow: 1,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  statBox: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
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
    fontVariant: ['tabular-nums'],
  },
  statSub: {
    fontSize: 12,
  },
  analyticsCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    gap: 9,
  },
  cardTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  targetHitText: {
    fontSize: 11,
    fontWeight: '800',
  },
  tagRow: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 9,
    gap: 6,
  },
  tagRowTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  tagName: {
    fontSize: 13,
    fontWeight: '700',
  },
  tagMetric: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  miniTrack: {
    height: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  miniFill: {
    height: '100%',
    borderRadius: 999,
  },
  adherenceRow: {
    flexDirection: 'row',
    gap: 8,
  },
  adhBox: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    gap: 2,
  },
  adhVal: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  adhLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  insightText: {
    fontSize: 12,
    lineHeight: 17,
  },
  searchRow: {
    flexDirection: 'row',
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
  },
  sortBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
  },
  sortText: {
    fontSize: 12,
    fontWeight: '700',
  },
  filterChips: {
    gap: 7,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  noMatchWrap: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  emptyCard: {
    marginTop: 28,
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 12,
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
  demoBtn: {
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    width: '100%',
    alignItems: 'center',
  },
  demoBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
