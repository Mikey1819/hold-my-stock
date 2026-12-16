export type ChartRange = '1mo' | '3mo' | '6mo' | '1y';

export const CHART_RANGES: { id: ChartRange; label: string; interval: '60m' | '1d' }[] = [
  { id: '1mo', label: '1M', interval: '60m' },
  { id: '3mo', label: '3M', interval: '1d' },
  { id: '6mo', label: '6M', interval: '1d' },
  { id: '1y', label: '1Y', interval: '1d' },
];

export interface PricePoint {
  tsMs: number;
  price: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function chooseDefaultChartRange(
  buyAtMs: number,
  nowMs: number = Date.now()
): ChartRange {
  const ageDays = Math.max(0, (nowMs - buyAtMs) / DAY_MS);
  if (ageDays <= 24) return '1mo';
  if (ageDays <= 80) return '3mo';
  if (ageDays <= 170) return '6mo';
  return '1y';
}

export function resolveInitialChartRange(
  preference: 'auto' | ChartRange,
  buyAtMs: number,
  nowMs: number = Date.now()
): ChartRange {
  if (preference !== 'auto') return preference;
  return chooseDefaultChartRange(buyAtMs, nowMs);
}

export interface ChartGeometryInput {
  points: PricePoint[];
  width: number;
  height: number;
  padTop?: number;
  padBottom?: number;
  padLeft?: number;
  padRight?: number;
  buyAt: number;
  buyPrice: number;
  breakEvenPrice?: number | null;
  targetSellPrice: number | null;
  sellAt: number | null;
  sellPrice: number | null;
}

export interface ChartPin {
  x: number;
  y: number;
  inRange: boolean;
  price: number;
  tsMs: number;
}

export interface PlottedPoint {
  x: number;
  y: number;
  tsMs: number;
  price: number;
}

export interface ChartGeometry {
  minPrice: number;
  maxPrice: number;
  firstPrice: number;
  lastPrice: number;
  periodChangePct: number;
  linePath: string;
  areaPath: string;
  plottedPoints: PlottedPoint[];
  lastPoint: { x: number; y: number };
  buyLineY: number;
  buyPin: ChartPin;
  breakEvenLineY: number | null;
  targetLineY: number | null;
  sellPin: ChartPin | null;
}

export function computeChartGeometry(input: ChartGeometryInput): ChartGeometry | null {
  const valid = input.points
    .filter((p) => Number.isFinite(p.tsMs) && Number.isFinite(p.price) && p.price > 0)
    .sort((a, b) => a.tsMs - b.tsMs);

  if (valid.length < 2 || input.width <= 0 || input.height <= 0) {
    return null;
  }

  const padTop = input.padTop ?? 14;
  const padBottom = input.padBottom ?? 14;
  const padLeft = input.padLeft ?? 6;
  const padRight = input.padRight ?? 6;
  const innerW = Math.max(1, input.width - padLeft - padRight);
  const innerH = Math.max(1, input.height - padTop - padBottom);

  const minTs = valid[0].tsMs;
  const maxTs = valid[valid.length - 1].tsMs;
  const tsSpan = Math.max(1, maxTs - minTs);

  // Include buyPrice, optional targetSellPrice (if reasonably close), and sellPrice in Y domain
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (const p of valid) {
    if (p.price < rawMin) rawMin = p.price;
    if (p.price > rawMax) rawMax = p.price;
  }
  rawMin = Math.min(rawMin, input.buyPrice);
  rawMax = Math.max(rawMax, input.buyPrice);

  const showBreakEvenLine =
    typeof input.breakEvenPrice === 'number' &&
    Number.isFinite(input.breakEvenPrice) &&
    input.breakEvenPrice > input.buyPrice + 0.005 &&
    input.breakEvenPrice <= rawMax * 2.5;
  if (showBreakEvenLine && input.breakEvenPrice) {
    rawMin = Math.min(rawMin, input.breakEvenPrice);
    rawMax = Math.max(rawMax, input.breakEvenPrice);
  }

  if (input.sellPrice !== null && input.sellPrice > 0) {
    rawMin = Math.min(rawMin, input.sellPrice);
    rawMax = Math.max(rawMax, input.sellPrice);
  }

  // Include targetSellPrice on the chart if it isn't wildly off-scale (>3x max price)
  const showTargetLine =
    input.targetSellPrice !== null &&
    input.targetSellPrice > 0 &&
    input.targetSellPrice <= rawMax * 2.5;
  if (showTargetLine && input.targetSellPrice !== null) {
    rawMin = Math.min(rawMin, input.targetSellPrice);
    rawMax = Math.max(rawMax, input.targetSellPrice);
  }

  const rawSpan = Math.max(0.01, rawMax - rawMin);
  const minPrice = Math.max(0, rawMin - rawSpan * 0.08);
  const maxPrice = rawMax + rawSpan * 0.08;
  const priceSpan = Math.max(0.01, maxPrice - minPrice);

  const toX = (ts: number) =>
    padLeft + Math.max(0, Math.min(1, (ts - minTs) / tsSpan)) * innerW;
  const toY = (price: number) =>
    padTop + (1 - Math.max(0, Math.min(1, (price - minPrice) / priceSpan))) * innerH;

  const coords: PlottedPoint[] = valid.map((p) => ({
    x: round1(toX(p.tsMs)),
    y: round1(toY(p.price)),
    tsMs: p.tsMs,
    price: p.price,
  }));

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
    .join(' ');
  const bottomY = round1(padTop + innerH);
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${bottomY} L ${coords[0].x} ${bottomY} Z`;

  const buyLineY = round1(toY(input.buyPrice));
  const buyInRange = input.buyAt >= minTs - DAY_MS && input.buyAt <= maxTs + DAY_MS;
  const buyPin: ChartPin = {
    x: round1(toX(input.buyAt)),
    y: buyLineY,
    inRange: buyInRange,
    price: input.buyPrice,
    tsMs: input.buyAt,
  };

  const breakEvenLineY =
    showBreakEvenLine && input.breakEvenPrice
      ? round1(toY(input.breakEvenPrice))
      : null;

  const targetLineY =
    showTargetLine && input.targetSellPrice !== null
      ? round1(toY(input.targetSellPrice))
      : null;

  let sellPin: ChartPin | null = null;
  if (input.sellAt !== null && input.sellPrice !== null && input.sellPrice > 0) {
    const sellInRange = input.sellAt >= minTs - DAY_MS && input.sellAt <= maxTs + DAY_MS;
    sellPin = {
      x: round1(toX(input.sellAt)),
      y: round1(toY(input.sellPrice)),
      inRange: sellInRange,
      price: input.sellPrice,
      tsMs: input.sellAt,
    };
  }

  const firstPrice = valid[0].price;
  const lastPrice = valid[valid.length - 1].price;
  const periodChangePct =
    firstPrice > 0 ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0;

  return {
    minPrice,
    maxPrice,
    firstPrice,
    lastPrice,
    periodChangePct,
    linePath,
    areaPath,
    plottedPoints: coords,
    lastPoint: coords[coords.length - 1],
    buyLineY,
    buyPin,
    breakEvenLineY,
    targetLineY,
    sellPin,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Finds the plotted chart point closest horizontally to an inspected touch/click X coordinate.
 */
export function findNearestPlottedPoint(
  plottedPoints: PlottedPoint[],
  targetX: number
): PlottedPoint | null {
  if (plottedPoints.length === 0 || !Number.isFinite(targetX)) return null;
  let best = plottedPoints[0];
  let bestDist = Math.abs(best.x - targetX);
  for (let i = 1; i < plottedPoints.length; i++) {
    const dist = Math.abs(plottedPoints[i].x - targetX);
    if (dist < bestDist) {
      bestDist = dist;
      best = plottedPoints[i];
    }
  }
  return best;
}

export interface HoldProgress {
  elapsedDays: number;
  totalDays: number;
  remainingDays: number;
  ratio: number; // 0..1
  isOverdue: boolean;
}

export function computeHoldProgress(
  buyAt: number,
  estimatedSellAt: number,
  nowMs: number = Date.now()
): HoldProgress {
  const totalDays = Math.max(1, Math.round((estimatedSellAt - buyAt) / DAY_MS));
  const elapsedDays = Math.max(0, Math.floor((nowMs - buyAt) / DAY_MS));
  const remainingDays = Math.ceil((estimatedSellAt - nowMs) / DAY_MS);
  const ratio = Math.max(0, Math.min(1, (nowMs - buyAt) / Math.max(1, estimatedSellAt - buyAt)));

  return {
    elapsedDays,
    totalDays,
    remainingDays,
    ratio,
    isOverdue: remainingDays < 0,
  };
}
