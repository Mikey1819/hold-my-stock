import type { StockEvent, StockNewsItem, Trade } from '../types/trade';
import { formatDateShort } from '../utils/format';
import { normalizeUsTicker, toNasdaqTicker } from '../utils/pricing';
import { parseYahooRss } from '../utils/rss';
import { httpGetJson, httpGetJsonWithRetry, httpGetText } from './http';

const CACHE_TTL_MS = 5 * 60 * 1000;
const newsCache = new Map<string, { data: StockNewsItem[]; fetchedAt: number }>();
const eventsCache = new Map<string, { data: StockEvent[]; fetchedAt: number }>();

const DAY_MS = 24 * 60 * 60 * 1000;

const MONTH_NAMES: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

export function parseUsCalendarDate(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toUpperCase() === 'N/A') return null;

  // Match MM/DD/YYYY
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const month = Number(slashMatch[1]) - 1;
    const day = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    const ms = Date.UTC(year, month, day, 12, 0, 0);
    return Number.isFinite(ms) ? ms : null;
  }

  // Match "Feb 4, 2027" / "January 14, 2027" timezone-safely
  const textMatch = trimmed.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (textMatch) {
    const month = MONTH_NAMES[textMatch[1].toLowerCase()];
    if (month !== undefined) {
      const day = Number(textMatch[2]);
      const year = Number(textMatch[3]);
      const ms = Date.UTC(year, month, day, 12, 0, 0);
      return Number.isFinite(ms) ? ms : null;
    }
  }

  // Match YYYY-MM-DD
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const ms = Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 12, 0, 0);
    return Number.isFinite(ms) ? ms : null;
  }

  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
  }

  return null;
}

export interface NasdaqEarningsPayload {
  data?: {
    reportText?: string | null;
    heading?: string | null;
    announcement?: string | null;
  } | null;
}

export function parseNasdaqEarnings(
  symbol: string,
  payload: NasdaqEarningsPayload,
  nowMs: number = Date.now()
): StockEvent | null {
  const data = payload?.data;
  if (!data) return null;

  const sym = symbol.toUpperCase();
  const announcement = data.announcement ?? '';
  const reportText = data.reportText ?? '';

  // Try extracting date from announcement "Earnings announcement* for AAPL: Feb 4, 2027"
  let dateMs: number | null = null;
  const colonIdx = announcement.lastIndexOf(':');
  if (colonIdx !== -1) {
    const candidate = announcement.slice(colonIdx + 1).trim();
    dateMs = parseUsCalendarDate(candidate);
  }

  // Fallback: extract MM/DD/YYYY from reportText
  if (dateMs === null) {
    const dateMatch = reportText.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/);
    if (dateMatch) {
      dateMs = parseUsCalendarDate(dateMatch[1]);
    }
  }

  if (dateMs === null) return null;

  // Ignore earnings dates more than 1 day in the past
  if (dateMs < nowMs - DAY_MS) return null;

  const isEstimated =
    /estimated to report|derived from an algorithm|\*/i.test(announcement + ' ' + reportText);

  const timingMatch = reportText.match(/(before market open|after market close)/i);
  const epsMatch = reportText.match(/consensus EPS forecast[^$]*(\$[-+]?\d+(?:\.\d+)?)/i);

  const parts: string[] = [];
  if (timingMatch) {
    parts.push(timingMatch[1].replace(/^./, (c) => c.toUpperCase()));
  }
  if (epsMatch) {
    parts.push(`Est. EPS ${epsMatch[1]}`);
  }
  if (isEstimated && parts.length === 0) {
    parts.push('Estimated earnings date');
  }

  return {
    id: `earn_${sym}_${dateMs}`,
    symbol: sym,
    kind: 'earnings',
    title: `${sym} Earnings Report`,
    dateMs,
    dateDisplay: formatDateShort(dateMs),
    subtitle: parts.join(' · ') || 'Upcoming quarterly earnings',
    isEstimated,
  };
}

export interface NasdaqDividendsPayload {
  data?: {
    exDividendDate?: string | null;
    dividendPaymentDate?: string | null;
    yield?: string | null;
    annualizedDividend?: string | number | null;
  } | null;
}

export function parseNasdaqDividends(
  symbol: string,
  payload: NasdaqDividendsPayload,
  nowMs: number = Date.now()
): StockEvent[] {
  const data = payload?.data;
  if (!data) return [];

  const sym = symbol.toUpperCase();
  const events: StockEvent[] = [];

  const yieldText =
    data.yield && data.yield !== 'N/A' ? `Yield ${data.yield}` : null;
  const annualText =
    data.annualizedDividend && String(data.annualizedDividend) !== 'N/A'
      ? `$${String(data.annualizedDividend).replace(/^\$/, '')}/yr`
      : null;
  const divSummary = [yieldText, annualText].filter(Boolean).join(' · ');

  const exMs = parseUsCalendarDate(data.exDividendDate);
  if (exMs !== null && exMs >= nowMs - DAY_MS) {
    events.push({
      id: `exdiv_${sym}_${exMs}`,
      symbol: sym,
      kind: 'ex_dividend',
      title: `${sym} Ex-Dividend Date`,
      dateMs: exMs,
      dateDisplay: formatDateShort(exMs),
      subtitle: divSummary || 'Must hold before this date for dividend',
    });
  }

  const payMs = parseUsCalendarDate(data.dividendPaymentDate);
  if (payMs !== null && payMs >= nowMs - DAY_MS) {
    events.push({
      id: `divpay_${sym}_${payMs}`,
      symbol: sym,
      kind: 'dividend_pay',
      title: `${sym} Dividend Payout`,
      dateMs: payMs,
      dateDisplay: formatDateShort(payMs),
      subtitle: divSummary || 'Scheduled dividend payment',
    });
  }

  return events;
}

interface NasdaqNewsResponse {
  data?: {
    rows?: {
      id?: number | string;
      title?: string;
      description?: string;
      url?: string;
      publisher?: string;
      created?: string;
    }[];
  };
}

export async function fetchStockNews(
  symbol: string,
  limit = 8,
  forceRefresh = false
): Promise<StockNewsItem[]> {
  const sym = normalizeUsTicker(symbol);
  const nasdaqSym = toNasdaqTicker(sym);
  const cached = newsCache.get(sym);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data.slice(0, limit);
  }

  let items: StockNewsItem[] = [];

  // Primary: Yahoo Finance per-ticker RSS
  try {
    const rssUrl = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(
      sym
    )}&region=US&lang=en-US`;
    const xml = await httpGetText(rssUrl);
    items = parseYahooRss(xml, sym, Math.max(limit, 10));
  } catch {
    items = [];
  }

  // Fallback: Nasdaq per-symbol news
  if (items.length === 0) {
    try {
      const nasdaqUrl = `https://api.nasdaq.com/api/news/topic/articlebysymbol?q=${encodeURIComponent(
        nasdaqSym
      )}|stocks&offset=0&limit=${Math.max(limit, 8)}&fallback=false`;
      const json = await httpGetJson<NasdaqNewsResponse>(nasdaqUrl);
      for (const row of json.data?.rows ?? []) {
        if (!row.title || !row.url) continue;
        const link = row.url.startsWith('http')
          ? row.url
          : `https://www.nasdaq.com${row.url}`;
        const parsed = row.created ? Date.parse(row.created) : Date.now();
        items.push({
          id: `nasdaq_${sym}_${row.id ?? row.url}`,
          symbol: sym,
          title: row.title.trim(),
          summary: (row.description ?? '').trim(),
          link,
          publisher: row.publisher || 'Nasdaq',
          publishedAt: Number.isFinite(parsed) ? parsed : Date.now(),
        });
      }
    } catch {
      // Leave empty if both sources fail
    }
  }

  newsCache.set(sym, { data: items, fetchedAt: Date.now() });
  return items.slice(0, limit);
}

export async function fetchStockUpcomingEvents(
  symbol: string,
  forceRefresh = false
): Promise<StockEvent[]> {
  const sym = normalizeUsTicker(symbol);
  const nasdaqSym = toNasdaqTicker(sym);
  const cached = eventsCache.get(sym);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const events: StockEvent[] = [];

  // Query Nasdaq earnings then dividends sequentially with automatic retry on transient Akamai drops
  try {
    const earnPayload = await httpGetJsonWithRetry<NasdaqEarningsPayload>(
      `https://api.nasdaq.com/api/analyst/${encodeURIComponent(nasdaqSym)}/earnings-date`,
      7000,
      1
    );
    const earnEvent = parseNasdaqEarnings(sym, earnPayload);
    if (earnEvent) events.push(earnEvent);
  } catch {
    // Continue even if earnings endpoint fails or times out
  }

  try {
    let divPayload = await httpGetJsonWithRetry<NasdaqDividendsPayload>(
      `https://api.nasdaq.com/api/quote/${encodeURIComponent(nasdaqSym)}/dividends?assetclass=stocks`,
      7000,
      1
    );
    // Nasdaq returns data: null for ETFs (SPY, QQQ, VOO, SCHD) under assetclass=stocks; retry with assetclass=etf
    if (!divPayload?.data) {
      divPayload = await httpGetJsonWithRetry<NasdaqDividendsPayload>(
        `https://api.nasdaq.com/api/quote/${encodeURIComponent(nasdaqSym)}/dividends?assetclass=etf`,
        7000,
        0
      );
    }
    events.push(...parseNasdaqDividends(sym, divPayload));
  } catch {
    // Continue even if dividends endpoint fails or times out
  }

  events.sort((a, b) => a.dateMs - b.dateMs);
  eventsCache.set(sym, { data: events, fetchedAt: Date.now() });
  return events;
}

export function getTrackedTradesForRadar(trades: Trade[]): Trade[] {
  return trades.filter(
    (t) => t.status === 'open' || t.status === 'watching' || t.reminderEnabled
  );
}

export function buildUnifiedEventsForTrades(
  trades: Trade[],
  externalBySymbol: Record<string, StockEvent[]>,
  nowMs: number = Date.now()
): StockEvent[] {
  const tracked = getTrackedTradesForRadar(trades);
  const events: StockEvent[] = [];

  // Map symbol -> earliest estimatedSellAt among tracked trades
  const earliestSellBySymbol = new Map<string, number>();

  for (const trade of tracked) {
    const sym = trade.symbol.toUpperCase();
    // Only open holdings generate planned-sell milestones; watching items still get earnings/dividend/news tracking
    if (trade.status === 'watching') continue;

    const prev = earliestSellBySymbol.get(sym);
    if (prev === undefined || trade.estimatedSellAt < prev) {
      earliestSellBySymbol.set(sym, trade.estimatedSellAt);
    }

    events.push({
      id: `sell_${trade.id}`,
      symbol: sym,
      kind: 'estimated_sell',
      title: `${sym} Planned Sell Date`,
      dateMs: trade.estimatedSellAt,
      dateDisplay: formatDateShort(trade.estimatedSellAt),
      subtitle: trade.estimatedSellLabel
        ? `${trade.estimatedSellLabel}${trade.reminderEnabled ? ' · Alert on' : ''}`
        : trade.reminderEnabled
          ? 'Sell reminder enabled'
          : 'Your target exit date',
      tradeId: trade.id,
    });
  }

  const seenSymbols = new Set(tracked.map((t) => t.symbol.toUpperCase()));
  for (const sym of seenSymbols) {
    const ext = externalBySymbol[sym] ?? [];
    const earliestSell = earliestSellBySymbol.get(sym);
    for (const ev of ext) {
      const beforeEstimatedSell =
        earliestSell !== undefined && ev.dateMs >= nowMs - DAY_MS && ev.dateMs <= earliestSell;
      events.push({
        ...ev,
        beforeEstimatedSell,
      });
    }
  }

  return events.sort((a, b) => a.dateMs - b.dateMs);
}

export async function fetchRadarBundle(
  trades: Trade[],
  forceRefresh = false
): Promise<{
  symbols: string[];
  events: StockEvent[];
  news: StockNewsItem[];
  externalBySymbol: Record<string, StockEvent[]>;
  newsBySymbol: Record<string, StockNewsItem[]>;
  hasLiveData: boolean;
}> {
  const tracked = getTrackedTradesForRadar(trades);
  const symbols = Array.from(new Set(tracked.map((t) => t.symbol.toUpperCase()))).sort();

  if (symbols.length === 0) {
    return {
      symbols: [],
      events: [],
      news: [],
      externalBySymbol: {},
      newsBySymbol: {},
      hasLiveData: false,
    };
  }

  // Fetch RSS news in parallel, while pacing Nasdaq calendar requests per symbol
  const newsPromise = Promise.allSettled(
    symbols.map((sym) => fetchStockNews(sym, 5, forceRefresh))
  );

  const externalBySymbol: Record<string, StockEvent[]> = {};
  let hasLiveEvents = false;
  for (const sym of symbols) {
    try {
      const symEvents = await fetchStockUpcomingEvents(sym, forceRefresh);
      externalBySymbol[sym] = symEvents;
      if (symEvents.length > 0) hasLiveEvents = true;
    } catch {
      externalBySymbol[sym] = [];
    }
  }

  const newsSettled = await newsPromise;

  const newsBySymbol: Record<string, StockNewsItem[]> = {};
  const allNews: StockNewsItem[] = [];
  const seenLinks = new Set<string>();
  symbols.forEach((sym, i) => {
    const res = newsSettled[i];
    if (res.status === 'fulfilled') {
      newsBySymbol[sym] = res.value;
      for (const item of res.value) {
        const key = `${item.symbol}::${item.link}`;
        if (!seenLinks.has(key)) {
          seenLinks.add(key);
          allNews.push(item);
        }
      }
    } else {
      newsBySymbol[sym] = [];
    }
  });

  allNews.sort((a, b) => b.publishedAt - a.publishedAt);

  return {
    symbols,
    events: buildUnifiedEventsForTrades(tracked, externalBySymbol),
    news: allNews,
    externalBySymbol,
    newsBySymbol,
    hasLiveData: hasLiveEvents || allNews.length > 0,
  };
}
