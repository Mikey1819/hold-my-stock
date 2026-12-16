import type { Trade } from '@/types/trade';
import {
  inferWatchlistAlertDirection,
  type PriceAlertDirection,
  type WatchlistAlertState,
} from '@/utils/priceAlerts';
import { getDb, isWebFallback } from './client';

const STATES_META_KEY = 'watchlist_price_alerts_v1';
const STATES_WEB_KEY = 'holdmystock_watchlist_price_alerts_v1';
const LAST_BG_META_KEY = 'watchlist_bg_last_check_v1';
const LAST_BG_WEB_KEY = 'holdmystock_watchlist_bg_last_check_v1';

async function readMetaValue(metaKey: string, webKey: string): Promise<string | null> {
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

async function writeMetaValue(
  metaKey: string,
  webKey: string,
  value: string
): Promise<void> {
  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(webKey, value);
      }
      return;
    }
    const db = await getDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)',
      [metaKey, value, Date.now()]
    );
  } catch {
    // non-fatal
  }
}

export async function loadWatchlistAlertStates(): Promise<
  Record<string, WatchlistAlertState>
> {
  const raw = await readMetaValue(STATES_META_KEY, STATES_WEB_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, WatchlistAlertState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveWatchlistAlertStates(
  states: Record<string, WatchlistAlertState>
): Promise<void> {
  await writeMetaValue(STATES_META_KEY, STATES_WEB_KEY, JSON.stringify(states));
}

export async function rearmWatchlistAlertState(
  tradeId: string
): Promise<Record<string, WatchlistAlertState>> {
  const current = await loadWatchlistAlertStates();
  const prev = current[tradeId];
  if (!prev) return current;
  const next: Record<string, WatchlistAlertState> = {
    ...current,
    [tradeId]: {
      ...prev,
      lastTriggeredAt: null,
      lastTriggeredPrice: null,
    },
  };
  await saveWatchlistAlertStates(next);
  return next;
}

export async function saveWatchlistAlertDirection(
  trade: Trade,
  direction: PriceAlertDirection
): Promise<Record<string, WatchlistAlertState>> {
  const current = await loadWatchlistAlertStates();
  const prev = current[trade.id];
  const next: Record<string, WatchlistAlertState> = {
    ...current,
    [trade.id]: {
      tradeId: trade.id,
      symbol: trade.symbol,
      targetPrice: trade.buyPrice,
      direction,
      manualDirection: true,
      lastTriggeredAt: null,
      lastTriggeredPrice: null,
      lastCheckedAt: prev?.lastCheckedAt ?? null,
      lastObservedPrice: prev?.lastObservedPrice ?? null,
    },
  };
  await saveWatchlistAlertStates(next);
  return next;
}

export async function seedWatchlistAlertState(
  trade: Trade,
  direction?: PriceAlertDirection
): Promise<Record<string, WatchlistAlertState>> {
  const current = await loadWatchlistAlertStates();
  const resolvedDirection =
    direction ??
    inferWatchlistAlertDirection(trade.buyPrice, trade.marketPriceAtBuy);
  const next: Record<string, WatchlistAlertState> = {
    ...current,
    [trade.id]: {
      tradeId: trade.id,
      symbol: trade.symbol,
      targetPrice: trade.buyPrice,
      direction: resolvedDirection,
      manualDirection: direction !== undefined,
      lastTriggeredAt: null,
      lastTriggeredPrice: null,
      lastCheckedAt: null,
      lastObservedPrice: trade.marketPriceAtBuy ?? null,
    },
  };
  await saveWatchlistAlertStates(next);
  return next;
}

export async function loadLastWatchlistCheckAt(): Promise<number | null> {
  const raw = await readMetaValue(LAST_BG_META_KEY, LAST_BG_WEB_KEY);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function saveLastWatchlistCheckAt(ts: number): Promise<void> {
  await writeMetaValue(LAST_BG_META_KEY, LAST_BG_WEB_KEY, String(ts));
}
