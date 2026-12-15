import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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

import { usePalette } from '@/hooks/use-palette';
import { fetchPriceHistory } from '@/services/marketData';
import type { Trade } from '@/types/trade';
import {
  CHART_RANGES,
  type ChartRange,
  chooseDefaultChartRange,
  computeChartGeometry,
  type PricePoint,
} from '@/utils/chartSeries';
import { formatCurrency, formatPercent } from '@/utils/format';

interface StockPriceChartProps {
  trade: Trade;
  refreshNonce?: number;
}

const CHART_HEIGHT = 172;

export function StockPriceChart({ trade, refreshNonce = 0 }: StockPriceChartProps) {
  const c = usePalette();
  const [range, setRange] = useState<ChartRange>(() =>
    chooseDefaultChartRange(trade.buyAt)
  );
  const [points, setPoints] = useState<PricePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState(320);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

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

  const geom = useMemo(
    () =>
      computeChartGeometry({
        points,
        width: chartWidth,
        height: CHART_HEIGHT,
        buyAt: trade.buyAt,
        buyPrice: trade.buyPrice,
        targetSellPrice: trade.targetSellPrice,
        sellAt: trade.sellAt,
        sellPrice: trade.sellPrice,
      }),
    [
      points,
      chartWidth,
      trade.buyAt,
      trade.buyPrice,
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

  const lineColor =
    geom && geom.lastPrice >= trade.buyPrice ? c.profit : c.loss;

  const activeRangeLabel =
    CHART_RANGES.find((r) => r.id === range)?.label ?? range.toUpperCase();

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: c.surface, borderColor: c.border },
      ]}>
      {/* Header + Range Selector */}
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.sectionLabel, { color: c.accent }]}>
            PRICE CHART & BUY POINT
          </Text>
          {geom && (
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
            </Text>
          )}
        </View>

        <View style={styles.rangeRow}>
          {CHART_RANGES.map((r) => {
            const active = range === r.id;
            return (
              <Pressable
                key={r.id}
                onPress={() => setRange(r.id)}
                style={[
                  styles.rangeBtn,
                  {
                    backgroundColor: active ? c.accent : c.surfaceAlt,
                    borderColor: active ? c.accent : c.border,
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

            <Svg width={chartWidth} height={CHART_HEIGHT}>
              <Defs>
                <LinearGradient id="priceAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={lineColor} stopOpacity="0.28" />
                  <Stop offset="1" stopColor={lineColor} stopOpacity="0.02" />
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

              {/* Buy price horizontal guide line */}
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

              {/* Area fill + Price Curve */}
              <Path d={geom.areaPath} fill="url(#priceAreaGrad)" />
              <Path
                d={geom.linePath}
                fill="none"
                stroke={lineColor}
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Buy Point Pin */}
              {geom.buyPin.inRange && (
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

              {/* Latest market price dot */}
              <Circle
                cx={geom.lastPoint.x}
                cy={geom.lastPoint.y}
                r={3.5}
                fill={lineColor}
              />
            </Svg>

            <View style={styles.axisBottom}>
              <Text style={[styles.axisText, { color: c.textMuted }]}>
                Low {formatCurrency(geom.minPrice)}
              </Text>
              {!geom.buyPin.inRange && (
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
            Buy {formatCurrency(trade.buyPrice)}
          </Text>
        </View>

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
    borderRadius: 16,
    borderWidth: 1,
    padding: 15,
    gap: 10,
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
  },
  rangeRow: {
    flexDirection: 'row',
    gap: 5,
  },
  rangeBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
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
