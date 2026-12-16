import type { QuoteSnapshot, Trade } from '../types/trade';
import { formatCurrency } from './format';

export type PriceAlertDirection = 'at_or_below' | 'at_or_above';

export interface WatchlistAlertState {
  tradeId: string;
  symbol: string;
  targetPrice: number;
  direction: PriceAlertDirection;
  /** True when user explicitly picked direction (preserves choice when target is edited). */
  manualDirection?: boolean;
  lastTriggeredAt: number | null;
  lastTriggeredPrice: number | null;
  lastCheckedAt: number | null;
  lastObservedPrice: number | null;
}

export interface TriggeredWatchlistAlert {
  trade: Trade;
  livePrice: number;
  targetPrice: number;
  direction: PriceAlertDirection;
}

export interface WatchlistAlertEvalResult {
  triggered: TriggeredWatchlistAlert[];
  nextStates: Record<string, WatchlistAlertState>;
  changed: boolean;
}

export const DEFAULT_PRICE_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Infers alert direction from the user's labeled target entry price vs the market price
 * observed when the watchlist idea was logged:
 * - Target <= market price (or no reference) -> 'at_or_below' (dip-buy entry alert)
 * - Target > market price -> 'at_or_above' (breakout entry alert)
 */
export function inferWatchlistAlertDirection(
  targetPrice: number,
  referenceMarketPrice: number | null | undefined
): PriceAlertDirection {
  if (
    typeof referenceMarketPrice === 'number' &&
    Number.isFinite(referenceMarketPrice) &&
    referenceMarketPrice > 0 &&
    targetPrice > referenceMarketPrice + 0.005
  ) {
    return 'at_or_above';
  }
  return 'at_or_below';
}

export function isPriceAlertHit(
  livePrice: number,
  targetPrice: number,
  direction: PriceAlertDirection
): boolean {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return false;
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) return false;
  return direction === 'at_or_above'
    ? livePrice >= targetPrice - 1e-6
    : livePrice <= targetPrice + 1e-6;
}

export function describePriceAlertCondition(
  targetPrice: number,
  direction: PriceAlertDirection
): string {
  const op = direction === 'at_or_above' ? '≥' : '≤';
  return `${op} ${formatCurrency(targetPrice)}`;
}

export function evaluateWatchlistPriceAlerts(
  trades: Trade[],
  quotes: Record<string, QuoteSnapshot>,
  existingStates: Record<string, WatchlistAlertState>,
  nowMs: number = Date.now(),
  cooldownMs: number = DEFAULT_PRICE_ALERT_COOLDOWN_MS
): WatchlistAlertEvalResult {
  const armedWatchlist = trades.filter(
    (t) => t.status === 'watching' && t.reminderEnabled && t.buyPrice > 0
  );
  const armedIds = new Set(armedWatchlist.map((t) => t.id));

  const nextStates: Record<string, WatchlistAlertState> = {};
  const triggered: TriggeredWatchlistAlert[] = [];
  let changed = false;

  // Detect pruned entries (deleted, converted to holding, or reminder disabled)
  for (const existingId of Object.keys(existingStates)) {
    if (!armedIds.has(existingId)) {
      changed = true;
    }
  }

  for (const trade of armedWatchlist) {
    const prev = existingStates[trade.id];
    const quote = quotes[trade.symbol];
    const livePrice =
      quote && Number.isFinite(quote.price) && quote.price > 0
        ? quote.price
        : null;

    const targetChanged =
      !prev || Math.abs(prev.targetPrice - trade.buyPrice) >= 0.005;

    const direction: PriceAlertDirection =
      prev && (prev.manualDirection || !targetChanged)
        ? prev.direction
        : inferWatchlistAlertDirection(
            trade.buyPrice,
            trade.marketPriceAtBuy ?? livePrice
          );

    // If user edited target entry price, automatically re-arm alert
    let lastTriggeredAt = targetChanged ? null : prev?.lastTriggeredAt ?? null;
    let lastTriggeredPrice = targetChanged ? null : prev?.lastTriggeredPrice ?? null;

    const hit =
      livePrice !== null && isPriceAlertHit(livePrice, trade.buyPrice, direction);

    const canFire =
      hit &&
      (lastTriggeredAt === null || nowMs - lastTriggeredAt >= cooldownMs);

    if (canFire && livePrice !== null) {
      lastTriggeredAt = nowMs;
      lastTriggeredPrice = livePrice;
      triggered.push({
        trade,
        livePrice,
        targetPrice: trade.buyPrice,
        direction,
      });
    }

    const nextState: WatchlistAlertState = {
      tradeId: trade.id,
      symbol: trade.symbol,
      targetPrice: trade.buyPrice,
      direction,
      manualDirection: prev?.manualDirection,
      lastTriggeredAt,
      lastTriggeredPrice,
      lastCheckedAt: livePrice !== null ? nowMs : prev?.lastCheckedAt ?? null,
      lastObservedPrice: livePrice ?? prev?.lastObservedPrice ?? null,
    };

    if (
      !prev ||
      prev.targetPrice !== nextState.targetPrice ||
      prev.direction !== nextState.direction ||
      prev.lastTriggeredAt !== nextState.lastTriggeredAt ||
      prev.lastTriggeredPrice !== nextState.lastTriggeredPrice ||
      prev.lastObservedPrice !== nextState.lastObservedPrice
    ) {
      changed = true;
    }

    nextStates[trade.id] = nextState;
  }

  return { triggered, nextStates, changed };
}

export function formatPriceAlertNotification(hit: TriggeredWatchlistAlert): {
  title: string;
  body: string;
} {
  const verb = hit.direction === 'at_or_above' ? 'rose to' : 'dropped to';
  const cond = describePriceAlertCondition(hit.targetPrice, hit.direction);
  const snippet =
    hit.trade.buyReason.length > 85
      ? `${hit.trade.buyReason.slice(0, 82)}...`
      : hit.trade.buyReason;

  return {
    title: `🎯 ${hit.trade.symbol} Hit Your Target (${formatCurrency(hit.targetPrice)})`,
    body: `${hit.trade.symbol} ${verb} ${formatCurrency(hit.livePrice)} (target ${cond}). "${snippet}"`,
  };
}
