import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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

import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import type { Trade } from '@/types/trade';
import {
  buildSellPriceScenarios,
  calculateRequiredSellPriceForProfit,
  simulateSellProfit,
} from '@/utils/calculator';
import { formatCurrency, formatPercent } from '@/utils/format';
import { parseNumericInput, roundPrice } from '@/utils/pricing';

type SourceFilter = 'all' | 'holdings' | 'watchlist' | 'custom';

const QUICK_PCT_JUMPS = [-10, 5, 10, 20, 50] as const;
const QUICK_SHARE_COUNTS = [1, 5, 10, 25, 50] as const;
const QUICK_GOAL_PROFITS = [100, 250, 500, 1000] as const;
const PARTIAL_SELL_RATIOS = [
  { label: '25%', ratio: 0.25 },
  { label: '50%', ratio: 0.5 },
  { label: '75%', ratio: 0.75 },
  { label: 'All', ratio: 1 },
] as const;

export default function CalculatorScreen() {
  const c = usePalette();
  const { settings, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const hideAmounts = settings.hideAmounts;
  const router = useRouter();
  const params = useLocalSearchParams<{ tradeId?: string }>();
  const { openTrades, watchingTrades, quotes, editTrade } = useTrades();

  const eligibleTrades = useMemo(
    () => [...openTrades, ...watchingTrades],
    [openTrades, watchingTrades]
  );

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const lastAppliedParamIdRef = useRef<string | null>(null);

  // Editable simulation inputs
  const [buyPriceText, setBuyPriceText] = useState('');
  const [sellPriceText, setSellPriceText] = useState('');
  const [sharesText, setSharesText] = useState('');
  const [buyFeesText, setBuyFeesText] = useState('');
  const [sellFeesText, setSellFeesText] = useState('');
  const [desiredProfitText, setDesiredProfitText] = useState('250');
  const [savedTargetFlash, setSavedTargetFlash] = useState<string | null>(null);

  const selectedTrade: Trade | null = useMemo(
    () =>
      selectedTradeId
        ? eligibleTrades.find((t) => t.id === selectedTradeId) ?? null
        : null,
    [eligibleTrades, selectedTradeId]
  );

  const selectedLiveQuote = selectedTrade ? quotes[selectedTrade.symbol] ?? null : null;

  const applyTradeToInputs = useCallback(
    (t: Trade) => {
      const q = quotes[t.symbol];
      const defaultShares = t.shares !== null && t.shares > 0 ? t.shares : 10;
      const defaultSellPrice =
        t.status === 'watching'
          ? t.targetSellPrice ?? (q ? roundPrice(q.price) : roundPrice(t.buyPrice * 1.15))
          : q
            ? roundPrice(q.price)
            : t.targetSellPrice ?? roundPrice(t.buyPrice * 1.1);

      setSelectedTradeId(t.id);
      setBuyPriceText(t.buyPrice.toFixed(2));
      setSellPriceText(defaultSellPrice.toFixed(2));
      setSharesText(String(defaultShares));
      setBuyFeesText(t.buyFees && t.buyFees > 0 ? t.buyFees.toFixed(2) : '');
      setSellFeesText(t.sellFees && t.sellFees > 0 ? t.sellFees.toFixed(2) : '');
      setSavedTargetFlash(null);
    },
    [quotes]
  );

  const switchToCustomMode = () => {
    setSourceFilter('custom');
    setSelectedTradeId(null);
    setSavedTargetFlash(null);
    if (!buyPriceText.trim()) setBuyPriceText('100.00');
    if (!sellPriceText.trim()) setSellPriceText('115.00');
    if (!sharesText.trim()) setSharesText('10');
  };

  // Honor deep-link param `/calculator?tradeId=...` from Trade Detail once per tradeId
  useEffect(() => {
    if (!params.tradeId) {
      lastAppliedParamIdRef.current = null;
      return;
    }
    if (lastAppliedParamIdRef.current === params.tradeId) return;
    const target = eligibleTrades.find((t) => t.id === params.tradeId);
    if (target) {
      lastAppliedParamIdRef.current = params.tradeId;
      setSourceFilter(target.status === 'watching' ? 'watchlist' : 'all');
      applyTradeToInputs(target);
      setInitialized(true);
    }
  }, [params.tradeId, eligibleTrades, applyTradeToInputs]);

  // Auto-select first holding or watchlist stock on initial visit
  useEffect(() => {
    if (initialized) return;
    if (params.tradeId) return;
    if (eligibleTrades.length > 0) {
      applyTradeToInputs(eligibleTrades[0]);
      setInitialized(true);
    } else {
      setSourceFilter('custom');
      setBuyPriceText('100.00');
      setSellPriceText('115.00');
      setSharesText('10');
      setInitialized(true);
    }
  }, [initialized, params.tradeId, eligibleTrades, applyTradeToInputs]);

  const pickerTrades = useMemo(() => {
    if (sourceFilter === 'holdings') return openTrades;
    if (sourceFilter === 'watchlist') return watchingTrades;
    if (sourceFilter === 'custom') return [];
    return eligibleTrades;
  }, [sourceFilter, openTrades, watchingTrades, eligibleTrades]);

  const parsedBuyPrice = parseNumericInput(buyPriceText);
  const parsedSellPrice = parseNumericInput(sellPriceText);
  const parsedShares = parseNumericInput(sharesText);
  const parsedBuyFees = buyFeesText.trim() ? parseNumericInput(buyFeesText) : 0;
  const parsedSellFees = sellFeesText.trim() ? parseNumericInput(sellFeesText) : 0;

  const heldShares =
    selectedTrade && selectedTrade.status === 'open' && selectedTrade.shares !== null && selectedTrade.shares > 0
      ? selectedTrade.shares
      : null;

  const safeBuyFees = Number.isFinite(parsedBuyFees) && parsedBuyFees > 0 ? parsedBuyFees : 0;
  const safeSellFees = Number.isFinite(parsedSellFees) && parsedSellFees > 0 ? parsedSellFees : 0;

  // When simulating a partial exit on an existing Holding, totalShares = heldShares (so buy fees prorate cleanly)
  const simTotalShares =
    heldShares !== null && Number.isFinite(parsedShares) && parsedShares > 0 && parsedShares <= heldShares
      ? heldShares
      : parsedShares;
  const simSellShares =
    heldShares !== null && Number.isFinite(parsedShares) && parsedShares > 0 && parsedShares <= heldShares
      ? parsedShares
      : null;

  const sim = useMemo(
    () =>
      simulateSellProfit({
        buyPrice: parsedBuyPrice,
        totalShares: simTotalShares,
        sellShares: simSellShares,
        sellPrice: parsedSellPrice,
        buyFees: safeBuyFees,
        sellFees: safeSellFees,
      }),
    [parsedBuyPrice, simTotalShares, simSellShares, parsedSellPrice, safeBuyFees, safeSellFees]
  );

  const scenarios = useMemo(
    () =>
      buildSellPriceScenarios({
        buyPrice: parsedBuyPrice,
        totalShares: simTotalShares,
        sellShares: simSellShares,
        buyFees: safeBuyFees,
        sellFees: safeSellFees,
        livePrice: selectedLiveQuote?.price ?? null,
        targetSellPrice: selectedTrade?.targetSellPrice ?? null,
      }),
    [
      parsedBuyPrice,
      simTotalShares,
      simSellShares,
      safeBuyFees,
      safeSellFees,
      selectedLiveQuote?.price,
      selectedTrade?.targetSellPrice,
    ]
  );

  const parsedDesiredProfit = parseNumericInput(desiredProfitText);
  const goalSellPrice = useMemo(() => {
    if (!sim || !Number.isFinite(parsedDesiredProfit)) return null;
    return calculateRequiredSellPriceForProfit(
      parsedBuyPrice,
      sim.effectiveShares,
      parsedDesiredProfit,
      sim.allocatedBuyFees,
      sim.appliedSellFees
    );
  }, [sim, parsedBuyPrice, parsedDesiredProfit]);

  const goalLiftPct =
    goalSellPrice !== null && Number.isFinite(parsedBuyPrice) && parsedBuyPrice > 0
      ? ((goalSellPrice - parsedBuyPrice) / parsedBuyPrice) * 100
      : null;

  const canSaveAsTarget =
    selectedTrade !== null &&
    Number.isFinite(parsedSellPrice) &&
    parsedSellPrice > 0 &&
    (selectedTrade.targetSellPrice === null ||
      Math.abs(selectedTrade.targetSellPrice - parsedSellPrice) >= 0.01);

  const handleSaveAsTarget = async () => {
    if (!selectedTrade || !Number.isFinite(parsedSellPrice) || parsedSellPrice <= 0) return;
    const rounded = roundPrice(parsedSellPrice);
    await editTrade(selectedTrade.id, { targetSellPrice: rounded });
    setSavedTargetFlash(`Saved ${formatCurrency(rounded)} as ${selectedTrade.symbol} target ✓`);
  };

  const isProfit = sim ? sim.cleanProfit >= 0 : true;
  const heroToneColor = isProfit ? c.profit : c.loss;
  const heroToneBg = isProfit ? c.profitBg : c.lossBg;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        {/* 1. Stock Source Picker */}
        <View
          style={[
            styles.card,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionLabel, { color: c.accent }]}>
              1. CHOOSE STOCK (HOLDINGS OR WATCHLIST)
            </Text>
            {selectedTrade && (
              <Pressable
                onPress={() => applyTradeToInputs(selectedTrade)}
                hitSlop={6}>
                <Text style={[styles.resetLink, { color: c.accent }]}>Reset</Text>
              </Pressable>
            )}
          </View>

          {/* Source Filter Switcher */}
          <View style={styles.filterWrap}>
            {(
              [
                ['all', `All (${eligibleTrades.length})`],
                ['holdings', `Holdings (${openTrades.length})`],
                ['watchlist', `Watchlist (${watchingTrades.length})`],
                ['custom', 'Custom'],
              ] as [SourceFilter, string][]
            ).map(([mode, label]) => {
              const active = sourceFilter === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => {
                    if (mode === 'custom') {
                      switchToCustomMode();
                    } else {
                      setSourceFilter(mode);
                      const list =
                        mode === 'holdings'
                          ? openTrades
                          : mode === 'watchlist'
                            ? watchingTrades
                            : eligibleTrades;
                      if (
                        list.length > 0 &&
                        (!selectedTradeId || !list.some((t) => t.id === selectedTradeId))
                      ) {
                        applyTradeToInputs(list[0]);
                      }
                    }
                  }}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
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
          </View>

          {/* Selectable Stock Cards */}
          {sourceFilter !== 'custom' ? (
            pickerTrades.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.stockStrip}>
                {pickerTrades.map((t) => {
                  const active = selectedTradeId === t.id;
                  const isWatch = t.status === 'watching';
                  const q = quotes[t.symbol];
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => applyTradeToInputs(t)}
                      style={[
                        styles.stockChip,
                        {
                          backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}>
                      <View style={styles.stockChipTop}>
                        <Text
                          style={[
                            styles.stockChipSym,
                            { color: active ? c.accent : c.text },
                          ]}>
                          {t.symbol}
                        </Text>
                        <View
                          style={[
                            styles.stockBadge,
                            {
                              backgroundColor: isWatch
                                ? c.accentSoft
                                : c.surface,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.stockBadgeText,
                              { color: isWatch ? c.accent : c.textSecondary },
                            ]}>
                            {isWatch
                              ? 'WATCH'
                              : t.shares !== null
                                ? hideAmounts
                                  ? '•• sh'
                                  : `${t.shares} sh`
                                : 'OPEN'}
                          </Text>
                        </View>
                      </View>
                      <Text
                        style={[styles.stockChipSub, { color: c.textSecondary }]}>
                        {isWatch ? 'Entry ' : 'Buy '}
                        {formatCurrency(t.buyPrice)}
                        {q ? ` · Live ${formatCurrency(q.price)}` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text style={[styles.emptyHint, { color: c.textMuted }]}>
                {sourceFilter === 'watchlist'
                  ? 'No watchlist stocks yet — add one in Log Buy or switch to Custom.'
                  : 'No open holdings yet — add one in Log Buy or switch to Custom.'}
              </Text>
            )
          ) : (
            <Text style={[styles.emptyHint, { color: c.textSecondary }]}>
              Custom What-If Mode — test any buy price, share count, fees/tax, and sell price freely.
            </Text>
          )}
        </View>

        {/* 2. Hero Profit Output Card (Right above or below controls — putting controls first keeps mobile thumb flow natural, wait: putting Hero Result RIGHT AFTER Sell Price lets users watch the profit number update live as they tap chips!) */}
        <View
          style={[
            styles.card,
            cardElev,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionLabel, { color: c.accent }]}>
              2. SIMULATE SELL POINT
            </Text>
            {selectedTrade && (
              <Text style={[styles.contextTag, { color: c.textSecondary }]}>
                {selectedTrade.symbol} ·{' '}
                {selectedTrade.status === 'watching' ? 'Watchlist' : 'Holding'}
              </Text>
            )}
          </View>

          <View style={styles.twoColRow}>
            <View style={{ flex: 1.1, minWidth: 0 }}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                If I Sell At (USD)
              </Text>
              <View
                style={[
                  styles.inputWrap,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.accent,
                    borderWidth: 1.5,
                  },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.accent }]}>$</Text>
                <TextInput
                  value={sellPriceText}
                  onChangeText={(v) => {
                    setSellPriceText(v);
                    setSavedTargetFlash(null);
                  }}
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Simulated sell price in USD"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>
            </View>

            <View style={{ flex: 0.95, minWidth: 0 }}>
              <View style={styles.inlineLabelRow}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary, marginBottom: 0 }]}>
                  {selectedTrade?.status === 'watching' ? 'Entry ($)' : 'Buy Price ($)'}
                </Text>
                {selectedTrade?.status === 'watching' && selectedLiveQuote && (
                  <Pressable
                    onPress={() => setBuyPriceText(selectedLiveQuote.price.toFixed(2))}
                    hitSlop={4}>
                    <Text style={[styles.miniLink, { color: c.accent }]}>Use live</Text>
                  </Pressable>
                )}
              </View>
              <View
                style={[
                  styles.inputWrap,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    marginTop: 5,
                  },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.textMuted }]}>$</Text>
                <TextInput
                  value={buyPriceText}
                  onChangeText={setBuyPriceText}
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Buy or entry price in USD"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>
            </View>
          </View>

          {/* 1-Tap Price Jump Chips */}
          <View style={styles.jumpChipsWrap}>
            {selectedLiveQuote && (
              <Pressable
                onPress={() => {
                  setSellPriceText(selectedLiveQuote.price.toFixed(2));
                  setSavedTargetFlash(null);
                }}
                style={[
                  styles.jumpChip,
                  { backgroundColor: c.accentSoft, borderColor: c.accent },
                ]}>
                <Text style={[styles.jumpChipText, { color: c.accent }]}>
                  Live {formatCurrency(selectedLiveQuote.price)}
                </Text>
              </Pressable>
            )}

            {sim && (
              <Pressable
                onPress={() => {
                  setSellPriceText(sim.breakEvenSellPrice.toFixed(2));
                  setSavedTargetFlash(null);
                }}
                style={[
                  styles.jumpChip,
                  { backgroundColor: c.warningBg, borderColor: c.warning },
                ]}>
                <Text style={[styles.jumpChipText, { color: c.warning }]}>
                  Break-even {formatCurrency(sim.breakEvenSellPrice)}
                </Text>
              </Pressable>
            )}

            {selectedTrade?.targetSellPrice !== null &&
              selectedTrade?.targetSellPrice !== undefined && (
                <Pressable
                  onPress={() => {
                    setSellPriceText(selectedTrade.targetSellPrice!.toFixed(2));
                    setSavedTargetFlash(null);
                  }}
                  style={[
                    styles.jumpChip,
                    { backgroundColor: c.profitBg, borderColor: c.profit },
                  ]}>
                  <Text style={[styles.jumpChipText, { color: c.profit }]}>
                    Target {formatCurrency(selectedTrade.targetSellPrice)}
                  </Text>
                </Pressable>
              )}

            {Number.isFinite(parsedBuyPrice) &&
              parsedBuyPrice > 0 &&
              QUICK_PCT_JUMPS.map((pct) => {
                const p = roundPrice(parsedBuyPrice * (1 + pct / 100));
                return (
                  <Pressable
                    key={pct}
                    onPress={() => {
                      setSellPriceText(p.toFixed(2));
                      setSavedTargetFlash(null);
                    }}
                    style={[
                      styles.jumpChip,
                      { backgroundColor: c.surfaceAlt, borderColor: c.border },
                    ]}>
                    <Text
                      style={[
                        styles.jumpChipText,
                        { color: pct >= 0 ? c.text : c.loss },
                      ]}>
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </Text>
                  </Pressable>
                );
              })}
          </View>

          {/* Shares & Partial Sell Selector */}
          <View style={styles.sharesBlock}>
            <View style={styles.inlineLabelRow}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary, marginBottom: 0 }]}>
                {heldShares !== null
                  ? `Shares to Sell (holding ${hideAmounts ? '••' : heldShares} sh)`
                  : 'Shares'}
              </Text>
              {sim?.isPartialSell && (
                <Text style={[styles.partialTag, { color: c.accent }]}>
                  Partial sell ({Math.round((sim.effectiveShares / sim.totalShares) * 100)}%)
                </Text>
              )}
            </View>

            <View style={styles.sharesRow}>
              <View
                style={[
                  styles.inputWrap,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    width: 88,
                    flexShrink: 0,
                  },
                ]}>
                <TextInput
                  value={sharesText}
                  onChangeText={setSharesText}
                  placeholder="10"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Shares to simulate selling"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsRow}>
                {heldShares !== null
                  ? PARTIAL_SELL_RATIOS.map((opt) => {
                      const val =
                        opt.ratio === 1
                          ? heldShares
                          : Math.round(heldShares * opt.ratio * 1000) / 1000;
                      const active =
                        Number.isFinite(parsedShares) &&
                        Math.abs(parsedShares - val) < 1e-4;
                      return (
                        <Pressable
                          key={opt.label}
                          onPress={() => setSharesText(String(val))}
                          style={[
                            styles.smallChip,
                            {
                              backgroundColor: active ? c.accent : c.surfaceAlt,
                              borderColor: active ? c.accent : c.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.smallChipText,
                              { color: active ? c.accentText : c.textSecondary },
                            ]}>
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })
                  : QUICK_SHARE_COUNTS.map((cnt) => {
                      const active =
                        Number.isFinite(parsedShares) && parsedShares === cnt;
                      return (
                        <Pressable
                          key={cnt}
                          onPress={() => setSharesText(String(cnt))}
                          style={[
                            styles.smallChip,
                            {
                              backgroundColor: active ? c.accent : c.surfaceAlt,
                              borderColor: active ? c.accent : c.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.smallChipText,
                              { color: active ? c.accentText : c.textSecondary },
                            ]}>
                            {cnt} sh
                          </Text>
                        </Pressable>
                      );
                    })}
              </ScrollView>
            </View>
          </View>

          {/* Buy & Sell Fees / Tax Row */}
          <View style={styles.twoColRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                Buy Fees & Tax ($)
              </Text>
              <View
                style={[
                  styles.inputWrap,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.textMuted }]}>$</Text>
                <TextInput
                  value={buyFeesText}
                  onChangeText={setBuyFeesText}
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Buy fees and tax in USD"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>
            </View>

            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.inlineLabelRow}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary, marginBottom: 0 }]}>
                  Sell Fees & Tax ($)
                </Text>
                {safeBuyFees > 0 && (
                  <Pressable
                    onPress={() => setSellFeesText(safeBuyFees.toFixed(2))}
                    hitSlop={4}>
                    <Text style={[styles.miniLink, { color: c.accent }]}>= Buy</Text>
                  </Pressable>
                )}
              </View>
              <View
                style={[
                  styles.inputWrap,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    marginTop: 5,
                  },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.textMuted }]}>$</Text>
                <TextInput
                  value={sellFeesText}
                  onChangeText={setSellFeesText}
                  placeholder="0.00"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Sell fees and tax in USD"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>
            </View>
          </View>
        </View>

        {/* 3. Hero Estimated Profit Result Card */}
        {sim ? (
          <View
            style={[
              styles.card,
              cardElev,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <View
              style={[
                styles.heroResultBox,
                {
                  backgroundColor: heroToneBg,
                  borderColor: `${heroToneColor}40`,
                },
              ]}>
              <View
                style={[
                  styles.heroAccentPill,
                  { backgroundColor: heroToneColor },
                ]}
              />
              <View style={styles.heroResultTop}>
                <Text style={[styles.heroResultLabel, { color: heroToneColor }]}>
                  {sim.hasFees
                    ? `CLEAN PROFIT AT ${formatCurrency(parsedSellPrice)}`
                    : `ESTIMATED PROFIT AT ${formatCurrency(parsedSellPrice)}`}
                </Text>
                <View
                  style={[
                    styles.heroPctBadge,
                    { backgroundColor: c.surface },
                  ]}>
                  <Text style={[styles.heroPctText, { color: heroToneColor }]}>
                    {formatPercent(sim.cleanReturnPct)}
                    {sim.hasFees ? ' net' : ''}
                  </Text>
                </View>
              </View>

              <Text style={[styles.heroBigVal, { color: heroToneColor }]}>
                {hideAmounts
                  ? '••••'
                  : formatCurrency(sim.cleanProfit, true)}
              </Text>

              <Text style={[styles.heroSub, { color: heroToneColor }]}>
                {hideAmounts
                  ? sim.hasFees
                    ? 'Net after buy & sell fees/tax (Privacy Mode on)'
                    : 'Dollar amounts masked (Privacy Mode on)'
                  : sim.hasFees
                    ? `Gross profit ${formatCurrency(sim.grossProfit, true)} − ${formatCurrency(
                        sim.totalFees
                      )} fees & tax${
                        sim.isPartialSell
                          ? ` (pro-rata buy tax ${formatCurrency(sim.allocatedBuyFees)})`
                          : ''
                      }`
                    : `Across ${sim.effectiveShares} sh · No fees or tax entered`}
              </Text>
            </View>

            {/* 2x2 Breakdown Grid */}
            <View style={styles.resultGrid}>
              <View style={styles.resultCell}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  TOTAL SPEND (INCL. TAX)
                </Text>
                <Text style={[styles.metaVal, { color: c.text }]}>
                  {hideAmounts ? '••••' : formatCurrency(sim.totalSpend)}
                </Text>
                <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                  {hideAmounts
                    ? '•• sh'
                    : `${sim.effectiveShares} sh · ${formatCurrency(sim.stockCost)}${
                        sim.allocatedBuyFees > 0
                          ? ` + ${formatCurrency(sim.allocatedBuyFees)}`
                          : ''
                      }`}
                </Text>
              </View>

              <View style={styles.resultCell}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  NET TAKE-HOME
                </Text>
                <Text style={[styles.metaVal, { color: c.text }]}>
                  {hideAmounts ? '••••' : formatCurrency(sim.netProceeds)}
                </Text>
                <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                  {hideAmounts
                    ? 'After sell tax'
                    : sim.appliedSellFees > 0
                      ? `Gross ${formatCurrency(sim.grossProceeds)} − ${formatCurrency(
                          sim.appliedSellFees
                        )}`
                      : `Gross proceeds (${sim.effectiveShares} sh)`}
                </Text>
              </View>

              <View style={styles.resultCell}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  SELL ABOVE TO PROFIT
                </Text>
                <Text
                  style={[
                    styles.metaVal,
                    { color: sim.isAboveBreakEven ? c.profit : c.warning },
                  ]}>
                  {formatCurrency(sim.breakEvenSellPrice)}
                </Text>
                <Text
                  style={[
                    styles.metaSub,
                    { color: sim.isAboveBreakEven ? c.profit : c.warning },
                  ]}>
                  {sim.isAboveBreakEven
                    ? sim.cushionAboveBreakEvenPerShare > 0
                      ? `+${formatCurrency(sim.cushionAboveBreakEvenPerShare)}/sh above`
                      : 'Right at break-even'
                    : `Need +${formatCurrency(sim.gapToBreakEvenPerShare)} (+${sim.gapToBreakEvenPct.toFixed(2)}%)`}
                </Text>
              </View>

              <View style={styles.resultCell}>
                <Text style={[styles.metaLabel, { color: c.textMuted }]}>
                  NET PER SHARE
                </Text>
                <Text style={[styles.metaVal, { color: heroToneColor }]}>
                  {formatCurrency(roundPrice(sim.cleanProfit / sim.effectiveShares), true)}/sh
                </Text>
                <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                  Gross {formatCurrency(roundPrice(parsedSellPrice - parsedBuyPrice), true)}/sh
                </Text>
              </View>
            </View>

            {/* Quick actions for a saved Holding / Watchlist trade */}
            {selectedTrade && (
              <View style={styles.resultActionRow}>
                {canSaveAsTarget && (
                  <Pressable
                    onPress={() => void handleSaveAsTarget()}
                    style={[
                      styles.resultActionBtn,
                      { backgroundColor: c.accentSoft, borderColor: c.accent },
                    ]}>
                    <Ionicons name="flag-outline" size={15} color={c.accent} />
                    <Text style={[styles.resultActionText, { color: c.accent }]}>
                      Save as Target
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: '/trade/[id]',
                      params: { id: selectedTrade.id },
                    })
                  }
                  style={[
                    styles.resultActionBtn,
                    { backgroundColor: c.surfaceAlt, borderColor: c.border },
                  ]}>
                  <Ionicons name="open-outline" size={15} color={c.text} />
                  <Text style={[styles.resultActionText, { color: c.text }]}>
                    Open {selectedTrade.symbol}
                  </Text>
                </Pressable>
              </View>
            )}

            {savedTargetFlash && (
              <Text style={[styles.savedFlash, { color: c.profit }]}>
                {savedTargetFlash}
              </Text>
            )}
          </View>
        ) : (
          <View
            style={[
              styles.card,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <Text style={[styles.emptyHint, { color: c.textMuted }]}>
              Enter a valid buy price, share count, and simulated sell price above to see your clean profit.
            </Text>
          </View>
        )}

        {/* 4. Reverse Profit Goal Solver */}
        {sim && (
          <View
            style={[
              styles.card,
              cardElev,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <Text style={[styles.sectionLabel, { color: c.accent }]}>
              REVERSE GOAL: TARGET CLEAN PROFIT → SELL PRICE
            </Text>

            <View style={styles.goalRow}>
              <View
                style={[
                  styles.inputWrap,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    width: 120,
                    flexShrink: 0,
                  },
                ]}>
                <Text style={[styles.prefixDollar, { color: c.textMuted }]}>$</Text>
                <TextInput
                  value={desiredProfitText}
                  onChangeText={setDesiredProfitText}
                  placeholder="250"
                  placeholderTextColor={c.textMuted}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Desired clean profit in USD"
                  style={[styles.numInput, { color: c.text }]}
                />
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsRow}>
                {QUICK_GOAL_PROFITS.map((amt) => {
                  const active =
                    Number.isFinite(parsedDesiredProfit) &&
                    parsedDesiredProfit === amt;
                  return (
                    <Pressable
                      key={amt}
                      onPress={() => setDesiredProfitText(String(amt))}
                      style={[
                        styles.smallChip,
                        {
                          backgroundColor: active ? c.accent : c.surfaceAlt,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.smallChipText,
                          { color: active ? c.accentText : c.textSecondary },
                        ]}>
                        +${amt}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {goalSellPrice !== null && (
              <View
                style={[
                  styles.goalOutput,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.goalOutputText, { color: c.text }]}>
                    Sell at{' '}
                    <Text style={{ color: c.accent, fontWeight: '900' }}>
                      {formatCurrency(goalSellPrice)}/sh
                    </Text>
                    {goalLiftPct !== null ? ` (${formatPercent(goalLiftPct)} vs buy)` : ''}
                  </Text>
                  <Text style={[styles.metaSub, { color: c.textSecondary }]}>
                    {hideAmounts
                      ? 'Covers all fees & tax to hit your clean profit goal'
                      : `Nets at least ${formatCurrency(parsedDesiredProfit, true)} clean across ${sim.effectiveShares} sh`}
                  </Text>
                </View>

                <Pressable
                  onPress={() => {
                    setSellPriceText(goalSellPrice.toFixed(2));
                    setSavedTargetFlash(null);
                  }}
                  style={[styles.applyBtn, { backgroundColor: c.accent }]}>
                  <Text style={[styles.applyBtnText, { color: c.accentText }]}>
                    Simulate
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {/* 5. Price Scenario Ladder (Tap any row to simulate) */}
        {scenarios.length > 0 && (
          <View
            style={[
              styles.card,
              cardElev,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionLabel, { color: c.accent }]}>
                EXIT PRICE SCENARIOS
              </Text>
              <Text style={[styles.hintTiny, { color: c.textMuted }]}>
                Tap any row to test
              </Text>
            </View>

            <View style={styles.tableHeader}>
              <Text style={[styles.th, { color: c.textMuted, flex: 1.2 }]}>
                EXIT POINT
              </Text>
              <Text
                style={[
                  styles.th,
                  { color: c.textMuted, flex: 0.9, textAlign: 'right' },
                ]}>
                SELL PRICE
              </Text>
              <Text
                style={[
                  styles.th,
                  { color: c.textMuted, flex: 1.15, textAlign: 'right' },
                ]}>
                CLEAN PROFIT
              </Text>
            </View>

            {scenarios.map((row) => {
              const selected =
                Number.isFinite(parsedSellPrice) &&
                Math.abs(parsedSellPrice - row.sellPrice) < 0.01;
              const positive = row.cleanProfit >= 0;
              return (
                <Pressable
                  key={row.id}
                  onPress={() => {
                    setSellPriceText(row.sellPrice.toFixed(2));
                    setSavedTargetFlash(null);
                  }}
                  style={[
                    styles.tableRow,
                    {
                      backgroundColor: selected ? c.accentSoft : c.surfaceAlt,
                      borderColor: selected ? c.accent : 'transparent',
                    },
                  ]}>
                  <View style={{ flex: 1.2, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.rowLabel,
                        {
                          color:
                            row.badge === 'break_even'
                              ? c.warning
                              : row.badge === 'live'
                                ? c.accent
                                : row.badge === 'target'
                                  ? c.profit
                                  : c.text,
                        },
                      ]}>
                      {row.label}
                    </Text>
                    <Text style={[styles.rowSub, { color: c.textMuted }]}>
                      {formatPercent(row.changeVsBuyPct)} vs buy
                    </Text>
                  </View>

                  <Text
                    style={[
                      styles.rowPrice,
                      { color: c.text, flex: 0.9, textAlign: 'right' },
                    ]}>
                    {formatCurrency(row.sellPrice)}
                  </Text>

                  <View style={{ flex: 1.15, alignItems: 'flex-end' }}>
                    <Text
                      style={[
                        styles.rowProfit,
                        { color: positive ? c.profit : c.loss },
                      ]}>
                      {hideAmounts
                        ? formatPercent(row.cleanReturnPct)
                        : formatCurrency(row.cleanProfit, true)}
                    </Text>
                    <Text style={[styles.rowSub, { color: c.textSecondary }]}>
                      {hideAmounts
                        ? '••••'
                        : formatPercent(row.cleanReturnPct)}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 16,
    paddingBottom: 42,
    gap: 13,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 11,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  resetLink: {
    fontSize: 12,
    fontWeight: '800',
  },
  contextTag: {
    fontSize: 12,
    fontWeight: '700',
  },
  filterWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  stockStrip: {
    gap: 8,
  },
  stockChip: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    minWidth: 142,
    gap: 4,
  },
  stockChipTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stockChipSym: {
    fontSize: 15,
    fontWeight: '900',
  },
  stockBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  stockBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  stockChipSub: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  emptyHint: {
    fontSize: 13,
    lineHeight: 18,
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
  inlineLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  miniLink: {
    fontSize: 11,
    fontWeight: '800',
  },
  inputWrap: {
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
    fontVariant: ['tabular-nums'],
  },
  chipsRow: {
    gap: 6,
    alignItems: 'center',
  },
  jumpChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  jumpChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  jumpChipText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sharesBlock: {
    gap: 6,
  },
  partialTag: {
    fontSize: 11,
    fontWeight: '800',
  },
  sharesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  smallChip: {
    paddingHorizontal: 9,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
  },
  smallChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  heroResultBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  heroAccentPill: {
    width: 34,
    height: 3.5,
    borderRadius: 999,
    marginBottom: 2,
  },
  heroResultTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  heroResultLabel: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  heroPctBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  heroPctText: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  heroBigVal: {
    fontSize: 30,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  heroSub: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },
  resultGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingTop: 2,
  },
  resultCell: {
    width: '47%',
    gap: 2,
  },
  metaLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  metaVal: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  metaSub: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  resultActionRow: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 4,
  },
  resultActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  resultActionText: {
    fontSize: 13,
    fontWeight: '800',
  },
  savedFlash: {
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
  },
  goalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  goalOutput: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
  },
  goalOutputText: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  applyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
  },
  applyBtnText: {
    fontSize: 12,
    fontWeight: '800',
  },
  hintTiny: {
    fontSize: 11,
    fontWeight: '600',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  th: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  rowLabel: {
    fontSize: 13,
    fontWeight: '800',
  },
  rowPrice: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  rowProfit: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  rowSub: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
