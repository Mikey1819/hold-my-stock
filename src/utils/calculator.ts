import { calculateBreakEvenPrice, roundPrice } from './pricing';

export interface ProfitSimulationInput {
  buyPrice: number;
  /** Total shares held (or planned shares for a watchlist / custom calculation). */
  totalShares: number;
  /** Optional subset of shares to simulate selling (defaults to totalShares). */
  sellShares?: number | null;
  sellPrice: number;
  /** Total buy-side fees & tax paid across totalShares. */
  buyFees?: number | null;
  /** Estimated or actual sell-side fees & tax for this sell transaction. */
  sellFees?: number | null;
}

export interface ProfitSimulationResult {
  effectiveShares: number;
  totalShares: number;
  isPartialSell: boolean;
  stockCost: number;
  allocatedBuyFees: number;
  appliedSellFees: number;
  totalFees: number;
  hasFees: boolean;
  totalSpend: number;
  grossProceeds: number;
  netProceeds: number;
  grossProfit: number;
  cleanProfit: number;
  grossReturnPct: number;
  cleanReturnPct: number;
  breakEvenSellPrice: number;
  isAboveBreakEven: boolean;
  gapToBreakEvenPerShare: number;
  gapToBreakEvenPct: number;
  cushionAboveBreakEvenPerShare: number;
}

export interface SellScenarioRow {
  id: string;
  label: string;
  badge?: 'break_even' | 'live' | 'target' | 'preset';
  sellPrice: number;
  changeVsBuyPct: number;
  netProceeds: number;
  cleanProfit: number;
  cleanReturnPct: number;
}

function cleanPositive(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Simulates selling `sellShares` (or all `totalShares`) at `sellPrice`,
 * accounting for pro-rata buy fees/tax on partial exits and full sell fees/tax.
 */
export function simulateSellProfit(
  input: ProfitSimulationInput
): ProfitSimulationResult | null {
  const { buyPrice, totalShares, sellPrice } = input;
  if (
    !Number.isFinite(buyPrice) ||
    buyPrice <= 0 ||
    !Number.isFinite(totalShares) ||
    totalShares <= 0 ||
    !Number.isFinite(sellPrice) ||
    sellPrice < 0
  ) {
    return null;
  }

  const requestedSell =
    input.sellShares !== undefined &&
    input.sellShares !== null &&
    Number.isFinite(input.sellShares) &&
    input.sellShares > 0
      ? input.sellShares
      : totalShares;

  const effectiveShares = Math.min(requestedSell, totalShares);
  const isPartialSell = effectiveShares < totalShares - 1e-6;

  const rawBuyFees = cleanPositive(input.buyFees);
  const allocatedBuyFees = isPartialSell
    ? roundPrice(rawBuyFees * (effectiveShares / totalShares))
    : roundPrice(rawBuyFees);
  const appliedSellFees = roundPrice(cleanPositive(input.sellFees));
  const totalFees = roundPrice(allocatedBuyFees + appliedSellFees);
  const hasFees = totalFees > 0;

  const stockCost = roundPrice(buyPrice * effectiveShares);
  const totalSpend = roundPrice(stockCost + allocatedBuyFees);
  const grossProceeds = roundPrice(sellPrice * effectiveShares);
  const netProceeds = roundPrice(grossProceeds - appliedSellFees);
  const grossProfit = roundPrice(grossProceeds - stockCost);
  const cleanProfit = roundPrice(netProceeds - totalSpend);

  const grossReturnPct = ((sellPrice - buyPrice) / buyPrice) * 100;
  const cleanReturnPct = totalSpend > 0 ? (cleanProfit / totalSpend) * 100 : grossReturnPct;

  const breakEvenSellPrice =
    calculateBreakEvenPrice(buyPrice, effectiveShares, allocatedBuyFees, appliedSellFees) ??
    roundPrice(buyPrice);

  const isAboveBreakEven = sellPrice >= breakEvenSellPrice - 1e-9;
  const gapToBreakEvenPerShare = Math.max(0, roundPrice(breakEvenSellPrice - sellPrice));
  const gapToBreakEvenPct =
    sellPrice > 0 ? (gapToBreakEvenPerShare / sellPrice) * 100 : 0;
  const cushionAboveBreakEvenPerShare = Math.max(
    0,
    roundPrice(sellPrice - breakEvenSellPrice)
  );

  return {
    effectiveShares,
    totalShares,
    isPartialSell,
    stockCost,
    allocatedBuyFees,
    appliedSellFees,
    totalFees,
    hasFees,
    totalSpend,
    grossProceeds,
    netProceeds,
    grossProfit,
    cleanProfit,
    grossReturnPct,
    cleanReturnPct,
    breakEvenSellPrice,
    isAboveBreakEven,
    gapToBreakEvenPerShare,
    gapToBreakEvenPct,
    cushionAboveBreakEvenPerShare,
  };
}

/**
 * Reverse calculator: given a desired clean profit in USD (after buy & sell fees/tax),
 * returns the minimum sell price per share needed (rounded UP to the next cent so
 * selling at that price guarantees >= desiredCleanProfit).
 */
export function calculateRequiredSellPriceForProfit(
  buyPrice: number,
  shares: number,
  desiredCleanProfit: number,
  buyFees: number | null = null,
  sellFees: number | null = null
): number | null {
  if (
    !Number.isFinite(buyPrice) ||
    buyPrice <= 0 ||
    !Number.isFinite(shares) ||
    shares <= 0 ||
    !Number.isFinite(desiredCleanProfit)
  ) {
    return null;
  }

  const fBuy = cleanPositive(buyFees);
  const fSell = cleanPositive(sellFees);
  const raw = (buyPrice * shares + fBuy + fSell + desiredCleanProfit) / shares;
  if (raw <= 0) return 0;
  return Math.ceil((raw - 1e-9) * 100) / 100;
}

export interface BuildScenariosParams {
  buyPrice: number;
  totalShares: number;
  sellShares?: number | null;
  buyFees?: number | null;
  sellFees?: number | null;
  livePrice?: number | null;
  targetSellPrice?: number | null;
}

/**
 * Builds a clean, sorted comparison table of exit prices (Break-Even, Live,
 * Target, +5%, +10%, +20%, +50%) so users can compare clean profit across price points in 1 tap.
 */
export function buildSellPriceScenarios(
  params: BuildScenariosParams
): SellScenarioRow[] {
  const { buyPrice, totalShares, sellShares, buyFees, sellFees, livePrice, targetSellPrice } =
    params;
  if (!Number.isFinite(buyPrice) || buyPrice <= 0 || !Number.isFinite(totalShares) || totalShares <= 0) {
    return [];
  }

  const baseSim = simulateSellProfit({
    buyPrice,
    totalShares,
    sellShares,
    sellPrice: buyPrice,
    buyFees,
    sellFees,
  });
  if (!baseSim) return [];

  const candidates: {
    id: string;
    label: string;
    badge: SellScenarioRow['badge'];
    price: number;
    priority: number;
  }[] = [
    {
      id: 'break_even',
      label: 'Break-even',
      badge: 'break_even',
      price: baseSim.breakEvenSellPrice,
      priority: 10,
    },
  ];

  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
    candidates.push({
      id: 'live',
      label: 'Live price',
      badge: 'live',
      price: roundPrice(livePrice),
      priority: 9,
    });
  }

  if (
    typeof targetSellPrice === 'number' &&
    Number.isFinite(targetSellPrice) &&
    targetSellPrice > 0
  ) {
    candidates.push({
      id: 'target',
      label: 'Your target',
      badge: 'target',
      price: roundPrice(targetSellPrice),
      priority: 8,
    });
  }

  for (const pct of [5, 10, 20, 50]) {
    candidates.push({
      id: `pct_${pct}`,
      label: `+${pct}% vs buy`,
      badge: 'preset',
      price: roundPrice(buyPrice * (1 + pct / 100)),
      priority: 1,
    });
  }

  // Deduplicate prices within $0.01, keeping higher-priority semantic labels (Break-even / Live / Target)
  const deduped: typeof candidates = [];
  for (const cand of candidates.sort((a, b) => b.priority - a.priority)) {
    if (!deduped.some((existing) => Math.abs(existing.price - cand.price) < 0.01)) {
      deduped.push(cand);
    }
  }

  return deduped
    .sort((a, b) => a.price - b.price)
    .map((item) => {
      const sim = simulateSellProfit({
        buyPrice,
        totalShares,
        sellShares,
        sellPrice: item.price,
        buyFees,
        sellFees,
      })!;
      return {
        id: item.id,
        label: item.label,
        badge: item.badge,
        sellPrice: item.price,
        changeVsBuyPct: sim.grossReturnPct,
        netProceeds: sim.netProceeds,
        cleanProfit: sim.cleanProfit,
        cleanReturnPct: sim.cleanReturnPct,
      };
    });
}
