import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ACCENT_SWATCHES,
  buildPalette,
} from '../src/constants/theme.ts';
import {
  buildUnifiedEventsForTrades,
  parseNasdaqDividends,
  parseNasdaqEarnings,
  parseUsCalendarDate,
} from '../src/services/newsAndEvents.ts';
import {
  DEFAULT_USER_SETTINGS,
  normalizeUserSettings,
} from '../src/types/settings.ts';
import type { StockEvent, Trade, TradeNote } from '../src/types/trade.ts';
import {
  mergeBackups,
  parseBackupPayload,
  serializeBackup,
  tradesToCsv,
} from '../src/utils/backup.ts';
import {
  computeHistoryAnalytics,
  computePortfolioAllocation,
  getExitAdherence,
  pickNextCatalyst,
} from '../src/utils/analytics.ts';
import {
  buildSellPriceScenarios,
  calculateRequiredSellPriceForProfit,
  simulateSellProfit,
} from '../src/utils/calculator.ts';
import {
  chooseDefaultChartRange,
  computeChartGeometry,
  computeHoldProgress,
  findNearestPlottedPoint,
  resolveInitialChartRange,
} from '../src/utils/chartSeries.ts';
import { formatTradeReceipt } from '../src/utils/format.ts';
import {
  buildCachedRadarSnapshot,
  emptyMarketIntelCache,
  emptyQuotesBundle,
  formatFreshnessBadge,
  mergeIntelCache,
  mergeQuotesCache,
  normalizeQuotesCache,
} from '../src/utils/marketCache.ts';
import {
  buildMoomooSyncPlan,
  formatMoomooAccountLabel,
  groupMoomooFillsByOrder,
  isMoomooPlaceholderReason,
  parseMoomooTimestampMs,
  parseMoomooUsSymbol,
  parseOAuthCallbackInput,
} from '../src/utils/moomoo.ts';
import {
  describePriceAlertCondition,
  evaluateWatchlistPriceAlerts,
  formatPriceAlertNotification,
  inferWatchlistAlertDirection,
  isPriceAlertHit,
} from '../src/utils/priceAlerts.ts';
import {
  addMonths,
  calculateAveragedPosition,
  calculateBreakEvenPrice,
  calculatePnl,
  computeReminderFireDate,
  deriveFeesFromTotalSpend,
  findNearestCandle,
  getSellCountdown,
  normalizeUsTicker,
  parseNumericInput,
  selectChartInterval,
  toNasdaqTicker,
} from '../src/utils/pricing.ts';
import { parseYahooRss } from '../src/utils/rss.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

test('selectChartInterval picks right granularity by age', () => {
  const now = Date.UTC(2026, 11, 15, 16, 0, 0);
  assert.equal(selectChartInterval(now - 2 * 60 * 1000, now), 'live');
  assert.equal(selectChartInterval(now - 3 * DAY_MS, now), '1m');
  assert.equal(selectChartInterval(now - 20 * DAY_MS, now), '15m');
  assert.equal(selectChartInterval(now - 180 * DAY_MS, now), '60m');
  assert.equal(selectChartInterval(now - 900 * DAY_MS, now), '1d');
});

test('findNearestCandle matches exact intraday candle and calculates day range', () => {
  const baseSec = Math.floor(Date.UTC(2026, 11, 14, 15, 0, 0) / 1000);
  const candles = {
    timestampsSec: [baseSec, baseSec + 60, baseSec + 120],
    opens: [240.0, 241.0, 242.0],
    highs: [241.5, 243.25, 242.8],
    lows: [239.5, 240.5, 241.1],
    closes: [241.0, 242.4, 242.1],
  };

  const matched = findNearestCandle(candles, (baseSec + 65) * 1000, '1m');
  assert.ok(matched);
  assert.equal(matched.price, 242.4);
  assert.equal(matched.isExactMarketHours, true);
  assert.equal(matched.dayLow, 239.5);
  assert.equal(matched.dayHigh, 243.25);
});

test('findNearestCandle falls back to prior close when market is closed (weekend)', () => {
  const friCloseSec = Math.floor(Date.UTC(2026, 11, 11, 21, 0, 0) / 1000);
  const monOpenSec = Math.floor(Date.UTC(2026, 11, 14, 14, 30, 0) / 1000);
  const sunNoonMs = Date.UTC(2026, 11, 13, 12, 0, 0);

  const matched = findNearestCandle(
    {
      timestampsSec: [friCloseSec, monOpenSec],
      opens: [199.0, 205.0],
      highs: [201.0, 206.0],
      lows: [198.0, 204.0],
      closes: [200.5, 205.5],
    },
    sunNoonMs,
    '15m'
  );

  assert.ok(matched);
  assert.equal(matched.price, 200.5);
  assert.equal(matched.isExactMarketHours, false);
});

test('calculatePnl computes percentage and optional dollar P/L', () => {
  const withShares = calculatePnl(100, 125, 10);
  assert.equal(withShares.changePercent, 25);
  assert.equal(withShares.costBasis, 1000);
  assert.equal(withShares.currentValue, 1250);
  assert.equal(withShares.dollarPnl, 250);

  const withoutShares = calculatePnl(200, 180, null);
  assert.equal(withoutShares.changePercent, -10);
  assert.equal(withoutShares.dollarPnl, null);
});

test('getSellCountdown and addMonths handle edge cases', () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  assert.equal(getSellCountdown(now - 3 * DAY_MS, now).isOverdue, true);
  assert.equal(getSellCountdown(now + 10 * DAY_MS, now).isSoon, true);
  assert.equal(getSellCountdown(now + 90 * DAY_MS, now).isSoon, false);

  // Jan 31 + 1 month -> Feb 28 (non-leap year 2026)
  const jan31 = new Date(2026, 0, 31, 12, 0, 0).getTime();
  const plus1 = new Date(addMonths(jan31, 1));
  assert.equal(plus1.getMonth(), 1);
  assert.equal(plus1.getDate(), 28);
});

test('parseYahooRss extracts and decodes headlines newest-first', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss><channel>
    <item>
      <title><![CDATA[Apple &amp; AI: Older Headline]]></title>
      <description>Summary &quot;one&quot;</description>
      <link>https://finance.yahoo.com/news/1</link>
      <pubDate>Mon, 14 Dec 2026 10:00:00 +0000</pubDate>
      <guid>g1</guid>
    </item>
    <item>
      <title>Newer Headline &#39;Live&#39;</title>
      <description><![CDATA[<b>Bold</b> summary]]></description>
      <link>https://finance.yahoo.com/news/2</link>
      <pubDate>Tue, 15 Dec 2026 15:00:00 +0000</pubDate>
      <guid>g2</guid>
    </item>
  </channel></rss>`;

  const items = parseYahooRss(xml, 'aapl');
  assert.equal(items.length, 2);
  assert.equal(items[0].symbol, 'AAPL');
  assert.equal(items[0].title, "Newer Headline 'Live'");
  assert.equal(items[0].summary, 'Bold summary');
  assert.equal(items[1].title, 'Apple & AI: Older Headline');
  assert.equal(items[1].summary, 'Summary "one"');
});

test('parseNasdaqEarnings, parseNasdaqDividends & unified Radar events', () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);

  assert.equal(parseUsCalendarDate('02/04/2027'), Date.UTC(2027, 1, 4, 12, 0, 0));
  assert.equal(parseUsCalendarDate('Feb 4, 2027'), Date.UTC(2027, 1, 4, 12, 0, 0));
  assert.equal(parseUsCalendarDate('Jan 14, 2027'), Date.UTC(2027, 0, 14, 12, 0, 0));
  assert.equal(parseUsCalendarDate('N/A'), null);

  const earn = parseNasdaqEarnings(
    'JPM',
    {
      data: {
        announcement: 'Earnings announcement* for JPM: Jan 14, 2027',
        reportText:
          'JP Morgan is expected* to report earnings on 01/14/2027 before market open. The consensus EPS forecast for the quarter is $5.91.',
      },
    },
    now
  );
  assert.ok(earn);
  assert.equal(earn.kind, 'earnings');
  assert.match(earn.subtitle ?? '', /Before market open/);
  assert.match(earn.subtitle ?? '', /\$5\.91/);

  const divs = parseNasdaqDividends(
    'NVDA',
    {
      data: {
        exDividendDate: '12/02/2026', // past -> skipped
        dividendPaymentDate: '12/23/2026', // upcoming -> kept
        yield: '0.81%',
        annualizedDividend: '1',
      },
    },
    now
  );
  assert.equal(divs.length, 1);
  assert.equal(divs[0].kind, 'dividend_pay');

  const sampleTrade: Trade = {
    id: 'trd_1',
    symbol: 'JPM',
    companyName: 'JPMorgan Chase',
    buyAt: now - 5 * DAY_MS,
    buyPrice: 240,
    marketPriceAtBuy: 240,
    priceSource: 'auto_intraday',
    shares: 5,
    buyReason: 'Strong NII and valuation',
    thesisTags: ['Undervalued'],
    estimatedSellAt: Date.UTC(2027, 2, 1, 12, 0, 0),
    estimatedSellLabel: '3 months',
    targetSellPrice: 280,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now,
    updatedAt: now,
  };

  const extMap: Record<string, StockEvent[]> = { JPM: [earn] };
  const unified = buildUnifiedEventsForTrades([sampleTrade], extMap, now);
  assert.equal(unified.length, 2);
  assert.equal(unified[0].kind, 'earnings');
  assert.equal(unified[0].beforeEstimatedSell, true);
  assert.equal(unified[1].kind, 'estimated_sell');
});

test('backup serialize, parse, safe merge & CSV export preserve all data', () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  const tradeA: Trade = {
    id: 'trd_a',
    symbol: 'AAPL',
    companyName: 'Apple Inc.',
    buyAt: now - 10 * DAY_MS,
    buyPrice: 300,
    marketPriceAtBuy: 299.5,
    priceSource: 'auto_intraday',
    shares: 4,
    buyReason: 'Services margin, "strong" cash flow',
    thesisTags: ['Long-Term Compounder'],
    estimatedSellAt: now + 90 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: 360,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: 'old-notif',
    status: 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now - 10 * DAY_MS,
    updatedAt: now - 5 * DAY_MS,
  };
  const noteA: TradeNote = {
    id: 'note_a',
    tradeId: 'trd_a',
    content: 'Beat estimates',
    createdAt: now - 2 * DAY_MS,
  };

  const json = serializeBackup([tradeA], [noteA], now);
  const parsed = parseBackupPayload(json);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.notes.length, 1);
  assert.equal(parsed.trades[0].reminderId, null);

  // Merge: incoming has an updated tradeA + brand new tradeB
  const updatedA: Trade = {
    ...tradeA,
    buyReason: 'Updated thesis with newer timestamp',
    updatedAt: now,
  };
  const tradeB: Trade = {
    ...tradeA,
    id: 'trd_b',
    symbol: 'NVDA',
    companyName: 'NVIDIA Corporation',
    updatedAt: now,
  };
  const merged = mergeBackups([tradeA], [noteA], {
    trades: [updatedA, tradeB],
    notes: [noteA, { id: 'note_b', tradeId: 'trd_b', content: 'AI demand', createdAt: now }],
  });
  assert.equal(merged.trades.length, 2);
  assert.equal(merged.addedTrades, 1);
  assert.equal(merged.updatedTrades, 1);
  assert.equal(merged.addedNotes, 1);
  assert.equal(
    merged.trades.find((t) => t.id === 'trd_a')?.buyReason,
    'Updated thesis with newer timestamp'
  );

  // CSV escaping
  const csv = tradesToCsv([tradeA]);
  assert.match(csv, /^Symbol,Company,Status/);
  assert.match(csv, /"Services margin, ""strong"" cash flow"/);
});

test('personalization settings normalize defensively and round-trip through backup JSON', () => {
  const normalized = normalizeUserSettings({
    theme: 'light',
    accent: 'violet',
    textSize: 'large',
    hideAmounts: true,
    defaultSellHorizonMonths: 12,
    defaultReminderEnabled: false,
    reminderHour: 21,
    defaultSort: 'best_pnl',
    thesisTags: ['Moat', '  Moat  ', '', 'Semiconductors'],
    displayName: '  Mikey  ',
  });
  assert.equal(normalized.theme, 'light');
  assert.equal(normalized.accent, 'violet');
  assert.equal(normalized.textSize, 'large');
  assert.equal(normalized.hideAmounts, true);
  assert.equal(normalized.defaultSellHorizonMonths, 12);
  assert.equal(normalized.reminderHour, 21);
  assert.deepEqual(normalized.thesisTags, ['Moat', 'Semiconductors']);
  assert.equal(normalized.displayName, 'Mikey');

  // Invalid values safely fall back to defaults
  const fallback = normalizeUserSettings({
    theme: 'neon',
    accent: 'rainbow',
    reminderHour: 99,
    defaultSellHorizonMonths: 999,
    thesisTags: [],
  });
  assert.equal(fallback.theme, DEFAULT_USER_SETTINGS.theme);
  assert.equal(fallback.accent, DEFAULT_USER_SETTINGS.accent);
  assert.equal(fallback.reminderHour, DEFAULT_USER_SETTINGS.reminderHour);
  assert.equal(
    fallback.defaultSellHorizonMonths,
    DEFAULT_USER_SETTINGS.defaultSellHorizonMonths
  );
  assert.ok(fallback.thesisTags.length >= 5);

  // Settings round-trip inside backup payload
  const json = serializeBackup([], [], Date.UTC(2026, 11, 16, 0, 0, 0), normalized);
  const parsed = parseBackupPayload(json);
  assert.ok(parsed.settings);
  assert.equal(parsed.settings?.accent, 'violet');
  assert.equal(parsed.settings?.reminderHour, 21);
  assert.equal(parsed.settings?.displayName, 'Mikey');

  // OLED true-black theme mode supported
  const oled = normalizeUserSettings({ theme: 'oled', accent: 'emerald' });
  assert.equal(oled.theme, 'oled');
  assert.equal(oled.accent, 'emerald');
});

test('chartSeries computes buy pin, target line, sell pin, and hold progress accurately', () => {
  const now = Date.UTC(2026, 11, 16, 0, 0, 0);
  assert.equal(chooseDefaultChartRange(now - 10 * DAY_MS, now), '1mo');
  assert.equal(chooseDefaultChartRange(now - 45 * DAY_MS, now), '3mo');
  assert.equal(chooseDefaultChartRange(now - 120 * DAY_MS, now), '6mo');
  assert.equal(chooseDefaultChartRange(now - 300 * DAY_MS, now), '1y');

  const points = [
    { tsMs: now - 20 * DAY_MS, price: 100 },
    { tsMs: now - 10 * DAY_MS, price: 110 },
    { tsMs: now, price: 120 },
  ];

  const geom = computeChartGeometry({
    points,
    width: 320,
    height: 160,
    buyAt: now - 10 * DAY_MS,
    buyPrice: 108,
    targetSellPrice: 140,
    sellAt: null,
    sellPrice: null,
  });
  assert.ok(geom);
  assert.equal(geom.buyPin.inRange, true);
  assert.ok(geom.targetLineY !== null);
  assert.ok(geom.targetLineY < geom.buyLineY); // Higher target price sits higher (smaller Y)
  assert.equal(geom.periodChangePct, 20);
  assert.match(geom.linePath, /^M /);
  assert.match(geom.areaPath, /Z$/);

  // Older buy outside visible range marks inRange = false
  const olderGeom = computeChartGeometry({
    points,
    width: 320,
    height: 160,
    buyAt: now - 90 * DAY_MS,
    buyPrice: 90,
    targetSellPrice: 1000, // >2.5x max -> excluded so curve isn't squashed
    sellAt: now - 2 * DAY_MS,
    sellPrice: 118,
  });
  assert.ok(olderGeom);
  assert.equal(olderGeom.buyPin.inRange, false);
  assert.equal(olderGeom.targetLineY, null);
  assert.ok(olderGeom.sellPin && olderGeom.sellPin.inRange);

  const hp = computeHoldProgress(now - 20 * DAY_MS, now + 80 * DAY_MS, now);
  assert.equal(hp.elapsedDays, 20);
  assert.equal(hp.totalDays, 100);
  assert.equal(hp.isOverdue, false);
  assert.ok(Math.abs(hp.ratio - 0.2) < 0.01);
});

test('history analytics calculates tag win rates, target hits, and exit timing adherence', () => {
  const now = Date.UTC(2026, 11, 16, 0, 0, 0);
  const base: Trade = {
    id: 'c1',
    symbol: 'MSFT',
    companyName: 'Microsoft',
    buyAt: now - 100 * DAY_MS,
    buyPrice: 400,
    marketPriceAtBuy: 400,
    priceSource: 'auto_daily',
    shares: 5,
    buyReason: 'Cloud growth',
    thesisTags: ['Earnings Play', 'Long-Term Compounder'],
    estimatedSellAt: now - 10 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: 450,
    exitCondition: null,
    reminderEnabled: false,
    reminderId: null,
    status: 'closed',
    sellAt: now - 8 * DAY_MS, // within 7d -> on_plan
    sellPrice: 460, // +15%, hit target
    sellReflection: 'Solid beat',
    createdAt: now - 100 * DAY_MS,
    updatedAt: now - 8 * DAY_MS,
  };
  const loser: Trade = {
    ...base,
    id: 'c2',
    symbol: 'TSLA',
    buyPrice: 250,
    shares: 4,
    thesisTags: ['Swing Trade'],
    estimatedSellAt: now - 5 * DAY_MS,
    targetSellPrice: 300,
    sellAt: now - 35 * DAY_MS, // 30d early
    sellPrice: 225, // -10%
  };

  assert.equal(getExitAdherence(base)?.bucket, 'on_plan');
  assert.equal(getExitAdherence(loser)?.bucket, 'early');

  const stats = computeHistoryAnalytics([base, loser]);
  assert.equal(stats.count, 2);
  assert.equal(stats.wins, 1);
  assert.equal(stats.losses, 1);
  assert.equal(stats.winRate, 50);
  assert.equal(stats.avgReturnPct, 2.5);
  assert.equal(stats.totalDollarPnl, 200); // +300 - 100
  assert.equal(stats.targetsSet, 2);
  assert.equal(stats.targetsHit, 1);
  assert.equal(stats.adherence.onPlan, 1);
  assert.equal(stats.adherence.early, 1);
  assert.equal(stats.bestTrade?.symbol, 'MSFT');
  assert.equal(stats.worstTrade?.symbol, 'TSLA');
  assert.equal(stats.tagStats[0].winRate, 100);
  assert.equal(stats.tagStats[stats.tagStats.length - 1].tag, 'Swing Trade');
});

test('calculateAveragedPosition computes exact weighted cost basis on averaging down/up', () => {
  const avgDown = calculateAveragedPosition(5, 310.0, 5, 290.0);
  assert.ok(avgDown);
  assert.equal(avgDown.totalShares, 10);
  assert.equal(avgDown.newAvgPrice, 300.0);
  assert.equal(avgDown.totalCostBasis, 3000.0);
  assert.equal(avgDown.avgPriceDelta, -10.0);

  const avgUp = calculateAveragedPosition(4, 100.0, 6, 125.0);
  assert.ok(avgUp);
  assert.equal(avgUp.totalShares, 10);
  assert.equal(avgUp.newAvgPrice, 115.0);
  assert.equal(avgUp.avgPriceDelta, 15.0);

  assert.equal(calculateAveragedPosition(0, 100, 5, 110), null);
  assert.equal(calculateAveragedPosition(5, 100, -2, 110), null);
});

test('watchlist status persists through backup and tracks external Radar events without sell milestone', () => {
  const now = Date.UTC(2026, 11, 16, 0, 0, 0);
  const watchItem: Trade = {
    id: 'w1',
    symbol: 'AMZN',
    companyName: 'Amazon.com, Inc.',
    buyAt: now,
    buyPrice: 215,
    marketPriceAtBuy: 225,
    priceSource: 'manual',
    shares: null,
    buyReason: 'Waiting for pullback to 215 before AWS earnings',
    thesisTags: ['Dip Buy'],
    estimatedSellAt: now + 180 * DAY_MS,
    estimatedSellLabel: '6 months',
    targetSellPrice: 270,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'watching',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now,
    updatedAt: now,
  };

  const json = serializeBackup([watchItem], [], now);
  const parsed = parseBackupPayload(json);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.trades[0].status, 'watching');

  const earnEvent: StockEvent = {
    id: 'earn_AMZN',
    symbol: 'AMZN',
    kind: 'earnings',
    title: 'AMZN Earnings Report',
    dateMs: now + 30 * DAY_MS,
    dateDisplay: 'Jan 15, 2027',
  };
  const unified = buildUnifiedEventsForTrades([watchItem], { AMZN: [earnEvent] }, now);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].kind, 'earnings');
});

test('smart reminder fire date respects lead days, preferred hour, and past-date fallback', () => {
  const now = new Date(2026, 11, 16, 10, 0, 0).getTime();
  const target10d = new Date(2026, 11, 26, 15, 0, 0).getTime();

  // 3 days before Dec 26 at 21:00 -> Dec 23 at 21:00
  const fire3d = computeReminderFireDate(target10d, 3, 21, now);
  assert.equal(fire3d.getFullYear(), 2026);
  assert.equal(fire3d.getMonth(), 11);
  assert.equal(fire3d.getDate(), 23);
  assert.equal(fire3d.getHours(), 21);

  // Target tomorrow with 7-day lead -> falls back to target day at preferred hour
  const targetTomorrow = new Date(2026, 11, 17, 15, 0, 0).getTime();
  const fireFallback = computeReminderFireDate(targetTomorrow, 7, 21, now);
  assert.equal(fireFallback.getDate(), 17);
  assert.equal(fireFallback.getHours(), 21);

  // Custom Due Soon window
  assert.equal(getSellCountdown(now + 20 * DAY_MS, now, 14).isSoon, false);
  assert.equal(getSellCountdown(now + 20 * DAY_MS, now, 30).isSoon, true);

  // Settings normalize new Cycle 7 fields
  const s = normalizeUserSettings({
    reminderLeadDays: 7,
    dueSoonWindowDays: 30,
    showChartsOnDetail: false,
  });
  assert.equal(s.reminderLeadDays, 7);
  assert.equal(s.dueSoonWindowDays, 30);
  assert.equal(s.showChartsOnDetail, false);
});

test('offline quotes cache merges partial refreshes and prunes stale entries', () => {
  const now = Date.UTC(2026, 11, 16, 10, 0, 0);
  const seeded = {
    quotes: {
      AAPL: {
        symbol: 'AAPL',
        companyName: 'Apple Inc.',
        price: 310.5,
        previousClose: 308.0,
        change: 2.5,
        changePercent: 0.81,
        marketTime: now - 10 * 60 * 1000,
        currency: 'USD',
      },
      OLD: {
        symbol: 'OLD',
        companyName: 'Expired Co.',
        price: 12.0,
        previousClose: 12.0,
        change: 0,
        changePercent: 0,
        marketTime: now - 20 * DAY_MS,
        currency: 'USD',
      },
    },
    savedAtBySymbol: {
      AAPL: now - 10 * 60 * 1000,
      OLD: now - 20 * DAY_MS,
    },
    updatedAt: now - 10 * 60 * 1000,
  };

  // Partial refresh updates NVDA while retaining AAPL and dropping 20-day-old OLD
  const updated = mergeQuotesCache(
    normalizeQuotesCache(seeded, now),
    {
      NVDA: {
        symbol: 'NVDA',
        companyName: 'NVIDIA Corp.',
        price: 145.25,
        previousClose: 142.0,
        change: 3.25,
        changePercent: 2.29,
        marketTime: now,
        currency: 'USD',
      },
    },
    now
  );

  assert.equal(updated.quotes.AAPL.price, 310.5);
  assert.equal(updated.quotes.NVDA.price, 145.25);
  assert.equal(updated.quotes.OLD, undefined);
  assert.equal(updated.updatedAt, now);
  assert.equal(emptyQuotesBundle().updatedAt, null);
});

test('offline intel cache preserves cached Radar events/news on empty refresh and formats freshness badges', () => {
  const now = Date.UTC(2026, 11, 16, 10, 0, 0);
  const trade: Trade = {
    id: 'trd_cache_aapl',
    symbol: 'AAPL',
    companyName: 'Apple Inc.',
    buyAt: now - 15 * DAY_MS,
    buyPrice: 300,
    marketPriceAtBuy: 300,
    priceSource: 'auto_daily',
    shares: 5,
    buyReason: 'Services margin compounding.',
    thesisTags: ['Long-Term Compounder'],
    estimatedSellAt: now + 90 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: 350,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now - 15 * DAY_MS,
    updatedAt: now - 15 * DAY_MS,
  };

  const cached1 = mergeIntelCache(
    emptyMarketIntelCache(),
    {
      AAPL: [
        {
          id: 'earn_AAPL_future',
          symbol: 'AAPL',
          kind: 'earnings',
          title: 'AAPL Earnings Report',
          dateMs: now + 30 * DAY_MS,
          dateDisplay: 'Jan 15, 2027',
          subtitle: 'Est. EPS $2.94',
        },
        {
          id: 'earn_AAPL_expired',
          symbol: 'AAPL',
          kind: 'earnings',
          title: 'Old Earnings',
          dateMs: now - 5 * DAY_MS,
          dateDisplay: 'Dec 11, 2026',
          subtitle: 'Expired',
        },
      ],
    },
    {
      AAPL: [
        {
          id: 'news_1',
          symbol: 'AAPL',
          title: 'Apple Services hits new milestone',
          summary: 'Strong Q4 growth.',
          link: 'https://finance.yahoo.com/news/aapl-1',
          publisher: 'Reuters',
          publishedAt: now - 3600 * 1000,
        },
      ],
    },
    now - 10 * 60 * 1000
  );

  // Subsequent offline/throttled refresh returns empty arrays — cached items must survive!
  const cached2 = mergeIntelCache(
    cached1,
    { AAPL: [] },
    { AAPL: [] },
    now
  );

  const snap = buildCachedRadarSnapshot([trade], cached2, now);
  assert.equal(snap.hasCachedIntel, true);
  assert.equal(snap.news.length, 1);
  assert.equal(snap.events.length, 2); // 1 planned sell + 1 non-expired earnings
  const earnEv = snap.events.find((e) => e.kind === 'earnings');
  assert.ok(earnEv);
  assert.equal(earnEv.beforeEstimatedSell, true);

  // Freshness badges
  const liveBadge = formatFreshnessBadge({
    updatedAt: now - 20 * 1000,
    fromCache: false,
    refreshing: false,
    nowMs: now,
  });
  assert.equal(liveBadge.tone, 'live');
  assert.match(liveBadge.label, /Live · just now/);

  const syncingBadge = formatFreshnessBadge({
    updatedAt: now - 8 * 60 * 1000,
    fromCache: true,
    refreshing: true,
    nowMs: now,
  });
  assert.equal(syncingBadge.tone, 'syncing');
  assert.match(syncingBadge.label, /Updating · cached 8m ago/);

  const offlineBadge = formatFreshnessBadge({
    updatedAt: now - 15 * 60 * 1000,
    fromCache: true,
    refreshing: false,
    offlineError: true,
    nowMs: now,
  });
  assert.equal(offlineBadge.tone, 'offline');
  assert.match(offlineBadge.label, /Offline cache · 15m ago/);
});

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = hexToRelativeLuminance(fg);
  const l2 = hexToRelativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('all themes (light, dark, oled) and all 6 accent palettes meet WCAG AA 4.5:1 contrast', () => {
  const modes: { scheme: 'light' | 'dark'; oled: boolean; name: string }[] = [
    { scheme: 'light', oled: false, name: 'light' },
    { scheme: 'dark', oled: false, name: 'dark' },
    { scheme: 'dark', oled: true, name: 'oled' },
  ];

  for (const mode of modes) {
    for (const swatch of ACCENT_SWATCHES) {
      const p = buildPalette(mode.scheme, swatch.id, mode.oled);
      const label = `${mode.name}/${swatch.id}`;

      assert.ok(
        contrastRatio(p.text, p.surface) >= 7.0,
        `${label} text/surface contrast too low`
      );
      assert.ok(
        contrastRatio(p.textSecondary, p.surface) >= 4.5,
        `${label} textSecondary/surface contrast too low`
      );
      assert.ok(
        contrastRatio(p.textMuted, p.surface) >= 4.5,
        `${label} textMuted/surface contrast too low`
      );
      assert.ok(
        contrastRatio(p.accent, p.surface) >= 4.5,
        `${label} accent/surface contrast too low`
      );
      assert.ok(
        contrastRatio(p.accentText, p.accent) >= 4.5,
        `${label} accentText/accent contrast too low`
      );
      assert.ok(
        contrastRatio(p.profit, p.profitBg) >= 4.5,
        `${label} profit/profitBg contrast too low`
      );
      assert.ok(
        contrastRatio(p.loss, p.lossBg) >= 4.5,
        `${label} loss/lossBg contrast too low`
      );
      assert.ok(
        contrastRatio(p.warning, p.warningBg) >= 4.5,
        `${label} warning/warningBg contrast too low`
      );
      assert.ok(
        contrastRatio(p.earnings, p.earningsBg) >= 4.5,
        `${label} earnings/earningsBg contrast too low`
      );
      assert.ok(
        contrastRatio(p.dividend, p.dividendBg) >= 4.5,
        `${label} dividend/dividendBg contrast too low`
      );
    }
  }
});

test('ticker normalization, numeric parser, and US trading-day after-hours range bucketing handle edge cases', () => {
  // Class-share & cashtag ticker normalization
  assert.equal(normalizeUsTicker(' $aapl '), 'AAPL');
  assert.equal(normalizeUsTicker('BRK.B'), 'BRK-B');
  assert.equal(normalizeUsTicker('brk/b'), 'BRK-B');
  assert.equal(normalizeUsTicker('BF.A'), 'BF-A');
  assert.equal(normalizeUsTicker('SPY'), 'SPY');
  assert.equal(toNasdaqTicker('BRK-B'), 'BRK.B');
  assert.equal(toNasdaqTicker('BRK.B'), 'BRK.B');
  assert.equal(toNasdaqTicker('AAPL'), 'AAPL');

  // Numeric parser: thousands commas, currency prefix, decimal comma, invalid
  assert.equal(parseNumericInput('$1,250.50'), 1250.5);
  assert.equal(parseNumericInput('1,250'), 1250);
  assert.equal(parseNumericInput('12,345,678.90'), 12345678.9);
  assert.equal(parseNumericInput('310,50'), 310.5);
  assert.equal(parseNumericInput(' 0.25 '), 0.25);
  assert.ok(Number.isNaN(parseNumericInput('')));
  assert.ok(Number.isNaN(parseNumericInput('abc')));

  // Late US after-hours (7:30 PM EST = 00:30 UTC next day) must stay grouped with same-day regular session High/Low
  const regOpen = Date.UTC(2026, 11, 14, 14, 30, 0); // 9:30 AM EST Dec 14
  const regMid = Date.UTC(2026, 11, 14, 18, 0, 0);   // 1:00 PM EST Dec 14
  const afterHrs = Date.UTC(2026, 11, 15, 0, 30, 0); // 7:30 PM EST Dec 14 (00:30 UTC Dec 15!)
  const matched = findNearestCandle(
    {
      timestampsSec: [regOpen / 1000, regMid / 1000, afterHrs / 1000],
      opens: [100, 106, 104],
      highs: [102, 112, 105],
      lows: [98, 105, 103.5],
      closes: [101, 110, 104.25],
    },
    afterHrs,
    '15m'
  );
  assert.ok(matched);
  assert.equal(matched.price, 104.25);
  assert.equal(matched.dayLow, 98);
  assert.equal(matched.dayHigh, 112);
});

test('backup parse & CSV export stress-test malformed fields, class shares, quotes & newlines', () => {
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const messyJson = JSON.stringify({
    app: 'HoldMyStock',
    formatVersion: 1, // legacy backup without settings
    trades: [
      {
        id: 't_brk',
        symbol: '$BRK.B',
        companyName: 'Berkshire Hathaway, Inc.',
        buyAt: now - 30 * DAY_MS,
        buyPrice: 554.25,
        shares: -5, // invalid negative shares -> clamped to null
        targetSellPrice: 0, // invalid zero target -> clamped to null
        buyReason: 'Line 1: "Value" moat, cash pile\nLine 2: Hold 2+ years',
        thesisTags: ['Long-Term Compounder', 'Value'],
        estimatedSellAt: now + 365 * DAY_MS,
        status: 'open',
        createdAt: now - 30 * DAY_MS,
        updatedAt: now - 30 * DAY_MS,
      },
      {
        // Duplicate ID -> should be ignored
        id: 't_brk',
        symbol: 'DUP',
        buyAt: now,
        buyPrice: 1,
        estimatedSellAt: now + DAY_MS,
      },
      {
        // Zero buyPrice -> invalid trade skipped cleanly
        id: 't_bad',
        symbol: 'BAD',
        buyAt: now,
        buyPrice: 0,
        estimatedSellAt: now + DAY_MS,
      },
    ],
    notes: [
      { id: 'n_valid', tradeId: 't_brk', content: 'Valid note', createdAt: now },
      { id: 'n_orphan', tradeId: 't_bad', content: 'Orphan note', createdAt: now },
    ],
  });

  const parsed = parseBackupPayload(messyJson);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.trades[0].symbol, 'BRK-B');
  assert.equal(parsed.trades[0].shares, null);
  assert.equal(parsed.trades[0].targetSellPrice, null);
  assert.equal(parsed.notes.length, 1);
  assert.equal(parsed.notes[0].id, 'n_valid');
  assert.equal(parsed.settings, undefined);

  // Verify RFC-4180 CSV escaping for commas, double quotes, and newlines
  const csv = tradesToCsv(parsed.trades);
  assert.ok(csv.includes('"Berkshire Hathaway, Inc."'));
  assert.ok(csv.includes('"Line 1: ""Value"" moat, cash pile\nLine 2: Hold 2+ years"'));
});

test('quick-pick tickers, default target upside % & signing plugin Gradle regex stay accurate', () => {
  const s = normalizeUserSettings({
    quickTickers: [' $aapl ', 'BRK.B', 'brk/b', 'TSM', 'BAD TICKER!!', 'QQQ'],
    defaultTargetUpsidePct: 20,
  });
  assert.deepEqual(s.quickTickers, ['AAPL', 'BRK-B', 'TSM', 'QQQ']);
  assert.equal(s.defaultTargetUpsidePct, 20);

  // Invalid upside falls back safely to null (Manual)
  const fallback = normalizeUserSettings({ defaultTargetUpsidePct: 999 });
  assert.equal(fallback.defaultTargetUpsidePct, null);

  // Backup round-trip preserves quickTickers & defaultTargetUpsidePct
  const serialized = serializeBackup([], [], Date.now(), s);
  const parsed = parseBackupPayload(serialized);
  assert.deepEqual(parsed.settings?.quickTickers, ['AAPL', 'BRK-B', 'TSM', 'QQQ']);
  assert.equal(parsed.settings?.defaultTargetUpsidePct, 20);

  // Regression check: buildTypes.release regex patches release signingConfig without touching debug
  const sampleGradle = `    signingConfigs {
        debug {
            storeFile file(holdMyStockKeystore)
        }
        release {
            storeFile file(holdMyStockKeystore)
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // comment
            signingConfig signingConfigs.debug
        }
    }`;
  const patched = sampleGradle.replace(
    /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
    '$1signingConfig signingConfigs.release'
  );
  assert.match(patched, /debug \{\s+signingConfig signingConfigs\.debug/);
  assert.match(patched, /release \{\s+\/\/ comment\s+signingConfig signingConfigs\.release/);
});

test('backup round-trip syncs eventAlerts, prunes expired alerts & clears stale notificationId', () => {
  const now = Date.now();
  const futureDate = now + 20 * DAY_MS;
  const expiredDate = now - 10 * DAY_MS;

  const json = serializeBackup([], [], now, undefined, [
    {
      eventId: 'earn_BRK-B_future',
      symbol: '$BRK.B',
      title: 'BRK-B Earnings Report',
      dateMs: futureDate,
      notificationId: 'old-device-notif-123',
      createdAt: now - DAY_MS,
    },
    {
      eventId: 'earn_BRK-B_future', // duplicate eventId -> skipped
      symbol: 'BRK-B',
      title: 'Duplicate',
      dateMs: futureDate,
      notificationId: 'dup',
      createdAt: now,
    },
    {
      eventId: 'earn_OLD_expired',
      symbol: 'OLD',
      title: 'Past Earnings',
      dateMs: expiredDate,
      notificationId: 'expired-notif',
      createdAt: expiredDate,
    },
  ]);

  const parsed = parseBackupPayload(json);
  assert.ok(parsed.eventAlerts);
  assert.equal(parsed.eventAlerts.length, 1);
  assert.equal(parsed.eventAlerts[0].symbol, 'BRK-B');
  assert.equal(parsed.eventAlerts[0].notificationId, null);
  assert.equal(parsed.eventAlerts[0].eventId, 'earn_BRK-B_future');
});

test('portfolio allocation aggregates multi-lot weights, supports equal-weight fallback & picks soonest catalyst', () => {
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const mkOpen = (id: string, symbol: string, buyPrice: number, shares: number | null): Trade => ({
    id,
    symbol,
    companyName: symbol,
    buyAt: now - 20 * DAY_MS,
    buyPrice,
    marketPriceAtBuy: buyPrice,
    priceSource: 'auto_daily',
    shares,
    buyReason: 'Core holding',
    thesisTags: ['Long-Term Compounder'],
    estimatedSellAt: now + 90 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: null,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now - 20 * DAY_MS,
    updatedAt: now - 20 * DAY_MS,
  });

  // Two AAPL lots (5 + 5 = 10 sh @ $200 live = $2,000) + NVDA (10 sh @ $100 live = $1,000) -> 66.7% / 33.3%
  const alloc = computePortfolioAllocation(
    [mkOpen('t1', 'AAPL', 180, 5), mkOpen('t2', 'AAPL', 190, 5), mkOpen('t3', 'NVDA', 110, 10)],
    {
      AAPL: { symbol: 'AAPL', price: 200, previousClose: 198, change: 2, changePercent: 1, marketTime: now, currency: 'USD' },
      NVDA: { symbol: 'NVDA', price: 100, previousClose: 102, change: -2, changePercent: -2, marketTime: now, currency: 'USD' },
    }
  );
  assert.equal(alloc.hasWeightedShares, true);
  assert.equal(alloc.totalMarketValue, 3000);
  assert.equal(alloc.slices.length, 2);
  assert.equal(alloc.slices[0].symbol, 'AAPL');
  assert.equal(alloc.slices[0].lotCount, 2);
  assert.equal(Math.round(alloc.slices[0].weightPct), 67);
  assert.equal(Math.round(alloc.slices[1].weightPct), 33);

  // Equal-weight fallback when no shares are entered
  const eqAlloc = computePortfolioAllocation(
    [mkOpen('t4', 'MSFT', 400, null), mkOpen('t5', 'SPY', 600, null)],
    {}
  );
  assert.equal(eqAlloc.hasWeightedShares, false);
  assert.equal(eqAlloc.slices[0].weightPct, 50);

  // Soonest catalyst prioritizes beforeEstimatedSell external event over estimated_sell & past events
  const events: StockEvent[] = [
    { id: 'past', symbol: 'AAPL', kind: 'earnings', title: 'Old', dateMs: now - 5 * DAY_MS, dateDisplay: 'Dec 11' },
    { id: 'sell', symbol: 'AAPL', kind: 'estimated_sell', title: 'Sell', dateMs: now + 3 * DAY_MS, dateDisplay: 'Dec 19' },
    { id: 'later', symbol: 'MSFT', kind: 'earnings', title: 'MSFT Earnings', dateMs: now + 10 * DAY_MS, dateDisplay: 'Dec 26', beforeEstimatedSell: false },
    { id: 'urgent', symbol: 'NVDA', kind: 'dividend_pay', title: 'NVDA Dividend', dateMs: now + 14 * DAY_MS, dateDisplay: 'Dec 30', beforeEstimatedSell: true },
  ];
  const nextCat = pickNextCatalyst(events, now);
  assert.ok(nextCat);
  assert.equal(nextCat.event.id, 'urgent');
  assert.equal(nextCat.daysAway, 14);

  // Settings toggle round-trip
  const s = normalizeUserSettings({ showPortfolioAllocation: false });
  assert.equal(s.showPortfolioAllocation, false);
});

test('formatTradeReceipt respects Privacy Mode and formats Open, Watchlist, and Closed trades cleanly', () => {
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const openTrade: Trade = {
    id: 'trd_rcpt_1',
    symbol: 'AAPL',
    companyName: 'Apple Inc.',
    buyAt: now - 20 * DAY_MS,
    buyPrice: 300,
    marketPriceAtBuy: 300,
    priceSource: 'auto_daily',
    shares: 10,
    buyReason: 'Services margin compounding.',
    thesisTags: ['Long-Term Compounder'],
    estimatedSellAt: now + 90 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: 360,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now - 20 * DAY_MS,
    updatedAt: now - 20 * DAY_MS,
  };

  const publicReceipt = formatTradeReceipt(openTrade, { hideAmounts: false });
  assert.match(publicReceipt, /\(10 shares\)/);
  assert.match(publicReceipt, /Bought: \$300\.00/);

  const privateReceipt = formatTradeReceipt(openTrade, { hideAmounts: true });
  assert.ok(!privateReceipt.includes('10 shares'), 'Privacy receipt must omit share count');
  assert.match(privateReceipt, /Bought: \$300\.00/);
  assert.match(privateReceipt, /Services margin compounding/);

  const watchReceipt = formatTradeReceipt(
    { ...openTrade, status: 'watching', shares: null },
    { currentPrice: 315 }
  );
  assert.match(watchReceipt, /Watchlist Idea — AAPL/);
  assert.match(watchReceipt, /Target Entry: \$300\.00/);
  assert.match(watchReceipt, /Current Price: \$315\.00/);
  assert.ok(!watchReceipt.includes('Bought:'));

  const closedPrivate = formatTradeReceipt(
    {
      ...openTrade,
      status: 'closed',
      sellAt: now - 2 * DAY_MS,
      sellPrice: 345,
      sellReflection: 'Hit target cleanly.',
    },
    { hideAmounts: true }
  );
  assert.match(closedPrivate, /Return \+15\.00%/);
  assert.ok(!closedPrivate.includes('+$450.00'), 'Privacy closed receipt must hide dollar P/L');
  assert.match(closedPrivate, /Reflection: Hit target cleanly\./);
});

test('findNearestPlottedPoint selects exact chart point for interactive crosshair scrubbing', () => {
  const base = Date.UTC(2026, 10, 1, 16, 0, 0);
  const geom = computeChartGeometry({
    points: [
      { tsMs: base, price: 100 },
      { tsMs: base + 10 * DAY_MS, price: 115 },
      { tsMs: base + 20 * DAY_MS, price: 108 },
      { tsMs: base + 30 * DAY_MS, price: 125 },
    ],
    width: 312,
    height: 172,
    buyAt: base + 10 * DAY_MS,
    buyPrice: 115,
    targetSellPrice: 135,
    sellAt: null,
    sellPrice: null,
  });

  assert.ok(geom);
  assert.equal(geom.plottedPoints.length, 4);

  const leftEdge = findNearestPlottedPoint(geom.plottedPoints, 0);
  assert.equal(leftEdge?.price, 100);

  const mid = findNearestPlottedPoint(geom.plottedPoints, 106);
  assert.equal(mid?.price, 115);

  const rightEdge = findNearestPlottedPoint(geom.plottedPoints, 999);
  assert.equal(rightEdge?.price, 125);

  assert.equal(findNearestPlottedPoint([], 50), null);
});

test('defaultChartRange preference normalizes, round-trips through backup, and resolves initial chart window', () => {
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const recentBuy = now - 10 * DAY_MS;

  assert.equal(resolveInitialChartRange('auto', recentBuy, now), '1mo');
  assert.equal(resolveInitialChartRange('1y', recentBuy, now), '1y');
  assert.equal(resolveInitialChartRange('6mo', recentBuy, now), '6mo');

  const s = normalizeUserSettings({ defaultChartRange: '1y' });
  assert.equal(s.defaultChartRange, '1y');
  const invalid = normalizeUserSettings({ defaultChartRange: '5y' });
  assert.equal(invalid.defaultChartRange, 'auto');

  const parsed = parseBackupPayload(serializeBackup([], [], now, s));
  assert.equal(parsed.settings?.defaultChartRange, '1y');
});

test('total spend, fees/tax, clean profit, and break-even sell price math stay exact', () => {
  // Break-even rounds UP to nearest cent so selling at displayed price guarantees >= $0 clean profit
  // (3 * $100 + $5 buy fee + $5 sell fee) / 3 = $103.3333... -> $103.34
  assert.equal(calculateBreakEvenPrice(100, 3, 5, 5), 103.34);
  // Exact cent stays exact without bumping an extra cent
  assert.equal(calculateBreakEvenPrice(100, 10, 12.5, 12.5), 102.5);
  // Zero fees equals buy price; missing shares returns null
  assert.equal(calculateBreakEvenPrice(250.25, 4, null, null), 250.25);
  assert.equal(calculateBreakEvenPrice(250.25, null, 10, 10), null);

  // 2-way sync: derive implied buy fees from broker Total Spend
  assert.equal(deriveFeesFromTotalSpend(1562.55, 310.01, 5), 12.5);
  assert.equal(deriveFeesFromTotalSpend(1550.05, 310.01, 5), 0);
  assert.equal(deriveFeesFromTotalSpend(1500, 310.01, 5), null); // Below stock cost -> invalid

  // Case 1: Stock rose +$2/sh (+$10 gross) yet STILL underwater after $12.50 buy + $12.50 sell fees
  const belowBe = calculatePnl(310, 312, 5, 12.5, 12.5);
  assert.equal(belowBe.costBasis, 1550);
  assert.equal(belowBe.totalSpend, 1562.5);
  assert.equal(belowBe.netProceeds, 1547.5);
  assert.equal(belowBe.grossDollarPnl, 10);
  assert.equal(belowBe.dollarPnl, -15); // Clean loss despite price > buyPrice!
  assert.equal(belowBe.hasFees, true);
  assert.equal(belowBe.breakEvenSellPrice, 315);
  assert.equal(belowBe.isAboveBreakEven, false);
  assert.equal(belowBe.neededToBreakEvenPerShare, 3);
  assert.ok(Math.abs((belowBe.neededToBreakEvenPercent ?? 0) - (3 / 312) * 100) < 0.001);

  // Case 2: Above break-even -> clean profit positive, neededToBreakEven = 0
  const aboveBe = calculatePnl(310, 330, 5, 12.5, 12.5);
  assert.equal(aboveBe.dollarPnl, 75); // (1650 - 12.5) - (1550 + 12.5)
  assert.equal(aboveBe.isAboveBreakEven, true);
  assert.equal(aboveBe.neededToBreakEvenPerShare, 0);
  assert.equal(aboveBe.neededToBreakEvenPercent, 0);
  assert.ok(Math.abs(aboveBe.changePercent - (75 / 1562.5) * 100) < 0.001);
});

test('fees & break-even flow through history analytics, chart geometry, receipt Privacy Mode, JSON backup & 23-col CSV', () => {
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const feeTrade: Trade = {
    id: 'trd_fee_1',
    symbol: 'AAPL',
    companyName: 'Apple Inc.',
    buyAt: now - 30 * DAY_MS,
    buyPrice: 300,
    marketPriceAtBuy: 300,
    priceSource: 'auto_daily',
    shares: 5,
    buyFees: 10,
    sellFees: 15,
    buyReason: 'Services growth & buybacks.',
    thesisTags: ['Long-Term Compounder'],
    estimatedSellAt: now + 60 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: 360,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'closed',
    sellAt: now - 2 * DAY_MS,
    sellPrice: 304, // Gross +$20 (+$4/sh), but after $25 fees -> Clean -$5 loss!
    sellReflection: 'Fees ate the small gain.',
    createdAt: now - 30 * DAY_MS,
    updatedAt: now - 2 * DAY_MS,
  };

  // History analytics classifies trade by clean profit (loss after fees!)
  const stats = computeHistoryAnalytics([feeTrade]);
  assert.equal(stats.wins, 0);
  assert.equal(stats.losses, 1);
  assert.equal(stats.totalDollarPnl, -5);

  // Chart geometry renders break-even horizontal guide when breakEvenPrice > buyPrice
  const geomWithBe = computeChartGeometry({
    points: [
      { tsMs: now - 20 * DAY_MS, price: 295 },
      { tsMs: now - 10 * DAY_MS, price: 308 },
      { tsMs: now, price: 320 },
    ],
    width: 312,
    height: 172,
    buyAt: now - 20 * DAY_MS,
    buyPrice: 300,
    breakEvenPrice: 305,
    targetSellPrice: 360,
    sellAt: null,
    sellPrice: null,
  });
  assert.ok(geomWithBe && geomWithBe.breakEvenLineY !== null);
  assert.ok(geomWithBe.breakEvenLineY < geomWithBe.buyLineY);

  // Privacy Mode receipt hides Total Spend & dollar P/L, while keeping per-share Break-Even visible
  const privReceipt = formatTradeReceipt(feeTrade, { hideAmounts: true });
  assert.ok(!privReceipt.includes('Total Spend'), 'Privacy Mode must hide Total Spend');
  assert.ok(!privReceipt.includes('-$5.00'), 'Privacy Mode must hide dollar P/L');
  assert.match(privReceipt, /Break-Even Sell Price \(after fees & tax\): \$305\.00/);

  const pubReceipt = formatTradeReceipt(feeTrade, { hideAmounts: false });
  assert.match(pubReceipt, /Total Spend \(incl\. fees & tax\): \$1,510\.00/);
  assert.match(pubReceipt, /Clean Return -0\.33% \(-\$5\.00 net\)/);

  // Backup JSON v3 round-trip + 23-column CSV export
  const json = serializeBackup([feeTrade], [], now);
  const parsed = parseBackupPayload(json);
  assert.equal(parsed.schemaVersion, 3);
  assert.equal(parsed.trades[0].buyFees, 10);
  assert.equal(parsed.trades[0].sellFees, 15);

  // Legacy v2 backup without buyFees/sellFees normalizes safely to null
  const legacyParsed = parseBackupPayload(
    JSON.stringify({
      app: 'HoldMyStock',
      schemaVersion: 2,
      trades: [
        {
          id: 'trd_legacy',
          symbol: 'MSFT',
          companyName: 'Microsoft',
          buyAt: now - 10 * DAY_MS,
          buyPrice: 400,
          shares: 2,
          buyReason: 'Legacy trade without fees fields',
          estimatedSellAt: now + 90 * DAY_MS,
          status: 'open',
          createdAt: now - 10 * DAY_MS,
          updatedAt: now - 10 * DAY_MS,
        },
      ],
      notes: [],
    })
  );
  assert.equal(legacyParsed.trades[0].buyFees, null);
  assert.equal(legacyParsed.trades[0].sellFees, null);

  const csv = tradesToCsv([feeTrade]);
  const [headerLine, rowLine] = csv.split('\n');
  assert.equal(headerLine.split(',').length, 23);
  assert.ok(headerLine.includes('Total Spend (USD)'));
  assert.ok(headerLine.includes('Break-Even Sell Price (USD)'));
  assert.ok(headerLine.includes('Clean Profit (USD)'));
  assert.ok(rowLine.includes('1510.00'));
  assert.ok(rowLine.includes('305.00'));
  assert.ok(rowLine.includes('-5.00'));
});

test('profit calculator simulates full/partial exits with pro-rata fees, reverse profit goals, and scenario ladder', () => {
  // Full exit on 5 sh bought @ $310.01 with $12.50 buy + $12.50 sell fees, simulated at $365.81
  const full = simulateSellProfit({
    buyPrice: 310.01,
    totalShares: 5,
    sellPrice: 365.81,
    buyFees: 12.5,
    sellFees: 12.5,
  });
  assert.ok(full);
  assert.equal(full.isPartialSell, false);
  assert.equal(full.stockCost, 1550.05);
  assert.equal(full.totalSpend, 1562.55);
  assert.equal(full.grossProceeds, 1829.05);
  assert.equal(full.netProceeds, 1816.55);
  assert.equal(full.grossProfit, 279);
  assert.equal(full.cleanProfit, 254);
  assert.equal(full.breakEvenSellPrice, 315.01);
  assert.equal(full.isAboveBreakEven, true);
  assert.equal(full.cushionAboveBreakEvenPerShare, 50.8);

  // Partial exit (50% = 2.5 of 5 sh) prorates buy fees ($12.50 -> $6.25) while applying full sell fee ($12.50)
  const half = simulateSellProfit({
    buyPrice: 310,
    totalShares: 5,
    sellShares: 2.5,
    sellPrice: 314,
    buyFees: 12.5,
    sellFees: 12.5,
  });
  assert.ok(half);
  assert.equal(half.isPartialSell, true);
  assert.equal(half.effectiveShares, 2.5);
  assert.equal(half.allocatedBuyFees, 6.25);
  assert.equal(half.appliedSellFees, 12.5);
  assert.equal(half.totalSpend, 781.25); // 775 + 6.25
  assert.equal(half.netProceeds, 772.5); // 785 - 12.5
  assert.equal(half.cleanProfit, -8.75); // Gross +$10, but net -$8.75 after $18.75 fees!
  assert.equal(half.breakEvenSellPrice, 317.5); // (775 + 18.75) / 2.5 = 317.50
  assert.equal(half.isAboveBreakEven, false);
  assert.equal(half.gapToBreakEvenPerShare, 3.5);

  // Reverse goal solver: minimum price to earn >= $500 clean profit on 3 shares bought @ $100 with $5 + $5 fees
  // (300 + 5 + 5 + 500) / 3 = 270.00 exactly; for $250 -> (300 + 10 + 250) / 3 = 186.666... -> $186.67
  assert.equal(calculateRequiredSellPriceForProfit(100, 3, 500, 5, 5), 270);
  const req250 = calculateRequiredSellPriceForProfit(100, 3, 250, 5, 5);
  assert.equal(req250, 186.67);
  const verify250 = simulateSellProfit({
    buyPrice: 100,
    totalShares: 3,
    sellPrice: req250!,
    buyFees: 5,
    sellFees: 5,
  });
  assert.ok(verify250 && verify250.cleanProfit >= 250);

  // Scenario ladder sorts ascending, deduplicates identical prices preferring semantic labels
  const rows = buildSellPriceScenarios({
    buyPrice: 100,
    totalShares: 10,
    buyFees: 10,
    sellFees: 10,
    livePrice: 110, // collides with +10% -> must keep 'Live price' label!
    targetSellPrice: 130,
  });
  assert.ok(rows.length >= 6);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].sellPrice > rows[i - 1].sellPrice);
  }
  const at110 = rows.filter((r) => Math.abs(r.sellPrice - 110) < 0.01);
  assert.equal(at110.length, 1);
  assert.equal(at110[0].label, 'Live price');
  assert.equal(rows[0].label, 'Break-even');
  assert.equal(rows[0].sellPrice, 102);
  assert.equal(rows[0].cleanProfit, 0);

  // Invalid inputs return null / empty safely
  assert.equal(simulateSellProfit({ buyPrice: 0, totalShares: 5, sellPrice: 100 }), null);
  assert.equal(calculateRequiredSellPriceForProfit(100, 0, 100), null);
  assert.deepEqual(buildSellPriceScenarios({ buyPrice: -5, totalShares: 10 }), []);
});

test('watchlist price alerts infer dip/breakout direction, respect cooldown, re-arm on target edit & prune non-watching', () => {
  const now = Date.UTC(2026, 11, 16, 16, 0, 0);

  assert.equal(inferWatchlistAlertDirection(210, 225), 'at_or_below');
  assert.equal(inferWatchlistAlertDirection(240, 225), 'at_or_above');
  assert.equal(inferWatchlistAlertDirection(210, null), 'at_or_below');
  assert.equal(isPriceAlertHit(209.5, 210, 'at_or_below'), true);
  assert.equal(isPriceAlertHit(210.5, 210, 'at_or_below'), false);
  assert.equal(isPriceAlertHit(241, 240, 'at_or_above'), true);
  assert.equal(describePriceAlertCondition(210, 'at_or_below'), '≤ $210.00');
  assert.equal(describePriceAlertCondition(240, 'at_or_above'), '≥ $240.00');

  const mkWatch = (
    id: string,
    symbol: string,
    target: number,
    refMarket: number,
    reminderEnabled = true
  ): Trade => ({
    id,
    symbol,
    companyName: symbol,
    buyAt: now,
    buyPrice: target,
    marketPriceAtBuy: refMarket,
    priceSource: 'manual',
    shares: null,
    buyReason: 'Waiting for pullback to target entry',
    thesisTags: ['Dip Buy'],
    estimatedSellAt: now + 90 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: target * 1.2,
    exitCondition: null,
    reminderEnabled,
    reminderId: null,
    status: 'watching',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now,
    updatedAt: now,
  });

  const amznDip = mkWatch('w_amzn', 'AMZN', 210, 225, true); // at_or_below
  const nvdaBreak = mkWatch('w_nvda', 'NVDA', 160, 145, true); // at_or_above
  const muted = mkWatch('w_muted', 'TSLA', 300, 320, false); // alerts off

  // 1. Neither hit yet -> 0 triggered, 2 states armed
  const eval1 = evaluateWatchlistPriceAlerts(
    [amznDip, nvdaBreak, muted],
    {
      AMZN: { symbol: 'AMZN', price: 220, previousClose: 222, change: -2, changePercent: -0.9, marketTime: now, currency: 'USD' },
      NVDA: { symbol: 'NVDA', price: 150, previousClose: 148, change: 2, changePercent: 1.35, marketTime: now, currency: 'USD' },
      TSLA: { symbol: 'TSLA', price: 290, previousClose: 310, change: -20, changePercent: -6.45, marketTime: now, currency: 'USD' },
    },
    {},
    now
  );
  assert.equal(eval1.triggered.length, 0);
  assert.equal(Object.keys(eval1.nextStates).length, 2);
  assert.equal(eval1.nextStates.w_amzn.direction, 'at_or_below');
  assert.equal(eval1.nextStates.w_nvda.direction, 'at_or_above');

  // 2. Both AMZN drops to $208 and NVDA rises to $161 -> both fire once!
  const eval2 = evaluateWatchlistPriceAlerts(
    [amznDip, nvdaBreak, muted],
    {
      AMZN: { symbol: 'AMZN', price: 208, previousClose: 220, change: -12, changePercent: -5.45, marketTime: now + 60_000, currency: 'USD' },
      NVDA: { symbol: 'NVDA', price: 161, previousClose: 150, change: 11, changePercent: 7.33, marketTime: now + 60_000, currency: 'USD' },
    },
    eval1.nextStates,
    now + 60_000
  );
  assert.equal(eval2.triggered.length, 2);
  const notif = formatPriceAlertNotification(eval2.triggered[0]);
  assert.match(notif.title, /AMZN Hit Your Target \(\$210\.00\)/);
  assert.match(notif.body, /dropped to \$208\.00/);

  // 3. 15 minutes later still at $207 -> cooldown prevents duplicate spam!
  const eval3 = evaluateWatchlistPriceAlerts(
    [amznDip, nvdaBreak],
    {
      AMZN: { symbol: 'AMZN', price: 207, previousClose: 220, change: -13, changePercent: -5.9, marketTime: now + 16 * 60_000, currency: 'USD' },
      NVDA: { symbol: 'NVDA', price: 162, previousClose: 150, change: 12, changePercent: 8, marketTime: now + 16 * 60_000, currency: 'USD' },
    },
    eval2.nextStates,
    now + 16 * 60_000
  );
  assert.equal(eval3.triggered.length, 0);

  // 4. Editing AMZN target entry from $210 to $205 automatically re-arms; then hitting $204 fires!
  const amznLowered = { ...amznDip, buyPrice: 205 };
  const eval4 = evaluateWatchlistPriceAlerts(
    [amznLowered],
    {
      AMZN: { symbol: 'AMZN', price: 204, previousClose: 207, change: -3, changePercent: -1.45, marketTime: now + 20 * 60_000, currency: 'USD' },
    },
    eval3.nextStates,
    now + 20 * 60_000
  );
  assert.equal(eval4.triggered.length, 1);
  assert.equal(eval4.triggered[0].targetPrice, 205);
  assert.equal(eval4.nextStates.w_nvda, undefined); // Pruned cleanly when removed
});

test('moomoo parser, multi-fill grouping, fee attachment, reconciliation & OAuth callback parsing stay exact', () => {
  // Symbol filtering: US stocks/ETFs/class shares only (skips MY/HK/SG & options)
  assert.equal(parseMoomooUsSymbol('US.AAPL'), 'AAPL');
  assert.equal(parseMoomooUsSymbol('US.BRK.B'), 'BRK-B');
  assert.equal(parseMoomooUsSymbol('MY.1155'), null);
  assert.equal(parseMoomooUsSymbol('HK.00700'), null);
  assert.equal(parseMoomooUsSymbol('US.AAPL261218C00250000'), null);

  // Microseconds -> ms timestamp conversion
  const sampleMs = Date.UTC(2026, 11, 15, 15, 30, 0);
  assert.equal(parseMoomooTimestampMs(sampleMs * 1000), sampleMs);
  assert.equal(parseMoomooTimestampMs(String(sampleMs * 1000)), sampleMs);
  assert.equal(parseMoomooTimestampMs(Math.floor(sampleMs / 1000)), sampleMs);

  // Account label formatting for Moomoo MY
  assert.equal(
    formatMoomooAccountLabel({
      accountId: '7583920193847562',
      securityFirm: 7,
      accountType: 2,
      simAccType: 0,
    }),
    'Moomoo MY Margin (••7562)'
  );

  // Multi-fill grouping computes weighted avg price & attaches exact USD fee
  const grouped = groupMoomooFillsByOrder(
    [
      {
        trd_side: 'BUY',
        deal_id: 'd1',
        order_id: 'ord_nvda',
        code: 'US.NVDA',
        stock_name: 'NVIDIA Corp',
        qty: '4',
        price: '140.00',
        create_time: sampleMs * 1000,
        status: 'OK',
      },
      {
        trd_side: 'BUY',
        deal_id: 'd2',
        order_id: 'ord_nvda',
        code: 'US.NVDA',
        stock_name: 'NVIDIA Corp',
        qty: '6',
        price: '145.00',
        create_time: (sampleMs + 5000) * 1000,
        status: 'OK',
      },
      {
        trd_side: 'BUY',
        deal_id: 'd3',
        order_id: 'ord_my',
        code: 'MY.1155', // non-US -> skipped
        qty: '100',
        price: '10.50',
        create_time: sampleMs * 1000,
        status: 'OK',
      },
      {
        trd_side: 'SELL',
        deal_id: 'd4',
        order_id: 'ord_aapl_part',
        code: 'US.AAPL',
        stock_name: 'Apple Inc.',
        qty: '2',
        price: '330.00',
        create_time: (sampleMs + 60_000) * 1000,
        status: 'OK',
      },
      {
        trd_side: 'BUY',
        deal_id: 'd5',
        order_id: 'ord_msft_watch',
        code: 'US.MSFT',
        stock_name: 'Microsoft',
        qty: '3',
        price: '395.00',
        create_time: (sampleMs + 120_000) * 1000,
        status: 'OK',
      },
    ],
    {
      ord_nvda: 3.88,
      ord_aapl_part: 2.15,
      ord_msft_watch: 1.99,
    }
  );
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].orderId, 'ord_nvda');
  assert.equal(grouped[0].qty, 10);
  assert.equal(grouped[0].avgPrice, 143); // (4*140 + 6*145) / 10 = 143
  assert.equal(grouped[0].feeUsd, 3.88);

  // Reconciliation: converts MSFT watchlist, creates NVDA buy, partial-sells AAPL with pro-rata buy fees, imports older SPY position
  const existingOpenAapl: Trade = {
    id: 'trd_open_aapl',
    symbol: 'AAPL',
    companyName: 'Apple Inc.',
    buyAt: sampleMs - 10 * DAY_MS,
    buyPrice: 300,
    marketPriceAtBuy: 300,
    priceSource: 'manual',
    shares: 5,
    buyFees: 10,
    sellFees: null,
    buyReason: 'Core compounder',
    thesisTags: ['Long-Term Compounder'],
    estimatedSellAt: sampleMs + 90 * DAY_MS,
    estimatedSellLabel: '3 months',
    targetSellPrice: 360,
    exitCondition: null,
    reminderEnabled: true,
    reminderId: null,
    status: 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: sampleMs - 10 * DAY_MS,
    updatedAt: sampleMs - 10 * DAY_MS,
  };
  const existingWatchMsft: Trade = {
    ...existingOpenAapl,
    id: 'trd_watch_msft',
    symbol: 'MSFT',
    companyName: 'Microsoft',
    buyPrice: 395,
    shares: null,
    buyFees: null,
    buyReason: 'Cloud dip buy thesis',
    status: 'watching',
  };

  const plan = buildMoomooSyncPlan({
    existingTrades: [existingOpenAapl, existingWatchMsft],
    syncedOrderIds: [],
    groupedOrders: grouped,
    positions: [
      { code: 'US.AAPL', stock_name: 'Apple Inc.', qty: '3', cost_price: '300.00' }, // already open -> skipped
      { code: 'US.SPY', stock_name: 'SPDR S&P 500', qty: '4', cost_price: '580.25' }, // older >90d -> imported
    ],
    includePositions: true,
    nowMs: sampleMs,
  });

  assert.equal(plan.newBuys.length, 1);
  assert.equal(plan.newBuys[0].symbol, 'NVDA');
  assert.equal(plan.newBuys[0].buyFees, 3.88);
  assert.equal(isMoomooPlaceholderReason(plan.newBuys[0].buyReason), true);

  assert.equal(plan.watchlistConversions.length, 1);
  assert.equal(plan.watchlistConversions[0].tradeId, 'trd_watch_msft');
  assert.equal(plan.watchlistConversions[0].buyFees, 1.99);

  assert.equal(plan.partialSells.length, 1);
  assert.equal(plan.partialSells[0].remainingShares, 3); // 5 - 2
  assert.equal(plan.partialSells[0].remainingBuyFees, 6); // $10 * (3/5) = $6
  assert.equal(plan.partialSells[0].sellFees, 2.15);

  assert.equal(plan.importedPositions.length, 1);
  assert.equal(plan.importedPositions[0].symbol, 'SPY');

  // Re-running with newlySyncedOrderIds skips all 3 orders idempotently
  const repeat = buildMoomooSyncPlan({
    existingTrades: [existingOpenAapl],
    syncedOrderIds: plan.newlySyncedOrderIds,
    groupedOrders: grouped,
    nowMs: sampleMs,
  });
  assert.equal(repeat.newBuys.length, 0);
  assert.equal(repeat.skippedOrderIds.length, 3);

  // Callback URL & raw code parsing
  const fromUrl = parseOAuthCallbackInput(
    'https://mikey1819.github.io/hold-my-stock/moomoo-callback.html?code=abc123&state=xyz789'
  );
  assert.equal(fromUrl.code, 'abc123');
  assert.equal(fromUrl.state, 'xyz789');
  assert.equal(fromUrl.error, null);

  const fromRaw = parseOAuthCallbackInput('raw_code_999');
  assert.equal(fromRaw.code, 'raw_code_999');
  assert.equal(fromRaw.state, null);

  const fromErr = parseOAuthCallbackInput('?error=access_denied&error_description=User+cancelled');
  assert.equal(fromErr.error, 'access_denied');
  assert.equal(fromErr.errorDescription, 'User cancelled');
});
