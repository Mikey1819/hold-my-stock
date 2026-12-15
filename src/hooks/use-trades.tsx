import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

import { importEventAlerts } from '@/db/eventAlertsRepo';
import { loadCachedQuotes, saveCachedQuotes } from '@/db/marketCacheRepo';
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
  initNotifications,
  scheduleSellReminder,
} from '@/services/notifications';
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
  refreshAll: (forceQuotes?: boolean) => Promise<void>;
  addTrade: (input: CreateTradeInput) => Promise<Trade>;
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

  const loadQuotesForTrades = useCallback(async (items: Trade[], force = false) => {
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
        setQuotes((prev) => ({ ...prev, ...latest }));
        const saved = await saveCachedQuotes(latest);
        setQuotesUpdatedAt(saved.updatedAt ?? Date.now());
        setQuotesFromCache(false);
        setQuotesOffline(false);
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
  }, []);

  const refreshAll = useCallback(
    async (forceQuotes = false) => {
      try {
        const [recovered, cachedQuotes] = await Promise.all([
          ensureRecoveredFromSafeCopy(),
          loadCachedQuotes(),
        ]);
        if (recovered) setRecoveredFromSafeCopy(true);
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

  const addTrade = useCallback(async (input: CreateTradeInput): Promise<Trade> => {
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
    }

    setTrades((prev) => [finalTrade, ...prev]);

    void fetchQuote(finalTrade.symbol, false)
      .then(async (q) => {
        setQuotes((prev) => ({ ...prev, [q.symbol]: q }));
        const saved = await saveCachedQuotes({ [q.symbol]: q });
        setQuotesUpdatedAt(saved.updatedAt ?? Date.now());
        setQuotesFromCache(false);
        setQuotesOffline(false);
      })
      .catch(() => {});

    return finalTrade;
  }, [settings.reminderHour, settings.reminderLeadDays]);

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
        setTrades((prev) => prev.map((t) => (t.id === id ? updated : t)));
      }
      return updated;
    },
    [trades, settings.reminderHour, settings.reminderLeadDays]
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
        setTrades((prev) => prev.map((t) => (t.id === id ? converted : t)));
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
        refreshAll,
        addTrade,
        editTrade,
        markTradeClosed,
        convertWatchlistToHolding,
        reopenClosedTrade,
        removeTrade,
        undoLastDelete,
        clearLastDelete,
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
