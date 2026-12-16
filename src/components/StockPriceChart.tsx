import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';

import { getCardElevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { fetchPriceHistory } from '@/services/marketData';
import type { Trade } from '@/types/trade';
import {
  CHART_RANGES,
  type ChartRange,
  computeChartGeometry,
  findNearestPlottedPoint,
  type PlottedPoint,
  type PricePoint,
  resolveInitialChartRange,
} from '@/utils/chartSeries';
import { formatCurrency, formatDateShort, formatPercent } from '@/utils/format';
import { calculateBreakEvenPrice } from '@/utils/pricing';

interface StockPriceChartProps {
  trade: Trade;
  refreshNonce?: number;
}

const CHART_HEIGHT = 172;

export function StockPriceChart({ trade, refreshNonce = 0 }: StockPriceChartProps) {
  const c = usePalette();
  const { settings, resolvedScheme } = useSettings();
  const cardElev = getCardElevation(resolvedScheme);
  const [range, setRange] = useState<ChartRange>(() =>
    resolveInitialChartRange(settings.defaultChartRange, trade.buyAt)
  );
  const [points, setPoints] = useState<PricePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState(320);
  const [inspectedPoint, setInspectedPoint] = useState<PlottedPoint | null>(null);

  const isWatching = trade.status === 'watching';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setInspectedPoint(null);

    void fetchPriceHistory(trade.symbol, range, refreshNonce > 0)
      .then((pts) => {
        if (active) setPoints(pts);
      })
      .catch(() => {
        if (active) setError('Price chart temporarily unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [trade.symbol, range, refreshNonce]);

  const breakEvenPrice = useMemo(
    () =>
      !isWatching
        ? calculateBreakEvenPrice(
            trade.buyPrice,
            trade.shares,
            trade.buyFees ?? null,
            trade.sellFees ?? null
          )
        : null,
    [isWatching, trade.buyPrice, trade.shares, trade.buyFees, trade.sellFees]
  );

  const geom = useMemo(
    () =>
      computeChartGeometry({
        points,
        width: chartWidth,
        height: CHART_HEIGHT,
        buyAt: trade.buyAt,
        buyPrice: trade.buyPrice,
        breakEvenPrice,
        targetSellPrice: trade.targetSellPrice,
        sellAt: trade.sellAt,
        sellPrice: trade.sellPrice,
      }),
    [
      points,
      chartWidth,
      trade.buyAt,
      trade.buyPrice,
      breakEvenPrice,
      trade.targetSellPrice,
      trade.sellAt,
      trade.sellPrice,
    ]
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 40 && Math.abs(w - chartWidth) > 2) {
      setChartWidth(w);
    }
  };

  const handleInspectEvent = (e: GestureResponderEvent) => {
    if (!geom) return;
    const nativeEv = e.nativeEvent as unknown as {
      locationX?: number;
      offsetX?: number;
    };
    const x =
      typeof nativeEv.locationX === 'number' && Number.isFinite(nativeEv.locationX)
        ? nativeEv.locationX
        : typeof nativeEv.offsetX === 'number' && Number.isFinite(nativeEv.offsetX)
          ? nativeEv.offsetX
          : null;
    if (x === null) return;
    const nearest = findNearestPlottedPoint(geom.plottedPoints, x);
    if (nearest) setInspectedPoint(nearest);
  };

  const inspectedDeltaPct =
    inspectedPoint && trade.buyPrice > 0
      ? ((inspectedPoint.price - trade.buyPrice) / trade.buyPrice) * 100
      : null;

  const lineColor =
    geom && geom.lastPrice >= trade.buyPrice ? c.profit : c.loss;

  const activeRangeLabel =
    CHART_RANGES.find((r) => r.id === range)?.label ?? range.toUpperCase();

  return (
    <View
      style={[
        styles.card,
        cardElev,
        { backgroundColor: c.surface, borderColor: c.border },
      ]}>
      {/* Header + Range Selector */}
      <View style={styles.headerRow}>
        <View style={{ flexShrink: 1 }}>
          <Text style={[styles.sectionLabel, { color: c.accent }]}>
            {isWatching ? 'PRICE CHART & TARGET ENTRY' : 'PRICE CHART & BUY POINT'}
          </Text>
          {inspectedPoint ? (
            <View style={styles.inspectRow}>
              <Text style={[styles.subText, { color: c.text, fontWeight: '700' }]}>
                {formatDateShort(inspectedPoint.tsMs)} ·{' '}
                {formatCurrency(inspectedPoint.price)}
                {inspectedDeltaPct !== null ? (
                  <Text
                    style={{
                      color: inspectedDeltaPct >= 0 ? c.profit : c.loss,
                      fontWeight: '700',
                      fontVariant: ['tabular-nums'],
                    }}>
                    {' '}
                    ({formatPercent(inspectedDeltaPct)} vs{' '}
                    {isWatching ? 'entry' : 'buy'})
                  </Text>
                ) : null}
              </Text>
              <Pressable
                onPress={() => setInspectedPoint(null)}
                hitSlop={6}
                accessibilityLabel="Clear chart selection">
                <Text style={[styles.clearInspect, { color: c.accent }]}>
                  Reset
                </Text>
              </Pressable>
            </View>
          ) : geom ? (
            <Text style={[styles.subText, { color: c.textSecondary }]}>
              {activeRangeLabel} change:{' '}
              <Text
                style={{
                  color: geom.periodChangePct >= 0 ? c.profit : c.loss,
                  fontWeight: '700',
                  fontVariant: ['tabular-nums'],
                }}>
                {formatPercent(geom.periodChangePct)}
              </Text>
              {' · Tap chart to inspect'}
            </Text>
          ) : null}
        </View>

        <View
          style={[
            styles.rangeRow,
            { backgroundColor: c.surfaceAlt, borderColor: c.border },
          ]}>
          {CHART_RANGES.map((r) => {
            const active = range === r.id;
            return (
              <Pressable
                key={r.id}
                onPress={() => setRange(r.id)}
                style={[
                  styles.rangeBtn,
                  {
                    backgroundColor: active ? c.accent : 'transparent',
                  },
                ]}>
                <Text
                  style={[
                    styles.rangeText,
                    { color: active ? c.accentText : c.textSecondary },
                  ]}>
                  {r.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Chart Canvas */}
      <View
        onLayout={handleLayout}
        style={[
          styles.canvasWrap,
          { backgroundColor: c.surfaceAlt, borderColor: c.border },
        ]}>
        {loading && !geom ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={c.accent} />
            <Text style={[styles.hintText, { color: c.textMuted }]}>
              Loading {trade.symbol} history...
            </Text>
          </View>
        ) : error && !geom ? (
          <View style={styles.centerBox}>
            <Text style={[styles.hintText, { color: c.textMuted }]}>{error}</Text>
          </View>
        ) : geom ? (
          <View>
            {/* High / Low price rails */}
            <View style={styles.axisTop}>
              <Text style={[styles.axisText, { color: c.textMuted }]}>
                High {formatCurrency(geom.maxPrice)}
              </Text>
              {loading && <ActivityIndicator size="small" color={c.accent} />}
            </View>

            <View
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={handleInspectEvent}
              onResponderMove={handleInspectEvent}
              accessible
              accessibilityLabel={`${trade.symbol} interactive price chart`}>
              <Svg width={chartWidth} height={CHART_HEIGHT}>
                <Defs>
                  <LinearGradient id="priceAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={lineColor} stopOpacity="0.24" />
                    <Stop offset="0.85" stopColor={lineColor} stopOpacity="0.03" />
                    <Stop offset="1" stopColor={lineColor} stopOpacity="0" />
                  </LinearGradient>
                </Defs>

                {/* Target sell price guide line */}
                {geom.targetLineY !== null && (
                  <Line
                    x1={6}
                    y1={geom.targetLineY}
                    x2={chartWidth - 6}
                    y2={geom.targetLineY}
                    stroke={c.profit}
                    strokeWidth={1.2}
                    strokeDasharray="4,4"
                    opacity={0.85}
                  />
                )}

                {/* Buy / Target Entry price horizontal guide line */}
                <Line
                  x1={6}
                  y1={geom.buyLineY}
                  x2={chartWidth - 6}
                  y2={geom.buyLineY}
                  stroke={c.accent}
                  strokeWidth={1.3}
                  strokeDasharray="5,4"
                  opacity={0.9}
                />

                {/* Break-even sell price (after fees & tax) horizontal guide line */}
                {geom.breakEvenLineY !== null && (
                  <Line
                    x1={6}
                    y1={geom.breakEvenLineY}
                    x2={chartWidth - 6}
                    y2={geom.breakEvenLineY}
                    stroke={c.warning}
                    strokeWidth={1.3}
                    strokeDasharray="3,3"
                    opacity={0.92}
                  />
                )}

                {/* Area fill + Price Curve */}
                <Path d={geom.areaPath} fill="url(#priceAreaGrad)" />
                <Path
                  d={geom.linePath}
                  fill="none"
                  stroke={lineColor}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Buy Point Pin (hidden for Watchlist items since not bought yet) */}
                {!isWatching && geom.buyPin.inRange && (
                  <>
                    <Circle
                      cx={geom.buyPin.x}
                      cy={geom.buyPin.y}
                      r={8}
                      fill={c.accent}
                      opacity={0.22}
                    />
                    <Circle
                      cx={geom.buyPin.x}
                      cy={geom.buyPin.y}
                      r={4.5}
                      fill={c.accent}
                      stroke={c.surface}
                      strokeWidth={1.8}
                    />
                  </>
                )}

                {/* Closed Sell Point Pin */}
                {geom.sellPin && geom.sellPin.inRange && (
                  <Circle
                    cx={geom.sellPin.x}
                    cy={geom.sellPin.y}
                    r={4.5}
                    fill={c.warning}
                    stroke={c.surface}
                    strokeWidth={1.8}
                  />
                )}

                {/* Interactive Crosshair Scrub Indicator */}
                {inspectedPoint && (
                  <>
                    <Line
                      x1={inspectedPoint.x}
                      y1={10}
                      x2={inspectedPoint.x}
                      y2={CHART_HEIGHT - 10}
                      stroke={c.textSecondary}
                      strokeWidth={1}
                      strokeDasharray="3,3"
                      opacity={0.85}
                    />
                    <Circle
                      cx={inspectedPoint.x}
                      cy={inspectedPoint.y}
                      r={8}
                      fill={c.text}
                      opacity={0.18}
                    />
                    <Circle
                      cx={inspectedPoint.x}
                      cy={inspectedPoint.y}
                      r={4.5}
                      fill={lineColor}
                      stroke={c.text}
                      strokeWidth={2}
                    />
                  </>
                )}

                {/* Latest market price glowing dot */}
                <Circle
                  cx={geom.lastPoint.x}
                  cy={geom.lastPoint.y}
                  r={7.5}
                  fill={lineColor}
                  opacity={0.22}
                />
                <Circle
                  cx={geom.lastPoint.x}
                  cy={geom.lastPoint.y}
                  r={3.8}
                  fill={lineColor}
                  stroke={c.surface}
                  strokeWidth={1.5}
                />
              </Svg>
            </View>

            <View style={styles.axisBottom}>
              <Text style={[styles.axisText, { color: c.textMuted }]}>
                Low {formatCurrency(geom.minPrice)}
              </Text>
              {!isWatching && !geom.buyPin.inRange && (
                <Text style={[styles.axisText, { color: c.accent }]}>
                  ← Bought before {activeRangeLabel} window
                </Text>
              )}
            </View>
          </View>
        ) : null}
      </View>

      {/* Legend Strip */}
      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.dot, { backgroundColor: c.accent }]} />
          <Text style={[styles.legendText, { color: c.textSecondary }]}>
            {isWatching ? 'Entry ' : 'Buy '}
            {formatCurrency(trade.buyPrice)}
          </Text>
        </View>

        {geom && geom.breakEvenLineY !== null && breakEvenPrice !== null && (
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: c.warning }]} />
            <Text style={[styles.legendText, { color: c.textSecondary }]}>
              Break-even {formatCurrency(breakEvenPrice)}
            </Text>
          </View>
        )}

        {trade.targetSellPrice !== null && (
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: c.profit }]} />
            <Text style={[styles.legendText, { color: c.textSecondary }]}>
              Target {formatCurrency(trade.targetSellPrice)}
            </Text>
          </View>
        )}

        {trade.sellPrice !== null && (
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: c.warning }]} />
            <Text style={[styles.legendText, { color: c.textSecondary }]}>
              Sold {formatCurrency(trade.sellPrice)}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 11,
  },
  headerRow: {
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
  subText: {
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  inspectRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  clearInspect: {
    fontSize: 11,
    fontWeight: '800',
    marginTop: 2,
  },
  rangeRow: {
    flexDirection: 'row',
    gap: 2,
    padding: 3,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rangeBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  rangeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  canvasWrap: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingVertical: 6,
  },
  centerBox: {
    height: CHART_HEIGHT + 28,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  hintText: {
    fontSize: 12,
  },
  axisTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  axisBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  axisText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
