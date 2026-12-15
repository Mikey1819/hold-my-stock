import type {
  QuoteSnapshot,
  StockEvent,
  StockNewsItem,
  Trade,
} from '../types/trade';
import { buildUnifiedEventsForTrades, getTrackedTradesForRadar } from '../services/newsAndEvents';
import { formatRelativeTime } from './format';

const DAY_MS = 24 * 60 * 60 * 1000;
export const CACHE_RETENTION_MS = 14 * DAY_MS;
export const MAX_CACHED_NEWS_PER_SYMBOL = 8;

export interface CachedQuotesBundle {
  quotes: Record<string, QuoteSnapshot>;
  savedAtBySymbol: Record<string, number>;
  updatedAt: number | null;
}

export interface CachedSymbolEvents {
  items: StockEvent[];
  updatedAt: number;
}

export interface CachedSymbolNews {
  items: StockNewsItem[];
  updatedAt: number;
}

export interface MarketIntelCache {
  eventsBySymbol: Record<string, CachedSymbolEvents>;
  newsBySymbol: Record<string, CachedSymbolNews>;
}

export function emptyQuotesBundle(): CachedQuotesBundle {
  return { quotes: {}, savedAtBySymbol: {}, updatedAt: null };
}

export function emptyMarketIntelCache(): MarketIntelCache {
  return { eventsBySymbol: {}, newsBySymbol: {} };
}

/**
 * Safely normalizes persisted quote cache JSON and drops entries older than 14 days.
 */
export function normalizeQuotesCache(
  raw: unknown,
  nowMs: number = Date.now()
): CachedQuotesBundle {
  if (!raw || typeof raw !== 'object') return emptyQuotesBundle();
  const obj = raw as Record<string, unknown>;
  const rawQuotes =
    obj.quotes && typeof obj.quotes === 'object'
      ? (obj.quotes as Record<string, unknown>)
      : {};
  const rawSavedAt =
    obj.savedAtBySymbol && typeof obj.savedAtBySymbol === 'object'
      ? (obj.savedAtBySymbol as Record<string, unknown>)
      : {};
  const fallbackUpdatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : nowMs;

  const quotes: Record<string, QuoteSnapshot> = {};
  const savedAtBySymbol: Record<string, number> = {};
  let newestAt: number | null = null;

  for (const [key, val] of Object.entries(rawQuotes)) {
    if (!val || typeof val !== 'object') continue;
    const q = val as Partial<QuoteSnapshot>;
    if (
      typeof q.symbol !== 'string' ||
      typeof q.price !== 'number' ||
      !Number.isFinite(q.price)
    ) {
      continue;
    }
    const sym = (q.symbol || key).trim().toUpperCase();
    const rawSymTs = rawSavedAt[sym] ?? rawSavedAt[key];
    const savedAt =
      typeof rawSymTs === 'number' && Number.isFinite(rawSymTs)
        ? rawSymTs
        : fallbackUpdatedAt;

    if (nowMs - savedAt > CACHE_RETENTION_MS) continue;

    quotes[sym] = {
      symbol: sym,
      companyName:
        typeof q.companyName === 'string' && q.companyName ? q.companyName : undefined,
      price: q.price,
      previousClose:
        typeof q.previousClose === 'number' && Number.isFinite(q.previousClose)
          ? q.previousClose
          : null,
      change:
        typeof q.change === 'number' && Number.isFinite(q.change) ? q.change : null,
      changePercent:
        typeof q.changePercent === 'number' && Number.isFinite(q.changePercent)
          ? q.changePercent
          : null,
      marketTime:
        typeof q.marketTime === 'number' && Number.isFinite(q.marketTime)
          ? q.marketTime
          : null,
      currency: typeof q.currency === 'string' && q.currency ? q.currency : 'USD',
    };
    savedAtBySymbol[sym] = savedAt;
    if (newestAt === null || savedAt > newestAt) {
      newestAt = savedAt;
    }
  }

  return {
    quotes,
    savedAtBySymbol,
    updatedAt: Object.keys(quotes).length > 0 ? newestAt : null,
  };
}

/**
 * Merges freshly fetched quotes into the persisted cache without erasing cached tickers
 * that may have failed during an offline or flaky refresh.
 */
export function mergeQuotesCache(
  existing: CachedQuotesBundle,
  incoming: Record<string, QuoteSnapshot>,
  nowMs: number = Date.now()
): CachedQuotesBundle {
  const base = normalizeQuotesCache(existing, nowMs);
  const merged: Record<string, QuoteSnapshot> = { ...base.quotes };
  const savedAtBySymbol: Record<string, number> = { ...base.savedAtBySymbol };

  let hasIncoming = false;
  for (const [sym, q] of Object.entries(incoming)) {
    if (!q || !Number.isFinite(q.price)) continue;
    const upper = (q.symbol || sym).trim().toUpperCase();
    merged[upper] = { ...q, symbol: upper };
    savedAtBySymbol[upper] = nowMs;
    hasIncoming = true;
  }

  return {
    quotes: merged,
    savedAtBySymbol,
    updatedAt: hasIncoming ? nowMs : base.updatedAt,
  };
}

/**
 * Safely normalizes persisted news & events cache and prunes stale symbols / expired events.
 */
export function normalizeMarketIntelCache(
  raw: unknown,
  nowMs: number = Date.now()
): MarketIntelCache {
  if (!raw || typeof raw !== 'object') return emptyMarketIntelCache();
  const obj = raw as Record<string, unknown>;
  const out = emptyMarketIntelCache();
  const eventCutoff = nowMs - DAY_MS;

  if (obj.eventsBySymbol && typeof obj.eventsBySymbol === 'object') {
    for (const [sym, entry] of Object.entries(
      obj.eventsBySymbol as Record<string, unknown>
    )) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Partial<CachedSymbolEvents>;
      if (
        !Array.isArray(e.items) ||
        typeof e.updatedAt !== 'number' ||
        nowMs - e.updatedAt > CACHE_RETENTION_MS
      ) {
        continue;
      }
      const validItems = e.items.filter(
        (ev): ev is StockEvent =>
          !!ev &&
          typeof ev.id === 'string' &&
          typeof ev.symbol === 'string' &&
          typeof ev.dateMs === 'number' &&
          ev.kind !== 'estimated_sell' &&
          ev.dateMs >= eventCutoff
      );
      out.eventsBySymbol[sym.toUpperCase()] = {
        items: validItems,
        updatedAt: e.updatedAt,
      };
    }
  }

  if (obj.newsBySymbol && typeof obj.newsBySymbol === 'object') {
    for (const [sym, entry] of Object.entries(
      obj.newsBySymbol as Record<string, unknown>
    )) {
      if (!entry || typeof entry !== 'object') continue;
      const n = entry as Partial<CachedSymbolNews>;
      if (
        !Array.isArray(n.items) ||
        typeof n.updatedAt !== 'number' ||
        nowMs - n.updatedAt > CACHE_RETENTION_MS
      ) {
        continue;
      }
      const validNews = n.items
        .filter(
          (item): item is StockNewsItem =>
            !!item &&
            typeof item.id === 'string' &&
            typeof item.title === 'string' &&
            typeof item.link === 'string'
        )
        .slice(0, MAX_CACHED_NEWS_PER_SYMBOL);
      if (validNews.length > 0) {
        out.newsBySymbol[sym.toUpperCase()] = {
          items: validNews,
          updatedAt: n.updatedAt,
        };
      }
    }
  }

  return out;
}

/**
 * Merges live per-symbol events & news into the offline cache.
 * Preserves previously cached non-expired events or headlines if a live fetch returns empty
 * (e.g., transient Akamai throttle or airplane mode).
 */
export function mergeIntelCache(
  existing: MarketIntelCache,
  incomingEvents: Record<string, StockEvent[]>,
  incomingNews: Record<string, StockNewsItem[]>,
  nowMs: number = Date.now()
): MarketIntelCache {
  const next = normalizeMarketIntelCache(existing, nowMs);
  const eventCutoff = nowMs - DAY_MS;

  for (const [rawSym, rawItems] of Object.entries(incomingEvents)) {
    const sym = rawSym.trim().toUpperCase();
    const cleaned = (rawItems ?? []).filter(
      (ev) => ev.kind !== 'estimated_sell' && ev.dateMs >= eventCutoff
    );
    if (cleaned.length > 0) {
      next.eventsBySymbol[sym] = { items: cleaned, updatedAt: nowMs };
    } else if (!next.eventsBySymbol[sym]) {
      // Only store empty snapshot if no valid cached events exist for this symbol
      next.eventsBySymbol[sym] = { items: [], updatedAt: nowMs };
    }
  }

  for (const [rawSym, rawItems] of Object.entries(incomingNews)) {
    const sym = rawSym.trim().toUpperCase();
    const cleaned = (rawItems ?? []).slice(0, MAX_CACHED_NEWS_PER_SYMBOL);
    if (cleaned.length > 0) {
      next.newsBySymbol[sym] = { items: cleaned, updatedAt: nowMs };
    }
  }

  return next;
}

/**
 * Reconstructs a full Radar view immediately from cached SQLite/localStorage intel.
 */
export function buildCachedRadarSnapshot(
  trades: Trade[],
  cache: MarketIntelCache,
  nowMs: number = Date.now()
): {
  symbols: string[];
  events: StockEvent[];
  news: StockNewsItem[];
  updatedAt: number | null;
  hasCachedIntel: boolean;
} {
  const tracked = getTrackedTradesForRadar(trades);
  const symbols = Array.from(
    new Set(tracked.map((t) => t.symbol.toUpperCase()))
  ).sort();

  if (symbols.length === 0) {
    return {
      symbols: [],
      events: [],
      news: [],
      updatedAt: null,
      hasCachedIntel: false,
    };
  }

  const externalBySymbol: Record<string, StockEvent[]> = {};
  const allNews: StockNewsItem[] = [];
  const seenLinks = new Set<string>();
  let newestUpdatedAt: number | null = null;
  let hasCachedIntel = false;

  for (const sym of symbols) {
    const evEntry = cache.eventsBySymbol[sym];
    if (evEntry) {
      externalBySymbol[sym] = evEntry.items;
      if (evEntry.items.length > 0) hasCachedIntel = true;
      if (newestUpdatedAt === null || evEntry.updatedAt > newestUpdatedAt) {
        newestUpdatedAt = evEntry.updatedAt;
      }
    }

    const newsEntry = cache.newsBySymbol[sym];
    if (newsEntry) {
      if (newsEntry.items.length > 0) hasCachedIntel = true;
      if (newestUpdatedAt === null || newsEntry.updatedAt > newestUpdatedAt) {
        newestUpdatedAt = newsEntry.updatedAt;
      }
      for (const item of newsEntry.items) {
        const key = `${item.symbol}::${item.link}`;
        if (!seenLinks.has(key)) {
          seenLinks.add(key);
          allNews.push(item);
        }
      }
    }
  }

  allNews.sort((a, b) => b.publishedAt - a.publishedAt);

  return {
    symbols,
    events: buildUnifiedEventsForTrades(tracked, externalBySymbol, nowMs),
    news: allNews,
    updatedAt: newestUpdatedAt,
    hasCachedIntel,
  };
}

export interface FreshnessBadge {
  label: string;
  tone: 'live' | 'cached' | 'offline' | 'syncing';
}

export function formatFreshnessBadge(options: {
  updatedAt: number | null;
  fromCache: boolean;
  refreshing: boolean;
  offlineError?: boolean;
  nowMs?: number;
}): FreshnessBadge {
  const { updatedAt, fromCache, refreshing, offlineError = false } = options;
  const nowMs = options.nowMs ?? Date.now();

  if (refreshing) {
    if (updatedAt) {
      return {
        label: `Updating · cached ${formatRelativeTime(updatedAt, nowMs)}`,
        tone: 'syncing',
      };
    }
    return { label: 'Updating live data...', tone: 'syncing' };
  }

  if (!updatedAt) {
    return offlineError
      ? { label: 'Offline · pull to retry', tone: 'offline' }
      : { label: 'Tap to refresh', tone: 'cached' };
  }

  const rel = formatRelativeTime(updatedAt, nowMs);
  if (offlineError) {
    return { label: `Offline cache · ${rel}`, tone: 'offline' };
  }
  if (fromCache) {
    return { label: `Cached · ${rel}`, tone: 'cached' };
  }
  const ageMs = nowMs - updatedAt;
  if (ageMs < 2 * 60 * 1000) {
    return { label: `Live · ${rel}`, tone: 'live' };
  }
  return { label: `Updated ${rel}`, tone: 'live' };
}
