import type {
  HistoricalPriceLookup,
  QuoteSnapshot,
  StockSearchResult,
} from '../types/trade';
import {
  CHART_RANGES,
  type ChartRange,
  type PricePoint,
} from '../utils/chartSeries';
import { formatCurrency, formatDateShort, formatTimeShort } from '../utils/format';
import {
  type ChartIntervalChoice,
  findNearestCandle,
  normalizeUsTicker,
  roundPrice,
  selectChartInterval,
} from '../utils/pricing';
import { httpGetJson } from './http';

const US_EXCHANGE_CODES = new Set([
  'NMS',
  'NYQ',
  'NGM',
  'NCM',
  'ASE',
  'PCX',
  'BTS',
  'NAS',
  'NYS',
  'BATS',
]);

const US_EXCHANGE_LABELS = new Set([
  'NASDAQ',
  'NYSE',
  'NYSEArca',
  'NYSE American',
  'NYSE MKT',
  'Cboe US',
  'BATS',
]);

const QUOTE_CACHE_TTL_MS = 60 * 1000;
const HISTORY_CACHE_TTL_MS = 5 * 60 * 1000;
const quoteCache = new Map<string, { data: QuoteSnapshot; fetchedAt: number }>();
const historyCache = new Map<string, { data: PricePoint[]; fetchedAt: number }>();

const fetchJson = httpGetJson;

interface YahooSearchResponse {
  quotes?: {
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchange?: string;
    exchDisp?: string;
    quoteType?: string;
  }[];
}

export async function searchUsStocks(query: string): Promise<StockSearchResult[]> {
  const trimmed = query.trim().replace(/^\$+/, '');
  if (!trimmed) return [];
  const searchTerm = /^[A-Za-z]{1,5}[./][A-Za-z]$/.test(trimmed)
    ? normalizeUsTicker(trimmed)
    : trimmed;

  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
    searchTerm
  )}&quotesCount=12&newsCount=0`;
  const data = await fetchJson<YahooSearchResponse>(url);

  const seen = new Set<string>();
  const results: StockSearchResult[] = [];

  for (const q of data.quotes ?? []) {
    const symbol = q.symbol?.trim().toUpperCase();
    if (!symbol || seen.has(symbol)) continue;
    // Skip non-US suffixes like .SI, .HK, .L, etc., and ensure equity or ETF
    if (symbol.includes('.') && !symbol.endsWith('.A') && !symbol.endsWith('.B')) continue;
    const quoteType = q.quoteType ?? '';
    if (quoteType !== 'EQUITY' && quoteType !== 'ETF') continue;

    const exchange = q.exchange ?? '';
    const exchDisp = q.exchDisp ?? exchange;
    if (!US_EXCHANGE_CODES.has(exchange) && !US_EXCHANGE_LABELS.has(exchDisp)) {
      continue;
    }

    seen.add(symbol);
    results.push({
      symbol,
      name: q.longname || q.shortname || symbol,
      exchange: exchDisp || exchange || 'US',
      type: quoteType,
    });
    if (results.length >= 8) break;
  }

  return results;
}

interface YahooChartResponse {
  chart?: {
    result?: {
      meta?: {
        symbol?: string;
        currency?: string;
        longName?: string;
        shortName?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: {
          open?: (number | null)[];
          high?: (number | null)[];
          low?: (number | null)[];
          close?: (number | null)[];
        }[];
      };
    }[];
    error?: { code?: string; description?: string } | null;
  };
}

export async function fetchQuote(
  symbol: string,
  forceRefresh = false
): Promise<QuoteSnapshot> {
  const sym = normalizeUsTicker(symbol);
  const cached = quoteCache.get(sym);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < QUOTE_CACHE_TTL_MS) {
    return cached.data;
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    sym
  )}?range=1d&interval=5m&includePrePost=true`;
  const data = await fetchJson<YahooChartResponse>(url);
  const result = data.chart?.result?.[0];
  const meta = result?.meta;

  if (!meta || typeof meta.regularMarketPrice !== 'number') {
    throw new Error(`No quote available for ${sym}`);
  }

  const price = roundPrice(meta.regularMarketPrice);
  const prevClose =
    typeof meta.chartPreviousClose === 'number'
      ? meta.chartPreviousClose
      : typeof meta.previousClose === 'number'
        ? meta.previousClose
        : null;
  const change = prevClose !== null ? roundPrice(price - prevClose) : null;
  const changePercent =
    prevClose !== null && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : null;

  const snapshot: QuoteSnapshot = {
    symbol: sym,
    price,
    previousClose: prevClose !== null ? roundPrice(prevClose) : null,
    change,
    changePercent,
    marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : null,
    currency: meta.currency ?? 'USD',
    companyName: meta.longName || meta.shortName,
  };

  quoteCache.set(sym, { data: snapshot, fetchedAt: Date.now() });
  return snapshot;
}

export async function fetchQuotes(
  symbols: string[],
  forceRefresh = false
): Promise<Record<string, QuoteSnapshot>> {
  const unique = Array.from(
    new Set(symbols.map((s) => normalizeUsTicker(s)).filter(Boolean))
  );
  const settled = await Promise.allSettled(
    unique.map((sym) => fetchQuote(sym, forceRefresh))
  );
  const map: Record<string, QuoteSnapshot> = {};
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      map[res.value.symbol] = res.value;
    }
  }
  return map;
}

async function fetchChartWindow(
  symbol: string,
  period1Sec: number,
  period2Sec: number,
  interval: Exclude<ChartIntervalChoice, 'live'>
) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?period1=${period1Sec}&period2=${period2Sec}&interval=${interval}&includePrePost=true`;
  const data = await fetchJson<YahooChartResponse>(url);
  const result = data.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0];
  return {
    meta: result?.meta,
    candles: {
      timestampsSec: timestamps,
      opens: quote?.open ?? [],
      highs: quote?.high ?? [],
      lows: quote?.low ?? [],
      closes: quote?.close ?? [],
    },
  };
}

const DAY_SEC = 24 * 60 * 60;

export async function fetchPriceAtTimestamp(
  symbol: string,
  buyAtMs: number,
  nowMs: number = Date.now()
): Promise<HistoricalPriceLookup> {
  const sym = normalizeUsTicker(symbol);
  const choice = selectChartInterval(buyAtMs, nowMs);

  if (choice === 'live') {
    const quote = await fetchQuote(sym, true);
    return {
      symbol: sym,
      price: quote.price,
      source: 'auto_live',
      matchedTimestamp: quote.marketTime ?? nowMs,
      requestedTimestamp: buyAtMs,
      intervalUsed: 'live',
      dayLow: null,
      dayHigh: null,
      isExactMarketHours: true,
      note: 'Live US market price',
    };
  }

  const targetSec = Math.floor(buyAtMs / 1000);
  const nowSec = Math.floor(nowMs / 1000);

  const lookbackDays =
    choice === '1m' ? 4 : choice === '15m' ? 5 : choice === '60m' ? 7 : 10;
  const lookaheadDays = choice === '1m' ? 1 : choice === '15m' ? 2 : 4;

  // Keep 1m window strictly within Yahoo's 7-day rolling limit
  const minAllowedSec = choice === '1m' ? nowSec - 6 * DAY_SEC - 18 * 3600 : 0;
  const p1 = Math.max(minAllowedSec, targetSec - lookbackDays * DAY_SEC);
  const p2 = Math.min(nowSec, targetSec + lookaheadDays * DAY_SEC);

  let usedInterval: Exclude<ChartIntervalChoice, 'live'> = choice;
  let matched = null;

  try {
    const windowData = await fetchChartWindow(sym, p1, p2, choice);
    matched = findNearestCandle(windowData.candles, buyAtMs, choice);
  } catch {
    matched = null;
  }

  // Fallback to daily candles if intraday lookup returned nothing or failed
  if (!matched && choice !== '1d') {
    usedInterval = '1d';
    const dailyP1 = Math.max(0, targetSec - 12 * DAY_SEC);
    const dailyP2 = Math.min(nowSec, targetSec + 4 * DAY_SEC);
    const dailyData = await fetchChartWindow(sym, dailyP1, dailyP2, '1d');
    matched = findNearestCandle(dailyData.candles, buyAtMs, '1d');
  }

  if (!matched) {
    // Ultimate fallback: current live quote
    const quote = await fetchQuote(sym, false);
    return {
      symbol: sym,
      price: quote.price,
      source: 'auto_live',
      matchedTimestamp: quote.marketTime ?? nowMs,
      requestedTimestamp: buyAtMs,
      intervalUsed: 'live',
      dayLow: null,
      dayHigh: null,
      isExactMarketHours: false,
      note: 'Historical candle unavailable · using latest quote',
    };
  }

  const source = usedInterval === '1d' ? 'auto_daily' : 'auto_intraday';
  const rangeStr =
    matched.dayLow !== null && matched.dayHigh !== null
      ? ` · Range ${formatCurrency(matched.dayLow)}–${formatCurrency(matched.dayHigh)}`
      : '';

  let note: string;
  if (usedInterval === '1d') {
    note = `Daily close (${formatDateShort(matched.matchedTimestamp)})${rangeStr}`;
  } else if (matched.isExactMarketHours) {
    note = `${usedInterval} candle @ ${formatTimeShort(matched.matchedTimestamp)}${rangeStr}`;
  } else {
    note = `Market closed · nearest candle ${formatDateShort(
      matched.matchedTimestamp
    )}, ${formatTimeShort(matched.matchedTimestamp)}`;
  }

  return {
    symbol: sym,
    price: matched.price,
    source,
    matchedTimestamp: matched.matchedTimestamp,
    requestedTimestamp: buyAtMs,
    intervalUsed: usedInterval,
    dayLow: matched.dayLow,
    dayHigh: matched.dayHigh,
    isExactMarketHours: matched.isExactMarketHours,
    note,
  };
}

export async function fetchPriceHistory(
  symbol: string,
  range: ChartRange,
  forceRefresh = false
): Promise<PricePoint[]> {
  const sym = normalizeUsTicker(symbol);
  const cacheKey = `${sym}:${range}`;
  const cached = historyCache.get(cacheKey);
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < HISTORY_CACHE_TTL_MS
  ) {
    return cached.data;
  }

  const spec = CHART_RANGES.find((r) => r.id === range) ?? CHART_RANGES[1];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    sym
  )}?range=${spec.id}&interval=${spec.interval}`;

  const data = await fetchJson<YahooChartResponse>(url);
  const result = data.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const opens = result?.indicators?.quote?.[0]?.open ?? [];

  const points: PricePoint[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const sec = timestamps[i];
    const close = closes[i];
    const open = opens[i];
    const price =
      typeof close === 'number' && Number.isFinite(close)
        ? close
        : typeof open === 'number' && Number.isFinite(open)
          ? open
          : null;
    if (typeof sec === 'number' && price !== null && price > 0) {
      points.push({ tsMs: sec * 1000, price: roundPrice(price) });
    }
  }

  // Downsample gently if 1M hourly returns >140 points so SVG path stays snappy
  let sampled = points;
  if (points.length > 140) {
    const step = Math.ceil(points.length / 120);
    sampled = points.filter((_, idx) => idx % step === 0 || idx === points.length - 1);
  }

  historyCache.set(cacheKey, { data: sampled, fetchedAt: Date.now() });
  return sampled;
}
