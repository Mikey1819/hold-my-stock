import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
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
import { loadMarketIntelCache } from '@/db/marketCacheRepo';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import {
  computePortfolioAllocation,
  type NextCatalystSummary,
  pickNextCatalyst,
} from '@/utils/analytics';
import { formatCurrency, formatPercent } from '@/utils/format';
import {
  buildCachedRadarSnapshot,
  formatFreshnessBadge,
} from '@/utils/marketCache';
import { describePriceAlertCondition } from '@/utils/priceAlerts';
import { calculatePnl, getSellCountdown } from '@/utils/pricing';

const ALLOCATION_PALETTE = [
  '#2DD4BF',
  '#60A5FA',
  '#A78BFA',
  '#F5B942',
  '#FB7185',
  '#34D399',
] as const;

type FilterMode = 'all' | 'due_soon' | 'green' | 'red' | 'alerts';
type SortMode = 'sell_date' | 'best_pnl' | 'newest';

const SORT_LABELS: Record<SortMode, string> = {
  sell_date: 'Sell Date',
  best_pnl: 'Best P/L',
  newest: 'Newest',
};

export default function HoldingsScreen() {
  const c = usePalette();
  const { settings, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const router = useRouter();
  const {
    trades,
    openTrades,
    watchingTrades,
    quotes,
    quotesUpdatedAt,
    quotesFromCache,
    quotesOffline,
    loading,
    quotesLoading,
    lastDeleted,
    watchlistAlertStates,
    recentPriceHits,
    dismissPriceHit,
    refreshAll,
    undoLastDelete,
    clearLastDelete,
    seedSamplePortfolio,
  } = useTrades();

  const [viewMode, setViewMode] = useState<'holdings' | 'watchlist'>('holdings');
  const [refreshing, setRefreshing] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortOverride, setSortOverride] = useState<SortMode | null>(null);
  const [nextCatalyst, setNextCatalyst] = useState<NextCatalystSummary | null>(null);
  const sortMode: SortMode = sortOverride ?? settings.defaultSort;

  // Hydrate next upcoming catalyst from offline SQLite/localStorage intel cache (zero extra API calls)
  useEffect(() => {
    let active = true;
    void loadMarketIntelCache().then((cache) => {
      if (!active) return;
      const snap = buildCachedRadarSnapshot(trades, cache);
      setNextCatalyst(pickNextCatalyst(snap.events));
    });
    return () => {
      active = false;
    };
  }, [trades]);

  const allocation = useMemo(
    () => computePortfolioAllocation(openTrades, quotes),
    [openTrades, quotes]
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll(true);
    } finally {
      setRefreshing(false);
    }
  };

  const handleSeedSamples = async () => {
    setSeeding(true);
    try {
      await seedSamplePortfolio();
    } finally {
      setSeeding(false);
    }
  };

  const cycleSort = () => {
    setSortOverride((prev) => {
      const cur = prev ?? settings.defaultSort;
      return cur === 'sell_date' ? 'best_pnl' : cur === 'best_pnl' ? 'newest' : 'sell_date';
    });
  };

  const summary = useMemo(() => {
    let dueSoon = 0;
    let totalCost = 0;
    let totalValue = 0;
    let avgPctSum = 0;
    let avgPctCount = 0;
    let hasAnyFees = false;

    for (const t of openTrades) {
      const cd = getSellCountdown(
        t.estimatedSellAt,
        Date.now(),
        settings.dueSoonWindowDays
      );
      if (cd.isSoon) dueSoon += 1;

      const q = quotes[t.symbol];
      if (q) {
        const pnl = calculatePnl(
          t.buyPrice,
          q.price,
          t.shares,
          t.buyFees ?? null,
          t.sellFees ?? null
        );
        if (pnl.hasFees) hasAnyFees = true;
        avgPctSum += pnl.changePercent;
        avgPctCount += 1;
        if (pnl.totalSpend !== null && pnl.netProceeds !== null) {
          totalCost += pnl.totalSpend;
          totalValue += pnl.netProceeds;
        }
      }
    }

    const totalDollarPnl = totalCost > 0 ? totalValue - totalCost : null;
    const totalPctPnl =
      totalCost > 0
        ? ((totalValue - totalCost) / totalCost) * 100
        : avgPctCount > 0
          ? avgPctSum / avgPctCount
          : null;

    return {
      dueSoon,
      totalDollarPnl,
      totalPctPnl,
      hasWeightedCost: totalCost > 0,
      hasAnyFees,
    };
  }, [openTrades, quotes, settings.dueSoonWindowDays]);

  const visibleTrades = useMemo(() => {
    const qLower = searchText.trim().toLowerCase();

    const filtered = openTrades.filter((t) => {
      if (qLower) {
        const haystack = [
          t.symbol,
          t.companyName,
          t.buyReason,
          ...t.thesisTags,
          t.estimatedSellLabel ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(qLower)) return false;
      }

      if (filterMode === 'due_soon') {
        return getSellCountdown(
          t.estimatedSellAt,
          Date.now(),
          settings.dueSoonWindowDays
        ).isSoon;
      }
      if (filterMode === 'alerts') {
        return t.reminderEnabled;
      }
      if (filterMode === 'green' || filterMode === 'red') {
        const q = quotes[t.symbol];
        if (!q) return false;
        const pct = calculatePnl(
          t.buyPrice,
          q.price,
          t.shares,
          t.buyFees ?? null,
          t.sellFees ?? null
        ).changePercent;
        return filterMode === 'green' ? pct >= 0 : pct < 0;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'newest') return b.buyAt - a.buyAt;
      if (sortMode === 'best_pnl') {
        const pa = quotes[a.symbol]
          ? calculatePnl(
              a.buyPrice,
              quotes[a.symbol].price,
              a.shares,
              a.buyFees ?? null,
              a.sellFees ?? null
            ).changePercent
          : -9999;
        const pb = quotes[b.symbol]
          ? calculatePnl(
              b.buyPrice,
              quotes[b.symbol].price,
              b.shares,
              b.buyFees ?? null,
              b.sellFees ?? null
            ).changePercent
          : -9999;
        return pb - pa;
      }
      return a.estimatedSellAt - b.estimatedSellAt;
    });
  }, [openTrades, quotes, searchText, filterMode, sortMode, settings.dueSoonWindowDays]);

  const visibleWatchlist = useMemo(() => {
    const qLower = searchText.trim().toLowerCase();
    if (!qLower) return watchingTrades;
    return watchingTrades.filter((t) =>
      [t.symbol, t.companyName, t.buyReason, ...t.thesisTags]
        .join(' ')
        .toLowerCase()
        .includes(qLower)
    );
  }, [watchingTrades, searchText]);

  const activeList = viewMode === 'watchlist' ? visibleWatchlist : visibleTrades;
  const freshness = formatFreshnessBadge({
    updatedAt: quotesUpdatedAt,
    fromCache: quotesFromCache,
    refreshing: quotesLoading || refreshing,
    offlineError: quotesOffline,
  });
  const freshnessDotColor =
    freshness.tone === 'live'
      ? c.profit
      : freshness.tone === 'syncing'
        ? c.accent
        : c.warning;

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        <ActivityIndicator size="large" color={c.accent} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: c.bg }]}>
      <FlatList
        data={activeList}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={c.accent}
          />
        }
        ListHeaderComponent={
          <View style={{ marginBottom: 12, gap: 10 }}>
            {/* Holdings vs Watchlist Switcher */}
            <View
              style={[
                styles.viewSwitch,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}>
              <Pressable
                onPress={() => setViewMode('holdings')}
                style={[
                  styles.viewSwitchBtn,
                  {
                    backgroundColor:
                      viewMode === 'holdings' ? c.accent : 'transparent',
                  },
                ]}>
                <Text
                  style={[
                    styles.viewSwitchText,
                    {
                      color:
                        viewMode === 'holdings' ? c.accentText : c.textSecondary,
                    },
                  ]}>
                  Holdings ({openTrades.length})
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setViewMode('watchlist')}
                style={[
                  styles.viewSwitchBtn,
                  {
                    backgroundColor:
                      viewMode === 'watchlist' ? c.accent : 'transparent',
                  },
                ]}>
                <Text
                  style={[
                    styles.viewSwitchText,
                    {
                      color:
                        viewMode === 'watchlist' ? c.accentText : c.textSecondary,
                    },
                  ]}>
                  Watchlist ({watchingTrades.length})
                </Text>
              </Pressable>
            </View>

            {/* Watchlist Target Price Hit Alert Banners */}
            {recentPriceHits.map((hit) => (
              <Pressable
                key={hit.trade.id}
                onPress={() =>
                  router.push({
                    pathname: '/trade/[id]',
                    params: { id: hit.trade.id },
                  })
                }
                style={[
                  styles.catalystBanner,
                  { backgroundColor: c.profitBg, borderColor: `${c.profit}44` },
                ]}>
                <Ionicons name="notifications" size={16} color={c.profit} />
                <Text
                  numberOfLines={2}
                  style={[styles.catalystText, { color: c.profit }]}>
                  {hit.trade.symbol} hit {formatCurrency(hit.livePrice)} (target{' '}
                  {describePriceAlertCondition(hit.targetPrice, hit.direction)}) — tap to buy
                </Text>
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    dismissPriceHit(hit.trade.id);
                  }}
                  hitSlop={8}
                  accessibilityLabel={`Dismiss ${hit.trade.symbol} price hit alert`}>
                  <Ionicons name="close" size={16} color={c.profit} />
                </Pressable>
              </Pressable>
            ))}

            {(openTrades.length > 0 || watchingTrades.length > 0) && (
              <View style={styles.metaBar}>
                <Text
                  numberOfLines={1}
                  style={[styles.greetingText, { color: c.textSecondary, flex: 1 }]}>
                  {settings.displayName
                    ? `${settings.displayName}’s thesis ledger`
                    : 'US stock thesis ledger'}
                </Text>
                <Pressable
                  onPress={() => void onRefresh()}
                  disabled={refreshing || quotesLoading}
                  accessibilityLabel="Refresh market quotes"
                  style={[
                    styles.freshnessPill,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  <View
                    style={[
                      styles.freshnessDot,
                      { backgroundColor: freshnessDotColor },
                    ]}
                  />
                  <Text
                    style={[
                      styles.freshnessText,
                      {
                        color:
                          freshness.tone === 'offline' ? c.warning : c.textSecondary,
                      },
                    ]}>
                    {freshness.label}
                  </Text>
                  <Ionicons name="refresh-outline" size={12} color={c.accent} />
                </Pressable>
              </View>
            )}

            {viewMode === 'watchlist' && watchingTrades.length > 0 && (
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
                    placeholder="Search watchlist ideas..."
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
                  onPress={() =>
                    router.push({ pathname: '/(tabs)/add', params: { mode: 'watching' } })
                  }
                  style={[
                    styles.sortBtn,
                    { backgroundColor: c.accent, borderColor: c.accent },
                  ]}>
                  <Ionicons name="add" size={16} color={c.accentText} />
                  <Text style={[styles.sortText, { color: c.accentText }]}>
                    Idea
                  </Text>
                </Pressable>
              </View>
            )}

            {viewMode === 'holdings' && openTrades.length > 0 && (
              <>
                {/* Summary cards */}
                <View style={styles.summaryGrid}>
                  <View
                    style={[
                      styles.summaryCard,
                      cardElev,
                      {
                        backgroundColor: c.surface,
                        borderColor: c.border,
                      },
                    ]}>
                    <View
                      style={[
                        styles.summaryAccentBar,
                        { backgroundColor: c.accent },
                      ]}
                    />
                    <Text style={[styles.summaryLabel, { color: c.textMuted }]}>
                      OPEN POSITIONS
                    </Text>
                    <Text style={[styles.summaryValue, { color: c.text }]}>
                      {openTrades.length}
                    </Text>
                    <Text style={[styles.summarySub, { color: c.textSecondary }]}>
                      {summary.dueSoon > 0
                        ? `${summary.dueSoon} due within ${settings.dueSoonWindowDays}d`
                        : 'All within horizon'}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.summaryCard,
                      cardElev,
                      {
                        backgroundColor: c.surface,
                        borderColor: c.border,
                      },
                    ]}>
                    <View
                      style={[
                        styles.summaryAccentBar,
                        {
                          backgroundColor:
                            summary.totalPctPnl !== null
                              ? summary.totalPctPnl >= 0
                                ? c.profit
                                : c.loss
                              : c.border,
                        },
                      ]}
                    />
                    <View style={styles.summaryTopRow}>
                      <Text style={[styles.summaryLabel, { color: c.textSecondary }]}>
                        {summary.hasWeightedCost
                          ? summary.hasAnyFees
                            ? 'CLEAN UNREALIZED P/L'
                            : 'UNREALIZED P/L'
                          : 'AVG RETURN'}
                      </Text>
                      {quotesLoading && (
                        <ActivityIndicator size="small" color={c.accent} />
                      )}
                    </View>
                    {summary.totalPctPnl !== null ? (
                      <>
                        <Text
                          style={[
                            styles.summaryValue,
                            {
                              color:
                                summary.totalPctPnl >= 0 ? c.profit : c.loss,
                            },
                          ]}>
                          {formatPercent(summary.totalPctPnl)}
                        </Text>
                        <Text style={[styles.summarySub, { color: c.textMuted }]}>
                          {summary.totalDollarPnl !== null
                            ? settings.hideAmounts
                              ? '•••• (Privacy on)'
                              : `${formatCurrency(summary.totalDollarPnl, true)}${
                                  summary.hasAnyFees ? ' net' : ''
                                }`
                            : 'Add shares for $ P/L'}
                        </Text>
                      </>
                    ) : (
                      <>
                        <Text style={[styles.summaryValue, { color: c.textMuted }]}>
                          —
                        </Text>
                        <Text style={[styles.summarySub, { color: c.textMuted }]}>
                          Pull to refresh quotes
                        </Text>
                      </>
                    )}
                  </View>
                </View>

                {/* Next Upcoming Catalyst Callout (from offline cache -> taps straight to Radar) */}
                {nextCatalyst && (
                  <Pressable
                    onPress={() => router.push('/(tabs)/radar')}
                    accessibilityLabel={`Next upcoming catalyst: ${nextCatalyst.event.title}`}
                    style={[
                      styles.catalystBanner,
                      {
                        backgroundColor: nextCatalyst.event.beforeEstimatedSell
                          ? c.warningBg
                          : c.surface,
                        borderColor: nextCatalyst.event.beforeEstimatedSell
                          ? `${c.warning}44`
                          : c.border,
                      },
                    ]}>
                    <Ionicons
                      name={
                        nextCatalyst.event.beforeEstimatedSell
                          ? 'alert-circle'
                          : 'calendar-outline'
                      }
                      size={15}
                      color={
                        nextCatalyst.event.beforeEstimatedSell
                          ? c.warning
                          : c.accent
                      }
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.catalystText,
                        {
                          color: nextCatalyst.event.beforeEstimatedSell
                            ? c.warning
                            : c.text,
                        },
                      ]}>
                      Next catalyst: {nextCatalyst.event.title} ·{' '}
                      {nextCatalyst.event.dateDisplay} (
                      {nextCatalyst.daysAway === 0
                        ? 'Today'
                        : nextCatalyst.daysAway === 1
                          ? 'Tomorrow'
                          : `In ${nextCatalyst.daysAway}d`}
                      )
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={14}
                      color={
                        nextCatalyst.event.beforeEstimatedSell
                          ? c.warning
                          : c.textMuted
                      }
                    />
                  </Pressable>
                )}

                {/* Portfolio Allocation Bar (tap any slice chip to filter by ticker) */}
                {settings.showPortfolioAllocation && allocation.slices.length >= 2 && (
                  <View
                    style={[
                      styles.allocCard,
                      cardElev,
                      { backgroundColor: c.surface, borderColor: c.border },
                    ]}>
                    <View style={styles.allocHeader}>
                      <Text style={[styles.summaryLabel, { color: c.textSecondary }]}>
                        {allocation.hasWeightedShares
                          ? 'PORTFOLIO WEIGHTS'
                          : 'POSITION MIX (EQUAL)'}
                      </Text>
                      {allocation.hasWeightedShares && (
                        <Text style={[styles.allocTotal, { color: c.text }]}>
                          {settings.hideAmounts
                            ? 'Value ••••'
                            : formatCurrency(allocation.totalMarketValue)}
                        </Text>
                      )}
                    </View>

                    <View
                      style={[
                        styles.allocTrack,
                        { backgroundColor: c.surfaceAlt },
                      ]}>
                      {allocation.slices.map((sl, idx) => (
                        <View
                          key={sl.symbol}
                          style={{
                            flex: Math.max(sl.weightPct, 3),
                            height: '100%',
                            backgroundColor:
                              idx === 0
                                ? c.accent
                                : ALLOCATION_PALETTE[idx % ALLOCATION_PALETTE.length],
                            marginLeft: idx === 0 ? 0 : 2,
                          }}
                        />
                      ))}
                    </View>

                    <View style={styles.allocLegend}>
                      {allocation.slices.slice(0, 6).map((sl, idx) => {
                        const dotColor =
                          idx === 0
                            ? c.accent
                            : ALLOCATION_PALETTE[idx % ALLOCATION_PALETTE.length];
                        const isFiltered =
                          searchText.trim().toUpperCase() === sl.symbol;
                        return (
                          <Pressable
                            key={sl.symbol}
                            onPress={() =>
                              setSearchText(isFiltered ? '' : sl.symbol)
                            }
                            style={[
                              styles.allocChip,
                              {
                                backgroundColor: isFiltered
                                  ? c.accentSoft
                                  : c.surfaceAlt,
                                borderColor: isFiltered ? c.accent : c.border,
                              },
                            ]}>
                            <View
                              style={[
                                styles.allocDot,
                                { backgroundColor: dotColor },
                              ]}
                            />
                            <Text
                              style={[
                                styles.allocChipText,
                                { color: isFiltered ? c.accent : c.text },
                              ]}>
                              {sl.symbol}{' '}
                              <Text style={{ color: c.textSecondary }}>
                                {sl.weightPct.toFixed(0)}%
                              </Text>
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                )}

                {/* Search & Sort row */}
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
                      placeholder="Search ticker, tag, or buy reason..."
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

                {/* Filter chips */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterChips}>
                  {(
                    [
                      ['all', 'All'],
                      ['due_soon', 'Due Soon'],
                      ['green', 'Profitable'],
                      ['red', 'Underwater'],
                      ['alerts', 'Alerts On'],
                    ] as [FilterMode, string][]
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
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          viewMode === 'watchlist' ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}>
              <View style={[styles.emptyIconWrap, { backgroundColor: c.accentSoft }]}>
                <Ionicons name="bookmark-outline" size={30} color={c.accent} />
              </View>
              <Text style={[styles.emptyTitle, { color: c.text }]}>
                No watchlist ideas yet
              </Text>
              <Text style={[styles.emptyBody, { color: c.textSecondary }]}>
                Thinking about buying a stock? Log your pre-buy thesis and target
                entry price here — Radar will watch its earnings, dividends, and
                news until you're ready to buy in 1 tap.
              </Text>
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/(tabs)/add', params: { mode: 'watching' } })
                }
                style={[styles.emptyBtn, { backgroundColor: c.accent }]}>
                <Ionicons name="bookmark-outline" size={18} color={c.accentText} />
                <Text style={[styles.emptyBtnText, { color: c.accentText }]}>
                  Add a Stock to Watch
                </Text>
              </Pressable>
            </View>
          ) : openTrades.length > 0 ? (
            <View style={styles.noMatchWrap}>
              <Text style={[styles.noMatchText, { color: c.textSecondary }]}>
                No holdings match your current search or filter.
              </Text>
              <Pressable
                onPress={() => {
                  setSearchText('');
                  setFilterMode('all');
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
              <View style={[styles.emptyIconWrap, { backgroundColor: c.accentSoft }]}>
                <Ionicons name="receipt-outline" size={32} color={c.accent} />
              </View>
              <Text style={[styles.emptyTitle, { color: c.text }]}>
                No receipts yet!
              </Text>
              <Text style={[styles.emptyBody, { color: c.textSecondary }]}>
                Log why you bought your next US stock before hindsight kicks in.
                HoldMyStock links your buy time to its market price, tracks your
                planned sell date, and watches news & upcoming earnings for you.
              </Text>
              <Pressable
                onPress={() => router.push('/(tabs)/add')}
                style={[styles.emptyBtn, { backgroundColor: c.accent }]}>
                <Ionicons name="add" size={18} color={c.accentText} />
                <Text style={[styles.emptyBtnText, { color: c.accentText }]}>
                  Log Your First Buy
                </Text>
              </Pressable>
              <Pressable
                onPress={handleSeedSamples}
                disabled={seeding}
                style={[
                  styles.demoBtn,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                {seeding ? (
                  <ActivityIndicator size="small" color={c.accent} />
                ) : (
                  <Text style={[styles.demoBtnText, { color: c.text }]}>
                    Try Sample Holdings (AAPL & NVDA)
                  </Text>
                )}
              </Pressable>
            </View>
          )
        }
        renderItem={({ item }) => (
          <TradeCard
            trade={item}
            quote={quotes[item.symbol]}
            alertState={watchlistAlertStates[item.id]}
            onPress={() =>
              router.push({
                pathname: '/trade/[id]',
                params: { id: item.id },
              })
            }
          />
        )}
      />

      {/* Undo Delete Bar */}
      {lastDeleted && (
        <View
          style={[
            styles.undoBar,
            { backgroundColor: c.surface, borderColor: c.accent },
          ]}>
          <Text style={[styles.undoText, { color: c.text }]}>
            Deleted {lastDeleted.trade.symbol}
          </Text>
          <View style={styles.undoActions}>
            <Pressable
              onPress={() => void undoLastDelete()}
              style={[styles.undoBtn, { backgroundColor: c.accent }]}>
              <Text style={{ color: c.accentText, fontWeight: '800', fontSize: 13 }}>
                Undo
              </Text>
            </Pressable>
            <Pressable onPress={clearLastDelete} hitSlop={8}>
              <Ionicons name="close" size={18} color={c.textMuted} />
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    padding: 16,
    paddingBottom: 36,
    flexGrow: 1,
  },
  summaryGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  greetingText: {
    fontSize: 12,
    fontWeight: '700',
  },
  freshnessPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  freshnessDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  freshnessText: {
    fontSize: 11,
    fontWeight: '700',
  },
  summaryCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  summaryAccentBar: {
    width: 28,
    height: 3.5,
    borderRadius: 999,
    marginBottom: 4,
  },
  summaryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  summaryValue: {
    fontSize: 23,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.3,
  },
  summarySub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  catalystBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
  },
  catalystText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
  },
  allocCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  allocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  allocTotal: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  allocTrack: {
    height: 9,
    borderRadius: 999,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  allocLegend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  allocChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  allocDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  allocChipText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
    paddingVertical: 32,
    alignItems: 'center',
  },
  noMatchText: {
    fontSize: 14,
  },
  emptyCard: {
    marginTop: 24,
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  emptyIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '800',
  },
  emptyBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  emptyBtn: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    width: '100%',
    justifyContent: 'center',
  },
  emptyBtnText: {
    fontSize: 15,
    fontWeight: '800',
  },
  demoBtn: {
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
  undoBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 14,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  undoText: {
    fontSize: 14,
    fontWeight: '700',
  },
  undoActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  undoBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  viewSwitch: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  viewSwitchBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 9,
  },
  viewSwitchText: {
    fontSize: 13,
    fontWeight: '800',
  },
});
