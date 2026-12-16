import type { QuoteSnapshot, StockEvent, StockNewsItem } from '@/types/trade';
import {
  type CachedQuotesBundle,
  emptyMarketIntelCache,
  emptyQuotesBundle,
  type MarketIntelCache,
  mergeIntelCache,
  mergeQuotesCache,
  normalizeMarketIntelCache,
  normalizeQuotesCache,
} from '@/utils/marketCache';
import { getDb, isWebFallback } from './client';

const QUOTES_META_KEY = 'market_quotes_cache_v1';
const QUOTES_WEB_KEY = 'holdmystock_quotes_cache_v1';

const INTEL_META_KEY = 'market_intel_cache_v1';
const INTEL_WEB_KEY = 'holdmystock_intel_cache_v1';

async function readMetaRaw(metaKey: string, webKey: string): Promise<string | null> {
  try {
    if (isWebFallback()) {
      return typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage.getItem(webKey)
        : null;
    }
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM app_meta WHERE key = ?',
      [metaKey]
    );
    return row?.value ?? null;
  } catch {
    return null;
  }
}

async function writeMetaRaw(
  metaKey: string,
  webKey: string,
  serialized: string
): Promise<void> {
  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(webKey, serialized);
      }
      return;
    }
    const db = await getDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)',
      [metaKey, serialized, Date.now()]
    );
  } catch {
    // Cache writes are non-fatal
  }
}

export async function loadCachedQuotes(): Promise<CachedQuotesBundle> {
  const raw = await readMetaRaw(QUOTES_META_KEY, QUOTES_WEB_KEY);
  if (!raw) return emptyQuotesBundle();
  try {
    return normalizeQuotesCache(JSON.parse(raw));
  } catch {
    return emptyQuotesBundle();
  }
}

export async function saveCachedQuotes(
  incoming: Record<string, QuoteSnapshot>
): Promise<CachedQuotesBundle> {
  const existing = await loadCachedQuotes();
  const merged = mergeQuotesCache(existing, incoming);
  await writeMetaRaw(QUOTES_META_KEY, QUOTES_WEB_KEY, JSON.stringify(merged));
  return merged;
}

export async function loadMarketIntelCache(): Promise<MarketIntelCache> {
  const raw = await readMetaRaw(INTEL_META_KEY, INTEL_WEB_KEY);
  if (!raw) return emptyMarketIntelCache();
  try {
    return normalizeMarketIntelCache(JSON.parse(raw));
  } catch {
    return emptyMarketIntelCache();
  }
}

export async function saveMarketIntelCache(
  incomingEvents: Record<string, StockEvent[]>,
  incomingNews: Record<string, StockNewsItem[]>
): Promise<MarketIntelCache> {
  const existing = await loadMarketIntelCache();
  const merged = mergeIntelCache(existing, incomingEvents, incomingNews);
  await writeMetaRaw(INTEL_META_KEY, INTEL_WEB_KEY, JSON.stringify(merged));
  return merged;
}

export async function clearMarketCache(): Promise<void> {
  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.removeItem(QUOTES_WEB_KEY);
        globalThis.localStorage.removeItem(INTEL_WEB_KEY);
      }
      return;
    }
    const db = await getDb();
    await db.runAsync('DELETE FROM app_meta WHERE key IN (?, ?)', [
      QUOTES_META_KEY,
      INTEL_META_KEY,
    ]);
  } catch {
    // non-fatal
  }
}
