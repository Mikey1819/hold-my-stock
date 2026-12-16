import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { AppSwitch } from '@/components/AppSwitch';
import { DateTimeField } from '@/components/DateTimeField';
import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import { fetchPriceAtTimestamp, fetchQuote, searchUsStocks } from '@/services/marketData';
import { fetchStockUpcomingEvents } from '@/services/newsAndEvents';
import {
  type HistoricalPriceLookup,
  type PriceSource,
  SELL_HORIZON_PRESETS,
  type StockEvent,
  type StockSearchResult,
} from '@/types/trade';
import { formatCurrency, formatDateShort, formatPercent } from '@/utils/format';
import {
  inferWatchlistAlertDirection,
  type PriceAlertDirection,
} from '@/utils/priceAlerts';
import {
  addMonths,
  calculateBreakEvenPrice,
  deriveFeesFromTotalSpend,
  normalizeUsTicker,
  parseNumericInput,
  roundPrice,
} from '@/utils/pricing';

const KNOWN_TICKER_META: Record<string, StockSearchResult> = {
  AAPL: { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
  NVDA: { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', type: 'EQUITY' },
  MSFT: { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', type: 'EQUITY' },
  AMZN: { symbol: 'AMZN', name: 'Amazon.com, Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
  TSLA: { symbol: 'TSLA', name: 'Tesla, Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
  SPY: { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSEArca', type: 'ETF' },
  QQQ: { symbol: 'QQQ', name: 'Invesco QQQ Trust', exchange: 'NASDAQ', type: 'ETF' },
  VOO: { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', exchange: 'NYSEArca', type: 'ETF' },
  'BRK-B': { symbol: 'BRK-B', name: 'Berkshire Hathaway Inc.', exchange: 'NYSE', type: 'EQUITY' },
  TSM: { symbol: 'TSM', name: 'Taiwan Semiconductor Manufacturing', exchange: 'NYSE', type: 'EQUITY' },
  GOOGL: { symbol: 'GOOGL', name: 'Alphabet Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
  META: { symbol: 'META', name: 'Meta Platforms, Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
};

export default function LogBuyScreen() {
  const c = usePalette();
  const { settings, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const { addTrade } = useTrades();

  const [entryMode, setEntryMode] = useState<'open' | 'watching'>(
    params.mode === 'watching' ? 'watching' : 'open'
  );
  const isWatching = entryMode === 'watching';

  useEffect(() => {
    if (params.mode === 'watching') {
      setEntryMode('watching');
    } else if (params.mode === 'open') {
      setEntryMode('open');
    }
  }, [params.mode]);

  // Stock search & selection
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<StockSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedStock, setSelectedStock] = useState<StockSearchResult | null>(null);
  const searchSeqRef = useRef(0);

  // Linked Buy Date/Time <-> Price
  const [buyAt, setBuyAt] = useState<number>(() => Date.now());
  const [buyPriceText, setBuyPriceText] = useState('');
  const [manualPriceOverride, setManualPriceOverride] = useState(false);
  const [priceLookup, setPriceLookup] = useState<HistoricalPriceLookup | null>(null);
  const [priceLoading, setPriceLoading] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [upcomingPreview, setUpcomingPreview] = useState<StockEvent | null>(null);
  const lookupSeqRef = useRef(0);

  // Position, Fees/Tax & Thesis
  const [sharesText, setSharesText] = useState('');
  const [buyFeesText, setBuyFeesText] = useState('');
  const [totalSpendText, setTotalSpendText] = useState('');
  const [sellFeesText, setSellFeesText] = useState('');
  const [spendSyncSource, setSpendSyncSource] = useState<'fees' | 'total'>('fees');
  const spendStateRef = useRef({
    sharesText: '',
    spendSyncSource: 'fees' as 'fees' | 'total',
    buyFeesText: '',
    totalSpendText: '',
  });
  spendStateRef.current = {
    sharesText,
    spendSyncSource,
    buyFeesText,
    totalSpendText,
  };
  const [buyReason, setBuyReason] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const defaultPresetObj =
    SELL_HORIZON_PRESETS.find((p) => p.months === settings.defaultSellHorizonMonths) ??
    SELL_HORIZON_PRESETS[2];

  // Estimated Sell Time & Exit Plan
  const [estimatedSellAt, setEstimatedSellAt] = useState<number>(() =>
    addMonths(Date.now(), defaultPresetObj.months)
  );
  const [activePreset, setActivePreset] = useState<string | null>(defaultPresetObj.label);
  const [sellLabel, setSellLabel] = useState<string>(defaultPresetObj.fullLabel);
  const [targetPriceText, setTargetPriceText] = useState('');
  const [manualTargetOverride, setManualTargetOverride] = useState(false);
  const [exitCondition, setExitCondition] = useState('');
  const [reminderEnabled, setReminderEnabled] = useState(
    settings.defaultReminderEnabled
  );
  const [watchAlertDirOverride, setWatchAlertDirOverride] =
    useState<PriceAlertDirection | null>(null);

  const [saving, setSaving] = useState(false);

  // Debounced US stock autocomplete
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || (selectedStock && trimmed.toUpperCase() === selectedStock.symbol)) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchUsStocks(trimmed);
        if (seq === searchSeqRef.current) {
          setSearchResults(res);
        }
      } catch {
        if (seq === searchSeqRef.current) {
          setSearchResults([]);
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [query, selectedStock]);

  // Core price <-> timestamp lookup
  const runPriceLookup = useCallback(
    async (symbol: string, timestampMs: number, allowAutoTarget = false) => {
      const seq = ++lookupSeqRef.current;
      setPriceLoading(true);
      setPriceError(null);
      try {
        const result = await fetchPriceAtTimestamp(symbol, timestampMs);
        if (seq !== lookupSeqRef.current) return;
        setPriceLookup(result);
        const nextPriceStr = result.price.toFixed(2);
        setBuyPriceText(nextPriceStr);
        setManualPriceOverride(false);
        const st = spendStateRef.current;
        const sh = st.sharesText.trim() ? parseNumericInput(st.sharesText) : null;
        if (sh !== null && Number.isFinite(sh) && sh > 0) {
          if (st.spendSyncSource === 'fees' && st.buyFeesText.trim()) {
            const bf = parseNumericInput(st.buyFeesText);
            if (Number.isFinite(bf) && bf >= 0) {
              setTotalSpendText(roundPrice(result.price * sh + bf).toFixed(2));
            }
          } else if (st.spendSyncSource === 'total' && st.totalSpendText.trim()) {
            const tot = parseNumericInput(st.totalSpendText);
            const implied = deriveFeesFromTotalSpend(tot, result.price, sh);
            if (implied !== null) {
              setBuyFeesText(implied > 0 ? implied.toFixed(2) : '');
            }
          }
        }
        if (allowAutoTarget && settings.defaultTargetUpsidePct !== null) {
          const suggested = roundPrice(
            result.price * (1 + settings.defaultTargetUpsidePct / 100)
          );
          setTargetPriceText(suggested.toFixed(2));
          setManualTargetOverride(false);
        }
      } catch {
        if (seq !== lookupSeqRef.current) return;
        setPriceError('Could not fetch price for this time — enter your fill price manually.');
      } finally {
        if (seq === lookupSeqRef.current) {
          setPriceLoading(false);
        }
      }
    },
    [settings.defaultTargetUpsidePct]
  );

  const handleSelectStock = (stock: StockSearchResult) => {
    setSelectedStock(stock);
    setQuery(stock.symbol);
    setSearchResults([]);
    setManualPriceOverride(false);
    setManualTargetOverride(false);
    setUpcomingPreview(null);
    void runPriceLookup(stock.symbol, buyAt, true);
    if (stock.name === stock.symbol) {
      void fetchQuote(stock.symbol, false)
        .then((q) => {
          if (q.companyName) {
            setSelectedStock((prev) =>
              prev && prev.symbol === stock.symbol
                ? { ...prev, name: q.companyName! }
                : prev
            );
          }
        })
        .catch(() => {});
    }
    void fetchStockUpcomingEvents(stock.symbol, false)
      .then((evs) => setUpcomingPreview(evs[0] ?? null))
      .catch(() => {});
  };

  const handleBuyAtChange = (nextMs: number) => {
    const clamped = Math.min(nextMs, Date.now());
    setBuyAt(clamped);
    if (selectedStock && !manualPriceOverride) {
      void runPriceLookup(selectedStock.symbol, clamped, !manualTargetOverride);
    }
  };

  const applyBuyTimeShortcut = (offsetDays: number) => {
    const nextMs =
      offsetDays === 0
        ? Date.now()
        : Date.now() - offsetDays * 24 * 60 * 60 * 1000;
    handleBuyAtChange(nextMs);
  };

  const syncSpendForPriceAndShares = useCallback(
    (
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
        if (curBuyFeesStr.trim()) {
          const bf = parseNumericInput(curBuyFeesStr);
          if (Number.isFinite(bf) && bf >= 0) {
            setTotalSpendText(roundPrice(bp * sh + bf).toFixed(2));
          }
        }
      } else if (curTotalSpendStr.trim()) {
        const tot = parseNumericInput(curTotalSpendStr);
        const implied = deriveFeesFromTotalSpend(tot, bp, sh);
        if (implied !== null) {
          setBuyFeesText(implied > 0 ? implied.toFixed(2) : '');
        }
      }
    },
    []
  );

  const handlePriceManualEdit = (val: string) => {
    setBuyPriceText(val);
    setManualPriceOverride(true);
    syncSpendForPriceAndShares(
      val,
      sharesText,
      spendSyncSource,
      buyFeesText,
      totalSpendText
    );
  };

  const handleSharesChange = (val: string) => {
    setSharesText(val);
    syncSpendForPriceAndShares(
      buyPriceText,
      val,
      spendSyncSource,
      buyFeesText,
      totalSpendText
    );
  };

  const handleBuyFeesChange = (val: string) => {
    setBuyFeesText(val);
    setSpendSyncSource('fees');
    const bp = parseNumericInput(buyPriceText);
    const sh = sharesText.trim() ? parseNumericInput(sharesText) : null;
    if (
      Number.isFinite(bp) &&
      bp > 0 &&
      sh !== null &&
      Number.isFinite(sh) &&
      sh > 0
    ) {
      if (!val.trim()) {
        setTotalSpendText('');
      } else {
        const bf = parseNumericInput(val);
        if (Number.isFinite(bf) && bf >= 0) {
          setTotalSpendText(roundPrice(bp * sh + bf).toFixed(2));
        }
      }
    }
  };

  const handleTotalSpendChange = (val: string) => {
    setTotalSpendText(val);
    setSpendSyncSource('total');
    if (!val.trim()) {
      setBuyFeesText('');
      return;
    }
    const bp = parseNumericInput(buyPriceText);
    const sh = sharesText.trim() ? parseNumericInput(sharesText) : null;
    if (
      Number.isFinite(bp) &&
      bp > 0 &&
      sh !== null &&
      Number.isFinite(sh) &&
      sh > 0
    ) {
      const tot = parseNumericInput(val);
      const implied = deriveFeesFromTotalSpend(tot, bp, sh);
      setBuyFeesText(implied !== null && implied > 0 ? implied.toFixed(2) : '');
    }
  };

  const handleResyncPrice = () => {
    if (!selectedStock) return;
    setManualPriceOverride(false);
    void runPriceLookup(selectedStock.symbol, buyAt);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const selectSellPreset = (preset: (typeof SELL_HORIZON_PRESETS)[number]) => {
    const base = Math.max(buyAt, Date.now());
    setEstimatedSellAt(addMonths(base, preset.months));
    setActivePreset(preset.label);
    setSellLabel(preset.fullLabel);
  };

  const resetForm = () => {
    const now = Date.now();
    setQuery('');
    setSelectedStock(null);
    setSearchResults([]);
    setBuyAt(now);
    setBuyPriceText('');
    setManualPriceOverride(false);
    setPriceLookup(null);
    setPriceError(null);
    setUpcomingPreview(null);
    setSharesText('');
    setBuyFeesText('');
    setTotalSpendText('');
    setSellFeesText('');
    setSpendSyncSource('fees');
    setBuyReason('');
    setSelectedTags([]);
    setEstimatedSellAt(addMonths(now, defaultPresetObj.months));
    setActivePreset(defaultPresetObj.label);
    setSellLabel(defaultPresetObj.fullLabel);
    setTargetPriceText('');
    setManualTargetOverride(false);
    setExitCondition('');
    setReminderEnabled(settings.defaultReminderEnabled);
    setWatchAlertDirOverride(null);
  };

  const parsedBuyPrice = parseNumericInput(buyPriceText);
  const parsedShares = sharesText.trim()
    ? parseNumericInput(sharesText)
    : null;
  const parsedTarget = targetPriceText.trim()
    ? parseNumericInput(targetPriceText)
    : null;
  const parsedBuyFees = buyFeesText.trim()
    ? parseNumericInput(buyFeesText)
    : null;
  const parsedTotalSpendInput = totalSpendText.trim()
    ? parseNumericInput(totalSpendText)
    : null;
  const parsedSellFees = sellFeesText.trim()
    ? parseNumericInput(sellFeesText)
    : null;

  const estimatedTotalCost =
    Number.isFinite(parsedBuyPrice) &&
    parsedBuyPrice > 0 &&
    parsedShares !== null &&
    Number.isFinite(parsedShares) &&
    parsedShares > 0
      ? roundPrice(parsedBuyPrice * parsedShares)
      : null;

  const totalSpendBelowCost =
    spendSyncSource === 'total' &&
    estimatedTotalCost !== null &&
    parsedTotalSpendInput !== null &&
    Number.isFinite(parsedTotalSpendInput) &&
    parsedTotalSpendInput < estimatedTotalCost - 0.005;

  const effectiveBuyFees =
    parsedBuyFees !== null && Number.isFinite(parsedBuyFees) && parsedBuyFees > 0
      ? roundPrice(parsedBuyFees)
      : 0;
  const effectiveSellFees =
    parsedSellFees !== null && Number.isFinite(parsedSellFees) && parsedSellFees > 0
      ? roundPrice(parsedSellFees)
      : 0;
  const computedTotalSpend =
    estimatedTotalCost !== null
      ? roundPrice(estimatedTotalCost + effectiveBuyFees)
      : null;
  const breakEvenSellPrice =
    !isWatching && estimatedTotalCost !== null && parsedShares !== null
      ? calculateBreakEvenPrice(
          parsedBuyPrice,
          parsedShares,
          effectiveBuyFees,
          effectiveSellFees
        )
      : null;
  const breakEvenLiftPct =
    breakEvenSellPrice !== null &&
    Number.isFinite(parsedBuyPrice) &&
    parsedBuyPrice > 0
      ? ((breakEvenSellPrice - parsedBuyPrice) / parsedBuyPrice) * 100
      : null;

  const effectiveWatchDirection: PriceAlertDirection =
    watchAlertDirOverride ??
    inferWatchlistAlertDirection(
      Number.isFinite(parsedBuyPrice) ? parsedBuyPrice : 0,
      priceLookup?.price ?? null
    );

  const targetUpsidePct =
    Number.isFinite(parsedBuyPrice) &&
    parsedBuyPrice > 0 &&
    parsedTarget !== null &&
    Number.isFinite(parsedTarget) &&
    parsedTarget > 0
      ? ((parsedTarget - parsedBuyPrice) / parsedBuyPrice) * 100
      : null;

  const handleSave = async () => {
    const finalSymbol = normalizeUsTicker(selectedStock?.symbol || query);
    if (!finalSymbol || !/^[A-Z]{1,6}(?:-[A-Z])?$/.test(finalSymbol)) {
      Alert.alert('Pick a US stock', 'Search and select a valid US ticker first.');
      return;
    }
    if (!Number.isFinite(parsedBuyPrice) || parsedBuyPrice <= 0) {
      Alert.alert(
        isWatching ? 'Enter target entry price' : 'Enter buy price',
        isWatching
          ? 'Please provide a valid target entry price in USD.'
          : 'Please provide a valid buy price in USD.'
      );
      return;
    }
    if (
      !isWatching &&
      parsedShares !== null &&
      (!Number.isFinite(parsedShares) || parsedShares <= 0)
    ) {
      Alert.alert('Invalid shares', 'Shares must be a positive number (or leave blank).');
      return;
    }
    if (
      !isWatching &&
      parsedBuyFees !== null &&
      (!Number.isFinite(parsedBuyFees) || parsedBuyFees < 0)
    ) {
      Alert.alert(
        'Invalid buy fees & tax',
        'Buy fees & tax must be zero or a positive USD amount.'
      );
      return;
    }
    if (!isWatching && totalSpendBelowCost) {
      Alert.alert(
        'Total spend is below stock cost',
        `Total spend (${formatCurrency(
          parsedTotalSpendInput!
        )}) cannot be less than shares × buy price (${formatCurrency(
          estimatedTotalCost!
        )}). Check your buy price, shares, or total spend.`
      );
      return;
    }
    if (
      !isWatching &&
      parsedSellFees !== null &&
      (!Number.isFinite(parsedSellFees) || parsedSellFees < 0)
    ) {
      Alert.alert(
        'Invalid sell fees & tax',
        'Estimated sell fees & tax must be zero or a positive USD amount.'
      );
      return;
    }
    if (!buyReason.trim()) {
      Alert.alert(
        isWatching ? 'Why are you watching it?' : 'Why did you buy it?',
        'Write down your thesis before hindsight kicks in!'
      );
      return;
    }
    if (
      parsedTarget !== null &&
      (!Number.isFinite(parsedTarget) || parsedTarget <= 0)
    ) {
      Alert.alert('Invalid target price', 'Target sell price must be a positive number.');
      return;
    }

    const priceSource: PriceSource = manualPriceOverride
      ? 'manual'
      : priceLookup?.source ?? 'manual';

    setSaving(true);
    try {
      const created = await addTrade(
        {
          symbol: finalSymbol,
          companyName: selectedStock?.name || finalSymbol,
          buyAt: isWatching ? Date.now() : buyAt,
          buyPrice: parsedBuyPrice,
          marketPriceAtBuy: priceLookup?.price ?? null,
          priceSource,
          shares: isWatching ? null : parsedShares,
          buyFees: isWatching ? null : effectiveBuyFees > 0 ? effectiveBuyFees : null,
          sellFees: isWatching ? null : effectiveSellFees > 0 ? effectiveSellFees : null,
          buyReason: buyReason.trim(),
          thesisTags: selectedTags,
          estimatedSellAt,
          estimatedSellLabel: sellLabel.trim() || null,
          targetSellPrice: parsedTarget,
          exitCondition: exitCondition.trim() || null,
          reminderEnabled,
          status: entryMode,
        },
        isWatching ? { priceAlertDirection: effectiveWatchDirection } : undefined
      );

      resetForm();
      router.push({
        pathname: '/trade/[id]',
        params: { id: created.id },
      });
    } catch (err) {
      Alert.alert(
        'Could not save trade',
        err instanceof Error ? err.message : 'Unexpected error saving trade.'
      );
    } finally {
      setSaving(false);
    }
  };

  const trimmedQueryUpper = query.trim().toUpperCase();
  const showDirectTickerOption =
    !selectedStock &&
    /^[A-Z]{1,5}$/.test(trimmedQueryUpper) &&
    !searchResults.some((r) => r.symbol === trimmedQueryUpper);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        {/* Mode Switcher: Bought Stock vs Watchlist Idea */}
        <View
          style={[
            styles.modeSwitchWrap,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <Pressable
            onPress={() => setEntryMode('open')}
            style={[
              styles.modeBtn,
              {
                backgroundColor: !isWatching ? c.accent : 'transparent',
              },
            ]}>
            <Ionicons
              name="briefcase-outline"
              size={15}
              color={!isWatching ? c.accentText : c.textSecondary}
            />
            <Text
              style={[
                styles.modeBtnText,
                { color: !isWatching ? c.accentText : c.textSecondary },
              ]}>
              Bought Stock
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setEntryMode('watching')}
            style={[
              styles.modeBtn,
              {
                backgroundColor: isWatching ? c.accent : 'transparent',
              },
            ]}>
            <Ionicons
              name="bookmark-outline"
              size={15}
              color={isWatching ? c.accentText : c.textSecondary}
            />
            <Text
              style={[
                styles.modeBtnText,
                { color: isWatching ? c.accentText : c.textSecondary },
              ]}>
              Watchlist Idea
            </Text>
          </Pressable>
        </View>

        {/* 1. Stock Ticker Picker */}
        <View
          style={[
            styles.sectionCard,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <Text style={[styles.stepLabel, { color: c.accent }]}>
            1. WHICH US STOCK?
          </Text>
          <View
            style={[
              styles.searchBox,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="search" size={18} color={c.textMuted} />
            <TextInput
              value={query}
              onChangeText={(txt) => {
                setQuery(txt);
                if (selectedStock && txt.toUpperCase() !== selectedStock.symbol) {
                  setSelectedStock(null);
                }
              }}
              placeholder="Search ticker or company (e.g. AAPL, NVDA)"
              placeholderTextColor={c.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              style={[styles.searchInput, { color: c.text }]}
            />
            {searching ? (
              <ActivityIndicator size="small" color={c.accent} />
            ) : query.length > 0 ? (
              <Pressable
                onPress={() => {
                  setQuery('');
                  setSelectedStock(null);
                  setSearchResults([]);
                  setPriceLookup(null);
                  setBuyPriceText('');
                }}>
                <Ionicons name="close-circle" size={18} color={c.textMuted} />
              </Pressable>
            ) : null}
          </View>

          {selectedStock ? (
            <View
              style={[
                styles.selectedPill,
                { backgroundColor: c.accentSoft, borderColor: c.accent },
              ]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.selectedSymbol, { color: c.accent }]}>
                  {selectedStock.symbol} · {selectedStock.exchange}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.selectedName, { color: c.text }]}>
                  {selectedStock.name}
                </Text>
              </View>
              <Ionicons name="checkmark-circle" size={20} color={c.accent} />
            </View>
          ) : (
            <>
              {(searchResults.length > 0 || showDirectTickerOption) && (
                <View
                  style={[
                    styles.dropdown,
                    { backgroundColor: c.surface, borderColor: c.border },
                  ]}>
                  {searchResults.map((item) => (
                    <Pressable
                      key={item.symbol}
                      onPress={() => handleSelectStock(item)}
                      style={[
                        styles.dropdownRow,
                        { borderBottomColor: c.border },
                      ]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.dropSym, { color: c.text }]}>
                          {item.symbol}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.dropName, { color: c.textSecondary }]}>
                          {item.name}
                        </Text>
                      </View>
                      <Text style={[styles.dropExch, { color: c.textMuted }]}>
                        {item.exchange}
                      </Text>
                    </Pressable>
                  ))}
                  {showDirectTickerOption && (
                    <Pressable
                      onPress={() =>
                        handleSelectStock({
                          symbol: trimmedQueryUpper,
                          name: trimmedQueryUpper,
                          exchange: 'US',
                          type: 'EQUITY',
                        })
                      }
                      style={styles.dropdownRow}>
                      <Text style={[styles.dropSym, { color: c.accent }]}>
                        Use ticker “{trimmedQueryUpper}”
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}

              {/* Personalized quick-pick tickers */}
              <View style={styles.quickRow}>
                {settings.quickTickers.map((sym) => {
                  const stockObj: StockSearchResult = KNOWN_TICKER_META[sym] ?? {
                    symbol: sym,
                    name: sym,
                    exchange: 'US',
                    type: 'EQUITY',
                  };
                  return (
                    <Pressable
                      key={sym}
                      onPress={() => handleSelectStock(stockObj)}
                      style={[
                        styles.quickChip,
                        { backgroundColor: c.surfaceAlt, borderColor: c.border },
                      ]}>
                      <Text style={[styles.quickChipText, { color: c.text }]}>
                        {sym}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}
        </View>

        {/* 2. Buy Time <-> Price Auto-Linking (or Target Entry for Watchlist) */}
        <View
          style={[
            styles.sectionCard,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.stepLabel, { color: c.accent }]}>
              {isWatching
                ? '2. TARGET ENTRY PRICE'
                : '2. BUY TIME & LINKED PRICE'}
            </Text>
            {!isWatching && (
              <View style={styles.shortcutRow}>
                {[
                  { label: 'Now', days: 0 },
                  { label: '1D ago', days: 1 },
                  { label: '1W ago', days: 7 },
                  { label: '1M ago', days: 30 },
                ].map((s) => (
                  <Pressable
                    key={s.label}
                    onPress={() => applyBuyTimeShortcut(s.days)}
                    style={[
                      styles.tinyChip,
                      { backgroundColor: c.surfaceAlt, borderColor: c.border },
                    ]}>
                    <Text style={[styles.tinyChipText, { color: c.textSecondary }]}>
                      {s.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          {!isWatching && (
            <DateTimeField
              valueMs={buyAt}
              onChange={handleBuyAtChange}
              includeTime
              maximumDate={new Date()}
            />
          )}

          <View style={styles.twoColRow}>
            <View style={{ flex: 1.2, minWidth: 0 }}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                {isWatching ? 'Target Entry Price (USD) *' : 'Buy Price (USD) *'}
              </Text>
              <View
                style={[
                  styles.priceInputWrap,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.textMuted }]}>
                  $
                </Text>
                <TextInput
                  value={buyPriceText}
                  onChangeText={handlePriceManualEdit}
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  style={[styles.numInput, { color: c.text }]}
                />
                {priceLoading && (
                  <ActivityIndicator size="small" color={c.accent} />
                )}
              </View>
            </View>

            {!isWatching && (
              <View style={{ flex: 0.9, minWidth: 0 }}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                  Shares (optional)
                </Text>
                <View
                  style={[
                    styles.priceInputWrap,
                    { backgroundColor: c.surfaceAlt, borderColor: c.border },
                  ]}>
                  <TextInput
                    value={sharesText}
                    onChangeText={handleSharesChange}
                    placeholder="e.g. 10"
                    placeholderTextColor={c.textMuted}
                    keyboardType="decimal-pad"
                    style={[styles.numInput, { color: c.text }]}
                  />
                </View>
              </View>
            )}
          </View>

          {/* Price <-> Time Link Status Banner */}
          {priceError ? (
            <Text style={[styles.statusHint, { color: c.warning }]}>
              {priceError}
            </Text>
          ) : priceLookup ? (
            <View style={styles.linkStatusRow}>
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Ionicons
                  name={manualPriceOverride ? 'create-outline' : 'link-outline'}
                  size={14}
                  color={manualPriceOverride ? c.warning : c.accent}
                />
                <Text
                  style={[
                    styles.statusHint,
                    { color: manualPriceOverride ? c.textSecondary : c.accent },
                  ]}>
                  {manualPriceOverride
                    ? `Manual fill · market was ${formatCurrency(priceLookup.price)}`
                    : `Auto-linked · ${priceLookup.note}`}
                </Text>
              </View>

              {manualPriceOverride && selectedStock && (
                <Pressable
                  onPress={handleResyncPrice}
                  style={[styles.resyncBtn, { backgroundColor: c.accentSoft }]}>
                  <Ionicons name="refresh" size={12} color={c.accent} />
                  <Text style={[styles.resyncText, { color: c.accent }]}>
                    Sync
                  </Text>
                </Pressable>
              )}
            </View>
          ) : (
            <Text style={[styles.statusHint, { color: c.textMuted }]}>
              Pick a stock above — price automatically links to your selected buy date & time.
            </Text>
          )}

          {/* Watchlist Target Price Alert Trigger Condition */}
          {isWatching && (
            <View style={[styles.feesBox, { borderTopColor: c.border }]}>
              <Text style={[styles.feesHeading, { color: c.textSecondary }]}>
                PHONE PRICE ALERT CONDITION
              </Text>
              <View style={styles.twoColRow}>
                {(
                  [
                    [
                      'at_or_below',
                      `Drops to ≤ ${
                        Number.isFinite(parsedBuyPrice) && parsedBuyPrice > 0
                          ? formatCurrency(parsedBuyPrice)
                          : '$Target'
                      }`,
                    ],
                    [
                      'at_or_above',
                      `Rises to ≥ ${
                        Number.isFinite(parsedBuyPrice) && parsedBuyPrice > 0
                          ? formatCurrency(parsedBuyPrice)
                          : '$Target'
                      }`,
                    ],
                  ] as [PriceAlertDirection, string][]
                ).map(([dir, label]) => {
                  const active = effectiveWatchDirection === dir;
                  return (
                    <Pressable
                      key={dir}
                      onPress={() => setWatchAlertDirOverride(dir)}
                      style={[
                        styles.presetBtn,
                        {
                          backgroundColor: active ? c.accent : c.surfaceAlt,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.tinyChipText,
                          { color: active ? c.accentText : c.text },
                        ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {/* Fees, Tax & Total Spend (optional, 2-way synced) */}
          {!isWatching && (
            <View style={[styles.feesBox, { borderTopColor: c.border }]}>
              <Text style={[styles.feesHeading, { color: c.textSecondary }]}>
                FEES, TAX & TOTAL SPEND (OPTIONAL)
              </Text>

              <View style={styles.twoColRow}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                    Buy Fees & Tax ($)
                  </Text>
                  <View
                    style={[
                      styles.priceInputWrap,
                      { backgroundColor: c.surfaceAlt, borderColor: c.border },
                    ]}>
                    <Text style={[styles.prefixDollar, { color: c.textMuted }]}>
                      $
                    </Text>
                    <TextInput
                      value={buyFeesText}
                      onChangeText={handleBuyFeesChange}
                      placeholder="0.00"
                      placeholderTextColor={c.textMuted}
                      keyboardType="decimal-pad"
                      style={[styles.numInput, { color: c.text }]}
                    />
                  </View>
                </View>

                <View style={{ flex: 1.15, minWidth: 0 }}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                    Total Spend incl. Tax ($)
                  </Text>
                  <View
                    style={[
                      styles.priceInputWrap,
                      {
                        backgroundColor: c.surfaceAlt,
                        borderColor: totalSpendBelowCost ? c.loss : c.border,
                      },
                    ]}>
                    <Text style={[styles.prefixDollar, { color: c.textMuted }]}>
                      $
                    </Text>
                    <TextInput
                      value={totalSpendText}
                      onChangeText={handleTotalSpendChange}
                      placeholder={
                        estimatedTotalCost !== null
                          ? estimatedTotalCost.toFixed(2)
                          : '0.00'
                      }
                      placeholderTextColor={c.textMuted}
                      keyboardType="decimal-pad"
                      style={[styles.numInput, { color: c.text }]}
                    />
                  </View>
                </View>
              </View>

              {totalSpendBelowCost && estimatedTotalCost !== null && (
                <Text style={[styles.statusHint, { color: c.loss }]}>
                  Total spend is below stock subtotal ({formatCurrency(estimatedTotalCost)}) — check buy price or shares.
                </Text>
              )}

              <View>
                <View style={styles.feeLabelRow}>
                  <Text style={[styles.fieldLabel, { color: c.textSecondary, marginBottom: 0 }]}>
                    Est. Sell Fees & Tax ($)
                  </Text>
                  {effectiveBuyFees > 0 && (
                    <Pressable
                      onPress={() => setSellFeesText(effectiveBuyFees.toFixed(2))}
                      style={[styles.sameFeeChip, { backgroundColor: c.accentSoft }]}>
                      <Text style={[styles.sameFeeText, { color: c.accent }]}>
                        Same as buy ({formatCurrency(effectiveBuyFees)})
                      </Text>
                    </Pressable>
                  )}
                </View>
                <View
                  style={[
                    styles.priceInputWrap,
                    { backgroundColor: c.surfaceAlt, borderColor: c.border, marginTop: 5 },
                  ]}>
                  <Text style={[styles.prefixDollar, { color: c.textMuted }]}>
                    $
                  </Text>
                  <TextInput
                    value={sellFeesText}
                    onChangeText={setSellFeesText}
                    placeholder="0.00 (brokerage, SEC/stamp tax when selling)"
                    placeholderTextColor={c.textMuted}
                    keyboardType="decimal-pad"
                    style={[styles.numInput, { color: c.text, fontSize: 14 }]}
                  />
                </View>
              </View>

              {computedTotalSpend !== null && breakEvenSellPrice !== null && (
                <View
                  style={[
                    styles.breakEvenBanner,
                    {
                      backgroundColor:
                        effectiveBuyFees + effectiveSellFees > 0
                          ? c.warningBg
                          : c.surfaceAlt,
                      borderColor:
                        effectiveBuyFees + effectiveSellFees > 0
                          ? c.warning
                          : c.border,
                    },
                  ]}>
                  <View style={styles.breakEvenTopRow}>
                    <Text style={[styles.costLine, { color: c.textSecondary }]}>
                      Total spend:{' '}
                      <Text style={{ color: c.text, fontWeight: '800' }}>
                        {formatCurrency(computedTotalSpend)}
                      </Text>
                    </Text>
                    {effectiveBuyFees + effectiveSellFees > 0 && (
                      <Text style={[styles.costLine, { color: c.textSecondary }]}>
                        Total tax/fees:{' '}
                        <Text style={{ color: c.text, fontWeight: '700' }}>
                          {formatCurrency(roundPrice(effectiveBuyFees + effectiveSellFees))}
                        </Text>
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.breakEvenHeadline,
                      {
                        color:
                          effectiveBuyFees + effectiveSellFees > 0
                            ? c.warning
                            : c.text,
                      },
                    ]}>
                    Sell above {formatCurrency(breakEvenSellPrice)} to make clean profit
                    {breakEvenLiftPct !== null && breakEvenLiftPct > 0.005
                      ? ` (+${breakEvenLiftPct.toFixed(2)}% above buy)`
                      : ''}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>

        {/* 3. Why I Bought */}
        <View
          style={[
            styles.sectionCard,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <Text style={[styles.stepLabel, { color: c.accent }]}>
            {isWatching
              ? '3. WHY ARE YOU WATCHING THIS? *'
              : '3. WHY ARE YOU BUYING THIS? *'}
          </Text>
          <TextInput
            value={buyReason}
            onChangeText={setBuyReason}
            placeholder="Write your honest reason before hindsight hits (e.g. data center demand accelerating, undervalued vs peers, post-earnings dip...)"
            placeholderTextColor={c.textMuted}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
            style={[
              styles.textArea,
              {
                backgroundColor: c.surfaceAlt,
                borderColor: c.border,
                color: c.text,
              },
            ]}
          />

          <View style={styles.tagsWrap}>
            {settings.thesisTags.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <Pressable
                  key={tag}
                  onPress={() => toggleTag(tag)}
                  style={[
                    styles.tagChip,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.tagChipText,
                      { color: active ? c.accentText : c.textSecondary },
                    ]}>
                    {tag}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 4. Estimated Sell Time */}
        <View
          style={[
            styles.sectionCard,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <Text style={[styles.stepLabel, { color: c.accent }]}>
            {isWatching
              ? '4. PLANNED HOLD HORIZON (ONCE BOUGHT)'
              : '4. ESTIMATED SELL TIME *'}
          </Text>

          {upcomingPreview && (
            <View
              style={[
                styles.eventPreviewBanner,
                { backgroundColor: c.earningsBg, borderColor: c.earnings },
              ]}>
              <Ionicons name="calendar" size={14} color={c.earnings} />
              <Text style={[styles.eventPreviewText, { color: c.earnings }]}>
                Heads up: {upcomingPreview.title} on {upcomingPreview.dateDisplay}
                {upcomingPreview.subtitle ? ` (${upcomingPreview.subtitle})` : ''}
              </Text>
            </View>
          )}

          <View style={styles.presetsRow}>
            {SELL_HORIZON_PRESETS.map((preset) => {
              const active = activePreset === preset.label;
              return (
                <Pressable
                  key={preset.label}
                  onPress={() => selectSellPreset(preset)}
                  style={[
                    styles.presetBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.presetText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <DateTimeField
            valueMs={estimatedSellAt}
            onChange={(ms) => {
              setEstimatedSellAt(ms);
              setActivePreset(null);
              if (
                SELL_HORIZON_PRESETS.some((p) => p.fullLabel === sellLabel)
              ) {
                setSellLabel(`Target ${formatDateShort(ms)}`);
              }
            }}
            includeTime={false}
            minimumDate={new Date()}
          />

          <View style={styles.twoColRow}>
            <View style={{ flex: 1.2, minWidth: 0 }}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                Timeline Note (optional)
              </Text>
              <TextInput
                value={sellLabel}
                onChangeText={setSellLabel}
                placeholder="e.g. After Q2 earnings"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.singleInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />
            </View>

            <View style={{ flex: 0.9, minWidth: 0 }}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                Target Price ($)
              </Text>
              <View
                style={[
                  styles.priceInputWrap,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.textMuted }]}>
                  $
                </Text>
                <TextInput
                  value={targetPriceText}
                  onChangeText={(val) => {
                    setTargetPriceText(val);
                    setManualTargetOverride(val.trim().length > 0);
                  }}
                  placeholder="Optional"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>
              {targetUpsidePct !== null && (
                <Text
                  style={[
                    styles.upsideHint,
                    { color: targetUpsidePct >= 0 ? c.profit : c.loss },
                  ]}>
                  {formatPercent(targetUpsidePct)} vs buy price
                </Text>
              )}
            </View>
          </View>

          <View>
            <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
              Exit / Invalidation Rule (optional)
            </Text>
            <TextInput
              value={exitCondition}
              onChangeText={setExitCondition}
              placeholder="When would you admit the thesis is wrong and sell early?"
              placeholderTextColor={c.textMuted}
              style={[
                styles.singleInput,
                {
                  backgroundColor: c.surfaceAlt,
                  borderColor: c.border,
                  color: c.text,
                },
              ]}
            />
          </View>

          <View style={[styles.reminderRow, { borderTopColor: c.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.reminderTitle, { color: c.text }]}>
                {isWatching
                  ? 'Phone Price Alert & News Radar'
                  : 'Sell-date alert & News Radar'}
              </Text>
              <Text style={[styles.reminderSub, { color: c.textSecondary }]}>
                {isWatching
                  ? `Notify my phone when price ${
                      effectiveWatchDirection === 'at_or_above'
                        ? 'rises to ≥'
                        : 'drops to ≤'
                    } ${
                      Number.isFinite(parsedBuyPrice) && parsedBuyPrice > 0
                        ? formatCurrency(parsedBuyPrice)
                        : 'target entry'
                    } (background checks every ~15 min on Android)`
                  : 'Notify me on my estimated sell date and track news/events'}
              </Text>
            </View>
            <AppSwitch
              value={reminderEnabled}
              onValueChange={setReminderEnabled}
              accessibilityLabel={
                isWatching
                  ? 'Phone Price Alert and News Radar'
                  : 'Sell-date alert and News Radar'
              }
            />
          </View>
        </View>

        <Pressable
          onPress={handleSave}
          disabled={saving}
          style={({ pressed }) => [
            styles.saveBtn,
            {
              backgroundColor: c.accent,
              opacity: saving || pressed ? 0.85 : 1,
            },
          ]}>
          {saving ? (
            <ActivityIndicator color={c.accentText} />
          ) : (
            <>
              <Ionicons
                name={isWatching ? 'bookmark-outline' : 'checkmark-circle-outline'}
                size={20}
                color={c.accentText}
              />
              <Text style={[styles.saveBtnText, { color: c.accentText }]}>
                {isWatching ? 'Save to Watchlist' : 'Hold My Stock'}
              </Text>
            </>
          )}
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 16,
    paddingBottom: 42,
    gap: 14,
  },
  sectionCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 11,
  },
  stepLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  shortcutRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tinyChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  tinyChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
  },
  selectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  selectedSymbol: {
    fontSize: 14,
    fontWeight: '800',
  },
  selectedName: {
    fontSize: 13,
    marginTop: 1,
  },
  dropdown: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  dropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  dropSym: {
    fontSize: 14,
    fontWeight: '800',
  },
  dropName: {
    fontSize: 12,
  },
  dropExch: {
    fontSize: 11,
    fontWeight: '600',
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 5,
  },
  priceInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    borderRadius: 10,
    borderWidth: 1,
    height: 44,
    gap: 4,
    overflow: 'hidden',
    minWidth: 0,
  },
  prefixDollar: {
    fontSize: 15,
    fontWeight: '700',
  },
  numInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    fontSize: 16,
    fontWeight: '700',
  },
  singleInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14,
    minWidth: 0,
    width: '100%',
  },
  linkStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusHint: {
    fontSize: 12,
    lineHeight: 16,
    flexShrink: 1,
  },
  resyncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  resyncText: {
    fontSize: 11,
    fontWeight: '800',
  },
  costLine: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  feesBox: {
    paddingTop: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 9,
  },
  feesHeading: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  feeLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sameFeeChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  sameFeeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  breakEvenBanner: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 4,
  },
  breakEvenTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
  },
  breakEvenHeadline: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  textArea: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    minHeight: 96,
    fontSize: 14,
    lineHeight: 20,
  },
  tagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  tagChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  tagChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  presetsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  presetText: {
    fontSize: 13,
    fontWeight: '800',
  },
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  reminderTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  reminderSub: {
    fontSize: 12,
    marginTop: 2,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 14,
  },
  saveBtnText: {
    fontSize: 16,
    fontWeight: '800',
  },
  eventPreviewBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  eventPreviewText: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
    lineHeight: 16,
  },
  upsideHint: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  modeSwitchWrap: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 9,
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '800',
  },
});
