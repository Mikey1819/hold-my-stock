import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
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

import { EventCard } from '@/components/EventCard';
import { NewsCard } from '@/components/NewsCard';
import {
  loadEventAlerts,
  removeEventAlert,
  type SavedEventAlert,
  saveEventAlert,
} from '@/db/eventAlertsRepo';
import { loadMarketIntelCache, saveMarketIntelCache } from '@/db/marketCacheRepo';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import {
  buildUnifiedEventsForTrades,
  fetchRadarBundle,
  getTrackedTradesForRadar,
} from '@/services/newsAndEvents';
import { cancelReminder, scheduleEventReminder } from '@/services/notifications';
import type { StockEvent, StockNewsItem } from '@/types/trade';
import { buildCachedRadarSnapshot, formatFreshnessBadge } from '@/utils/marketCache';

type RadarEventFilter =
  | 'all'
  | 'before_sell'
  | 'earnings'
  | 'dividends'
  | 'sell_dates';

export default function RadarScreen() {
  const c = usePalette();
  const { settings } = useSettings();
  const router = useRouter();
  const { trades } = useTrades();

  const trackedTrades = useMemo(() => getTrackedTradesForRadar(trades), [trades]);
  const trackedKey = useMemo(
    () =>
      trackedTrades
        .map((t) => `${t.id}:${t.symbol}:${t.estimatedSellAt}:${t.reminderEnabled}`)
        .join('|'),
    [trackedTrades]
  );

  const initialSymbols = useMemo(
    () =>
      Array.from(new Set(trackedTrades.map((t) => t.symbol.toUpperCase()))).sort(),
    [trackedTrades]
  );

  const [symbols, setSymbols] = useState<string[]>(initialSymbols);
  const [events, setEvents] = useState<StockEvent[]>(() =>
    buildUnifiedEventsForTrades(trackedTrades, {})
  );
  const [news, setNews] = useState<StockNewsItem[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('ALL');
  const [eventFilter, setEventFilter] = useState<RadarEventFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [intelUpdatedAt, setIntelUpdatedAt] = useState<number | null>(null);
  const [intelFromCache, setIntelFromCache] = useState(false);
  const [intelOffline, setIntelOffline] = useState(false);
  const [savedAlerts, setSavedAlerts] = useState<Record<string, SavedEventAlert>>({});

  useEffect(() => {
    void loadEventAlerts().then(setSavedAlerts);
  }, []);

  const loadRadar = useCallback(
    async (force = false) => {
      if (trackedTrades.length === 0) {
        setSymbols([]);
        setEvents([]);
        setNews([]);
        setIntelUpdatedAt(null);
        setIntelFromCache(false);
        setIntelOffline(false);
        return;
      }

      // 1. Hydrate instantaneously from offline SQLite/localStorage cache
      setSymbols(initialSymbols);
      const cached = await loadMarketIntelCache();
      const cachedSnap = buildCachedRadarSnapshot(trackedTrades, cached);
      if (cachedSnap.hasCachedIntel) {
        setEvents(cachedSnap.events);
        setNews(cachedSnap.news);
        setIntelUpdatedAt(cachedSnap.updatedAt);
        setIntelFromCache(true);
      } else {
        setEvents((prev) =>
          prev.length > 0 ? prev : buildUnifiedEventsForTrades(trackedTrades, {})
        );
      }

      // 2. Refresh live Yahoo RSS & Nasdaq earnings/dividends in background
      if (!force) setLoading(true);
      try {
        const bundle = await fetchRadarBundle(trackedTrades, force);
        if (bundle.hasLiveData) {
          const mergedCache = await saveMarketIntelCache(
            bundle.externalBySymbol,
            bundle.newsBySymbol
          );
          const hydrated = buildCachedRadarSnapshot(trackedTrades, mergedCache);
          setSymbols(hydrated.symbols);
          setEvents(hydrated.events);
          setNews(hydrated.news);
          setIntelUpdatedAt(Date.now());
          setIntelFromCache(false);
          setIntelOffline(false);
        } else {
          // Offline or throttled — preserve cached snapshot cleanly
          setIntelOffline(true);
          setIntelFromCache(true);
        }
      } catch {
        setIntelOffline(true);
        setIntelFromCache(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trackedKey]
  );

  useEffect(() => {
    void loadRadar(false);
  }, [loadRadar]);

  useEffect(() => {
    if (selectedSymbol !== 'ALL' && !symbols.includes(selectedSymbol)) {
      setSelectedSymbol('ALL');
    }
  }, [symbols, selectedSymbol]);

  const symbolEvents = useMemo(
    () =>
      selectedSymbol === 'ALL'
        ? events
        : events.filter((e) => e.symbol === selectedSymbol),
    [events, selectedSymbol]
  );

  const beforeSellCount = useMemo(
    () => symbolEvents.filter((e) => e.beforeEstimatedSell).length,
    [symbolEvents]
  );

  const qLower = searchText.trim().toLowerCase();

  const filteredEvents = useMemo(
    () =>
      symbolEvents.filter((e) => {
        if (eventFilter === 'before_sell' && !e.beforeEstimatedSell) return false;
        if (eventFilter === 'earnings' && e.kind !== 'earnings') return false;
        if (
          eventFilter === 'dividends' &&
          e.kind !== 'ex_dividend' &&
          e.kind !== 'dividend_pay'
        ) {
          return false;
        }
        if (eventFilter === 'sell_dates' && e.kind !== 'estimated_sell') {
          return false;
        }
        if (qLower) {
          const hay = `${e.symbol} ${e.title} ${e.subtitle ?? ''} ${e.dateDisplay}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      }),
    [symbolEvents, eventFilter, qLower]
  );

  const filteredNews = useMemo(
    () =>
      news.filter((n) => {
        if (selectedSymbol !== 'ALL' && n.symbol !== selectedSymbol) return false;
        if (qLower) {
          const hay = `${n.symbol} ${n.title} ${n.summary} ${n.publisher}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      }),
    [news, selectedSymbol, qLower]
  );

  const handleToggleEventReminder = async (ev: StockEvent) => {
    if (savedAlerts[ev.id]) {
      const { removed, alerts } = await removeEventAlert(ev.id);
      if (removed?.notificationId) {
        await cancelReminder(removed.notificationId);
      }
      setSavedAlerts(alerts);
      return;
    }

    const notifId = await scheduleEventReminder({
      symbol: ev.symbol,
      title: ev.title,
      eventDateMs: ev.dateMs,
      subtitle: ev.subtitle,
      reminderHour: settings.reminderHour,
    });

    if (notifId || Platform.OS === 'web') {
      const alerts = await saveEventAlert({
        eventId: ev.id,
        symbol: ev.symbol,
        title: ev.title,
        dateMs: ev.dateMs,
        notificationId: notifId,
        createdAt: Date.now(),
      });
      setSavedAlerts(alerts);
      if (Platform.OS !== 'web') {
        Alert.alert(
          'Reminder Scheduled',
          `We'll notify you 1 day before ${ev.title} (${ev.dateDisplay}).`
        );
      }
    } else {
      Alert.alert(
        'Notifications Unavailable',
        'Enable notification permissions on your phone to schedule local event alerts.'
      );
    }
  };

  if (trackedTrades.length === 0) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: c.bg }]}>
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <View style={[styles.emptyIconWrap, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="radio-outline" size={32} color={c.accent} />
          </View>
          <Text style={[styles.emptyTitle, { color: c.text }]}>
            Radar is clear
          </Text>
          <Text style={[styles.emptyBody, { color: c.textSecondary }]}>
            Every US stock you currently hold (or set a notification on) shows
            up here with upcoming earnings dates, ex-dividend dates, your
            planned sell dates, and related stock news.
          </Text>
          <Pressable
            onPress={() => router.push('/(tabs)/add')}
            style={[styles.emptyBtn, { backgroundColor: c.accent }]}>
            <Text style={[styles.emptyBtnText, { color: c.accentText }]}>
              Log a Stock to Track
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const freshness = formatFreshnessBadge({
    updatedAt: intelUpdatedAt,
    fromCache: intelFromCache,
    refreshing: loading || refreshing,
    offlineError: intelOffline,
  });
  const freshnessDotColor =
    freshness.tone === 'live'
      ? c.profit
      : freshness.tone === 'syncing'
        ? c.accent
        : c.warning;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: c.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadRadar(true);
          }}
          tintColor={c.accent}
        />
      }>
      {/* Ticker filter chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}>
        <Pressable
          onPress={() => setSelectedSymbol('ALL')}
          style={[
            styles.chip,
            {
              backgroundColor:
                selectedSymbol === 'ALL' ? c.accent : c.surface,
              borderColor: selectedSymbol === 'ALL' ? c.accent : c.border,
            },
          ]}>
          <Text
            style={[
              styles.chipText,
              {
                color:
                  selectedSymbol === 'ALL' ? c.accentText : c.textSecondary,
              },
            ]}>
            All ({symbols.length})
          </Text>
        </Pressable>

        {symbols.map((sym) => {
          const active = selectedSymbol === sym;
          return (
            <Pressable
              key={sym}
              onPress={() => setSelectedSymbol(sym)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? c.accent : c.surface,
                  borderColor: active ? c.accent : c.border,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? c.accentText : c.text },
                ]}>
                {sym}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Offline-first cache freshness & 1-tap refresh row */}
      <View style={styles.statusRow}>
        <View
          style={[
            styles.freshnessPill,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          {loading || refreshing ? (
            <ActivityIndicator size="small" color={c.accent} />
          ) : (
            <View
              style={[
                styles.freshnessDot,
                { backgroundColor: freshnessDotColor },
              ]}
            />
          )}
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
        </View>

        <Pressable
          onPress={() => {
            setRefreshing(true);
            void loadRadar(true);
          }}
          disabled={loading || refreshing}
          accessibilityLabel="Refresh Radar intel"
          style={[
            styles.refreshBtn,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <Ionicons name="refresh-outline" size={14} color={c.accent} />
          <Text style={[styles.refreshBtnText, { color: c.text }]}>Refresh</Text>
        </Pressable>
      </View>

      {/* Keyword search across events & news */}
      <View
        style={[
          styles.searchBox,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <Ionicons name="search" size={15} color={c.textMuted} />
        <TextInput
          value={searchText}
          onChangeText={setSearchText}
          placeholder="Search earnings, dividends, or news..."
          placeholderTextColor={c.textMuted}
          style={[styles.searchInput, { color: c.text }]}
        />
        {searchText.length > 0 && (
          <Pressable
            onPress={() => setSearchText('')}
            accessibilityLabel="Clear Radar search">
            <Ionicons name="close-circle" size={16} color={c.textMuted} />
          </Pressable>
        )}
      </View>

      {/* Event Type Filter Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}>
        {(
          [
            ['all', 'All Events'],
            [
              'before_sell',
              beforeSellCount > 0 ? `Before Sell (${beforeSellCount})` : 'Before Sell',
            ],
            ['earnings', 'Earnings'],
            ['dividends', 'Dividends'],
            ['sell_dates', 'Sell Dates'],
          ] as [RadarEventFilter, string][]
        ).map(([mode, label]) => {
          const active = eventFilter === mode;
          return (
            <Pressable
              key={mode}
              onPress={() => setEventFilter(mode)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: active
                    ? mode === 'before_sell'
                      ? c.warningBg
                      : c.accent
                    : c.surface,
                  borderColor: active
                    ? mode === 'before_sell'
                      ? c.warning
                      : c.accent
                    : c.border,
                },
              ]}>
              <Text
                style={[
                  styles.filterChipText,
                  {
                    color: active
                      ? mode === 'before_sell'
                        ? c.warning
                        : c.accentText
                      : c.textSecondary,
                  },
                ]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Upcoming Events */}
      <View style={styles.sectionHeader}>
        <Ionicons name="calendar-outline" size={16} color={c.accent} />
        <Text style={[styles.sectionTitle, { color: c.text }]}>
          Upcoming Events ({filteredEvents.length})
        </Text>
      </View>

      {filteredEvents.length > 0 ? (
        filteredEvents.map((ev) => (
          <EventCard
            key={ev.id}
            event={ev}
            reminded={!!savedAlerts[ev.id]}
            onPress={
              ev.tradeId
                ? () =>
                    router.push({
                      pathname: '/trade/[id]',
                      params: { id: ev.tradeId! },
                    })
                : undefined
            }
            onRemind={
              ev.kind !== 'estimated_sell'
                ? () => void handleToggleEventReminder(ev)
                : undefined
            }
          />
        ))
      ) : (
        <Text style={[styles.emptySection, { color: c.textMuted }]}>
          No upcoming events found for this selection.
        </Text>
      )}

      {/* Related News */}
      <View style={[styles.sectionHeader, { marginTop: 14 }]}>
        <Ionicons name="newspaper-outline" size={16} color={c.accent} />
        <Text style={[styles.sectionTitle, { color: c.text }]}>
          Related Stock News ({filteredNews.length})
        </Text>
      </View>

      {filteredNews.length > 0 ? (
        filteredNews.map((item) => (
          <NewsCard
            key={`${item.symbol}-${item.id}`}
            item={item}
            showTicker={selectedSymbol === 'ALL'}
          />
        ))
      ) : (
        <Text style={[styles.emptySection, { color: c.textMuted }]}>
          {loading
            ? 'Loading related headlines...'
            : 'No recent headlines returned right now. Pull down to retry.'}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 36,
  },
  chipsRow: {
    gap: 8,
    paddingBottom: 14,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  freshnessPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  freshnessDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  freshnessText: {
    fontSize: 11,
    fontWeight: '700',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  refreshBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
  },
  filterRow: {
    gap: 7,
    paddingBottom: 12,
  },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  emptySection: {
    fontSize: 13,
    marginBottom: 12,
  },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  loadingWrap: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 13,
  },
  emptyWrap: {
    flex: 1,
    padding: 16,
    justifyContent: 'center',
  },
  emptyCard: {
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
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
  },
  emptyBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
});
