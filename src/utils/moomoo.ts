import type { Trade } from '../types/trade';
import { addMonths, normalizeUsTicker, roundPrice } from './pricing';

export const MOOMOO_NEEDS_REASON_PREFIX = 'Synced from Moomoo — ';

export interface MoomooAccount {
  accountId: string;
  securityFirm: number | null;
  accountType: number | null;
  simAccType: number;
  accStatus: number | null;
  label: string;
}

export interface MoomooRawFill {
  trd_side?: string;
  side?: string;
  deal_id?: string;
  order_id?: string;
  code?: string;
  stock_name?: string;
  qty?: string | number;
  price?: string | number;
  create_time?: string | number;
  updated_time?: string | number;
  status?: string;
}

export interface MoomooRawPosition {
  code?: string;
  stock_name?: string;
  position_side?: string;
  security_type?: string;
  qty?: string | number;
  cost_price?: string | number;
  nominal_price?: string | number;
  currency?: string;
}

export interface MoomooGroupedOrder {
  orderId: string;
  symbol: string;
  companyName: string;
  side: 'BUY' | 'SELL';
  qty: number;
  avgPrice: number;
  filledAtMs: number;
  feeUsd: number | null;
  dealCount: number;
}

export interface ParsedOAuthCallback {
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

export interface MoomooSyncPlan {
  newBuys: {
    orderId: string;
    symbol: string;
    companyName: string;
    buyAt: number;
    buyPrice: number;
    shares: number;
    buyFees: number | null;
    estimatedSellAt: number;
    estimatedSellLabel: string;
    buyReason: string;
    thesisTags: string[];
    reminderEnabled: boolean;
  }[];
  watchlistConversions: {
    orderId: string;
    tradeId: string;
    symbol: string;
    buyAt: number;
    buyPrice: number;
    shares: number;
    buyFees: number | null;
    estimatedSellAt: number;
    reminderEnabled: boolean;
  }[];
  closedSells: {
    orderId: string;
    tradeId: string;
    symbol: string;
    sellAt: number;
    sellPrice: number;
    sellFees: number | null;
    sellReflection: string;
  }[];
  partialSells: {
    orderId: string;
    tradeId: string;
    symbol: string;
    soldShares: number;
    remainingShares: number;
    remainingBuyFees: number | null;
    sellPrice: number;
    sellAt: number;
    sellFees: number | null;
    noteText: string;
  }[];
  importedPositions: {
    symbol: string;
    companyName: string;
    buyAt: number;
    buyPrice: number;
    shares: number;
    estimatedSellAt: number;
    estimatedSellLabel: string;
    buyReason: string;
    thesisTags: string[];
    reminderEnabled: boolean;
  }[];
  newlySyncedOrderIds: string[];
  skippedOrderIds: string[];
}

export function isMoomooPlaceholderReason(reason: string): boolean {
  return reason.startsWith(MOOMOO_NEEDS_REASON_PREFIX);
}

/**
 * Extracts a normalized US stock/ETF ticker from Moomoo's `MARKET.CODE` notation.
 * Examples: `"US.AAPL"` -> `"AAPL"`, `"US.BRK.B"` -> `"BRK-B"`.
 * Rejects non-US markets (`HK.*`, `MY.*`, `SG.*`) and US option contracts.
 */
export function parseMoomooUsSymbol(code: string | null | undefined): string | null {
  if (!code || typeof code !== 'string') return null;
  const trimmed = code.trim().toUpperCase();
  if (!trimmed.startsWith('US.')) return null;
  const rawTicker = trimmed.slice(3);
  // Skip options contracts (e.g. AAPL261218C00250000) and invalid symbols
  if (!/^[A-Z]{1,5}(?:[./-][A-Z])?$/.test(rawTicker)) return null;
  return normalizeUsTicker(rawTicker);
}

/**
 * Converts Moomoo timestamps (Unix microseconds, milliseconds, seconds, or date strings)
 * into JS epoch milliseconds.
 */
export function parseMoomooTimestampMs(
  raw: number | string | null | undefined,
  fallbackMs: number = Date.now()
): number {
  if (raw === null || raw === undefined || raw === '') return fallbackMs;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    if (raw >= 1e14) return Math.floor(raw / 1000); // Unix microseconds
    if (raw >= 1e11) return Math.floor(raw); // Unix milliseconds
    if (raw >= 1e9) return Math.floor(raw * 1000); // Unix seconds
    return fallbackMs;
  }
  const str = String(raw).trim();
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    return parseMoomooTimestampMs(n, fallbackMs);
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMs;
}

function toNum(v: string | number | null | undefined): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : Number.NaN;
  if (typeof v === 'string') {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : Number.NaN;
  }
  return Number.NaN;
}

/**
 * Groups raw Moomoo execution fills by `order_id`, filtering to valid US equity/ETF
 * BUY and SELL fills, computing weighted-average fill price, and attaching exact USD fees.
 */
export function groupMoomooFillsByOrder(
  fills: MoomooRawFill[],
  feesByOrderId: Record<string, number> = {}
): MoomooGroupedOrder[] {
  const byOrder = new Map<
    string,
    {
      orderId: string;
      symbol: string;
      companyName: string;
      side: 'BUY' | 'SELL';
      totalQty: number;
      notional: number;
      filledAtMs: number;
      dealCount: number;
    }
  >();

  for (const fill of fills) {
    const status = String(fill.status ?? 'OK').toUpperCase();
    if (status === 'CANCELLED' || status === 'CANCELED' || status === 'FAILED') {
      continue;
    }

    const symbol = parseMoomooUsSymbol(fill.code);
    if (!symbol) continue;

    const rawSide = String(fill.trd_side ?? fill.side ?? '').toUpperCase();
    const side: 'BUY' | 'SELL' | null =
      rawSide === 'BUY' || rawSide === 'BUY_BACK'
        ? 'BUY'
        : rawSide === 'SELL' || rawSide === 'SELL_SHORT'
          ? 'SELL'
          : null;
    if (!side) continue;

    const qty = toNum(fill.qty);
    const price = toNum(fill.price);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      continue;
    }

    const orderId = String(fill.order_id || fill.deal_id || '').trim();
    if (!orderId) continue;

    const ts = parseMoomooTimestampMs(fill.create_time ?? fill.updated_time);
    const name = (fill.stock_name ?? '').trim() || symbol;

    const existing = byOrder.get(orderId);
    if (existing) {
      existing.totalQty = Math.round((existing.totalQty + qty) * 10000) / 10000;
      existing.notional += qty * price;
      existing.filledAtMs = Math.min(existing.filledAtMs, ts);
      existing.dealCount += 1;
    } else {
      byOrder.set(orderId, {
        orderId,
        symbol,
        companyName: name,
        side,
        totalQty: Math.round(qty * 10000) / 10000,
        notional: qty * price,
        filledAtMs: ts,
        dealCount: 1,
      });
    }
  }

  return Array.from(byOrder.values())
    .map((g) => {
      const fee = feesByOrderId[g.orderId];
      return {
        orderId: g.orderId,
        symbol: g.symbol,
        companyName: g.companyName,
        side: g.side,
        qty: g.totalQty,
        avgPrice: roundPrice(g.notional / g.totalQty),
        filledAtMs: g.filledAtMs,
        feeUsd:
          typeof fee === 'number' && Number.isFinite(fee) && fee > 0
            ? roundPrice(fee)
            : null,
        dealCount: g.dealCount,
      };
    })
    .sort((a, b) => a.filledAtMs - b.filledAtMs);
}

/**
 * Reconciles new Moomoo US orders (chronologically) and optional existing positions
 * against local HoldMyStock trades, guaranteeing idempotency via `syncedOrderIds`.
 */
export function buildMoomooSyncPlan(params: {
  existingTrades: Trade[];
  syncedOrderIds: Iterable<string>;
  groupedOrders: MoomooGroupedOrder[];
  positions?: MoomooRawPosition[];
  includePositions?: boolean;
  defaultSellHorizonMonths?: number;
  defaultReminderEnabled?: boolean;
  nowMs?: number;
}): MoomooSyncPlan {
  const {
    existingTrades,
    groupedOrders,
    positions = [],
    includePositions = false,
    defaultSellHorizonMonths = 6,
    defaultReminderEnabled = true,
    nowMs = Date.now(),
  } = params;

  const syncedSet = new Set(params.syncedOrderIds);
  const horizonLabel =
    defaultSellHorizonMonths >= 12
      ? `${defaultSellHorizonMonths / 12} year${defaultSellHorizonMonths >= 24 ? 's' : ''}`
      : `${defaultSellHorizonMonths} month${defaultSellHorizonMonths === 1 ? '' : 's'}`;

  // Track mutable local open/watching pools during chronological reconciliation
  const openPool = existingTrades
    .filter((t) => t.status === 'open')
    .sort((a, b) => a.buyAt - b.buyAt)
    .map((t) => ({
      id: t.id,
      symbol: t.symbol,
      shares: t.shares ?? 0,
      buyFees: t.buyFees ?? 0,
      isPersisted: true,
    }));

  const watchingPool = existingTrades
    .filter((t) => t.status === 'watching')
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((t) => ({ id: t.id, symbol: t.symbol, used: false }));

  const plan: MoomooSyncPlan = {
    newBuys: [],
    watchlistConversions: [],
    closedSells: [],
    partialSells: [],
    importedPositions: [],
    newlySyncedOrderIds: [],
    skippedOrderIds: [],
  };

  const sortedOrders = [...groupedOrders].sort(
    (a, b) => a.filledAtMs - b.filledAtMs
  );

  for (const order of sortedOrders) {
    if (syncedSet.has(order.orderId)) {
      plan.skippedOrderIds.push(order.orderId);
      continue;
    }

    if (order.side === 'BUY') {
      const watchMatch = watchingPool.find(
        (w) => !w.used && w.symbol === order.symbol
      );
      const estSell = addMonths(Math.max(order.filledAtMs, nowMs), defaultSellHorizonMonths);

      if (watchMatch) {
        watchMatch.used = true;
        plan.watchlistConversions.push({
          orderId: order.orderId,
          tradeId: watchMatch.id,
          symbol: order.symbol,
          buyAt: order.filledAtMs,
          buyPrice: order.avgPrice,
          shares: order.qty,
          buyFees: order.feeUsd,
          estimatedSellAt: estSell,
          reminderEnabled: defaultReminderEnabled,
        });
        openPool.push({
          id: watchMatch.id,
          symbol: order.symbol,
          shares: order.qty,
          buyFees: order.feeUsd ?? 0,
          isPersisted: true,
        });
      } else {
        const tempId = `new_${order.orderId}`;
        plan.newBuys.push({
          orderId: order.orderId,
          symbol: order.symbol,
          companyName: order.companyName,
          buyAt: order.filledAtMs,
          buyPrice: order.avgPrice,
          shares: order.qty,
          buyFees: order.feeUsd,
          estimatedSellAt: estSell,
          estimatedSellLabel: horizonLabel,
          buyReason: `${MOOMOO_NEEDS_REASON_PREFIX}tap Edit to add why you bought ${order.symbol}.`,
          thesisTags: ['Moomoo Sync'],
          reminderEnabled: defaultReminderEnabled,
        });
        openPool.push({
          id: tempId,
          symbol: order.symbol,
          shares: order.qty,
          buyFees: order.feeUsd ?? 0,
          isPersisted: false,
        });
      }
      plan.newlySyncedOrderIds.push(order.orderId);
      syncedSet.add(order.orderId);
    } else if (order.side === 'SELL') {
      // Match oldest persisted open holding of this symbol
      const openIdx = openPool.findIndex(
        (p) => p.symbol === order.symbol && p.isPersisted && p.shares > 0
      );

      if (openIdx >= 0) {
        const matched = openPool[openIdx];
        if (order.qty >= matched.shares - 1e-4) {
          openPool.splice(openIdx, 1);
          plan.closedSells.push({
            orderId: order.orderId,
            tradeId: matched.id,
            symbol: order.symbol,
            sellAt: order.filledAtMs,
            sellPrice: order.avgPrice,
            sellFees: order.feeUsd,
            sellReflection:
              'Synced sell from Moomoo — open this trade to add your reflection.',
          });
        } else {
          const remainingShares =
            Math.round((matched.shares - order.qty) * 10000) / 10000;
          const remainingRatio = remainingShares / matched.shares;
          const remainingBuyFees =
            matched.buyFees > 0
              ? roundPrice(matched.buyFees * remainingRatio)
              : null;
          matched.shares = remainingShares;
          matched.buyFees = remainingBuyFees ?? 0;

          const feeTag = order.feeUsd
            ? ` (sell fee $${order.feeUsd.toFixed(2)})`
            : '';
          plan.partialSells.push({
            orderId: order.orderId,
            tradeId: matched.id,
            symbol: order.symbol,
            soldShares: order.qty,
            remainingShares,
            remainingBuyFees,
            sellPrice: order.avgPrice,
            sellAt: order.filledAtMs,
            sellFees: order.feeUsd,
            noteText: `Synced partial sell from Moomoo: -${order.qty} sh @ $${order.avgPrice.toFixed(
              2
            )}${feeTag} · ${remainingShares} sh remaining`,
          });
        }
        plan.newlySyncedOrderIds.push(order.orderId);
        syncedSet.add(order.orderId);
      } else {
        // Sell order for a position not currently open in HoldMyStock — mark synced so we don't re-process
        plan.newlySyncedOrderIds.push(order.orderId);
        syncedSet.add(order.orderId);
      }
    }
  }

  if (includePositions) {
    const activeSymbols = new Set(openPool.map((p) => p.symbol));
    for (const pos of positions) {
      const symbol = parseMoomooUsSymbol(pos.code);
      if (!symbol || activeSymbols.has(symbol)) continue;
      const side = String(pos.position_side ?? 'LONG').toUpperCase();
      if (side === 'SHORT') continue;
      const qty = toNum(pos.qty);
      const costPrice = toNum(pos.cost_price ?? pos.nominal_price);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(costPrice) || costPrice <= 0) {
        continue;
      }
      activeSymbols.add(symbol);
      plan.importedPositions.push({
        symbol,
        companyName: (pos.stock_name ?? '').trim() || symbol,
        buyAt: nowMs,
        buyPrice: roundPrice(costPrice),
        shares: Math.round(qty * 10000) / 10000,
        estimatedSellAt: addMonths(nowMs, defaultSellHorizonMonths),
        estimatedSellLabel: horizonLabel,
        buyReason: `${MOOMOO_NEEDS_REASON_PREFIX}existing US position imported from Moomoo — tap Edit to add your thesis & exact buy date.`,
        thesisTags: ['Moomoo Sync'],
        reminderEnabled: defaultReminderEnabled,
      });
    }
  }

  return plan;
}

/**
 * Parses either a full OAuth redirect URL (`https://.../moomoo-callback.html?code=...&state=...`)
 * or a raw pasted authorization code string.
 */
export function parseOAuthCallbackInput(rawInput: string): ParsedOAuthCallback {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { code: null, state: null, error: null, errorDescription: null };
  }

  if (trimmed.includes('?') || trimmed.includes('code=') || trimmed.includes('error=')) {
    const queryPart = trimmed.includes('?')
      ? trimmed.slice(trimmed.indexOf('?') + 1).split('#')[0]
      : trimmed;
    const params = new URLSearchParams(queryPart);
    return {
      code: params.get('code')?.trim() || null,
      state: params.get('state')?.trim() || null,
      error: params.get('error')?.trim() || null,
      errorDescription: params.get('error_description')?.trim() || null,
    };
  }

  // Raw authorization code pasted directly
  return {
    code: trimmed,
    state: null,
    error: null,
    errorDescription: null,
  };
}

export function formatMoomooAccountLabel(acc: {
  accountId: string;
  securityFirm: number | null;
  accountType: number | null;
  simAccType: number;
}): string {
  const firmNames: Record<number, string> = {
    1: 'Moomoo',
    2: 'Moomoo US',
    3: 'Moomoo SG',
    4: 'Moomoo AU',
    5: 'Moomoo JP',
    6: 'Moomoo CA',
    7: 'Moomoo MY',
  };
  const typeNames: Record<number, string> = {
    1: 'Cash',
    2: 'Margin',
  };
  const firm = (acc.securityFirm && firmNames[acc.securityFirm]) || 'Moomoo';
  const kind = acc.simAccType > 0 ? 'Paper' : (acc.accountType && typeNames[acc.accountType]) || 'Live';
  const tail = acc.accountId.slice(-4);
  return `${firm} ${kind} (••${tail})`;
}
