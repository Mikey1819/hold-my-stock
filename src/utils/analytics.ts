import type { Trade } from '../types/trade';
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
    const pnl = calculatePnl(t.buyPrice, sellPrice, t.shares);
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
