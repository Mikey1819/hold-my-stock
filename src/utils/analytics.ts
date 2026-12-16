import type { QuoteSnapshot, StockEvent, Trade } from '../types/trade';
import { calculatePnl, getDaysHeld } from './pricing';

const DAY_MS = 24 * 60 * 60 * 1000;
const ON_PLAN_TOLERANCE_DAYS = 7;

export type ExitTimingBucket = 'early' | 'on_plan' | 'late';

export interface ExitAdherence {
  bucket: ExitTimingBucket;
  deltaDays: number; // negative = early, positive = late
  label: string;
}

export function getExitAdherence(trade: Trade): ExitAdherence | null {
  if (trade.status !== 'closed' || trade.sellAt === null) return null;
  const deltaDays = Math.round((trade.sellAt - trade.estimatedSellAt) / DAY_MS);

  if (deltaDays < -ON_PLAN_TOLERANCE_DAYS) {
    return {
      bucket: 'early',
      deltaDays,
      label: `Sold ${Math.abs(deltaDays)}d early`,
    };
  }
  if (deltaDays > ON_PLAN_TOLERANCE_DAYS) {
    return {
      bucket: 'late',
      deltaDays,
      label: `Held ${deltaDays}d past plan`,
    };
  }
  return {
    bucket: 'on_plan',
    deltaDays,
    label: 'Sold on plan',
  };
}

export interface TagPerformance {
  tag: string;
  count: number;
  wins: number;
  winRate: number;
  avgReturnPct: number;
  totalDollarPnl: number | null;
}

export interface HistoryAnalytics {
  count: number;
  wins: number;
  losses: number;
  winRate: number;
  avgReturnPct: number;
  totalDollarPnl: number | null;
  avgDaysHeld: number;
  bestTrade: { symbol: string; returnPct: number } | null;
  worstTrade: { symbol: string; returnPct: number } | null;
  tagStats: TagPerformance[];
  adherence: {
    early: number;
    onPlan: number;
    late: number;
    insight: string;
  };
  targetsSet: number;
  targetsHit: number;
}

export function computeHistoryAnalytics(closedTrades: Trade[]): HistoryAnalytics {
  const valid = closedTrades.filter(
    (t) => t.status === 'closed' && t.sellPrice !== null
  );

  if (valid.length === 0) {
    return {
      count: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      avgReturnPct: 0,
      totalDollarPnl: null,
      avgDaysHeld: 0,
      bestTrade: null,
      worstTrade: null,
      tagStats: [],
      adherence: {
        early: 0,
        onPlan: 0,
        late: 0,
        insight: '',
      },
      targetsSet: 0,
      targetsHit: 0,
    };
  }

  let wins = 0;
  let pctSum = 0;
  let dollarSum = 0;
  let hasDollar = false;
  let daysSum = 0;
  let bestTrade: { symbol: string; returnPct: number } | null = null;
  let worstTrade: { symbol: string; returnPct: number } | null = null;
  let early = 0;
  let onPlan = 0;
  let late = 0;
  let targetsSet = 0;
  let targetsHit = 0;

  const tagMap = new Map<
    string,
    { count: number; wins: number; pctSum: number; dollarSum: number; hasDollar: boolean }
  >();

  for (const t of valid) {
    const sellPrice = t.sellPrice!;
    const pnl = calculatePnl(
      t.buyPrice,
      sellPrice,
      t.shares,
      t.buyFees ?? null,
      t.sellFees ?? null
    );
    const isWin = pnl.changePercent >= 0;

    if (isWin) wins += 1;
    pctSum += pnl.changePercent;
    if (pnl.dollarPnl !== null) {
      dollarSum += pnl.dollarPnl;
      hasDollar = true;
    }

    const held = getDaysHeld(t.buyAt, t.sellAt ?? t.updatedAt);
    daysSum += held;

    if (!bestTrade || pnl.changePercent > bestTrade.returnPct) {
      bestTrade = { symbol: t.symbol, returnPct: pnl.changePercent };
    }
    if (!worstTrade || pnl.changePercent < worstTrade.returnPct) {
      worstTrade = { symbol: t.symbol, returnPct: pnl.changePercent };
    }

    const adh = getExitAdherence(t);
    if (adh) {
      if (adh.bucket === 'early') early += 1;
      else if (adh.bucket === 'on_plan') onPlan += 1;
      else late += 1;
    }

    if (t.targetSellPrice !== null && t.targetSellPrice > 0) {
      targetsSet += 1;
      if (sellPrice >= t.targetSellPrice) {
        targetsHit += 1;
      }
    }

    const tags = t.thesisTags.length > 0 ? t.thesisTags : ['Untagged'];
    for (const tag of tags) {
      const prev = tagMap.get(tag) ?? {
        count: 0,
        wins: 0,
        pctSum: 0,
        dollarSum: 0,
        hasDollar: false,
      };
      prev.count += 1;
      if (isWin) prev.wins += 1;
      prev.pctSum += pnl.changePercent;
      if (pnl.dollarPnl !== null) {
        prev.dollarSum += pnl.dollarPnl;
        prev.hasDollar = true;
      }
      tagMap.set(tag, prev);
    }
  }

  const tagStats: TagPerformance[] = Array.from(tagMap.entries())
    .map(([tag, s]) => ({
      tag,
      count: s.count,
      wins: s.wins,
      winRate: (s.wins / s.count) * 100,
      avgReturnPct: s.pctSum / s.count,
      totalDollarPnl: s.hasDollar ? s.dollarSum : null,
    }))
    .sort((a, b) => b.avgReturnPct - a.avgReturnPct || b.count - a.count);

  const count = valid.length;
  let insight = 'Solid balance across your planned exit windows.';
  if (onPlan >= early && onPlan >= late && onPlan > 0) {
    insight = `Strong discipline — ${Math.round(
      (onPlan / count) * 100
    )}% of exits landed right inside your planned sell window.`;
  } else if (early > onPlan && early >= late) {
    insight = `You exited early on ${Math.round(
      (early / count) * 100
    )}% of trades — review reflections to see if you locked gains wisely or sold too soon.`;
  } else if (late > early && late > onPlan) {
    insight = `You held past your planned sell date on ${Math.round(
      (late / count) * 100
    )}% of trades — make sure your original thesis still justified staying in.`;
  }

  return {
    count,
    wins,
    losses: count - wins,
    winRate: (wins / count) * 100,
    avgReturnPct: pctSum / count,
    totalDollarPnl: hasDollar ? dollarSum : null,
    avgDaysHeld: Math.round(daysSum / count),
    bestTrade,
    worstTrade,
    tagStats,
    adherence: {
      early,
      onPlan,
      late,
      insight,
    },
    targetsSet,
    targetsHit,
  };
}

export interface AllocationSlice {
  symbol: string;
  marketValue: number;
  costBasis: number;
  weightPct: number;
  pnlPct: number;
  lotCount: number;
}

export interface PortfolioAllocation {
  totalMarketValue: number;
  totalCostBasis: number;
  hasWeightedShares: boolean;
  slices: AllocationSlice[];
}

/**
 * Computes portfolio position weights across open holdings, aggregating multiple lots
 * of the same ticker and falling back cleanly to equal weighting when shares are unset.
 */
export function computePortfolioAllocation(
  openTrades: Trade[],
  quotes: Record<string, QuoteSnapshot>
): PortfolioAllocation {
  const active = openTrades.filter((t) => t.status === 'open');
  if (active.length === 0) {
    return {
      totalMarketValue: 0,
      totalCostBasis: 0,
      hasWeightedShares: false,
      slices: [],
    };
  }

  const bySymbol = new Map<
    string,
    {
      marketValue: number;
      costBasis: number;
      lotCount: number;
      pctSum: number;
      hasShares: boolean;
    }
  >();

  let totalMarketValue = 0;
  let totalCostBasis = 0;

  for (const t of active) {
    const sym = t.symbol.toUpperCase();
    const q = quotes[sym];
    const currentPrice = q?.price ?? t.buyPrice;
    const pnl = calculatePnl(
      t.buyPrice,
      currentPrice,
      t.shares,
      t.buyFees ?? null,
      t.sellFees ?? null
    );
    const prev = bySymbol.get(sym) ?? {
      marketValue: 0,
      costBasis: 0,
      lotCount: 0,
      pctSum: 0,
      hasShares: false,
    };

    prev.lotCount += 1;
    prev.pctSum += pnl.changePercent;
    if (pnl.currentValue !== null && pnl.totalSpend !== null) {
      prev.marketValue += pnl.currentValue;
      prev.costBasis += pnl.totalSpend;
      prev.hasShares = true;
      totalMarketValue += pnl.currentValue;
      totalCostBasis += pnl.totalSpend;
    }
    bySymbol.set(sym, prev);
  }

  const hasWeightedShares = totalMarketValue > 0;
  const totalLots = active.length;

  const slices: AllocationSlice[] = Array.from(bySymbol.entries())
    .map(([symbol, entry]) => {
      const weightPct = hasWeightedShares
        ? (entry.marketValue / totalMarketValue) * 100
        : (entry.lotCount / totalLots) * 100;
      const pnlPct =
        entry.hasShares && entry.costBasis > 0
          ? ((entry.marketValue - entry.costBasis) / entry.costBasis) * 100
          : entry.pctSum / entry.lotCount;
      return {
        symbol,
        marketValue: entry.marketValue,
        costBasis: entry.costBasis,
        weightPct,
        pnlPct,
        lotCount: entry.lotCount,
      };
    })
    .filter((s) => !hasWeightedShares || s.marketValue > 0)
    .sort((a, b) => b.weightPct - a.weightPct || a.symbol.localeCompare(b.symbol));

  return {
    totalMarketValue,
    totalCostBasis,
    hasWeightedShares,
    slices,
  };
}

export interface NextCatalystSummary {
  event: StockEvent;
  daysAway: number;
}

/**
 * Picks the soonest upcoming external catalyst (earnings/dividend), prioritizing
 * catalysts that occur before a holding's planned sell date.
 */
export function pickNextCatalyst(
  events: StockEvent[],
  nowMs: number = Date.now()
): NextCatalystSummary | null {
  const upcoming = events
    .filter((e) => e.kind !== 'estimated_sell' && e.dateMs >= nowMs - DAY_MS)
    .sort((a, b) => a.dateMs - b.dateMs);

  if (upcoming.length === 0) return null;

  const beforeSell = upcoming.find((e) => e.beforeEstimatedSell);
  const chosen = beforeSell ?? upcoming[0];
  const daysAway = Math.max(0, Math.ceil((chosen.dateMs - nowMs) / DAY_MS));
  return { event: chosen, daysAway };
}
