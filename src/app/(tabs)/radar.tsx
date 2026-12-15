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
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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
        return;
      }
      // Show tracked symbols & planned sell dates immediately while live intel loads
      setSymbols(initialSymbols);
      setEvents((prev) =>
        prev.length > 0 ? prev : buildUnifiedEventsForTrades(trackedTrades, {})
      );
      if (!force) setLoading(true);
      try {
        const bundle = await fetchRadarBundle(trackedTrades, force);
        setSymbols(bundle.symbols);
        setEvents(bundle.events);
        setNews(bundle.news);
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

  const filteredEvents = useMemo(
    () =>
      selectedSymbol === 'ALL'
        ? events
        : events.filter((e) => e.symbol === selectedSymbol),
    [events, selectedSymbol]
  );

  const filteredNews = useMemo(
    () =>
      selectedSymbol === 'ALL'
        ? news
        : news.filter((n) => n.symbol === selectedSymbol),
    [news, selectedSymbol]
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

      {loading && (
        <View style={styles.inlineLoading}>
          <ActivityIndicator size="small" color={c.accent} />
          <Text style={[styles.loadingText, { color: c.textSecondary }]}>
            Scanning earnings, dividends & latest headlines...
          </Text>
        </View>
      )}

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
