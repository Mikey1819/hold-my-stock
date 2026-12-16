import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { AppSwitch } from '@/components/AppSwitch';
import { DateTimeField } from '@/components/DateTimeField';
import { EventCard } from '@/components/EventCard';
import { NewsCard } from '@/components/NewsCard';
import { StockPriceChart } from '@/components/StockPriceChart';
import {
  loadEventAlerts,
  removeEventAlert,
  type SavedEventAlert,
  saveEventAlert,
} from '@/db/eventAlertsRepo';
import {
  loadMarketIntelCache,
  saveCachedQuotes,
  saveMarketIntelCache,
} from '@/db/marketCacheRepo';
import { addTradeNote, deleteTradeNote, listTradeNotes } from '@/db/tradesRepo';
import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import { fetchPriceAtTimestamp, fetchQuote } from '@/services/marketData';
import {
  buildUnifiedEventsForTrades,
  fetchStockNews,
  fetchStockUpcomingEvents,
} from '@/services/newsAndEvents';
import { cancelReminder, scheduleEventReminder } from '@/services/notifications';
import type {
  QuoteSnapshot,
  StockEvent,
  StockNewsItem,
  TradeNote,
} from '@/types/trade';
import { getExitAdherence } from '@/utils/analytics';
import { computeHoldProgress } from '@/utils/chartSeries';
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatPercent,
  formatRelativeTime,
  formatTradeReceipt,
} from '@/utils/format';
import { formatFreshnessBadge } from '@/utils/marketCache';
import {
  describePriceAlertCondition,
  inferWatchlistAlertDirection,
  isPriceAlertHit,
  type PriceAlertDirection,
} from '@/utils/priceAlerts';
import {
  addMonths,
  calculateAveragedPosition,
  calculateBreakEvenPrice,
  calculatePnl,
  deriveFeesFromTotalSpend,
  getDaysHeld,
  getSellCountdown,
  parseNumericInput,
  roundPrice,
} from '@/utils/pricing';

const QUICK_CHECKIN_PROMPTS = [
  { label: 'Thesis intact ✓', text: 'Thesis still intact — holding through next catalyst.' },
  { label: 'Earnings beat', text: 'Earnings beat expectations; conviction strengthened.' },
  { label: 'Earnings miss', text: 'Earnings missed — reviewing exit condition carefully.' },
  { label: 'Trim watch', text: 'Approaching target price zone; watching for partial trim.' },
  { label: 'Thesis weakened', text: 'Thesis weakening — evaluating whether to exit early.' },
] as const;

export default function TradeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = usePalette();
  const { settings, fontScale, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const router = useRouter();
  const {
    trades,
    quotes,
    watchlistAlertStates,
    editTrade,
    markTradeClosed,
    convertWatchlistToHolding,
    reopenClosedTrade,
    removeTrade,
    rearmPriceAlert,
    setPriceAlertDirection,
  } = useTrades();

  const trade = trades.find((t) => t.id === id) ?? null;

  const [liveQuote, setLiveQuote] = useState<QuoteSnapshot | null>(
    trade ? quotes[trade.symbol] ?? null : null
  );
  const [events, setEvents] = useState<StockEvent[]>([]);
  const [news, setNews] = useState<StockNewsItem[]>([]);
  const [notes, setNotes] = useState<TradeNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [loadingIntel, setLoadingIntel] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [intelUpdatedAt, setIntelUpdatedAt] = useState<number | null>(null);
  const [intelFromCache, setIntelFromCache] = useState(false);
  const [intelOffline, setIntelOffline] = useState(false);
  const [savedAlerts, setSavedAlerts] = useState<Record<string, SavedEventAlert>>({});

  useEffect(() => {
    void loadEventAlerts().then(setSavedAlerts);
  }, []);

  // Close Position Modal
  const [closeModalVisible, setCloseModalVisible] = useState(false);
  const [sellAt, setSellAt] = useState<number>(() => Date.now());
  const [sellPriceText, setSellPriceText] = useState('');
  const [sellFeesText, setSellFeesText] = useState('');
  const [sellReflection, setSellReflection] = useState('');
  const [syncingSellPrice, setSyncingSellPrice] = useState(false);
  const [sellSyncHint, setSellSyncHint] = useState<string | null>(null);

  // Edit Thesis / Buy Receipt / Sell Plan Modal
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [draftBuyAt, setDraftBuyAt] = useState<number>(Date.now());
  const [draftBuyPrice, setDraftBuyPrice] = useState('');
  const [draftMarketPriceAtBuy, setDraftMarketPriceAtBuy] = useState<number | null>(null);
  const [draftShares, setDraftShares] = useState('');
  const [draftBuyFees, setDraftBuyFees] = useState('');
  const [draftTotalSpend, setDraftTotalSpend] = useState('');
  const [draftSellFees, setDraftSellFees] = useState('');
  const [draftSpendSource, setDraftSpendSource] = useState<'fees' | 'total'>('fees');
  const [draftReason, setDraftReason] = useState('');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [draftSellAt, setDraftSellAt] = useState<number>(Date.now());
  const [draftSellLabel, setDraftSellLabel] = useState('');
  const [draftTargetPrice, setDraftTargetPrice] = useState('');
  const [draftExitCondition, setDraftExitCondition] = useState('');
  const [draftWatchDirection, setDraftWatchDirection] =
    useState<PriceAlertDirection>('at_or_below');
  const [draftWatchDirManual, setDraftWatchDirManual] = useState(false);
  const [syncingEditPrice, setSyncingEditPrice] = useState(false);
  const [editSyncHint, setEditSyncHint] = useState<string | null>(null);

  // Add-More-Shares (Cost Basis Averaging) Modal
  const [addSharesVisible, setAddSharesVisible] = useState(false);
  const [trancheAt, setTrancheAt] = useState<number>(Date.now());
  const [tranchePriceText, setTranchePriceText] = useState('');
  const [trancheSharesText, setTrancheSharesText] = useState('');
  const [trancheFeesText, setTrancheFeesText] = useState('');
  const [existingSharesDraft, setExistingSharesDraft] = useState('');
  const [trancheNoteText, setTrancheNoteText] = useState('');
  const [syncingTranchePrice, setSyncingTranchePrice] = useState(false);
  const [trancheSyncHint, setTrancheSyncHint] = useState<string | null>(null);

  // Convert Watchlist -> Holding Modal
  const [convertVisible, setConvertVisible] = useState(false);
  const [convBuyAt, setConvBuyAt] = useState<number>(Date.now());
  const [convPriceText, setConvPriceText] = useState('');
  const [convMarketPrice, setConvMarketPrice] = useState<number | null>(null);
  const [convSharesText, setConvSharesText] = useState('');
  const [convBuyFeesText, setConvBuyFeesText] = useState('');
  const [convSellFeesText, setConvSellFeesText] = useState('');
  const [convSellAt, setConvSellAt] = useState<number>(() =>
    addMonths(Date.now(), 6)
  );
  const [convRemind, setConvRemind] = useState(true);
  const [syncingConvPrice, setSyncingConvPrice] = useState(false);
  const [convSyncHint, setConvSyncHint] = useState<string | null>(null);

  const loadStockDetails = useCallback(
    async (force = false) => {
      if (!trade) return;
      const sym = trade.symbol.toUpperCase();

      // Hydrate offline cached events & news immediately
      const cachedIntel = await loadMarketIntelCache();
      const cachedEv = cachedIntel.eventsBySymbol[sym];
      const cachedNews = cachedIntel.newsBySymbol[sym];
      if (cachedEv || cachedNews) {
        setEvents(
          buildUnifiedEventsForTrades([trade], {
            [sym]: cachedEv?.items ?? [],
          })
        );
        if (cachedNews?.items.length) {
          setNews(cachedNews.items.slice(0, 6));
        }
        const latestCachedAt = Math.max(
          cachedEv?.updatedAt ?? 0,
          cachedNews?.updatedAt ?? 0
        );
        if (latestCachedAt > 0) {
          setIntelUpdatedAt(latestCachedAt);
          setIntelFromCache(true);
        }
      } else {
        setEvents((prev) =>
          prev.length > 0 ? prev : buildUnifiedEventsForTrades([trade], {})
        );
      }

      if (!force) setLoadingIntel(true);
      try {
        const [notesList, quoteRes, extEvents, stockNews] = await Promise.all([
          listTradeNotes(trade.id),
          trade.status !== 'closed'
            ? fetchQuote(trade.symbol, force).catch(() => null)
            : Promise.resolve(null),
          fetchStockUpcomingEvents(trade.symbol, force).catch(() => []),
          fetchStockNews(trade.symbol, 6, force).catch(() => []),
        ]);

        setNotes(notesList);
        if (quoteRes) {
          setLiveQuote(quoteRes);
          void saveCachedQuotes({ [quoteRes.symbol]: quoteRes });
        }

        const hasFreshIntel = extEvents.length > 0 || stockNews.length > 0;
        if (hasFreshIntel) {
          const merged = await saveMarketIntelCache(
            { [sym]: extEvents },
            { [sym]: stockNews }
          );
          setEvents(
            buildUnifiedEventsForTrades([trade], {
              [sym]: merged.eventsBySymbol[sym]?.items ?? extEvents,
            })
          );
          setNews((merged.newsBySymbol[sym]?.items ?? stockNews).slice(0, 6));
          setIntelUpdatedAt(Date.now());
          setIntelFromCache(false);
          setIntelOffline(false);
        } else {
          setIntelOffline(true);
          setIntelFromCache(true);
        }
      } finally {
        setLoadingIntel(false);
        setRefreshing(false);
      }
    },
    [trade]
  );

  useEffect(() => {
    void loadStockDetails(false);
  }, [loadStockDetails]);

  if (!trade) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        <Text style={{ color: c.textSecondary, fontSize: 15 }}>
          Trade not found.
        </Text>
      </View>
    );
  }

  const isClosed = trade.status === 'closed';
  const isWatching = trade.status === 'watching';
  const activeQuote = liveQuote ?? quotes[trade.symbol] ?? null;
  const comparePrice = isClosed ? trade.sellPrice : activeQuote?.price ?? null;
  const pnl =
    !isWatching && comparePrice !== null
      ? calculatePnl(
          trade.buyPrice,
          comparePrice,
          trade.shares,
          trade.buyFees ?? null,
          trade.sellFees ?? null
        )
      : null;
  const buyFeesVal = trade.buyFees ?? 0;
  const sellFeesVal = trade.sellFees ?? 0;
  const totalFeesVal = roundPrice(buyFeesVal + sellFeesVal);
  const hasRecordedFees = totalFeesVal > 0;
  const totalSpendVal =
    !isWatching && trade.shares !== null
      ? roundPrice(trade.buyPrice * trade.shares + buyFeesVal)
      : null;
  const breakEvenPrice = !isWatching
    ? calculateBreakEvenPrice(
        trade.buyPrice,
        trade.shares,
        trade.buyFees ?? null,
        trade.sellFees ?? null
      )
    : null;
  const entryGapPct =
    isWatching && comparePrice !== null && trade.buyPrice > 0
      ? ((comparePrice - trade.buyPrice) / trade.buyPrice) * 100
      : null;
  const watchAlertState = isWatching ? watchlistAlertStates[trade.id] : undefined;
  const watchDirection: PriceAlertDirection = isWatching
    ? watchAlertState?.direction ??
      inferWatchlistAlertDirection(
        trade.buyPrice,
        trade.marketPriceAtBuy ?? activeQuote?.price
      )
    : 'at_or_below';
  const watchTargetHit =
    isWatching &&
    comparePrice !== null &&
    isPriceAlertHit(comparePrice, trade.buyPrice, watchDirection);
  const isUp = pnl ? pnl.changePercent >= 0 : true;
  const daysHeld = getDaysHeld(
    trade.buyAt,
    isClosed ? trade.sellAt ?? Date.now() : Date.now()
  );
  const countdown =
    !isClosed && !isWatching
      ? getSellCountdown(trade.estimatedSellAt, Date.now(), settings.dueSoonWindowDays)
      : null;
  const holdProgress =
    !isClosed && !isWatching
      ? computeHoldProgress(trade.buyAt, trade.estimatedSellAt)
      : null;

  const notify = (title: string, msg: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.alert) {
      window.alert(`${title}\n\n${msg}`);
    } else {
      Alert.alert(title, msg);
    }
  };

  const openCloseModal = () => {
    setSellAt(Date.now());
    setSellPriceText(
      activeQuote ? activeQuote.price.toFixed(2) : trade.buyPrice.toFixed(2)
    );
    setSellFeesText(trade.sellFees ? trade.sellFees.toFixed(2) : '');
    setSellReflection('');
    setSellSyncHint(activeQuote ? 'Pre-filled with latest US quote' : null);
    setCloseModalVisible(true);
  };

  const handleSyncSellPrice = async (targetMs: number = sellAt) => {
    setSyncingSellPrice(true);
    setSellSyncHint(null);
    try {
      const res = await fetchPriceAtTimestamp(trade.symbol, targetMs);
      setSellPriceText(res.price.toFixed(2));
      setSellSyncHint(`Synced · ${res.note}`);
    } catch {
      setSellSyncHint('Could not fetch price — enter your fill price manually.');
    } finally {
      setSyncingSellPrice(false);
    }
  };

  const parsedSellPreviewPrice = parseNumericInput(sellPriceText);
  const parsedCloseSellFees = sellFeesText.trim()
    ? parseNumericInput(sellFeesText)
    : null;
  const effectiveCloseSellFees =
    parsedCloseSellFees !== null &&
    Number.isFinite(parsedCloseSellFees) &&
    parsedCloseSellFees > 0
      ? roundPrice(parsedCloseSellFees)
      : null;
  const closePnlPreview =
    Number.isFinite(parsedSellPreviewPrice) && parsedSellPreviewPrice > 0
      ? calculatePnl(
          trade.buyPrice,
          parsedSellPreviewPrice,
          trade.shares,
          trade.buyFees ?? null,
          effectiveCloseSellFees
        )
      : null;
  const closeAdherencePreview = getExitAdherence({
    ...trade,
    status: 'closed',
    sellAt,
  });
  const closeTargetHit =
    trade.targetSellPrice !== null &&
    Number.isFinite(parsedSellPreviewPrice) &&
    parsedSellPreviewPrice >= trade.targetSellPrice;

  const handleConfirmClose = async () => {
    const price = parseNumericInput(sellPriceText);
    if (!Number.isFinite(price) || price <= 0) {
      notify('Enter sell price', 'Please enter a valid sell price in USD.');
      return;
    }
    if (
      parsedCloseSellFees !== null &&
      (!Number.isFinite(parsedCloseSellFees) || parsedCloseSellFees < 0)
    ) {
      notify('Invalid sell fees', 'Sell fees & tax must be zero or positive.');
      return;
    }
    await markTradeClosed(trade.id, {
      sellAt,
      sellPrice: price,
      sellFees: effectiveCloseSellFees,
      sellReflection,
    });
    setCloseModalVisible(false);
  };

  const openEditModal = () => {
    setDraftBuyAt(trade.buyAt);
    setDraftBuyPrice(trade.buyPrice.toFixed(2));
    setDraftMarketPriceAtBuy(trade.marketPriceAtBuy);
    setDraftShares(trade.shares !== null ? String(trade.shares) : '');
    setDraftBuyFees(trade.buyFees ? trade.buyFees.toFixed(2) : '');
    setDraftTotalSpend(
      trade.shares !== null
        ? roundPrice(trade.buyPrice * trade.shares + (trade.buyFees ?? 0)).toFixed(2)
        : ''
    );
    setDraftSellFees(trade.sellFees ? trade.sellFees.toFixed(2) : '');
    setDraftSpendSource('fees');
    setDraftReason(trade.buyReason);
    setDraftTags([...trade.thesisTags]);
    setDraftSellAt(trade.estimatedSellAt);
    setDraftSellLabel(trade.estimatedSellLabel ?? '');
    setDraftTargetPrice(
      trade.targetSellPrice !== null ? String(trade.targetSellPrice) : ''
    );
    setDraftExitCondition(trade.exitCondition ?? '');
    setDraftWatchDirection(watchDirection);
    setDraftWatchDirManual(false);
    setEditSyncHint(null);
    setEditModalVisible(true);
  };

  const syncDraftSpend = (
    nextPriceStr: string,
    nextSharesStr: string,
    source: 'fees' | 'total',
    curBuyFeesStr: string,
    curTotalSpendStr: string
  ) => {
    const bp = parseNumericInput(nextPriceStr);
    const sh = nextSharesStr.trim() ? parseNumericInput(nextSharesStr) : null;
    if (
      !Number.isFinite(bp) ||
      bp <= 0 ||
      sh === null ||
      !Number.isFinite(sh) ||
      sh <= 0
    ) {
      return;
    }
    if (source === 'fees') {
      const bf = curBuyFeesStr.trim() ? parseNumericInput(curBuyFeesStr) : 0;
      if (Number.isFinite(bf) && bf >= 0) {
        setDraftTotalSpend(roundPrice(bp * sh + bf).toFixed(2));
      }
    } else if (curTotalSpendStr.trim()) {
      const tot = parseNumericInput(curTotalSpendStr);
      const implied = deriveFeesFromTotalSpend(tot, bp, sh);
      if (implied !== null) {
        setDraftBuyFees(implied > 0 ? implied.toFixed(2) : '');
      }
    }
  };

  const handleDraftBuyPriceChange = (val: string) => {
    setDraftBuyPrice(val);
    if (isWatching) {
      if (!draftWatchDirManual) {
        const num = parseNumericInput(val);
        if (Number.isFinite(num) && num > 0) {
          setDraftWatchDirection(
            inferWatchlistAlertDirection(
              num,
              activeQuote?.price ?? trade.marketPriceAtBuy
            )
          );
        }
      }
      return;
    }
    syncDraftSpend(val, draftShares, draftSpendSource, draftBuyFees, draftTotalSpend);
  };

  const handleDraftSharesChange = (val: string) => {
    setDraftShares(val);
    syncDraftSpend(draftBuyPrice, val, draftSpendSource, draftBuyFees, draftTotalSpend);
  };

  const handleDraftBuyFeesChange = (val: string) => {
    setDraftBuyFees(val);
    setDraftSpendSource('fees');
    const bp = parseNumericInput(draftBuyPrice);
    const sh = draftShares.trim() ? parseNumericInput(draftShares) : null;
    if (
      Number.isFinite(bp) &&
      bp > 0 &&
      sh !== null &&
      Number.isFinite(sh) &&
      sh > 0
    ) {
      const bf = val.trim() ? parseNumericInput(val) : 0;
      if (Number.isFinite(bf) && bf >= 0) {
        setDraftTotalSpend(roundPrice(bp * sh + bf).toFixed(2));
      }
    }
  };

  const handleDraftTotalSpendChange = (val: string) => {
    setDraftTotalSpend(val);
    setDraftSpendSource('total');
    if (!val.trim()) {
      setDraftBuyFees('');
      return;
    }
    const bp = parseNumericInput(draftBuyPrice);
    const sh = draftShares.trim() ? parseNumericInput(draftShares) : null;
    if (
      Number.isFinite(bp) &&
      bp > 0 &&
      sh !== null &&
      Number.isFinite(sh) &&
      sh > 0
    ) {
      const tot = parseNumericInput(val);
      const implied = deriveFeesFromTotalSpend(tot, bp, sh);
      setDraftBuyFees(implied !== null && implied > 0 ? implied.toFixed(2) : '');
    }
  };

  const draftBpNum = parseNumericInput(draftBuyPrice);
  const draftShNum = draftShares.trim() ? parseNumericInput(draftShares) : null;
  const draftStockSubtotal =
    Number.isFinite(draftBpNum) &&
    draftBpNum > 0 &&
    draftShNum !== null &&
    Number.isFinite(draftShNum) &&
    draftShNum > 0
      ? roundPrice(draftBpNum * draftShNum)
      : null;
  const draftTotalSpendNum = draftTotalSpend.trim()
    ? parseNumericInput(draftTotalSpend)
    : null;
  const draftTotalSpendBelowCost =
    draftSpendSource === 'total' &&
    draftStockSubtotal !== null &&
    draftTotalSpendNum !== null &&
    Number.isFinite(draftTotalSpendNum) &&
    draftTotalSpendNum < draftStockSubtotal - 0.005;
  const draftBuyFeesNum = draftBuyFees.trim() ? parseNumericInput(draftBuyFees) : 0;
  const draftSellFeesNum = draftSellFees.trim() ? parseNumericInput(draftSellFees) : 0;
  const draftBreakEvenPreview =
    !isWatching &&
    draftStockSubtotal !== null &&
    draftShNum !== null &&
    Number.isFinite(draftBuyFeesNum) &&
    draftBuyFeesNum >= 0 &&
    Number.isFinite(draftSellFeesNum) &&
    draftSellFeesNum >= 0
      ? calculateBreakEvenPrice(draftBpNum, draftShNum, draftBuyFeesNum, draftSellFeesNum)
      : null;

  const handleSyncEditPriceToTime = async (targetMs: number = draftBuyAt) => {
    setSyncingEditPrice(true);
    setEditSyncHint(null);
    try {
      const res = await fetchPriceAtTimestamp(trade.symbol, targetMs);
      const nextStr = res.price.toFixed(2);
      setDraftBuyPrice(nextStr);
      setDraftMarketPriceAtBuy(res.price);
      syncDraftSpend(nextStr, draftShares, draftSpendSource, draftBuyFees, draftTotalSpend);
      setEditSyncHint(`Synced · ${res.note}`);
    } catch {
      setEditSyncHint('Could not fetch historical price — enter manually.');
    } finally {
      setSyncingEditPrice(false);
    }
  };

  const toggleDraftTag = (tag: string) => {
    setDraftTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleConfirmEdit = async () => {
    const parsedBuyPrice = parseNumericInput(draftBuyPrice);
    if (!Number.isFinite(parsedBuyPrice) || parsedBuyPrice <= 0) {
      notify(
        isWatching ? 'Invalid target entry price' : 'Invalid buy price',
        isWatching
          ? 'Target entry price must be a positive USD number.'
          : 'Buy price must be a positive number.'
      );
      return;
    }
    const parsedShares = draftShares.trim()
      ? parseNumericInput(draftShares)
      : null;
    if (
      parsedShares !== null &&
      (!Number.isFinite(parsedShares) || parsedShares <= 0)
    ) {
      notify('Invalid shares', 'Shares must be a positive number (or blank).');
      return;
    }
    const parsedDraftBuyFees = draftBuyFees.trim()
      ? parseNumericInput(draftBuyFees)
      : null;
    if (
      !isWatching &&
      parsedDraftBuyFees !== null &&
      (!Number.isFinite(parsedDraftBuyFees) || parsedDraftBuyFees < 0)
    ) {
      notify('Invalid buy fees', 'Buy fees & tax must be zero or positive.');
      return;
    }
    if (!isWatching && draftTotalSpendBelowCost) {
      notify(
        'Total spend is below stock cost',
        `Total spend cannot be less than shares × buy price (${formatCurrency(
          draftStockSubtotal!
        )}).`
      );
      return;
    }
    const parsedDraftSellFees = draftSellFees.trim()
      ? parseNumericInput(draftSellFees)
      : null;
    if (
      !isWatching &&
      parsedDraftSellFees !== null &&
      (!Number.isFinite(parsedDraftSellFees) || parsedDraftSellFees < 0)
    ) {
      notify('Invalid sell fees', 'Est. sell fees & tax must be zero or positive.');
      return;
    }
    if (!draftReason.trim()) {
      notify('Reason required', 'Keep your buy thesis non-empty.');
      return;
    }
    const parsedTarget = draftTargetPrice.trim()
      ? parseNumericInput(draftTargetPrice)
      : null;
    if (
      parsedTarget !== null &&
      (!Number.isFinite(parsedTarget) || parsedTarget <= 0)
    ) {
      notify('Invalid target price', 'Target price must be a positive number.');
      return;
    }

    await editTrade(trade.id, {
      buyAt: draftBuyAt,
      buyPrice: parsedBuyPrice,
      marketPriceAtBuy: isWatching
        ? activeQuote?.price ?? draftMarketPriceAtBuy
        : draftMarketPriceAtBuy,
      shares: isWatching ? null : parsedShares,
      buyFees:
        isWatching
          ? null
          : parsedDraftBuyFees !== null && parsedDraftBuyFees > 0
            ? roundPrice(parsedDraftBuyFees)
            : null,
      sellFees:
        isWatching
          ? null
          : parsedDraftSellFees !== null && parsedDraftSellFees > 0
            ? roundPrice(parsedDraftSellFees)
            : null,
      buyReason: draftReason.trim(),
      thesisTags: draftTags,
      estimatedSellAt: draftSellAt,
      estimatedSellLabel: draftSellLabel.trim() || null,
      targetSellPrice: parsedTarget,
      exitCondition: draftExitCondition.trim() || null,
    });
    if (isWatching && trade.reminderEnabled) {
      await setPriceAlertDirection(trade.id, draftWatchDirection);
    }
    setEditModalVisible(false);
  };

  const openAddSharesModal = () => {
    setTrancheAt(Date.now());
    setTranchePriceText(
      activeQuote ? activeQuote.price.toFixed(2) : trade.buyPrice.toFixed(2)
    );
    setTrancheSharesText('');
    setTrancheFeesText('');
    setExistingSharesDraft(trade.shares !== null ? String(trade.shares) : '');
    setTrancheNoteText('');
    setTrancheSyncHint(activeQuote ? 'Pre-filled with latest US quote' : null);
    setAddSharesVisible(true);
  };

  const handleSyncTranchePrice = async (targetMs: number = trancheAt) => {
    setSyncingTranchePrice(true);
    setTrancheSyncHint(null);
    try {
      const res = await fetchPriceAtTimestamp(trade.symbol, targetMs);
      setTranchePriceText(res.price.toFixed(2));
      setTrancheSyncHint(`Synced · ${res.note}`);
    } catch {
      setTrancheSyncHint('Could not fetch price — enter tranche fill manually.');
    } finally {
      setSyncingTranchePrice(false);
    }
  };

  const parsedBaseShares =
    trade.shares !== null
      ? trade.shares
      : parseNumericInput(existingSharesDraft);
  const parsedTrancheShares = parseNumericInput(trancheSharesText);
  const parsedTranchePrice = parseNumericInput(tranchePriceText);
  const parsedTrancheFees = trancheFeesText.trim()
    ? parseNumericInput(trancheFeesText)
    : null;
  const effectiveTrancheFees =
    parsedTrancheFees !== null &&
    Number.isFinite(parsedTrancheFees) &&
    parsedTrancheFees > 0
      ? roundPrice(parsedTrancheFees)
      : 0;
  const averagedPreview = calculateAveragedPosition(
    parsedBaseShares,
    trade.buyPrice,
    parsedTrancheShares,
    parsedTranchePrice
  );
  const nextAccumulatedBuyFees = roundPrice(buyFeesVal + effectiveTrancheFees);
  const averagedTotalSpend = averagedPreview
    ? roundPrice(averagedPreview.totalCostBasis + nextAccumulatedBuyFees)
    : null;
  const averagedBreakEven = averagedPreview
    ? calculateBreakEvenPrice(
        averagedPreview.newAvgPrice,
        averagedPreview.totalShares,
        nextAccumulatedBuyFees,
        trade.sellFees ?? null
      )
    : null;

  const handleConfirmAddShares = async () => {
    if (!averagedPreview) {
      notify(
        'Enter valid share counts & price',
        trade.shares === null
          ? 'Enter your existing shares, added shares, and buy price to average cost basis.'
          : 'Enter a positive share count and buy price.'
      );
      return;
    }
    if (
      parsedTrancheFees !== null &&
      (!Number.isFinite(parsedTrancheFees) || parsedTrancheFees < 0)
    ) {
      notify('Invalid tranche fees', 'Fees & tax must be zero or positive.');
      return;
    }

    const feeSuffix =
      effectiveTrancheFees > 0
        ? ` (+${formatCurrency(effectiveTrancheFees)} tax/fee)`
        : '';
    const reasonSuffix = trancheNoteText.trim()
      ? ` — ${trancheNoteText.trim()}`
      : '';
    const receipt = `Added +${parsedTrancheShares} sh @ ${formatCurrency(
      parsedTranchePrice
    )}${feeSuffix} (${formatDateShort(trancheAt)}) · New avg ${formatCurrency(
      averagedPreview.newAvgPrice
    )} across ${averagedPreview.totalShares} sh${reasonSuffix}`;
    // Write note BEFORE editTrade so any reactive reload reads the persisted tranche note cleanly
    const createdNote = await addTradeNote(trade.id, receipt);
    setNotes((prev) => [createdNote, ...prev]);

    await editTrade(trade.id, {
      buyPrice: averagedPreview.newAvgPrice,
      shares: averagedPreview.totalShares,
      buyFees: nextAccumulatedBuyFees > 0 ? nextAccumulatedBuyFees : null,
      priceSource: 'manual',
    });
    setAddSharesVisible(false);
  };

  const openConvertModal = () => {
    const now = Date.now();
    setConvBuyAt(now);
    const initialPrice = activeQuote ? activeQuote.price : trade.buyPrice;
    setConvPriceText(initialPrice.toFixed(2));
    setConvMarketPrice(activeQuote ? activeQuote.price : null);
    setConvSharesText('');
    setConvBuyFeesText('');
    setConvSellFeesText('');
    setConvSellAt(addMonths(now, settings.defaultSellHorizonMonths));
    setConvRemind(settings.defaultReminderEnabled);
    setConvSyncHint(activeQuote ? 'Pre-filled with latest US quote' : null);
    setConvertVisible(true);
  };

  const handleSyncConvPrice = async (targetMs: number = convBuyAt) => {
    setSyncingConvPrice(true);
    setConvSyncHint(null);
    try {
      const res = await fetchPriceAtTimestamp(trade.symbol, targetMs);
      setConvPriceText(res.price.toFixed(2));
      setConvMarketPrice(res.price);
      setConvSyncHint(`Synced · ${res.note}`);
    } catch {
      setConvSyncHint('Could not fetch price — enter your fill price manually.');
    } finally {
      setSyncingConvPrice(false);
    }
  };

  const handleConfirmConvert = async () => {
    const fill = parseNumericInput(convPriceText);
    if (!Number.isFinite(fill) || fill <= 0) {
      notify('Enter buy price', 'Please enter a valid fill price in USD.');
      return;
    }
    const sh = convSharesText.trim()
      ? parseNumericInput(convSharesText)
      : null;
    if (sh !== null && (!Number.isFinite(sh) || sh <= 0)) {
      notify('Invalid shares', 'Shares must be positive (or leave blank).');
      return;
    }
    const convBuyFees = convBuyFeesText.trim()
      ? parseNumericInput(convBuyFeesText)
      : null;
    if (convBuyFees !== null && (!Number.isFinite(convBuyFees) || convBuyFees < 0)) {
      notify('Invalid buy fees', 'Buy fees & tax must be zero or positive.');
      return;
    }
    const convSellFees = convSellFeesText.trim()
      ? parseNumericInput(convSellFeesText)
      : null;
    if (convSellFees !== null && (!Number.isFinite(convSellFees) || convSellFees < 0)) {
      notify('Invalid sell fees', 'Est. sell fees & tax must be zero or positive.');
      return;
    }

    const noteText = `Bought from Watchlist @ ${formatCurrency(fill)}${
      sh ? ` (${sh} sh)` : ''
    }${
      convBuyFees && convBuyFees > 0
        ? ` + ${formatCurrency(convBuyFees)} fees`
        : ''
    } on ${formatDateTime(convBuyAt)} (target entry was ${formatCurrency(
      trade.buyPrice
    )})`;
    const createdNote = await addTradeNote(trade.id, noteText);
    setNotes((prev) => [createdNote, ...prev]);

    await convertWatchlistToHolding(trade.id, {
      buyAt: convBuyAt,
      buyPrice: fill,
      marketPriceAtBuy: convMarketPrice,
      priceSource: convMarketPrice !== null && Math.abs(convMarketPrice - fill) < 0.01 ? 'auto_live' : 'manual',
      shares: sh,
      buyFees: convBuyFees && convBuyFees > 0 ? roundPrice(convBuyFees) : null,
      sellFees: convSellFees && convSellFees > 0 ? roundPrice(convSellFees) : null,
      estimatedSellAt: convSellAt,
      reminderEnabled: convRemind,
    });
    setConvertVisible(false);
  };

  const handleToggleReminder = async (enabled: boolean) => {
    await editTrade(trade.id, { reminderEnabled: enabled });
  };

  const handleAddNote = async () => {
    if (!newNote.trim()) return;
    const created = await addTradeNote(trade.id, newNote);
    setNotes((prev) => [created, ...prev]);
    setNewNote('');
  };

  const handleDeleteNote = async (noteId: string) => {
    await deleteTradeNote(noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  const handleCopyReceipt = async () => {
    const text = formatTradeReceipt(trade, {
      hideAmounts: settings.hideAmounts,
      currentPrice: activeQuote?.price ?? null,
    });
    await Clipboard.setStringAsync(text);
    notify(
      'Copied',
      settings.hideAmounts
        ? 'Thesis receipt copied (Privacy Mode: share count & dollar P/L hidden).'
        : 'Thesis receipt copied to clipboard.'
    );
  };

  const handleDeleteTrade = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.confirm) {
      if (window.confirm(`Delete ${trade.symbol}? You can still undo from Holdings.`)) {
        void removeTrade(trade.id).then(() => router.back());
      }
      return;
    }
    Alert.alert(
      `Delete ${trade.symbol}?`,
      'This removes the trade thesis and check-in notes (you can Undo from Holdings).',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await removeTrade(trade.id);
            router.back();
          },
        },
      ]
    );
  };

  const handleToggleEventAlert = async (ev: StockEvent) => {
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
          'Event Alert Set',
          `Reminder set for 1 day before ${ev.title} (${ev.dateDisplay}).`
        );
      }
    } else {
      Alert.alert(
        'Notifications Unavailable',
        'Enable notifications on your phone to receive local event reminders.'
      );
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: `${trade.symbol} · ${
            isClosed ? 'Closed' : isWatching ? 'Watching' : 'Holding'
          }`,
          headerLeft: !router.canGoBack()
            ? () => (
                <Pressable
                  onPress={() => router.replace('/')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 12 }}>
                  <Ionicons name="chevron-back" size={20} color={c.accent} />
                  <Text style={{ color: c.accent, fontWeight: '700', fontSize: 15 }}>
                    Holdings
                  </Text>
                </Pressable>
              )
            : undefined,
        }}
      />

      <ScrollView
        style={{ flex: 1, backgroundColor: c.bg }}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setRefreshNonce((n) => n + 1);
              void loadStockDetails(true);
            }}
            tintColor={c.accent}
          />
        }>
        {/* Hero Header */}
        <View
          style={[
            styles.card,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <View style={styles.heroTop}>
            <View
              style={[
                styles.heroAvatar,
                {
                  backgroundColor: isWatching
                    ? watchTargetHit
                      ? c.profitBg
                      : c.accentSoft
                    : pnl
                      ? isUp
                        ? c.profitBg
                        : c.lossBg
                      : c.surfaceAlt,
                },
              ]}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[
                  styles.heroAvatarText,
                  {
                    color: isWatching
                      ? watchTargetHit
                        ? c.profit
                        : c.accent
                      : pnl
                        ? isUp
                          ? c.profit
                          : c.loss
                        : c.textSecondary,
                  },
                ]}>
                {trade.symbol.slice(0, 4)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.symbol, { color: c.text }]}>
                {trade.symbol}
              </Text>
              <Text style={[styles.company, { color: c.textSecondary }]}>
                {trade.companyName}
              </Text>
            </View>
            {comparePrice !== null && (
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.priceBig, { color: c.text }]}>
                  {formatCurrency(comparePrice)}
                </Text>
                {isWatching && entryGapPct !== null ? (
                  <View
                    style={[
                      styles.pnlPill,
                      {
                        backgroundColor: watchTargetHit
                          ? c.profitBg
                          : c.surfaceAlt,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.pnlPillText,
                        { color: watchTargetHit ? c.profit : c.textSecondary },
                      ]}>
                      {watchTargetHit
                        ? `Target hit (${formatPercent(entryGapPct)})`
                        : `${formatPercent(entryGapPct)} vs target`}
                    </Text>
                  </View>
                ) : pnl ? (
                  <>
                    <View
                      style={[
                        styles.pnlPill,
                        { backgroundColor: isUp ? c.profitBg : c.lossBg },
                      ]}>
                      <Text
                        style={[
                          styles.pnlPillText,
                          { color: isUp ? c.profit : c.loss },
                        ]}>
                        {formatPercent(pnl.changePercent)}
                        {pnl.dollarPnl !== null
                          ? settings.hideAmounts
                            ? pnl.hasFees
                              ? ' net (••••)'
                              : ' (••••)'
                            : ` (${formatCurrency(pnl.dollarPnl, true)}${
                                pnl.hasFees ? ' net' : ''
                              })`
                          : ''}
                      </Text>
                    </View>
                    {pnl.hasFees && (
                      <Text style={[styles.cleanCaption, { color: c.textMuted }]}>
                        Clean profit after fees & tax
                      </Text>
                    )}
                  </>
                ) : null}
              </View>
            )}
          </View>

          {/* Linked Buy Price & Time Receipt Grid */}
          <View style={[styles.grid, { borderTopColor: c.border }]}>
            {isWatching ? (
              <Pressable
                onPress={openEditModal}
                accessibilityLabel="Edit target entry price"
                style={styles.gridItem}>
                <View style={styles.inlineEditHeader}>
                  <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                    TARGET ENTRY
                  </Text>
                  <Ionicons name="create-outline" size={13} color={c.accent} />
                </View>
                <Text style={[styles.metaVal, { color: c.accent }]}>
                  {formatCurrency(trade.buyPrice)}
                </Text>
                <Text style={[styles.metaSub, { color: c.accent }]}>
                  Tap to edit target
                </Text>
              </Pressable>
            ) : (
              <View style={styles.gridItem}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  BUY PRICE
                </Text>
                <Text style={[styles.metaVal, { color: c.text }]}>
                  {formatCurrency(trade.buyPrice)}
                </Text>
                {trade.marketPriceAtBuy !== null &&
                  Math.abs(trade.marketPriceAtBuy - trade.buyPrice) >= 0.01 && (
                    <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                      Market: {formatCurrency(trade.marketPriceAtBuy)}
                    </Text>
                  )}
              </View>
            )}

            <View style={styles.gridItem}>
              <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                {isWatching ? 'WATCHING SINCE' : 'BUY TIME'}
              </Text>
              <Text style={[styles.metaVal, { color: c.text }]}>
                {isWatching
                  ? formatDateShort(trade.createdAt)
                  : formatDateTime(trade.buyAt)}
              </Text>
              {!isWatching && (
                <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                  Held {daysHeld} {daysHeld === 1 ? 'day' : 'days'}
                </Text>
              )}
            </View>

            {!isWatching && trade.shares !== null && totalSpendVal !== null && (
              <View style={styles.gridItem}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  TOTAL SPEND (INCL. TAX)
                </Text>
                <Text style={[styles.metaVal, { color: c.text }]}>
                  {settings.hideAmounts ? '••••' : formatCurrency(totalSpendVal)}
                </Text>
                <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                  {settings.hideAmounts
                    ? buyFeesVal > 0
                      ? '•• sh · incl. buy tax/fees'
                      : '•• sh · no fees logged'
                    : buyFeesVal > 0
                      ? `${trade.shares} sh · incl. ${formatCurrency(buyFeesVal)} tax/fee`
                      : `${trade.shares} sh · no fees logged`}
                </Text>
              </View>
            )}

            {!isWatching && breakEvenPrice !== null && (
              <View style={styles.gridItem}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  SELL ABOVE TO PROFIT
                </Text>
                <Text
                  style={[
                    styles.metaVal,
                    {
                      color: isClosed
                        ? trade.sellPrice !== null &&
                          trade.sellPrice >= breakEvenPrice - 1e-9
                          ? c.profit
                          : c.loss
                        : pnl?.isAboveBreakEven
                          ? c.profit
                          : pnl && !pnl.isAboveBreakEven
                            ? c.warning
                            : c.text,
                    },
                  ]}>
                  {formatCurrency(breakEvenPrice)}
                </Text>
                <Text
                  style={[
                    styles.metaSub,
                    {
                      color: isClosed
                        ? trade.sellPrice !== null &&
                          trade.sellPrice >= breakEvenPrice - 1e-9
                          ? c.profit
                          : c.loss
                        : pnl?.isAboveBreakEven
                          ? c.profit
                          : pnl && !pnl.isAboveBreakEven
                            ? c.warning
                            : c.textSecondary,
                    },
                  ]}>
                  {isClosed
                    ? trade.sellPrice !== null &&
                      trade.sellPrice >= breakEvenPrice - 1e-9
                      ? 'Sold above break-even ✓'
                      : 'Sold below break-even'
                    : pnl &&
                        !pnl.isAboveBreakEven &&
                        pnl.neededToBreakEvenPerShare !== null &&
                        pnl.neededToBreakEvenPerShare > 0
                      ? `Wait +${formatCurrency(pnl.neededToBreakEvenPerShare)} (+${pnl.neededToBreakEvenPercent?.toFixed(2)}%)`
                      : pnl && pnl.isAboveBreakEven && comparePrice !== null
                        ? `Clean profit (+${formatCurrency(
                            roundPrice(comparePrice - breakEvenPrice)
                          )}/sh)`
                        : hasRecordedFees
                          ? `Covers ${sellFeesVal > 0 ? 'buy & sell' : 'buy'} tax`
                          : 'Equals buy (no fees)'}
                </Text>
              </View>
            )}

            <View style={styles.gridItem}>
              <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                EST. SELL TIME
              </Text>
              <Text style={[styles.metaVal, { color: c.text }]}>
                {formatDateShort(trade.estimatedSellAt)}
              </Text>
              <Text
                style={[
                  styles.metaSub,
                  {
                    color: countdown?.isOverdue
                      ? c.loss
                      : countdown?.isSoon
                        ? c.warning
                        : c.accent,
                  },
                ]}>
                {isClosed
                  ? `Actual: ${trade.sellAt ? formatDateShort(trade.sellAt) : '—'}`
                  : countdown?.label}
              </Text>
            </View>
          </View>

          {/* Clean Profit & Tax Breakdown Strip */}
          {!isWatching && trade.shares !== null && totalSpendVal !== null && (
            hasRecordedFees && breakEvenPrice !== null ? (
              <View
                style={[
                  styles.taxBreakdownBox,
                  {
                    backgroundColor:
                      !isClosed && pnl && !pnl.isAboveBreakEven
                        ? c.warningBg
                        : c.surfaceAlt,
                    borderColor:
                      !isClosed && pnl && !pnl.isAboveBreakEven
                        ? c.warning
                        : c.border,
                  },
                ]}>
                <View style={styles.taxBreakdownHeader}>
                  <Text
                    style={[
                      styles.metaLabel,
                      {
                        color:
                          !isClosed && pnl && !pnl.isAboveBreakEven
                            ? c.warning
                            : c.accent,
                      },
                    ]}>
                    CLEAN PROFIT & TAX SUMMARY
                  </Text>
                  {!isClosed && (
                    <Pressable onPress={openEditModal} hitSlop={6}>
                      <Text style={[styles.taxEditLink, { color: c.accent }]}>
                        Edit spend/tax
                      </Text>
                    </Pressable>
                  )}
                </View>

                <Text style={[styles.taxBreakdownLine, { color: c.textSecondary }]}>
                  {settings.hideAmounts
                    ? `Buy & ${isClosed ? 'actual' : 'est.'} sell fees recorded (masked in Privacy Mode)`
                    : `Stock ${formatCurrency(
                        roundPrice(trade.buyPrice * trade.shares)
                      )} + Buy tax/fee ${formatCurrency(buyFeesVal)}${
                        sellFeesVal > 0
                          ? ` · ${isClosed ? 'Sell' : 'Est. sell'} tax/fee ${formatCurrency(
                              sellFeesVal
                            )}`
                          : ''
                      }`}
                </Text>

                <Text
                  style={[
                    styles.taxBreakdownVerdict,
                    {
                      color:
                        !isClosed && pnl && !pnl.isAboveBreakEven
                          ? c.warning
                          : c.text,
                    },
                  ]}>
                  {isClosed && pnl && pnl.dollarPnl !== null
                    ? settings.hideAmounts
                      ? `Closed clean return ${formatPercent(
                          pnl.changePercent
                        )} after fees & tax.`
                      : `Net proceeds ${formatCurrency(
                          pnl.netProceeds ?? 0
                        )} − Total spend ${formatCurrency(
                          totalSpendVal
                        )} = ${formatCurrency(pnl.dollarPnl, true)} clean profit.`
                    : pnl && !pnl.isAboveBreakEven
                      ? `After ${
                          settings.hideAmounts
                            ? 'fees & tax'
                            : formatCurrency(totalFeesVal) + ' in fees & tax'
                        }, wait until ${formatCurrency(
                          breakEvenPrice
                        )}/sh to sell for clean profit.`
                      : pnl && pnl.isAboveBreakEven && pnl.dollarPnl !== null
                        ? settings.hideAmounts
                          ? `Above ${formatCurrency(
                              breakEvenPrice
                            )} break-even — in clean profit (${formatPercent(
                              pnl.changePercent
                            )} net).`
                          : `Above ${formatCurrency(
                              breakEvenPrice
                            )} break-even — selling now nets ${formatCurrency(
                              pnl.dollarPnl,
                              true
                            )} clean profit (vs ${formatCurrency(
                              pnl.grossDollarPnl ?? 0,
                              true
                            )} gross).`
                        : `Sell above ${formatCurrency(
                            breakEvenPrice
                          )}/sh to cover fees & tax and earn clean profit.`}
                </Text>
              </View>
            ) : !isClosed ? (
              <Pressable
                onPress={openEditModal}
                style={[
                  styles.addFeesPrompt,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <Ionicons name="receipt-outline" size={14} color={c.accent} />
                <Text
                  style={[
                    styles.addFeesPromptText,
                    { color: c.textSecondary },
                  ]}>
                  Add broker fees, tax, or total spend to calculate clean profit & break-even price
                </Text>
                <Text style={[styles.taxEditLink, { color: c.accent }]}>
                  Add →
                </Text>
              </Pressable>
            ) : null
          )}

          {/* Holding Horizon Progress Bar */}
          {holdProgress && (
            <View style={styles.holdProgressWrap}>
              <View style={styles.holdProgressRow}>
                <Text style={[styles.holdProgressLabel, { color: c.textSecondary }]}>
                  Hold timeline · {holdProgress.elapsedDays}d / {holdProgress.totalDays}d
                </Text>
                <Text
                  style={[
                    styles.holdProgressPct,
                    { color: holdProgress.isOverdue ? c.loss : c.accent },
                  ]}>
                  {holdProgress.isOverdue
                    ? 'Past planned sell date'
                    : `${Math.round(holdProgress.ratio * 100)}% elapsed`}
                </Text>
              </View>
              <View style={[styles.progressTrack, { backgroundColor: c.surfaceAlt }]}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.max(3, Math.round(holdProgress.ratio * 100))}%`,
                      backgroundColor: holdProgress.isOverdue ? c.loss : c.accent,
                    },
                  ]}
                />
              </View>
            </View>
          )}
        </View>

        {/* Interactive Price Chart with Buy & Target Pins */}
        {settings.showChartsOnDetail && (
          <StockPriceChart trade={trade} refreshNonce={refreshNonce} />
        )}

        {/* Why I Bought */}
        <View
          style={[
            styles.card,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <View style={styles.cardHeader}>
            <Text style={[styles.sectionLabel, { color: c.accent }]}>
              {isWatching ? "WHY I'M WATCHING" : 'WHY I BOUGHT'}
            </Text>
            {!isClosed && (
              <Pressable onPress={openEditModal}>
                <Text style={[styles.editLink, { color: c.accent }]}>Edit</Text>
              </Pressable>
            )}
          </View>
          <Text
            style={[
              styles.bodyText,
              {
                color: c.text,
                fontSize: Math.round(15 * fontScale),
                lineHeight: Math.round(22 * fontScale),
              },
            ]}>
            {trade.buyReason}
          </Text>

          {trade.thesisTags.length > 0 && (
            <View style={styles.tagsRow}>
              {trade.thesisTags.map((tag) => (
                <View
                  key={tag}
                  style={[
                    styles.tagChip,
                    { backgroundColor: c.surfaceAlt, borderColor: c.border },
                  ]}>
                  <Text style={[styles.tagText, { color: c.textSecondary }]}>
                    {tag}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {(trade.targetSellPrice !== null ||
            trade.estimatedSellLabel ||
            trade.exitCondition) && (
            <View style={[styles.exitBox, { backgroundColor: c.surfaceAlt }]}>
              <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                EXIT PLAN
              </Text>
              {trade.estimatedSellLabel && (
                <Text style={[styles.exitLine, { color: c.text }]}>
                  Horizon: {trade.estimatedSellLabel}
                </Text>
              )}
              {trade.targetSellPrice !== null && (
                <Text style={[styles.exitLine, { color: c.text }]}>
                  Target Price: {formatCurrency(trade.targetSellPrice)} (
                  {formatPercent(
                    ((trade.targetSellPrice - trade.buyPrice) / trade.buyPrice) * 100
                  )}
                  )
                </Text>
              )}
              {trade.exitCondition && (
                <Text style={[styles.exitLine, { color: c.textSecondary }]}>
                  Invalidation: {trade.exitCondition}
                </Text>
              )}
            </View>
          )}

          {!isClosed && (
            <View style={[styles.switchRow, { borderTopColor: c.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: c.text }]}>
                  {isWatching
                    ? 'Target entry price alert & Radar'
                    : 'Sell-date alert & Radar tracking'}
                </Text>
                <Text style={[styles.switchSub, { color: c.textSecondary }]}>
                  {isWatching
                    ? trade.reminderEnabled
                      ? watchAlertState?.lastTriggeredAt
                        ? `Triggered @ ${formatCurrency(
                            watchAlertState.lastTriggeredPrice ?? trade.buyPrice
                          )} (${formatRelativeTime(watchAlertState.lastTriggeredAt)})`
                        : `Notifies phone when price hits ${describePriceAlertCondition(
                            trade.buyPrice,
                            watchDirection
                          )} (~15m Android background check)`
                      : `Turn on to alert your phone when price hits ${formatCurrency(
                          trade.buyPrice
                        )}`
                    : settings.reminderLeadDays === 0
                      ? `Local reminder on ${formatDateShort(trade.estimatedSellAt)}`
                      : `Reminds ${settings.reminderLeadDays}d before ${formatDateShort(
                          trade.estimatedSellAt
                        )}`}
                </Text>
              </View>
              <AppSwitch
                value={trade.reminderEnabled}
                onValueChange={handleToggleReminder}
                accessibilityLabel={
                  isWatching
                    ? 'Target entry price alert and Radar'
                    : 'Sell-date alert and Radar tracking'
                }
              />
            </View>
          )}

          {isWatching && trade.reminderEnabled && (
            <View style={styles.watchAlertControls}>
              {(
                [
                  ['at_or_below', `Drops ≤ ${formatCurrency(trade.buyPrice)}`],
                  ['at_or_above', `Rises ≥ ${formatCurrency(trade.buyPrice)}`],
                ] as [PriceAlertDirection, string][]
              ).map(([dir, label]) => {
                const active = watchDirection === dir;
                return (
                  <Pressable
                    key={dir}
                    onPress={() => void setPriceAlertDirection(trade.id, dir)}
                    style={[
                      styles.watchDirChip,
                      {
                        backgroundColor: active ? c.accent : c.surfaceAlt,
                        borderColor: active ? c.accent : c.border,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.watchDirText,
                        { color: active ? c.accentText : c.textSecondary },
                      ]}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}

              {watchAlertState?.lastTriggeredAt && (
                <Pressable
                  onPress={() => void rearmPriceAlert(trade.id)}
                  style={[
                    styles.watchDirChip,
                    { backgroundColor: c.profitBg, borderColor: c.profit },
                  ]}>
                  <Text style={[styles.watchDirText, { color: c.profit }]}>
                    Re-arm
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={openEditModal}
                style={[
                  styles.watchDirChip,
                  { backgroundColor: c.accentSoft, borderColor: c.accent },
                ]}>
                <Text style={[styles.watchDirText, { color: c.accent }]}>
                  Edit price
                </Text>
              </Pressable>
            </View>
          )}

          {isClosed && trade.sellReflection && (
            <View style={[styles.exitBox, { backgroundColor: c.surfaceAlt }]}>
              <Text style={[styles.metaLabel, { color: c.accent }]}>
                SELL REFLECTION
              </Text>
              <Text style={[styles.bodyText, { color: c.text }]}>
                {trade.sellReflection}
              </Text>
            </View>
          )}
        </View>

        {/* Actions */}
        <View style={styles.actionsWrap}>
          <View style={styles.actionRow}>
            {isWatching ? (
              <Pressable
                onPress={openConvertModal}
                style={[styles.primaryAction, { backgroundColor: c.accent }]}>
                <Ionicons name="checkmark-circle-outline" size={18} color={c.accentText} />
                <Text style={[styles.primaryActionText, { color: c.accentText }]}>
                  Mark as Bought
                </Text>
              </Pressable>
            ) : !isClosed ? (
              <>
                <Pressable
                  onPress={openAddSharesModal}
                  style={[
                    styles.secondaryAction,
                    { flex: 1, backgroundColor: c.surface, borderColor: c.accent },
                  ]}>
                  <Ionicons name="add-circle-outline" size={18} color={c.accent} />
                  <Text style={[styles.secondaryActionText, { color: c.accent }]}>
                    Add Shares
                  </Text>
                </Pressable>

                <Pressable
                  onPress={openCloseModal}
                  style={[styles.primaryAction, { backgroundColor: c.accent }]}>
                  <Ionicons name="checkmark-done" size={18} color={c.accentText} />
                  <Text style={[styles.primaryActionText, { color: c.accentText }]}>
                    Close Position
                  </Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                onPress={() => void reopenClosedTrade(trade.id)}
                style={[
                  styles.primaryAction,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border, borderWidth: 1 },
                ]}>
                <Ionicons name="refresh" size={18} color={c.text} />
                <Text style={[styles.primaryActionText, { color: c.text }]}>
                  Reopen Position
                </Text>
              </Pressable>
            )}
          </View>

          <View style={styles.actionRow}>
            {!isClosed && (
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/calculator',
                    params: { tradeId: trade.id },
                  })
                }
                style={[
                  styles.secondaryAction,
                  { flex: 1, backgroundColor: c.surface, borderColor: c.border },
                ]}>
                <Ionicons name="calculator-outline" size={17} color={c.accent} />
                <Text style={[styles.secondaryActionText, { color: c.text }]}>
                  Profit Calculator
                </Text>
              </Pressable>
            )}

            <Pressable
              onPress={() => void handleCopyReceipt()}
              style={[
                styles.secondaryAction,
                { flex: 1, backgroundColor: c.surface, borderColor: c.border },
              ]}>
              <Ionicons name="copy-outline" size={17} color={c.accent} />
              <Text style={[styles.secondaryActionText, { color: c.text }]}>
                Copy Receipt
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Per-Stock Upcoming Events & News */}
        <View style={styles.intelSection}>
          <View style={styles.cardHeader}>
            <Text style={[styles.intelHeading, { color: c.text }]}>
              Upcoming Events for {trade.symbol}
            </Text>
            <Pressable
              onPress={() => {
                setRefreshing(true);
                setRefreshNonce((n) => n + 1);
                void loadStockDetails(true);
              }}
              disabled={loadingIntel || refreshing}
              style={[
                styles.intelFreshPill,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}>
              {loadingIntel || refreshing ? (
                <ActivityIndicator size="small" color={c.accent} />
              ) : (
                <Ionicons name="refresh-outline" size={12} color={c.accent} />
              )}
              <Text
                style={[
                  styles.intelFreshText,
                  { color: intelOffline ? c.warning : c.textSecondary },
                ]}>
                {
                  formatFreshnessBadge({
                    updatedAt: intelUpdatedAt,
                    fromCache: intelFromCache,
                    refreshing: loadingIntel || refreshing,
                    offlineError: intelOffline,
                  }).label
                }
              </Text>
            </Pressable>
          </View>

          {events.length > 0 ? (
            events.map((ev) => (
              <EventCard
                key={ev.id}
                event={ev}
                reminded={!!savedAlerts[ev.id]}
                onRemind={
                  ev.kind !== 'estimated_sell'
                    ? () => void handleToggleEventAlert(ev)
                    : undefined
                }
              />
            ))
          ) : (
            <Text style={[styles.emptyHint, { color: c.textMuted }]}>
              No upcoming events listed right now.
            </Text>
          )}

          <Text style={[styles.intelHeading, { color: c.text, marginTop: 14 }]}>
            Latest {trade.symbol} News
          </Text>
          {news.length > 0 ? (
            news.map((item) => (
              <NewsCard key={item.id} item={item} showTicker={false} />
            ))
          ) : (
            <Text style={[styles.emptyHint, { color: c.textMuted }]}>
              {loadingIntel
                ? 'Loading stock headlines...'
                : 'No recent headlines found. Pull to refresh.'}
            </Text>
          )}
        </View>

        {/* Thesis Check-in Notes */}
        <View
          style={[
            styles.card,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <Text style={[styles.sectionLabel, { color: c.accent }]}>
            CHECK-IN NOTES ({notes.length})
          </Text>

          {/* 1-tap Thesis Check-In Prompts */}
          <View style={styles.quickPromptRow}>
            {QUICK_CHECKIN_PROMPTS.map((p) => (
              <Pressable
                key={p.label}
                onPress={() => setNewNote(p.text)}
                style={[
                  styles.quickPromptChip,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <Text style={[styles.quickPromptText, { color: c.textSecondary }]}>
                  {p.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.noteInputRow}>
            <TextInput
              value={newNote}
              onChangeText={setNewNote}
              placeholder="Add an update (e.g. Q3 beat, still holding...)"
              placeholderTextColor={c.textMuted}
              style={[
                styles.noteInput,
                {
                  backgroundColor: c.surfaceAlt,
                  borderColor: c.border,
                  color: c.text,
                },
              ]}
            />
            <Pressable
              onPress={handleAddNote}
              style={[styles.noteAddBtn, { backgroundColor: c.accent }]}>
              <Ionicons name="send" size={16} color={c.accentText} />
            </Pressable>
          </View>

          {notes.map((n) => (
            <View
              key={n.id}
              style={[styles.noteItem, { borderTopColor: c.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.noteContent, { color: c.text }]}>
                  {n.content}
                </Text>
                <Text style={[styles.noteTime, { color: c.textMuted }]}>
                  {formatRelativeTime(n.createdAt)}
                </Text>
              </View>
              <Pressable onPress={() => handleDeleteNote(n.id)}>
                <Ionicons name="trash-outline" size={16} color={c.textMuted} />
              </Pressable>
            </View>
          ))}
        </View>

        {/* Danger Zone */}
        <Pressable
          onPress={handleDeleteTrade}
          style={[styles.deleteBtn, { borderColor: c.loss }]}>
          <Ionicons name="trash-outline" size={16} color={c.loss} />
          <Text style={[styles.deleteText, { color: c.loss }]}>
            Delete Trade Record
          </Text>
        </Pressable>
      </ScrollView>

      {/* Close Position Modal */}
      <Modal
        visible={closeModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCloseModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <Text style={[styles.modalTitle, { color: c.text }]}>
              Close {trade.symbol} Position
            </Text>

            <View style={styles.syncLabelRow}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                Sell Date & Time
              </Text>
              <Pressable
                onPress={() => void handleSyncSellPrice(sellAt)}
                disabled={syncingSellPrice}
                style={[styles.syncPill, { backgroundColor: c.accentSoft }]}>
                {syncingSellPrice ? (
                  <ActivityIndicator size="small" color={c.accent} />
                ) : (
                  <>
                    <Ionicons name="refresh" size={12} color={c.accent} />
                    <Text style={[styles.syncPillText, { color: c.accent }]}>
                      Sync price
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
            <DateTimeField
              valueMs={sellAt}
              onChange={(ms) => setSellAt(Math.min(ms, Date.now()))}
              includeTime
              maximumDate={new Date()}
            />

            <View style={styles.twoColModalRow}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                  Actual Sell Price ($)
                </Text>
                <TextInput
                  value={sellPriceText}
                  onChangeText={setSellPriceText}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  style={[
                    styles.modalInput,
                    {
                      backgroundColor: c.surfaceAlt,
                      borderColor: c.border,
                      color: c.text,
                    },
                  ]}
                />
              </View>

              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={[styles.syncLabelRow, { marginTop: 10 }]}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginBottom: 0 }]}>
                    Sell Fees & Tax ($)
                  </Text>
                  {buyFeesVal > 0 && (
                    <Pressable
                      onPress={() => setSellFeesText(buyFeesVal.toFixed(2))}
                      hitSlop={4}>
                      <Text style={{ color: c.accent, fontSize: 10, fontWeight: '800' }}>
                        = Buy
                      </Text>
                    </Pressable>
                  )}
                </View>
                <TextInput
                  value={sellFeesText}
                  onChangeText={setSellFeesText}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  style={[
                    styles.modalInput,
                    {
                      backgroundColor: c.surfaceAlt,
                      borderColor: c.border,
                      color: c.text,
                    },
                  ]}
                />
              </View>
            </View>
            {sellSyncHint && (
              <Text style={[styles.syncHintText, { color: c.accent }]}>
                {sellSyncHint}
              </Text>
            )}

            {closePnlPreview && (
              <View
                style={[
                  styles.avgPreviewBox,
                  {
                    backgroundColor:
                      closePnlPreview.changePercent >= 0 ? c.profitBg : c.lossBg,
                    borderColor:
                      closePnlPreview.changePercent >= 0 ? c.profit : c.loss,
                  },
                ]}>
                <Text
                  style={[
                    styles.metaLabel,
                    {
                      color:
                        closePnlPreview.changePercent >= 0 ? c.profit : c.loss,
                    },
                  ]}>
                  {closePnlPreview.hasFees
                    ? 'CLEAN REALIZED PROFIT PREVIEW'
                    : 'REALIZED OUTCOME PREVIEW'}
                </Text>
                <Text
                  style={[
                    styles.avgPreviewMain,
                    {
                      color:
                        closePnlPreview.changePercent >= 0 ? c.profit : c.loss,
                    },
                  ]}>
                  {formatPercent(closePnlPreview.changePercent)}
                  {closePnlPreview.dollarPnl !== null
                    ? settings.hideAmounts
                      ? closePnlPreview.hasFees
                        ? ' net (••••)'
                        : ' (••••)'
                      : ` (${formatCurrency(closePnlPreview.dollarPnl, true)}${
                          closePnlPreview.hasFees ? ' net' : ''
                        })`
                    : ''}
                </Text>
                <Text
                  style={{
                    color:
                      closePnlPreview.changePercent >= 0 ? c.profit : c.loss,
                    fontSize: 12,
                    fontWeight: '600',
                  }}>
                  {closePnlPreview.hasFees && !settings.hideAmounts
                    ? `After ${formatCurrency(closePnlPreview.totalFees)} total fees & tax · `
                    : ''}
                  {closeAdherencePreview ? closeAdherencePreview.label : ''}
                  {closeTargetHit ? ' · Target price reached!' : ''}
                </Text>
              </View>
            )}

            <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
              Did your buy thesis play out? (optional)
            </Text>
            <TextInput
              value={sellReflection}
              onChangeText={setSellReflection}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              placeholder="What worked, what didn't, or why did you exit?"
              placeholderTextColor={c.textMuted}
              style={[
                styles.modalTextArea,
                {
                  backgroundColor: c.surfaceAlt,
                  borderColor: c.border,
                  color: c.text,
                },
              ]}
            />

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setCloseModalVisible(false)}
                style={styles.modalCancel}>
                <Text style={{ color: c.textSecondary, fontWeight: '700' }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={handleConfirmClose}
                style={[styles.modalConfirm, { backgroundColor: c.accent }]}>
                <Text style={{ color: c.accentText, fontWeight: '800' }}>
                  Confirm Sell
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Add-More-Shares (Cost Basis Averaging) Modal */}
      <Modal
        visible={addSharesVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddSharesVisible(false)}>
        <View style={styles.modalBackdrop}>
          <ScrollView
            contentContainerStyle={{ justifyContent: 'center', flexGrow: 1 }}
            keyboardShouldPersistTaps="handled">
            <View
              style={[
                styles.modalCard,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}>
              <Text style={[styles.modalTitle, { color: c.text }]}>
                Add {trade.symbol} Shares (Average In)
              </Text>

              <View style={styles.syncLabelRow}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                  Buy Date & Time
                </Text>
                <Pressable
                  onPress={() => void handleSyncTranchePrice(trancheAt)}
                  disabled={syncingTranchePrice}
                  style={[styles.syncPill, { backgroundColor: c.accentSoft }]}>
                  {syncingTranchePrice ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : (
                    <>
                      <Ionicons name="refresh" size={12} color={c.accent} />
                      <Text style={[styles.syncPillText, { color: c.accent }]}>
                        Sync price
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>
              <DateTimeField
                valueMs={trancheAt}
                onChange={(ms) => {
                  const clamped = Math.min(ms, Date.now());
                  setTrancheAt(clamped);
                  void handleSyncTranchePrice(clamped);
                }}
                includeTime
                maximumDate={new Date()}
              />

              {trade.shares === null && (
                <>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Your Existing Shares (bought @ {formatCurrency(trade.buyPrice)})
                  </Text>
                  <TextInput
                    value={existingSharesDraft}
                    onChangeText={setExistingSharesDraft}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 5"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </>
              )}

              <View style={styles.twoColModalRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Added Shares *
                  </Text>
                  <TextInput
                    value={trancheSharesText}
                    onChangeText={setTrancheSharesText}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 3"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Fill Price (USD) *
                  </Text>
                  <TextInput
                    value={tranchePriceText}
                    onChangeText={setTranchePriceText}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </View>
              </View>

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Tranche Fees & Tax (USD, optional)
              </Text>
              <TextInput
                value={trancheFeesText}
                onChangeText={setTrancheFeesText}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />

              {trancheSyncHint && (
                <Text style={[styles.syncHintText, { color: c.accent }]}>
                  {trancheSyncHint}
                </Text>
              )}

              {averagedPreview && (
                <View
                  style={[
                    styles.avgPreviewBox,
                    { backgroundColor: c.accentSoft, borderColor: c.accent },
                  ]}>
                  <Text style={[styles.metaLabel, { color: c.accent }]}>
                    NEW WEIGHTED COST BASIS
                  </Text>
                  <Text style={[styles.avgPreviewMain, { color: c.text }]}>
                    {averagedPreview.totalShares} sh @{' '}
                    {formatCurrency(averagedPreview.newAvgPrice)}{' '}
                    <Text
                      style={{
                        color:
                          averagedPreview.avgPriceDelta <= 0 ? c.profit : c.warning,
                        fontWeight: '800',
                      }}>
                      ({formatCurrency(averagedPreview.avgPriceDelta, true)}/sh)
                    </Text>
                  </Text>
                  <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                    Total spend (incl. tax):{' '}
                    {formatCurrency(averagedTotalSpend ?? averagedPreview.totalCostBasis)}
                    {averagedBreakEven !== null
                      ? ` · Sell > ${formatCurrency(averagedBreakEven)} to profit`
                      : ''}
                  </Text>
                </View>
              )}

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Why are you adding? (logged as check-in note)
              </Text>
              <TextInput
                value={trancheNoteText}
                onChangeText={setTrancheNoteText}
                placeholder="e.g. Averaging down on pullback after strong guidance"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setAddSharesVisible(false)}
                  style={styles.modalCancel}>
                  <Text style={{ color: c.textSecondary, fontWeight: '700' }}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleConfirmAddShares}
                  style={[styles.modalConfirm, { backgroundColor: c.accent }]}>
                  <Text style={{ color: c.accentText, fontWeight: '800' }}>
                    Add Shares
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Convert Watchlist -> Holding Modal */}
      <Modal
        visible={convertVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setConvertVisible(false)}>
        <View style={styles.modalBackdrop}>
          <ScrollView
            contentContainerStyle={{ justifyContent: 'center', flexGrow: 1 }}
            keyboardShouldPersistTaps="handled">
            <View
              style={[
                styles.modalCard,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}>
              <Text style={[styles.modalTitle, { color: c.text }]}>
                Mark {trade.symbol} as Bought
              </Text>

              <View style={styles.syncLabelRow}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                  Buy Date & Time
                </Text>
                <Pressable
                  onPress={() => void handleSyncConvPrice(convBuyAt)}
                  disabled={syncingConvPrice}
                  style={[styles.syncPill, { backgroundColor: c.accentSoft }]}>
                  {syncingConvPrice ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : (
                    <>
                      <Ionicons name="refresh" size={12} color={c.accent} />
                      <Text style={[styles.syncPillText, { color: c.accent }]}>
                        Sync price
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>
              <DateTimeField
                valueMs={convBuyAt}
                onChange={(ms) => {
                  const clamped = Math.min(ms, Date.now());
                  setConvBuyAt(clamped);
                  void handleSyncConvPrice(clamped);
                }}
                includeTime
                maximumDate={new Date()}
              />

              <View style={styles.twoColModalRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Actual Fill Price (USD) *
                  </Text>
                  <TextInput
                    value={convPriceText}
                    onChangeText={setConvPriceText}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Shares (optional)
                  </Text>
                  <TextInput
                    value={convSharesText}
                    onChangeText={setConvSharesText}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 5"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </View>
              </View>

              <View style={styles.twoColModalRow}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Buy Fees & Tax ($)
                  </Text>
                  <TextInput
                    value={convBuyFeesText}
                    onChangeText={setConvBuyFeesText}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </View>

                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                    Est. Sell Fees ($)
                  </Text>
                  <TextInput
                    value={convSellFeesText}
                    onChangeText={setConvSellFeesText}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />
                </View>
              </View>

              {convSyncHint && (
                <Text style={[styles.syncHintText, { color: c.accent }]}>
                  {convSyncHint}
                </Text>
              )}

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Estimated Sell Date
              </Text>
              <DateTimeField
                valueMs={convSellAt}
                onChange={setConvSellAt}
                includeTime={false}
                minimumDate={new Date()}
              />

              <View style={[styles.switchRow, { borderTopColor: c.border, marginTop: 10 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.switchTitle, { color: c.text }]}>
                    Sell-date alert
                  </Text>
                  <Text style={[styles.switchSub, { color: c.textSecondary }]}>
                    Remind me on {formatDateShort(convSellAt)}
                  </Text>
                </View>
                <AppSwitch
                  value={convRemind}
                  onValueChange={setConvRemind}
                  accessibilityLabel="Sell-date alert"
                />
              </View>

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setConvertVisible(false)}
                  style={styles.modalCancel}>
                  <Text style={{ color: c.textSecondary, fontWeight: '700' }}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleConfirmConvert}
                  style={[styles.modalConfirm, { backgroundColor: c.accent }]}>
                  <Text style={{ color: c.accentText, fontWeight: '800' }}>
                    Confirm Buy
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Edit Thesis, Buy Receipt & Sell Plan Modal */}
      <Modal
        visible={editModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <ScrollView
            contentContainerStyle={{ justifyContent: 'center', flexGrow: 1 }}
            keyboardShouldPersistTaps="handled">
            <View
              style={[
                styles.modalCard,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}>
              <Text style={[styles.modalTitle, { color: c.text }]}>
                {isWatching
                  ? `Edit ${trade.symbol} Watchlist Plan`
                  : `Edit ${trade.symbol} Receipt & Plan`}
              </Text>

              {isWatching ? (
                <>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                    Target Entry Price (USD) *
                  </Text>
                  <TextInput
                    value={draftBuyPrice}
                    onChangeText={handleDraftBuyPriceChange}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    placeholderTextColor={c.textMuted}
                    accessibilityLabel="Target Entry Price in USD"
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.accent,
                        color: c.text,
                      },
                    ]}
                  />

                  {activeQuote && (
                    <View style={[styles.watchAlertControls, { marginTop: 8 }]}>
                      {(
                        [
                          { label: '-10%', mult: 0.9 },
                          { label: '-5%', mult: 0.95 },
                          {
                            label: `Live ${formatCurrency(activeQuote.price)}`,
                            mult: 1,
                          },
                          { label: '+5%', mult: 1.05 },
                        ] as const
                      ).map((opt) => {
                        const target = roundPrice(activeQuote.price * opt.mult);
                        return (
                          <Pressable
                            key={opt.label}
                            onPress={() => {
                              setDraftWatchDirManual(false);
                              handleDraftBuyPriceChange(target.toFixed(2));
                            }}
                            style={[
                              styles.watchDirChip,
                              {
                                backgroundColor: c.surfaceAlt,
                                borderColor: c.border,
                              },
                            ]}>
                            <Text
                              style={[
                                styles.watchDirText,
                                { color: c.textSecondary },
                              ]}>
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}

                  {trade.reminderEnabled && (
                    <>
                      <Text
                        style={[
                          styles.fieldLabel,
                          { color: c.textSecondary, marginTop: 10 },
                        ]}>
                        Phone Alert Condition
                      </Text>
                      <View style={styles.watchAlertControls}>
                        {(
                          [
                            [
                              'at_or_below',
                              `Drops ≤ ${
                                Number.isFinite(draftBpNum) && draftBpNum > 0
                                  ? formatCurrency(draftBpNum)
                                  : '$Target'
                              }`,
                            ],
                            [
                              'at_or_above',
                              `Rises ≥ ${
                                Number.isFinite(draftBpNum) && draftBpNum > 0
                                  ? formatCurrency(draftBpNum)
                                  : '$Target'
                              }`,
                            ],
                          ] as [PriceAlertDirection, string][]
                        ).map(([dir, label]) => {
                          const active = draftWatchDirection === dir;
                          return (
                            <Pressable
                              key={dir}
                              onPress={() => {
                                setDraftWatchDirection(dir);
                                setDraftWatchDirManual(true);
                              }}
                              style={[
                                styles.watchDirChip,
                                {
                                  backgroundColor: active
                                    ? c.accent
                                    : c.surfaceAlt,
                                  borderColor: active ? c.accent : c.border,
                                },
                              ]}>
                              <Text
                                style={[
                                  styles.watchDirText,
                                  {
                                    color: active
                                      ? c.accentText
                                      : c.textSecondary,
                                  },
                                ]}>
                                {label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <Text
                        style={[
                          styles.syncHintText,
                          { color: c.textSecondary },
                        ]}>
                        Saving automatically updates and re-arms your phone price alert.
                      </Text>
                    </>
                  )}
                </>
              ) : (
                <>
                  <View style={styles.syncLabelRow}>
                    <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                      Buy Date & Time
                    </Text>
                    <Pressable
                      onPress={() => void handleSyncEditPriceToTime(draftBuyAt)}
                      disabled={syncingEditPrice}
                      style={[styles.syncPill, { backgroundColor: c.accentSoft }]}>
                      {syncingEditPrice ? (
                        <ActivityIndicator size="small" color={c.accent} />
                      ) : (
                        <>
                          <Ionicons name="refresh" size={12} color={c.accent} />
                          <Text style={[styles.syncPillText, { color: c.accent }]}>
                            Sync price to time
                          </Text>
                        </>
                      )}
                    </Pressable>
                  </View>
                  <DateTimeField
                    valueMs={draftBuyAt}
                    onChange={(ms) => setDraftBuyAt(Math.min(ms, Date.now()))}
                    includeTime
                    maximumDate={new Date()}
                  />

                  <View style={styles.twoColModalRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                        Buy Price (USD) *
                      </Text>
                      <TextInput
                        value={draftBuyPrice}
                        onChangeText={handleDraftBuyPriceChange}
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        placeholderTextColor={c.textMuted}
                        style={[
                          styles.modalInput,
                          {
                            backgroundColor: c.surfaceAlt,
                            borderColor: c.border,
                            color: c.text,
                          },
                        ]}
                      />
                    </View>

                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                        Shares (optional)
                      </Text>
                      <TextInput
                        value={draftShares}
                        onChangeText={handleDraftSharesChange}
                        keyboardType="decimal-pad"
                        placeholder="Blank"
                        placeholderTextColor={c.textMuted}
                        style={[
                          styles.modalInput,
                          {
                            backgroundColor: c.surfaceAlt,
                            borderColor: c.border,
                            color: c.text,
                          },
                        ]}
                      />
                    </View>
                  </View>
                </>
              )}

              {!isWatching && (
                <>
                  <View style={styles.twoColModalRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                        Buy Fees & Tax ($)
                      </Text>
                      <TextInput
                        value={draftBuyFees}
                        onChangeText={handleDraftBuyFeesChange}
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        placeholderTextColor={c.textMuted}
                        style={[
                          styles.modalInput,
                          {
                            backgroundColor: c.surfaceAlt,
                            borderColor: c.border,
                            color: c.text,
                          },
                        ]}
                      />
                    </View>

                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                        Total Spend incl. Tax ($)
                      </Text>
                      <TextInput
                        value={draftTotalSpend}
                        onChangeText={handleDraftTotalSpendChange}
                        keyboardType="decimal-pad"
                        placeholder={
                          draftStockSubtotal !== null
                            ? draftStockSubtotal.toFixed(2)
                            : '0.00'
                        }
                        placeholderTextColor={c.textMuted}
                        style={[
                          styles.modalInput,
                          {
                            backgroundColor: c.surfaceAlt,
                            borderColor: draftTotalSpendBelowCost ? c.loss : c.border,
                            color: c.text,
                          },
                        ]}
                      />
                    </View>
                  </View>

                  {draftTotalSpendBelowCost && draftStockSubtotal !== null && (
                    <Text style={[styles.syncHintText, { color: c.loss }]}>
                      Total spend cannot be below stock cost ({formatCurrency(draftStockSubtotal)}).
                    </Text>
                  )}

                  <View style={[styles.syncLabelRow, { marginTop: 10 }]}>
                    <Text style={[styles.fieldLabel, { color: c.textSecondary, marginBottom: 0 }]}>
                      Est. Sell Fees & Tax ($)
                    </Text>
                    {Number.isFinite(draftBuyFeesNum) && draftBuyFeesNum > 0 && (
                      <Pressable
                        onPress={() => setDraftSellFees(draftBuyFeesNum.toFixed(2))}
                        style={[styles.syncPill, { backgroundColor: c.accentSoft }]}>
                        <Text style={[styles.syncPillText, { color: c.accent }]}>
                          Same as buy ({formatCurrency(draftBuyFeesNum)})
                        </Text>
                      </Pressable>
                    )}
                  </View>
                  <TextInput
                    value={draftSellFees}
                    onChangeText={setDraftSellFees}
                    keyboardType="decimal-pad"
                    placeholder="0.00 (optional broker/tax on exit)"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.modalInput,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: c.border,
                        color: c.text,
                      },
                    ]}
                  />

                  {draftBreakEvenPreview !== null && (
                    <Text
                      style={[
                        styles.syncHintText,
                        {
                          color:
                            draftBuyFeesNum + draftSellFeesNum > 0
                              ? c.warning
                              : c.textSecondary,
                        },
                      ]}>
                      After fees & tax, sell above {formatCurrency(draftBreakEvenPreview)}/sh to make clean profit.
                    </Text>
                  )}
                </>
              )}

              {editSyncHint && (
                <Text style={[styles.syncHintText, { color: c.accent }]}>
                  {editSyncHint}
                </Text>
              )}

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                {isWatching ? "Why I'm Watching" : 'Why I Bought'}
              </Text>
              <TextInput
                value={draftReason}
                onChangeText={setDraftReason}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                style={[
                  styles.modalTextArea,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Thesis Tags
              </Text>
              <View style={styles.tagsRow}>
                {settings.thesisTags.map((tag) => {
                  const active = draftTags.includes(tag);
                  return (
                    <Pressable
                      key={tag}
                      onPress={() => toggleDraftTag(tag)}
                      style={[
                        styles.tagChip,
                        {
                          backgroundColor: active ? c.accent : c.surfaceAlt,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.tagText,
                          { color: active ? c.accentText : c.textSecondary },
                        ]}>
                        {tag}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Estimated Sell Date
              </Text>
              <DateTimeField
                valueMs={draftSellAt}
                onChange={setDraftSellAt}
                includeTime={false}
              />

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Timeline Note
              </Text>
              <TextInput
                value={draftSellLabel}
                onChangeText={setDraftSellLabel}
                placeholder="e.g. After Q3 earnings"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Target Sell Price (USD)
              </Text>
              <TextInput
                value={draftTargetPrice}
                onChangeText={setDraftTargetPrice}
                keyboardType="decimal-pad"
                placeholder="Optional"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />

              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginTop: 10 }]}>
                Exit / Invalidation Condition
              </Text>
              <TextInput
                value={draftExitCondition}
                onChangeText={setDraftExitCondition}
                placeholder="Optional"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setEditModalVisible(false)}
                  style={styles.modalCancel}>
                  <Text style={{ color: c.textSecondary, fontWeight: '700' }}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleConfirmEdit}
                  style={[styles.modalConfirm, { backgroundColor: c.accent }]}>
                  <Text style={{ color: c.accentText, fontWeight: '800' }}>
                    Save Changes
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    padding: 16,
    paddingBottom: 42,
    gap: 14,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 11,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 11,
  },
  heroAvatar: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    marginTop: 2,
  },
  heroAvatarText: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  symbol: {
    fontSize: 25,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  company: {
    fontSize: 14,
    marginTop: 2,
  },
  priceBig: {
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  pnlPill: {
    marginTop: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 8,
  },
  pnlPillText: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cleanCaption: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 3,
  },
  taxBreakdownBox: {
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    gap: 4,
  },
  taxBreakdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  taxEditLink: {
    fontSize: 12,
    fontWeight: '800',
  },
  taxBreakdownLine: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  taxBreakdownVerdict: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  addFeesPrompt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  addFeesPromptText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  gridItem: {
    width: '47%',
    gap: 2,
  },
  inlineEditHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  metaVal: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metaSub: {
    fontSize: 12,
    fontWeight: '600',
  },
  holdProgressWrap: {
    gap: 5,
    paddingTop: 4,
  },
  holdProgressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  holdProgressLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  holdProgressPct: {
    fontSize: 11,
    fontWeight: '700',
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  cardHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  editLink: {
    fontSize: 13,
    fontWeight: '700',
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 22,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tagText: {
    fontSize: 12,
    fontWeight: '600',
  },
  exitBox: {
    borderRadius: 10,
    padding: 11,
    gap: 4,
  },
  exitLine: {
    fontSize: 13,
    lineHeight: 19,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  switchSub: {
    fontSize: 12,
    marginTop: 1,
  },
  watchAlertControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  watchDirChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  watchDirText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  actionsWrap: {
    gap: 8,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
  },
  primaryActionText: {
    fontSize: 15,
    fontWeight: '800',
  },
  secondaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  secondaryActionText: {
    fontSize: 14,
    fontWeight: '700',
  },
  intelSection: {
    gap: 6,
  },
  intelHeading: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptyHint: {
    fontSize: 13,
    marginBottom: 6,
  },
  noteInputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  noteInput: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 14,
  },
  noteAddBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  noteContent: {
    fontSize: 14,
    lineHeight: 19,
  },
  noteTime: {
    fontSize: 11,
    marginTop: 3,
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  deleteText: {
    fontSize: 14,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 6,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
  },
  modalInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 15,
  },
  modalTextArea: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 11,
    minHeight: 80,
    fontSize: 14,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 14,
  },
  modalCancel: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  modalConfirm: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  syncLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
  },
  syncPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  twoColModalRow: {
    flexDirection: 'row',
    gap: 10,
  },
  syncHintText: {
    fontSize: 12,
    marginTop: 5,
    fontWeight: '600',
  },
  avgPreviewBox: {
    marginTop: 10,
    borderRadius: 10,
    borderWidth: 1,
    padding: 11,
    gap: 4,
  },
  avgPreviewMain: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  intelFreshPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  intelFreshText: {
    fontSize: 10,
    fontWeight: '700',
  },
  quickPromptRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 2,
  },
  quickPromptChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickPromptText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
