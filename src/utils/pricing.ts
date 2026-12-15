export type ChartIntervalChoice = 'live' | '1m' | '15m' | '60m' | '1d';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function selectChartInterval(buyAtMs: number, nowMs: number = Date.now()): ChartIntervalChoice {
  const diff = nowMs - buyAtMs;
  if (diff <= 5 * MINUTE_MS) {
    return 'live';
  }
  if (diff <= 6.5 * DAY_MS) {
    return '1m';
  }
  if (diff <= 55 * DAY_MS) {
    return '15m';
  }
  if (diff <= 700 * DAY_MS) {
    return '60m';
  }
  return '1d';
}

export interface CandleArrays {
  timestampsSec: number[];
  opens: (number | null)[];
  highs: (number | null)[];
  lows: (number | null)[];
  closes: (number | null)[];
}

export interface MatchedCandle {
  price: number;
  matchedTimestamp: number;
  dayLow: number | null;
  dayHigh: number | null;
  isExactMarketHours: boolean;
}

export function findNearestCandle(
  candles: CandleArrays,
  targetMs: number,
  interval: Exclude<ChartIntervalChoice, 'live'>
): MatchedCandle | null {
  const valid: { tsMs: number; price: number; low: number | null; high: number | null }[] = [];

  for (let i = 0; i < candles.timestampsSec.length; i++) {
    const sec = candles.timestampsSec[i];
    if (typeof sec !== 'number' || !Number.isFinite(sec)) continue;
    const close = candles.closes[i];
    const open = candles.opens[i];
    const price =
      typeof close === 'number' && Number.isFinite(close)
        ? close
        : typeof open === 'number' && Number.isFinite(open)
          ? open
          : null;
    if (price === null) continue;

    const low = typeof candles.lows[i] === 'number' && Number.isFinite(candles.lows[i]!) ? candles.lows[i]! : null;
    const high = typeof candles.highs[i] === 'number' && Number.isFinite(candles.highs[i]!) ? candles.highs[i]! : null;
    valid.push({ tsMs: sec * 1000, price, low, high });
  }

  if (valid.length === 0) return null;

  // Find closest candle overall and closest candle at-or-before targetMs
  let closestOverall = valid[0];
  let minOverallDiff = Math.abs(valid[0].tsMs - targetMs);
  let closestPrior: (typeof valid)[number] | null = null;

  for (const point of valid) {
    const diff = Math.abs(point.tsMs - targetMs);
    if (diff < minOverallDiff) {
      minOverallDiff = diff;
      closestOverall = point;
    }
    if (point.tsMs <= targetMs) {
      if (!closestPrior || point.tsMs > closestPrior.tsMs) {
        closestPrior = point;
      }
    }
  }

  const exactToleranceMs =
    interval === '1m'
      ? 10 * MINUTE_MS
      : interval === '15m'
        ? 45 * MINUTE_MS
        : interval === '60m'
          ? 2 * HOUR_MS
          : 36 * HOUR_MS;

  // If the overall nearest candle is within market tolerance, use it;
  // otherwise prefer the nearest prior trading candle (market closed / weekend / holiday).
  const chosen =
    minOverallDiff <= exactToleranceMs
      ? closestOverall
      : closestPrior ?? closestOverall;

  const chosenDiff = Math.abs(chosen.tsMs - targetMs);
  const isExactMarketHours = chosenDiff <= exactToleranceMs;

  // Compute day low/high across candles sharing the same UTC day as the chosen candle
  // (for daily candles, chosen.low/chosen.high is directly that day's range).
  let dayLow: number | null = chosen.low;
  let dayHigh: number | null = chosen.high;
  if (interval !== '1d') {
    const chosenDayKey = Math.floor(chosen.tsMs / DAY_MS);
    let minL = Infinity;
    let maxH = -Infinity;
    for (const point of valid) {
      if (Math.floor(point.tsMs / DAY_MS) === chosenDayKey) {
        const l = point.low ?? point.price;
        const h = point.high ?? point.price;
        if (l < minL) minL = l;
        if (h > maxH) maxH = h;
      }
    }
    if (Number.isFinite(minL)) dayLow = minL;
    if (Number.isFinite(maxH)) dayHigh = maxH;
  }

  return {
    price: roundPrice(chosen.price),
    matchedTimestamp: chosen.tsMs,
    dayLow: dayLow !== null ? roundPrice(dayLow) : null,
    dayHigh: dayHigh !== null ? roundPrice(dayHigh) : null,
    isExactMarketHours,
  };
}

export function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface PnlSummary {
  changePerShare: number;
  changePercent: number;
  costBasis: number | null;
  currentValue: number | null;
  dollarPnl: number | null;
}

export function calculatePnl(
  buyPrice: number,
  currentPrice: number,
  shares: number | null
): PnlSummary {
  const changePerShare = currentPrice - buyPrice;
  const changePercent = buyPrice > 0 ? (changePerShare / buyPrice) * 100 : 0;

  if (shares !== null && shares > 0) {
    const costBasis = buyPrice * shares;
    const currentValue = currentPrice * shares;
    const dollarPnl = currentValue - costBasis;
    return {
      changePerShare,
      changePercent,
      costBasis,
      currentValue,
      dollarPnl,
    };
  }

  return {
    changePerShare,
    changePercent,
    costBasis: null,
    currentValue: null,
    dollarPnl: null,
  };
}

export interface SellCountdown {
  daysLeft: number;
  isOverdue: boolean;
  isSoon: boolean; // <= 14 days remaining (or overdue)
  label: string;
}

export function getSellCountdown(
  estimatedSellAt: number,
  nowMs: number = Date.now(),
  soonWindowDays = 14
): SellCountdown {
  const diffMs = estimatedSellAt - nowMs;
  const daysLeft = Math.ceil(diffMs / DAY_MS);

  if (daysLeft < 0) {
    const overdue = Math.abs(daysLeft);
    return {
      daysLeft,
      isOverdue: true,
      isSoon: true,
      label: overdue === 1 ? '1d overdue' : `${overdue}d overdue`,
    };
  }
  if (daysLeft === 0) {
    return {
      daysLeft: 0,
      isOverdue: false,
      isSoon: true,
      label: 'Sell date today',
    };
  }
  if (daysLeft === 1) {
    return {
      daysLeft: 1,
      isOverdue: false,
      isSoon: true,
      label: 'Sell tomorrow',
    };
  }
  if (daysLeft <= soonWindowDays) {
    return {
      daysLeft,
      isOverdue: false,
      isSoon: true,
      label: `Sell in ${daysLeft}d`,
    };
  }
  if (daysLeft < 60) {
    return {
      daysLeft,
      isOverdue: false,
      isSoon: false,
      label: `Sell in ${daysLeft}d`,
    };
  }
  const months = Math.round(daysLeft / 30);
  return {
    daysLeft,
    isOverdue: false,
    isSoon: false,
    label: months >= 12 ? `Sell in ${(daysLeft / 365).toFixed(1)}y` : `Sell in ~${months}mo`,
  };
}

export function computeReminderFireDate(
  targetDateMs: number,
  leadDays: number,
  reminderHour: number,
  nowMs: number = Date.now()
): Date {
  const safeHour =
    Number.isInteger(reminderHour) && reminderHour >= 0 && reminderHour <= 23
      ? reminderHour
      : 9;
  const safeLead = Number.isFinite(leadDays) && leadDays >= 0 ? leadDays : 0;

  const candidate = new Date(targetDateMs - safeLead * DAY_MS);
  candidate.setHours(safeHour, 0, 0, 0);

  const minTrigger = nowMs + 60 * 1000;
  if (candidate.getTime() > minTrigger) {
    return candidate;
  }

  // Fallback to target day itself if lead date already passed
  const onDay = new Date(targetDateMs);
  onDay.setHours(safeHour, 0, 0, 0);
  if (onDay.getTime() > minTrigger) {
    return onDay;
  }

  return new Date(nowMs + 60 * 60 * 1000);
}

export function getDaysHeld(buyAt: number, endAt: number = Date.now()): number {
  return Math.max(0, Math.floor((endAt - buyAt) / DAY_MS));
}

export function addMonths(baseMs: number, months: number): number {
  const d = new Date(baseMs);
  const originalDay = d.getDate();
  d.setMonth(d.getMonth() + months);
  // Handle end-of-month rollover (e.g. Jan 31 + 1m -> Feb 28)
  if (d.getDate() !== originalDay) {
    d.setDate(0);
  }
  return d.getTime();
}

export interface AveragedPosition {
  totalShares: number;
  newAvgPrice: number;
  totalCostBasis: number;
  avgPriceDelta: number;
}

export function calculateAveragedPosition(
  existingShares: number,
  existingAvgPrice: number,
  addedShares: number,
  addedPrice: number
): AveragedPosition | null {
  if (
    !Number.isFinite(existingShares) ||
    existingShares <= 0 ||
    !Number.isFinite(existingAvgPrice) ||
    existingAvgPrice <= 0 ||
    !Number.isFinite(addedShares) ||
    addedShares <= 0 ||
    !Number.isFinite(addedPrice) ||
    addedPrice <= 0
  ) {
    return null;
  }

  const totalShares = Math.round((existingShares + addedShares) * 10000) / 10000;
  const rawCost = existingShares * existingAvgPrice + addedShares * addedPrice;
  const newAvgPrice = roundPrice(rawCost / totalShares);
  const totalCostBasis = roundPrice(rawCost);
  const avgPriceDelta = roundPrice(newAvgPrice - existingAvgPrice);

  return {
    totalShares,
    newAvgPrice,
    totalCostBasis,
    avgPriceDelta,
  };
}
