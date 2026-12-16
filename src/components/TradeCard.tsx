import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import type { QuoteSnapshot, Trade } from '@/types/trade';
import { getExitAdherence } from '@/utils/analytics';
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatPercent,
} from '@/utils/format';
import { isMoomooPlaceholderReason } from '@/utils/moomoo';
import {
  describePriceAlertCondition,
  inferWatchlistAlertDirection,
  isPriceAlertHit,
  type WatchlistAlertState,
} from '@/utils/priceAlerts';
import {
  calculateBreakEvenPrice,
  calculatePnl,
  getDaysHeld,
  getSellCountdown,
  roundPrice,
} from '@/utils/pricing';

interface TradeCardProps {
  trade: Trade;
  quote?: QuoteSnapshot;
  alertState?: WatchlistAlertState;
  onPress: () => void;
}

export function TradeCard({ trade, quote, alertState, onPress }: TradeCardProps) {
  const c = usePalette();
  const { settings, fontScale, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const hideAmounts = settings.hideAmounts;
  const isClosed = trade.status === 'closed';
  const isWatching = trade.status === 'watching';
  const comparePrice = isClosed ? trade.sellPrice : quote?.price;
  const pnl =
    !isWatching && comparePrice !== null && comparePrice !== undefined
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
  const hasRecordedFees = buyFeesVal > 0 || sellFeesVal > 0;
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
    isWatching && comparePrice !== null && comparePrice !== undefined && trade.buyPrice > 0
      ? ((comparePrice - trade.buyPrice) / trade.buyPrice) * 100
      : null;
  const watchDirection = isWatching
    ? alertState?.direction ??
      inferWatchlistAlertDirection(trade.buyPrice, trade.marketPriceAtBuy)
    : 'at_or_below';
  const inBuyZone =
    isWatching &&
    comparePrice !== null &&
    comparePrice !== undefined &&
    isPriceAlertHit(comparePrice, trade.buyPrice, watchDirection);

  const isUp = pnl !== null ? pnl.changePercent >= 0 : true;
  const pnlColor = isUp ? c.profit : c.loss;
  const pnlBg = isUp ? c.profitBg : c.lossBg;
  const railColor = isWatching
    ? inBuyZone
      ? c.profit
      : c.accent
    : pnl !== null
      ? pnlColor
      : c.border;
  const badgeBg = isWatching
    ? inBuyZone
      ? c.profitBg
      : c.accentSoft
    : pnl !== null
      ? pnlBg
      : c.surfaceAlt;
  const badgeFg = isWatching
    ? inBuyZone
      ? c.profit
      : c.accent
    : pnl !== null
      ? pnlColor
      : c.textSecondary;

  const countdown =
    !isClosed && !isWatching
      ? getSellCountdown(trade.estimatedSellAt, Date.now(), settings.dueSoonWindowDays)
      : null;
  const exitAdherence = isClosed ? getExitAdherence(trade) : null;
  const daysHeld = getDaysHeld(trade.buyAt, isClosed ? trade.sellAt ?? Date.now() : Date.now());

  const targetProgress =
    !isClosed &&
    !isWatching &&
    trade.targetSellPrice !== null &&
    trade.targetSellPrice > trade.buyPrice &&
    comparePrice !== null &&
    comparePrice !== undefined
      ? Math.max(
          0,
          Math.min(
            1,
            (comparePrice - trade.buyPrice) /
              (trade.targetSellPrice - trade.buyPrice)
          )
        )
      : null;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        cardElev,
        {
          backgroundColor: c.surface,
          borderColor: c.border,
          opacity: pressed ? 0.9 : 1,
          transform: pressed ? [{ scale: 0.992 }] : undefined,
        },
      ]}>
      {/* Left semantic status rail */}
      <View style={[styles.statusRail, { backgroundColor: railColor }]} />

      <View style={styles.cardBody}>
      {/* Top Row: Ticker + Live/Exit Price & P/L */}
      <View style={styles.topRow}>
        <View style={[styles.tickerAvatar, { backgroundColor: badgeBg }]}>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.tickerAvatarText, { color: badgeFg }]}>
            {trade.symbol.slice(0, 4)}
          </Text>
        </View>
        <View style={styles.tickerWrap}>
          <View style={styles.tickerLine}>
            <Text style={[styles.symbol, { color: c.text }]}>{trade.symbol}</Text>
            {isWatching ? (
              <View style={[styles.shareChip, { backgroundColor: c.accentSoft }]}>
                <Text style={[styles.shareChipText, { color: c.accent }]}>
                  WATCHING
                </Text>
              </View>
            ) : trade.shares !== null ? (
              <View style={[styles.shareChip, { backgroundColor: c.surfaceAlt }]}>
                <Text style={[styles.shareChipText, { color: c.textSecondary }]}>
                  {hideAmounts ? '•• sh' : `${trade.shares} sh`}
                </Text>
              </View>
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.company, { color: c.textSecondary }]}>
            {trade.companyName}
          </Text>
        </View>

        <View style={styles.priceWrap}>
          {comparePrice !== null && comparePrice !== undefined ? (
            <>
              <Text style={[styles.currentPrice, { color: c.text }]}>
                {formatCurrency(comparePrice)}
              </Text>
              {isWatching && entryGapPct !== null ? (
                <View
                  style={[
                    styles.pnlBadge,
                    { backgroundColor: inBuyZone ? c.profitBg : c.surfaceAlt },
                  ]}>
                  <Text
                    style={[
                      styles.pnlText,
                      { color: inBuyZone ? c.profit : c.textSecondary },
                    ]}>
                    {inBuyZone
                      ? `Target hit (${formatPercent(entryGapPct)})`
                      : `${formatPercent(entryGapPct)} vs entry`}
                  </Text>
                </View>
              ) : pnl ? (
                <View style={[styles.pnlBadge, { backgroundColor: pnlBg }]}>
                  <Text style={[styles.pnlText, { color: pnlColor }]}>
                    {formatPercent(pnl.changePercent)}
                    {pnl.dollarPnl !== null
                      ? hideAmounts
                        ? pnl.hasFees
                          ? ' net (••••)'
                          : ' (••••)'
                        : ` (${formatCurrency(pnl.dollarPnl, true)}${
                            pnl.hasFees ? ' net' : ''
                          })`
                      : ''}
                  </Text>
                </View>
              ) : null}
            </>
          ) : (
            <Text style={[styles.mutedPrice, { color: c.textMuted }]}>
              Fetching...
            </Text>
          )}
        </View>
      </View>

      {/* Buy Receipt Strip */}
      <View style={[styles.receiptRow, { borderColor: c.border }]}>
        <Ionicons
          name={isWatching ? 'bookmark-outline' : 'pricetag-outline'}
          size={13}
          color={c.textSecondary}
        />
        <Text style={[styles.receiptText, { color: c.textSecondary }]}>
          {isWatching ? 'Target entry ' : 'Bought '}
          <Text style={{ color: c.text, fontWeight: '700' }}>
            {formatCurrency(trade.buyPrice)}
          </Text>{' '}
          · {isWatching ? `Added ${formatDateShort(trade.createdAt)}` : formatDateTime(trade.buyAt)}
        </Text>
      </View>

      {/* Total Spend & Break-Even Column Strip (when fees & tax are recorded) */}
      {!isWatching &&
        hasRecordedFees &&
        totalSpendVal !== null &&
        (!isClosed && breakEvenPrice !== null ? (
          <View
            style={[
              styles.taxStrip,
              {
                backgroundColor:
                  pnl && !pnl.isAboveBreakEven ? c.warningBg : c.surfaceAlt,
                borderColor:
                  pnl && !pnl.isAboveBreakEven ? c.warning : c.border,
              },
            ]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.taxColLabel, { color: c.textMuted }]}>
                TOTAL SPEND (INCL. TAX)
              </Text>
              <Text style={[styles.taxColVal, { color: c.text }]}>
                {hideAmounts ? '••••' : formatCurrency(totalSpendVal)}
              </Text>
            </View>
            <View style={{ flex: 1.15, minWidth: 0, alignItems: 'flex-end' }}>
              <Text style={[styles.taxColLabel, { color: c.textMuted }]}>
                SELL ABOVE TO PROFIT
              </Text>
              <Text
                style={[
                  styles.taxColVal,
                  {
                    color:
                      pnl && pnl.isAboveBreakEven
                        ? c.profit
                        : pnl && !pnl.isAboveBreakEven
                          ? c.warning
                          : c.text,
                  },
                ]}>
                {formatCurrency(breakEvenPrice)}
                {pnl &&
                !pnl.isAboveBreakEven &&
                pnl.neededToBreakEvenPerShare !== null &&
                pnl.neededToBreakEvenPerShare > 0
                  ? ` (+${formatCurrency(pnl.neededToBreakEvenPerShare)})`
                  : pnl && pnl.isAboveBreakEven
                    ? ' ✓'
                    : ''}
              </Text>
            </View>
          </View>
        ) : isClosed ? (
          <View
            style={[
              styles.taxStrip,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.taxColLabel, { color: c.textMuted }]}>
                TOTAL SPEND
              </Text>
              <Text style={[styles.taxColVal, { color: c.text }]}>
                {hideAmounts ? '••••' : formatCurrency(totalSpendVal)}
              </Text>
            </View>
            <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
              <Text style={[styles.taxColLabel, { color: c.textMuted }]}>
                FEES & TAX PAID
              </Text>
              <Text style={[styles.taxColVal, { color: c.textSecondary }]}>
                {hideAmounts
                  ? '••••'
                  : formatCurrency(roundPrice(buyFeesVal + sellFeesVal))}
              </Text>
            </View>
          </View>
        ) : null)}

      {/* Why I Bought Box */}
      <View
        style={[
          styles.reasonBox,
          { backgroundColor: c.surfaceAlt, borderColor: c.border },
        ]}>
        <Text
          style={[
            styles.reasonLabel,
            {
              color: isWatching
                ? c.accent
                : isMoomooPlaceholderReason(trade.buyReason)
                  ? c.warning
                  : c.textMuted,
            },
          ]}>
          {isWatching
            ? "WHY I'M WATCHING"
            : isMoomooPlaceholderReason(trade.buyReason)
              ? 'MOOMOO SYNC · TAP TO ADD BUY REASON'
              : 'WHY I BOUGHT'}
        </Text>
        <Text
          numberOfLines={2}
          style={[
            styles.reasonText,
            {
              color: c.text,
              fontSize: Math.round(14 * fontScale),
              lineHeight: Math.round(19 * fontScale),
            },
          ]}>
          {trade.buyReason}
        </Text>
        {trade.thesisTags.length > 0 && (
          <View style={styles.tagsRow}>
            {trade.thesisTags.slice(0, 3).map((tag) => (
              <View
                key={tag}
                style={[styles.tagChip, { backgroundColor: c.surface, borderColor: c.border }]}>
                <Text style={[styles.tagText, { color: c.textSecondary }]}>{tag}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Target Price Progress Bar */}
      {targetProgress !== null && trade.targetSellPrice !== null && (
        <View style={styles.targetWrap}>
          <View style={styles.targetRow}>
            <Text style={[styles.targetLabel, { color: c.textSecondary }]}>
              Target {formatCurrency(trade.targetSellPrice)}
            </Text>
            <Text
              style={[
                styles.targetPct,
                { color: targetProgress >= 1 ? c.profit : c.accent },
              ]}>
              {targetProgress >= 1
                ? 'Target reached!'
                : `${Math.round(targetProgress * 100)}% to target`}
            </Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: c.surfaceAlt }]}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.max(4, Math.round(targetProgress * 100))}%`,
                  backgroundColor: targetProgress >= 1 ? c.profit : c.accent,
                },
              ]}
            />
          </View>
        </View>
      )}

      {/* Footer: Countdown / Watchlist / Closed Outcome */}
      <View style={styles.footerRow}>
        {isWatching ? (
          <>
            <View
              style={[
                styles.countdownPill,
                {
                  backgroundColor:
                    inBuyZone || alertState?.lastTriggeredAt
                      ? c.profitBg
                      : trade.reminderEnabled
                        ? c.accentSoft
                        : c.surfaceAlt,
                },
              ]}>
              <Ionicons
                name={
                  inBuyZone || alertState?.lastTriggeredAt
                    ? 'notifications'
                    : trade.reminderEnabled
                      ? 'notifications-outline'
                      : 'radio-outline'
                }
                size={13}
                color={
                  inBuyZone || alertState?.lastTriggeredAt
                    ? c.profit
                    : trade.reminderEnabled
                      ? c.accent
                      : c.textSecondary
                }
              />
              <Text
                style={[
                  styles.countdownText,
                  {
                    color:
                      inBuyZone || alertState?.lastTriggeredAt
                        ? c.profit
                        : trade.reminderEnabled
                          ? c.accent
                          : c.textSecondary,
                  },
                ]}>
                {inBuyZone || alertState?.lastTriggeredAt
                  ? `Target hit! (${describePriceAlertCondition(
                      trade.buyPrice,
                      watchDirection
                    )})`
                  : trade.reminderEnabled
                    ? `Alert ${describePriceAlertCondition(
                        trade.buyPrice,
                        watchDirection
                      )}`
                    : 'Price alert off'}
              </Text>
            </View>
            <Text style={[styles.daysHeld, { color: c.accent }]}>
              Tap to buy →
            </Text>
          </>
        ) : !isClosed && countdown ? (
          <>
            <View
              style={[
                styles.countdownPill,
                {
                  backgroundColor: countdown.isOverdue
                    ? c.lossBg
                    : countdown.isSoon
                      ? c.warningBg
                      : c.accentSoft,
                },
              ]}>
              <Ionicons
                name="hourglass-outline"
                size={13}
                color={
                  countdown.isOverdue
                    ? c.loss
                    : countdown.isSoon
                      ? c.warning
                      : c.accent
                }
              />
              <Text
                style={[
                  styles.countdownText,
                  {
                    color: countdown.isOverdue
                      ? c.loss
                      : countdown.isSoon
                        ? c.warning
                        : c.accent,
                  },
                ]}>
                {countdown.label} · {formatDateShort(trade.estimatedSellAt)}
              </Text>
            </View>

            <View style={styles.footerRight}>
              {trade.reminderEnabled && (
                <Ionicons
                  name="notifications"
                  size={15}
                  color={c.accent}
                  style={{ marginRight: 4 }}
                />
              )}
              <Text style={[styles.daysHeld, { color: c.textMuted }]}>
                Held {daysHeld}d
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.closedFooter}>
            <View style={styles.closedTopRow}>
              <Text style={[styles.closedMeta, { color: c.textSecondary }]}>
                Sold {trade.sellAt ? formatDateShort(trade.sellAt) : ''}
              </Text>
              <View style={styles.footerRight}>
                {exitAdherence && (
                  <View
                    style={[
                      styles.adherencePill,
                      {
                        backgroundColor:
                          exitAdherence.bucket === 'on_plan'
                            ? c.profitBg
                            : exitAdherence.bucket === 'early'
                              ? c.accentSoft
                              : c.warningBg,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.adherenceText,
                        {
                          color:
                            exitAdherence.bucket === 'on_plan'
                              ? c.profit
                              : exitAdherence.bucket === 'early'
                                ? c.accent
                                : c.warning,
                        },
                      ]}>
                      {exitAdherence.label}
                    </Text>
                  </View>
                )}
                <Text style={[styles.daysHeld, { color: c.textMuted }]}>
                  Held {daysHeld}d
                </Text>
              </View>
            </View>
            {trade.sellReflection ? (
              <Text
                numberOfLines={1}
                style={[styles.reflectionLine, { color: c.textSecondary }]}>
                “{trade.sellReflection}”
              </Text>
            ) : null}
          </View>
        )}
      </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 13,
  },
  statusRail: {
    width: 3.5,
    borderRadius: 999,
    marginVertical: 14,
    marginLeft: 10,
  },
  cardBody: {
    flex: 1,
    padding: 15,
    paddingLeft: 10,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  tickerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    marginTop: 1,
  },
  tickerAvatarText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.2,
  },
  tickerWrap: {
    flex: 1,
  },
  tickerLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  symbol: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  shareChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  shareChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  company: {
    fontSize: 13,
    marginTop: 2,
  },
  priceWrap: {
    alignItems: 'flex-end',
  },
  currentPrice: {
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  mutedPrice: {
    fontSize: 13,
  },
  pnlBadge: {
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  pnlText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  receiptText: {
    fontSize: 12,
    flexShrink: 1,
  },
  taxStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  taxColLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  taxColVal: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  reasonBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    gap: 4,
  },
  reasonLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  reasonText: {
    fontSize: 14,
    lineHeight: 19,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  tagChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  countdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  countdownText: {
    fontSize: 12,
    fontWeight: '700',
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  daysHeld: {
    fontSize: 12,
    fontWeight: '600',
  },
  closedMeta: {
    fontSize: 12,
  },
  closedFooter: {
    flex: 1,
    gap: 5,
  },
  closedTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  adherencePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginRight: 6,
  },
  adherenceText: {
    fontSize: 11,
    fontWeight: '700',
  },
  reflectionLine: {
    fontSize: 12,
    fontStyle: 'italic',
  },
  targetWrap: {
    gap: 5,
  },
  targetRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  targetLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  targetPct: {
    fontSize: 11,
    fontWeight: '700',
  },
  progressTrack: {
    height: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
});
