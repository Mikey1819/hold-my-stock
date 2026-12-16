import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { importEventAlerts } from '@/db/eventAlertsRepo';
import { loadCachedQuotes, saveCachedQuotes } from '@/db/marketCacheRepo';
import {
  loadLastWatchlistCheckAt,
  loadWatchlistAlertStates,
  rearmWatchlistAlertState,
  saveWatchlistAlertDirection,
  seedWatchlistAlertState,
} from '@/db/priceAlertsRepo';
import {
  closeTrade,
  convertWatchlistTrade,
  createTrade,
  deleteTrade,
  ensureRecoveredFromSafeCopy,
  importBackupRecords,
  listTradeNotes,
  listTrades,
  reopenTrade,
  restoreDeletedTrade,
  updateTrade,
} from '@/db/tradesRepo';
import { fetchQuote, fetchQuotes } from '@/services/marketData';
import {
  cancelReminder,
  ensureNotificationPermission,
  initNotifications,
  scheduleSellReminder,
} from '@/services/notifications';
import {
  evaluateAndNotifyWatchlistAlerts,
  syncWatchlistBackgroundTask,
} from '@/services/watchlistMonitor';
import type {
  CloseTradeInput,
  ConvertWatchlistInput,
  CreateTradeInput,
  QuoteSnapshot,
  Trade,
  TradeNote,
  UpdateTradeInput,
} from '@/types/trade';
import type { HoldMyStockBackup } from '@/utils/backup';
import type {
  PriceAlertDirection,
  TriggeredWatchlistAlert,
  WatchlistAlertState,
} from '@/utils/priceAlerts';
import { addMonths } from '@/utils/pricing';
import { useSettings } from './use-settings';

interface DeletedSnapshot {
  trade: Trade;
  notes: TradeNote[];
}

interface TradesContextValue {
  trades: Trade[];
  openTrades: Trade[];
  watchingTrades: Trade[];
  closedTrades: Trade[];
  quotes: Record<string, QuoteSnapshot>;
  quotesUpdatedAt: number | null;
  quotesFromCache: boolean;
  quotesOffline: boolean;
  loading: boolean;
  quotesLoading: boolean;
  recoveredFromSafeCopy: boolean;
  lastDeleted: DeletedSnapshot | null;
  watchlistAlertStates: Record<string, WatchlistAlertState>;
  recentPriceHits: TriggeredWatchlistAlert[];
  lastPriceCheckAt: number | null;
  refreshAll: (forceQuotes?: boolean) => Promise<void>;
  addTrade: (
    input: CreateTradeInput,
    options?: { priceAlertDirection?: PriceAlertDirection }
  ) => Promise<Trade>;
  editTrade: (id: string, patch: UpdateTradeInput) => Promise<Trade | null>;
  markTradeClosed: (id: string, input: CloseTradeInput) => Promise<Trade | null>;
  convertWatchlistToHolding: (
    id: string,
    input: ConvertWatchlistInput
  ) => Promise<Trade | null>;
  reopenClosedTrade: (id: string) => Promise<Trade | null>;
  removeTrade: (id: string) => Promise<void>;
  undoLastDelete: () => Promise<void>;
  clearLastDelete: () => void;
  dismissPriceHit: (tradeId: string) => void;
  rearmPriceAlert: (tradeId: string) => Promise<void>;
  setPriceAlertDirection: (
    tradeId: string,
    direction: PriceAlertDirection
  ) => Promise<void>;
  checkWatchlistPricesNow: () => Promise<{
    checkedCount: number;
    triggeredCount: number;
  }>;
  importBackup: (
    backup: Pick<HoldMyStockBackup, 'trades' | 'notes' | 'settings' | 'eventAlerts'>,
    mode: 'merge' | 'replace'
  ) => Promise<{ addedTrades: number; updatedTrades: number; addedNotes: number }>;
  seedSamplePortfolio: () => Promise<void>;
  seedSampleClosedTrades: () => Promise<void>;
  resyncAllReminders: () => Promise<number>;
}

const TradesContext = createContext<TradesContextValue | null>(null);

export function TradesProvider({ children }: { children: React.ReactNode }) {
  const { settings, replaceSettings } = useSettings();
  const [trades, setTrades] = useState<Trade[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteSnapshot>>({});
  const [quotesUpdatedAt, setQuotesUpdatedAt] = useState<number | null>(null);
  const [quotesFromCache, setQuotesFromCache] = useState(false);
  const [quotesOffline, setQuotesOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [recoveredFromSafeCopy, setRecoveredFromSafeCopy] = useState(false);
  const [lastDeleted, setLastDeleted] = useState<DeletedSnapshot | null>(null);
  const [watchlistAlertStates, setWatchlistAlertStates] = useState<
    Record<string, WatchlistAlertState>
  >({});
  const [recentPriceHits, setRecentPriceHits] = useState<TriggeredWatchlistAlert[]>([]);
  const [lastPriceCheckAt, setLastPriceCheckAt] = useState<number | null>(null);
  const tradesRef = useRef<Trade[]>([]);
  tradesRef.current = trades;
  const quotesRef = useRef<Record<string, QuoteSnapshot>>({});
  quotesRef.current = quotes;

  const recordTriggeredHits = useCallback((hits: TriggeredWatchlistAlert[]) => {
    if (hits.length === 0) return;
    setRecentPriceHits((prev) => {
      const map = new Map(prev.map((h) => [h.trade.id, h]));
      for (const hit of hits) {
        map.set(hit.trade.id, hit);
      }
      return Array.from(map.values());
    });
  }, []);

  const loadQuotesForTrades = useCallback(
    async (items: Trade[], force = false) => {
      const activeSymbols = Array.from(
        new Set(
          items
            .filter((t) => t.status === 'open' || t.status === 'watching')
            .map((t) => t.symbol)
        )
      );
      if (activeSymbols.length === 0) return;

      setQuotesLoading(true);
      try {
        const latest = await fetchQuotes(activeSymbols, force);
        if (Object.keys(latest).length > 0) {
          const mergedQuotes = { ...quotesRef.current, ...latest };
          setQuotes(mergedQuotes);
          const saved = await saveCachedQuotes(latest);
          setQuotesUpdatedAt(saved.updatedAt ?? Date.now());
          setQuotesFromCache(false);
          setQuotesOffline(false);

          const check = await evaluateAndNotifyWatchlistAlerts(items, mergedQuotes);
          setWatchlistAlertStates(check.states);
          setLastPriceCheckAt(check.checkedAt);
          recordTriggeredHits(check.triggered);
        } else {
          setQuotesOffline(true);
          setQuotesFromCache(true);
        }
      } catch {
        setQuotesOffline(true);
        setQuotesFromCache(true);
      } finally {
        setQuotesLoading(false);
      }
    },
    [recordTriggeredHits]
  );

  const refreshAll = useCallback(
    async (forceQuotes = false) => {
      try {
        const [recovered, cachedQuotes, savedAlertStates, lastCheck] =
          await Promise.all([
            ensureRecoveredFromSafeCopy(),
            loadCachedQuotes(),
            loadWatchlistAlertStates(),
            loadLastWatchlistCheckAt(),
          ]);
        if (recovered) setRecoveredFromSafeCopy(true);
        setWatchlistAlertStates(savedAlertStates);
        setLastPriceCheckAt(lastCheck);
        if (Object.keys(cachedQuotes.quotes).length > 0) {
          setQuotes((prev) =>
            Object.keys(prev).length > 0 ? { ...cachedQuotes.quotes, ...prev } : cachedQuotes.quotes
          );
          setQuotesUpdatedAt((prev) => prev ?? cachedQuotes.updatedAt);
          setQuotesFromCache((prev) => (prev ? true : !forceQuotes));
        }
        const all = await listTrades();
        setTrades(all);
        setLoading(false);
        await loadQuotesForTrades(all, forceQuotes);
      } catch {
        // Never allow an unhandled storage/network rejection to crash app launch
      } finally {
        setLoading(false);
      }
    },
    [loadQuotesForTrades]
  );

  useEffect(() => {
    void initNotifications();
    void refreshAll(false);
  }, [refreshAll]);

  const hasArmedWatchlistAlerts = trades.some(
    (t) => t.status === 'watching' && t.reminderEnabled && t.buyPrice > 0
  );

  // Sync Android/iOS periodic background task whenever armed watchlist count changes
  useEffect(() => {
    void syncWatchlistBackgroundTask(hasArmedWatchlistAlerts);
  }, [hasArmedWatchlistAlerts]);

  // Foreground poll (every 5m) + check immediately on app resume when watchlist alerts are armed
  useEffect(() => {
    if (!hasArmedWatchlistAlerts) return;

    const checkWatchingOnly = async () => {
      const currentTrades = tradesRef.current;
      const watchSymbols = Array.from(
        new Set(
          currentTrades
            .filter((t) => t.status === 'watching' && t.reminderEnabled)
            .map((t) => t.symbol)
        )
      );
      if (watchSymbols.length === 0) return;
      try {
        const fresh = await fetchQuotes(watchSymbols, true);
        if (Object.keys(fresh).length > 0) {
          const merged = { ...quotesRef.current, ...fresh };
          setQuotes(merged);
          await saveCachedQuotes(fresh);
          setQuotesUpdatedAt(Date.now());
          const check = await evaluateAndNotifyWatchlistAlerts(currentTrades, merged);
          setWatchlistAlertStates(check.states);
          setLastPriceCheckAt(check.checkedAt);
          recordTriggeredHits(check.triggered);
        }
      } catch {
        // Silent background retry on next tick
      }
    };

    const interval = setInterval(() => {
      void checkWatchingOnly();
    }, 5 * 60 * 1000);

    let lastAppState: string = AppState.currentState ?? 'active';
    const sub = AppState.addEventListener('change', (nextState) => {
      if (lastAppState !== 'active' && nextState === 'active') {
        void checkWatchingOnly();
      }
      lastAppState = nextState;
    });

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [hasArmedWatchlistAlerts, recordTriggeredHits]);

  const addTrade = useCallback(
    async (
      input: CreateTradeInput,
      options?: { priceAlertDirection?: PriceAlertDirection }
    ): Promise<Trade> => {
      const created = await createTrade(input);

      let finalTrade = created;
      if (created.status === 'open' && created.reminderEnabled) {
        const reminderId = await scheduleSellReminder({
          tradeId: created.id,
          symbol: created.symbol,
          buyPrice: created.buyPrice,
          buyReason: created.buyReason,
          estimatedSellAt: created.estimatedSellAt,
          reminderHour: settings.reminderHour,
          leadDays: settings.reminderLeadDays,
        });
        if (reminderId) {
          const patched = await updateTrade(created.id, { reminderId });
          if (patched) finalTrade = patched;
        }
      } else if (created.status === 'watching' && created.reminderEnabled) {
        void ensureNotificationPermission();
        const seeded = await seedWatchlistAlertState(
          created,
          options?.priceAlertDirection
        );
        setWatchlistAlertStates(seeded);
      }

      const nextTrades = [finalTrade, ...tradesRef.current];
      setTrades(nextTrades);

      void fetchQuote(finalTrade.symbol, false)
        .then(async (q) => {
          const mergedQuotes = { ...quotesRef.current, [q.symbol]: q };
          setQuotes(mergedQuotes);
          const saved = await saveCachedQuotes({ [q.symbol]: q });
          setQuotesUpdatedAt(saved.updatedAt ?? Date.now());
          setQuotesFromCache(false);
          setQuotesOffline(false);

          if (finalTrade.status === 'watching' && finalTrade.reminderEnabled) {
            const check = await evaluateAndNotifyWatchlistAlerts(
              nextTrades,
              mergedQuotes
            );
            setWatchlistAlertStates(check.states);
            setLastPriceCheckAt(check.checkedAt);
            recordTriggeredHits(check.triggered);
          }
        })
        .catch(() => {});

      return finalTrade;
    },
    [settings.reminderHour, settings.reminderLeadDays, recordTriggeredHits]
  );

  const editTrade = useCallback(
    async (id: string, patch: UpdateTradeInput): Promise<Trade | null> => {
      const existing = trades.find((t) => t.id === id);
      const nextPatch: UpdateTradeInput = { ...patch };

      const reminderToggled =
        patch.reminderEnabled !== undefined ||
        patch.estimatedSellAt !== undefined ||
        patch.buyReason !== undefined;

      if (existing && existing.status === 'open' && reminderToggled) {
        await cancelReminder(existing.reminderId);
        const shouldRemind = patch.reminderEnabled ?? existing.reminderEnabled;
        if (shouldRemind) {
          const reminderId = await scheduleSellReminder({
            tradeId: id,
            symbol: existing.symbol,
            buyPrice: patch.buyPrice ?? existing.buyPrice,
            buyReason: patch.buyReason ?? existing.buyReason,
            estimatedSellAt: patch.estimatedSellAt ?? existing.estimatedSellAt,
            reminderHour: settings.reminderHour,
            leadDays: settings.reminderLeadDays,
          });
          nextPatch.reminderId = reminderId;
        } else {
          nextPatch.reminderId = null;
        }
      }

      const updated = await updateTrade(id, nextPatch);
      if (updated) {
        const nextTrades = tradesRef.current.map((t) =>
          t.id === id ? updated : t
        );
        tradesRef.current = nextTrades;
        setTrades(nextTrades);
        if (updated.status === 'watching') {
          if (updated.reminderEnabled) {
            void ensureNotificationPermission();
          }
          const check = await evaluateAndNotifyWatchlistAlerts(
            nextTrades,
            quotesRef.current
          );
          setWatchlistAlertStates(check.states);
          setLastPriceCheckAt(check.checkedAt);
          recordTriggeredHits(check.triggered);
        }
      }
      return updated;
    },
    [trades, settings.reminderHour, settings.reminderLeadDays, recordTriggeredHits]
  );

  const markTradeClosed = useCallback(
    async (id: string, input: CloseTradeInput): Promise<Trade | null> => {
      const existing = trades.find((t) => t.id === id);
      if (existing?.reminderId) {
        await cancelReminder(existing.reminderId);
      }
      const closed = await closeTrade(id, input);
      if (closed) {
        setTrades((prev) => prev.map((t) => (t.id === id ? closed : t)));
      }
      return closed;
    },
    [trades]
  );

  const convertWatchlistToHolding = useCallback(
    async (id: string, input: ConvertWatchlistInput): Promise<Trade | null> => {
      const existing = trades.find((t) => t.id === id);
      let reminderId: string | null = null;
      if (existing && input.reminderEnabled) {
        reminderId = await scheduleSellReminder({
          tradeId: id,
          symbol: existing.symbol,
          buyPrice: input.buyPrice,
          buyReason: existing.buyReason,
          estimatedSellAt: input.estimatedSellAt,
          reminderHour: settings.reminderHour,
          leadDays: settings.reminderLeadDays,
        });
      }
      const converted = await convertWatchlistTrade(id, {
        ...input,
        reminderId,
      });
      if (converted) {
        const nextTrades = tradesRef.current.map((t) =>
          t.id === id ? converted : t
        );
        setTrades(nextTrades);
        setRecentPriceHits((prev) => prev.filter((h) => h.trade.id !== id));
        const check = await evaluateAndNotifyWatchlistAlerts(
          nextTrades,
          quotesRef.current
        );
        setWatchlistAlertStates(check.states);
      }
      return converted;
    },
    [trades, settings.reminderHour, settings.reminderLeadDays]
  );

  const reopenClosedTrade = useCallback(async (id: string): Promise<Trade | null> => {
    const reopened = await reopenTrade(id);
    if (reopened) {
      setTrades((prev) => prev.map((t) => (t.id === id ? reopened : t)));
      void fetchQuote(reopened.symbol, false)
        .then(async (q) => {
          setQuotes((prev) => ({ ...prev, [q.symbol]: q }));
          const saved = await saveCachedQuotes({ [q.symbol]: q });
          setQuotesUpdatedAt(saved.updatedAt ?? Date.now());
          setQuotesFromCache(false);
          setQuotesOffline(false);
        })
        .catch(() => {});
    }
    return reopened;
  }, []);

  const removeTrade = useCallback(
    async (id: string): Promise<void> => {
      const existing = trades.find((t) => t.id === id);
      const existingNotes = await listTradeNotes(id);
      if (existing?.reminderId) {
        await cancelReminder(existing.reminderId);
      }
      await deleteTrade(id);
      setTrades((prev) => prev.filter((t) => t.id !== id));
      if (existing) {
        setLastDeleted({ trade: existing, notes: existingNotes });
      }
    },
    [trades]
  );

  const undoLastDelete = useCallback(async (): Promise<void> => {
    if (!lastDeleted) return;
    await restoreDeletedTrade(lastDeleted.trade, lastDeleted.notes);
    setTrades((prev) => [lastDeleted.trade, ...prev]);
    setLastDeleted(null);
  }, [lastDeleted]);

  const clearLastDelete = useCallback(() => {
    setLastDeleted(null);
  }, []);

  const dismissPriceHit = useCallback((tradeId: string) => {
    setRecentPriceHits((prev) => prev.filter((h) => h.trade.id !== tradeId));
  }, []);

  const rearmPriceAlert = useCallback(async (tradeId: string) => {
    const next = await rearmWatchlistAlertState(tradeId);
    setWatchlistAlertStates(next);
    setRecentPriceHits((prev) => prev.filter((h) => h.trade.id !== tradeId));
  }, []);

  const setPriceAlertDirection = useCallback(
    async (tradeId: string, direction: PriceAlertDirection) => {
      const target = tradesRef.current.find((t) => t.id === tradeId);
      if (!target) return;
      const saved = await saveWatchlistAlertDirection(target, direction);
      setWatchlistAlertStates(saved);
      setRecentPriceHits((prev) => prev.filter((h) => h.trade.id !== tradeId));
      const check = await evaluateAndNotifyWatchlistAlerts(
        tradesRef.current,
        quotesRef.current
      );
      setWatchlistAlertStates(check.states);
      setLastPriceCheckAt(check.checkedAt);
      recordTriggeredHits(check.triggered);
    },
    [recordTriggeredHits]
  );

  const checkWatchlistPricesNow = useCallback(async (): Promise<{
    checkedCount: number;
    triggeredCount: number;
  }> => {
    const armed = tradesRef.current.filter(
      (t) => t.status === 'watching' && t.reminderEnabled && t.buyPrice > 0
    );
    const symbols = Array.from(new Set(armed.map((t) => t.symbol)));
    if (symbols.length === 0) {
      return { checkedCount: 0, triggeredCount: 0 };
    }
    const fresh = await fetchQuotes(symbols, true);
    const merged = { ...quotesRef.current, ...fresh };
    if (Object.keys(fresh).length > 0) {
      setQuotes(merged);
      await saveCachedQuotes(fresh);
      setQuotesUpdatedAt(Date.now());
      setQuotesFromCache(false);
      setQuotesOffline(false);
    }
    const check = await evaluateAndNotifyWatchlistAlerts(tradesRef.current, merged);
    setWatchlistAlertStates(check.states);
    setLastPriceCheckAt(check.checkedAt);
    recordTriggeredHits(check.triggered);
    return {
      checkedCount: armed.length,
      triggeredCount: check.triggered.length,
    };
  }, [recordTriggeredHits]);

  const importBackup = useCallback(
    async (
      backup: Pick<HoldMyStockBackup, 'trades' | 'notes' | 'settings' | 'eventAlerts'>,
      mode: 'merge' | 'replace'
    ) => {
      const result = await importBackupRecords(backup, mode);
      if (backup.settings) {
        await replaceSettings(backup.settings);
      }
      if (backup.eventAlerts) {
        await importEventAlerts(backup.eventAlerts, mode);
      }
      const all = await listTrades();
      setTrades(all);
      void loadQuotesForTrades(all, false);
      return result;
    },
    [loadQuotesForTrades, replaceSettings]
  );

  const seedSamplePortfolio = useCallback(async () => {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const sampleQuotes = await fetchQuotes(['AAPL', 'NVDA'], false).catch(
      () => ({} as Record<string, QuoteSnapshot>)
    );

    const aaplPrice = sampleQuotes.AAPL?.price
      ? Math.round(sampleQuotes.AAPL.price * 0.94 * 100) / 100
      : 295.0;
    const nvdaPrice = sampleQuotes.NVDA?.price
      ? Math.round(sampleQuotes.NVDA.price * 0.92 * 100) / 100
      : 145.0;

    await addTrade({
      symbol: 'AAPL',
      companyName: sampleQuotes.AAPL?.companyName || 'Apple Inc.',
      buyAt: now - 21 * DAY,
      buyPrice: aaplPrice,
      marketPriceAtBuy: aaplPrice,
      priceSource: 'auto_intraday',
      shares: 5,
      buyReason:
        'Services margin keeps compounding and iPhone upgrade cycle looks stronger into next earnings. Bought the pullback to hold through Q1 results.',
      thesisTags: ['Long-Term Compounder', 'Earnings Play'],
      estimatedSellAt: addMonths(now, 3),
      estimatedSellLabel: 'After next earnings',
      targetSellPrice: Math.round(aaplPrice * 1.18 * 100) / 100,
      exitCondition: 'Re-evaluate if Services YoY growth slows below 10%.',
      reminderEnabled: true,
    });

    await addTrade({
      symbol: 'NVDA',
      companyName: sampleQuotes.NVDA?.companyName || 'NVIDIA Corporation',
      buyAt: now - 10 * DAY,
      buyPrice: nvdaPrice,
      marketPriceAtBuy: nvdaPrice,
      priceSource: 'auto_intraday',
      shares: 10,
      buyReason:
        'Hyperscaler AI capex guidance remains strong; bought on chip-sector volatility for a 6-month swing.',
      thesisTags: ['AI / Tech', 'Dip Buy'],
      estimatedSellAt: addMonths(now, 6),
      estimatedSellLabel: '6 months',
      targetSellPrice: Math.round(nvdaPrice * 1.25 * 100) / 100,
      exitCondition: 'Cut if gross margin drops below 70% or data center demand stalls.',
      reminderEnabled: true,
    });
  }, [addTrade]);

  const seedSampleClosedTrades = useCallback(async () => {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    const msft = await createTrade({
      symbol: 'MSFT',
      companyName: 'Microsoft Corporation',
      buyAt: now - 105 * DAY,
      buyPrice: 412.0,
      marketPriceAtBuy: 412.0,
      priceSource: 'auto_daily',
      shares: 4,
      buyReason:
        'Azure AI backlog accelerating and enterprise Copilot renewals steady; bought on macro pullback for a 3-month hold.',
      thesisTags: ['Long-Term Compounder', 'Earnings Play'],
      estimatedSellAt: now - 14 * DAY,
      estimatedSellLabel: '3 months',
      targetSellPrice: 465.0,
      exitCondition: 'Exit if Azure growth decelerates below 28%.',
      reminderEnabled: false,
    });
    const closedMsft = await closeTrade(msft.id, {
      sellAt: now - 12 * DAY,
      sellPrice: 470.5,
      sellReflection: 'Thesis played out cleanly — hit target right on schedule after earnings beat.',
    });

    const tsla = await createTrade({
      symbol: 'TSLA',
      companyName: 'Tesla, Inc.',
      buyAt: now - 75 * DAY,
      buyPrice: 268.0,
      marketPriceAtBuy: 268.0,
      priceSource: 'auto_daily',
      shares: 5,
      buyReason:
        'Short-term delivery bounce swing trade ahead of quarterly delivery numbers.',
      thesisTags: ['Swing Trade', 'Dip Buy'],
      estimatedSellAt: now - 15 * DAY,
      estimatedSellLabel: '2 months',
      targetSellPrice: 305.0,
      exitCondition: 'Stop out if margin guidance disappoints.',
      reminderEnabled: false,
    });
    const closedTsla = await closeTrade(tsla.id, {
      sellAt: now - 42 * DAY,
      sellPrice: 251.2,
      sellReflection: 'Exited early when delivery momentum weakened — saved deeper drawdown.',
    });

    const newlyClosed = [closedMsft, closedTsla].filter((t): t is Trade => t !== null);
    setTrades((prev) => [...newlyClosed, ...prev]);
  }, []);

  const resyncAllReminders = useCallback(async (): Promise<number> => {
    const targets = trades.filter((t) => t.status === 'open' && t.reminderEnabled);
    let updatedCount = 0;
    const nextList = [...trades];

    for (const t of targets) {
      await cancelReminder(t.reminderId);
      const newId = await scheduleSellReminder({
        tradeId: t.id,
        symbol: t.symbol,
        buyPrice: t.buyPrice,
        buyReason: t.buyReason,
        estimatedSellAt: t.estimatedSellAt,
        reminderHour: settings.reminderHour,
        leadDays: settings.reminderLeadDays,
      });
      const patched = await updateTrade(t.id, { reminderId: newId });
      if (patched) {
        const idx = nextList.findIndex((x) => x.id === t.id);
        if (idx >= 0) nextList[idx] = patched;
        updatedCount += 1;
      }
    }

    setTrades(nextList);
    return updatedCount;
  }, [trades, settings.reminderHour, settings.reminderLeadDays]);

  const openTrades = trades
    .filter((t) => t.status === 'open')
    .sort((a, b) => a.estimatedSellAt - b.estimatedSellAt);

  const watchingTrades = trades
    .filter((t) => t.status === 'watching')
    .sort((a, b) => b.createdAt - a.createdAt);

  const closedTrades = trades
    .filter((t) => t.status === 'closed')
    .sort((a, b) => (b.sellAt ?? b.updatedAt) - (a.sellAt ?? a.updatedAt));

  return (
    <TradesContext.Provider
      value={{
        trades,
        openTrades,
        watchingTrades,
        closedTrades,
        quotes,
        quotesUpdatedAt,
        quotesFromCache,
        quotesOffline,
        loading,
        quotesLoading,
        recoveredFromSafeCopy,
        lastDeleted,
        watchlistAlertStates,
        recentPriceHits,
        lastPriceCheckAt,
        refreshAll,
        addTrade,
        editTrade,
        markTradeClosed,
        convertWatchlistToHolding,
        reopenClosedTrade,
        removeTrade,
        undoLastDelete,
        clearLastDelete,
        dismissPriceHit,
        rearmPriceAlert,
        setPriceAlertDirection,
        checkWatchlistPricesNow,
        importBackup,
        seedSamplePortfolio,
        seedSampleClosedTrades,
        resyncAllReminders,
      }}>
      {children}
    </TradesContext.Provider>
  );
}

export function useTrades(): TradesContextValue {
  const ctx = useContext(TradesContext);
  if (!ctx) {
    throw new Error('useTrades must be used within TradesProvider');
  }
  return ctx;
}
