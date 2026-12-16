export type ChartIntervalChoice = 'live' | '1m' | '15m' | '60m' | '1d';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function normalizeUsTicker(raw: string): string {
  const cleaned = raw.trim().replace(/^\$+/, '').toUpperCase();
  // Convert broker class-share notation (BRK.B, BRK/B, BF.A) to Yahoo canonical BRK-B / BF-A
  return cleaned.replace(/^([A-Z]{1,5})[./]([A-Z])$/, '$1-$2');
}

export function toNasdaqTicker(symbol: string): string {
  const canonical = normalizeUsTicker(symbol);
  return canonical.replace(/^([A-Z]{1,5})-([A-Z])$/, '$1.$2');
}

/**
 * Parses currency/share input robustly across US thousands commas ("$1,250.50", "1,250")
 * and European decimal commas ("310,50") without turning "1,250.50" into 1.25.
 */
export function parseNumericInput(raw: string): number {
  const cleaned = raw.trim().replace(/^\$/, '').replace(/\s+/g, '');
  if (!cleaned) return Number.NaN;

  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    // Both separators present: treat commas as thousands separators ("1,250.50")
    normalized = cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',')) {
    // Only comma(s): treat as thousands separator if matching 1,234 or 1,234,567; else decimal comma
    if (/^-?\d{1,3}(?:,\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else if (/^-?\d+,\d+$/.test(cleaned)) {
      normalized = cleaned.replace(',', '.');
    } else {
      return Number.NaN;
    }
  }

  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
    return Number.NaN;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : Number.NaN;
}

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

  // Compute day low/high across candles sharing the same US Eastern trading day
  // (shifting UTC by -5h keeps 4:00 AM–8:00 PM ET pre/regular/after-hours in one trading date).
  let dayLow: number | null = chosen.low;
  let dayHigh: number | null = chosen.high;
  if (interval !== '1d') {
    const chosenDayKey = Math.floor((chosen.tsMs - 5 * HOUR_MS) / DAY_MS);
    let minL = Infinity;
    let maxH = -Infinity;
    for (const point of valid) {
      if (Math.floor((point.tsMs - 5 * HOUR_MS) / DAY_MS) === chosenDayKey) {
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
  changePercent: number; // Clean/net return % (on totalSpend) when shares & fees exist; else price %
  grossChangePercent: number;
  costBasis: number | null; // Stock subtotal (buyPrice * shares)
  totalSpend: number | null; // Total out-of-pocket spend (buyPrice * shares + buyFees)
  buyFees: number;
  sellFees: number;
  totalFees: number;
  hasFees: boolean;
  currentValue: number | null; // Gross market value (currentPrice * shares)
  netProceeds: number | null; // Net proceeds after sell fees/tax (currentValue - sellFees)
  dollarPnl: number | null; // Clean/net profit after buy & sell fees/tax
  grossDollarPnl: number | null; // Stock-only profit before fees/tax
  effectiveCostPerShare: number; // totalSpend / shares (or buyPrice when no shares)
  breakEvenSellPrice: number | null; // Minimum sell price/share to reach clean profit >= $0 after ALL fees & tax
  neededToBreakEvenPerShare: number | null; // Extra $/share needed from currentPrice to break even (0 if already profitable)
  neededToBreakEvenPercent: number | null; // % gain needed from currentPrice to break even (0 if already profitable)
  isAboveBreakEven: boolean;
}

function sanitizeFee(fee: number | null | undefined): number {
  return typeof fee === 'number' && Number.isFinite(fee) && fee > 0 ? fee : 0;
}

/**
 * Computes the minimum sell price per share needed to achieve clean profit (>= $0)
 * after covering buy-side fees/tax AND estimated/actual sell-side fees/tax.
 * Rounds UP to the nearest cent so selling at the displayed price never loses a penny to rounding.
 */
export function calculateBreakEvenPrice(
  buyPrice: number,
  shares: number | null,
  buyFees: number | null = null,
  sellFees: number | null = null
): number | null {
  if (!Number.isFinite(buyPrice) || buyPrice <= 0) return null;
  if (shares === null || !Number.isFinite(shares) || shares <= 0) return null;
  const fBuy = sanitizeFee(buyFees);
  const fSell = sanitizeFee(sellFees);
  if (fBuy === 0 && fSell === 0) return roundPrice(buyPrice);
  const raw = (buyPrice * shares + fBuy + fSell) / shares;
  return Math.ceil((raw - 1e-9) * 100) / 100;
}

/**
 * Given a broker receipt's Total Spend (incl. fees & tax), derives the implied Buy Fees & Tax ($).
 */
export function deriveFeesFromTotalSpend(
  totalSpend: number,
  buyPrice: number,
  shares: number
): number | null {
  if (
    !Number.isFinite(totalSpend) ||
    totalSpend <= 0 ||
    !Number.isFinite(buyPrice) ||
    buyPrice <= 0 ||
    !Number.isFinite(shares) ||
    shares <= 0
  ) {
    return null;
  }
  const gross = buyPrice * shares;
  const diff = roundPrice(totalSpend - gross);
  return diff >= 0 ? diff : null;
}

export function calculatePnl(
  buyPrice: number,
  currentPrice: number,
  shares: number | null,
  buyFees: number | null = null,
  sellFees: number | null = null
): PnlSummary {
  const fBuy = sanitizeFee(buyFees);
  const fSell = sanitizeFee(sellFees);
  const totalFees = roundPrice(fBuy + fSell);
  const hasFees = totalFees > 0;

  const changePerShare = currentPrice - buyPrice;
  const grossChangePercent = buyPrice > 0 ? (changePerShare / buyPrice) * 100 : 0;

  if (shares !== null && shares > 0) {
    const costBasis = buyPrice * shares;
    const totalSpend = costBasis + fBuy;
    const currentValue = currentPrice * shares;
    const netProceeds = currentValue - fSell;
    const grossDollarPnl = currentValue - costBasis;
    const dollarPnl = netProceeds - totalSpend;
    const changePercent = totalSpend > 0 ? (dollarPnl / totalSpend) * 100 : grossChangePercent;
    const effectiveCostPerShare = roundPrice(totalSpend / shares);
    const breakEvenSellPrice = calculateBreakEvenPrice(buyPrice, shares, fBuy, fSell);
    const isAboveBreakEven =
      breakEvenSellPrice !== null ? currentPrice >= breakEvenSellPrice - 1e-9 : dollarPnl >= 0;
    const neededToBreakEvenPerShare =
      breakEvenSellPrice !== null
        ? Math.max(0, roundPrice(breakEvenSellPrice - currentPrice))
        : null;
    const neededToBreakEvenPercent =
      neededToBreakEvenPerShare !== null && currentPrice > 0
        ? (neededToBreakEvenPerShare / currentPrice) * 100
        : null;

    return {
      changePerShare,
      changePercent,
      grossChangePercent,
      costBasis,
      totalSpend,
      buyFees: fBuy,
      sellFees: fSell,
      totalFees,
      hasFees,
      currentValue,
      netProceeds,
      dollarPnl,
      grossDollarPnl,
      effectiveCostPerShare,
      breakEvenSellPrice,
      neededToBreakEvenPerShare,
      neededToBreakEvenPercent,
      isAboveBreakEven,
    };
  }

  return {
    changePerShare,
    changePercent: grossChangePercent,
    grossChangePercent,
    costBasis: null,
    totalSpend: null,
    buyFees: fBuy,
    sellFees: fSell,
    totalFees,
    hasFees,
    currentValue: null,
    netProceeds: null,
    dollarPnl: null,
    grossDollarPnl: null,
    effectiveCostPerShare: buyPrice,
    breakEvenSellPrice: null,
    neededToBreakEvenPerShare: null,
    neededToBreakEvenPercent: null,
    isAboveBreakEven: currentPrice >= buyPrice,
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
