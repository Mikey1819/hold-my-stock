export function formatCurrency(value: number, showSign = false): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (value < 0) return `-$${formatted}`;
  if (showSign && value > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatPercent(value: number, showSign = true): string {
  const abs = Math.abs(value).toFixed(2);
  if (value < 0) return `-${abs}%`;
  if (showSign && value > 0) return `+${abs}%`;
  return `${abs}%`;
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDateShort(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatTimeShort(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatRelativeTime(ms: number, nowMs: number = Date.now()): string {
  const diffSec = Math.floor((nowMs - ms) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return formatDateShort(ms);
}

export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`;
}

export interface ReceiptTradeLike {
  symbol: string;
  companyName: string;
  status: 'open' | 'watching' | 'closed';
  buyAt: number;
  buyPrice: number;
  shares: number | null;
  buyFees?: number | null;
  sellFees?: number | null;
  buyReason: string;
  thesisTags: string[];
  estimatedSellAt: number;
  estimatedSellLabel: string | null;
  targetSellPrice: number | null;
  sellAt: number | null;
  sellPrice: number | null;
  sellReflection: string | null;
}

/**
 * Formats a shareable plain-text thesis receipt for Open, Watchlist, or Closed trades,
 * omitting share counts & dollar P/L whenever Privacy Mode is enabled.
 */
export function formatTradeReceipt(
  trade: ReceiptTradeLike,
  options: { hideAmounts?: boolean; currentPrice?: number | null } = {}
): string {
  const hideAmounts = Boolean(options.hideAmounts);
  const lines: (string | null)[] = [];

  if (trade.status === 'watching') {
    lines.push(`HoldMyStock Watchlist Idea — ${trade.symbol} (${trade.companyName})`);
    lines.push(`Target Entry: ${formatCurrency(trade.buyPrice)}`);
    if (options.currentPrice !== null && options.currentPrice !== undefined) {
      lines.push(`Current Price: ${formatCurrency(options.currentPrice)}`);
    }
    lines.push(`Why I'm watching: ${trade.buyReason}`);
  } else {
    lines.push(`HoldMyStock Receipt — ${trade.symbol} (${trade.companyName})`);
    const sharesSuffix =
      !hideAmounts && trade.shares !== null && trade.shares > 0
        ? ` (${trade.shares} shares)`
        : '';
    lines.push(
      `Bought: ${formatCurrency(trade.buyPrice)} on ${formatDateTime(trade.buyAt)}${sharesSuffix}`
    );
    const buyFeeVal =
      typeof trade.buyFees === 'number' && trade.buyFees > 0 ? trade.buyFees : 0;
    const sellFeeVal =
      typeof trade.sellFees === 'number' && trade.sellFees > 0 ? trade.sellFees : 0;
    if (trade.shares !== null && trade.shares > 0 && (buyFeeVal > 0 || sellFeeVal > 0)) {
      const totalSpend = trade.buyPrice * trade.shares + buyFeeVal;
      const breakEven =
        Math.ceil(((trade.buyPrice * trade.shares + buyFeeVal + sellFeeVal) / trade.shares - 1e-9) * 100) /
        100;
      if (!hideAmounts) {
        lines.push(
          `Total Spend (incl. fees & tax): ${formatCurrency(totalSpend)} (Buy fees ${formatCurrency(buyFeeVal)}${
            sellFeeVal > 0 ? `, Est. sell fees ${formatCurrency(sellFeeVal)}` : ''
          })`
        );
      }
      lines.push(`Break-Even Sell Price (after fees & tax): ${formatCurrency(breakEven)}`);
    }
    lines.push(`Why I bought: ${trade.buyReason}`);
  }

  if (trade.thesisTags.length > 0) {
    lines.push(`Tags: ${trade.thesisTags.join(', ')}`);
  }

  lines.push(
    `Planned Sell Date: ${formatDateShort(trade.estimatedSellAt)}${
      trade.estimatedSellLabel ? ` (${trade.estimatedSellLabel})` : ''
    }`
  );

  if (trade.targetSellPrice !== null) {
    lines.push(`Target Price: ${formatCurrency(trade.targetSellPrice)}`);
  }

  if (trade.status === 'closed' && trade.sellPrice !== null) {
    const buyFeeVal =
      typeof trade.buyFees === 'number' && trade.buyFees > 0 ? trade.buyFees : 0;
    const sellFeeVal =
      typeof trade.sellFees === 'number' && trade.sellFees > 0 ? trade.sellFees : 0;
    const hasShares = trade.shares !== null && trade.shares > 0;
    const totalSpend = hasShares ? trade.buyPrice * trade.shares! + buyFeeVal : 0;
    const cleanDollar = hasShares
      ? trade.sellPrice * trade.shares! - sellFeeVal - totalSpend
      : null;
    const pct =
      hasShares && totalSpend > 0 && cleanDollar !== null
        ? (cleanDollar / totalSpend) * 100
        : trade.buyPrice > 0
          ? ((trade.sellPrice - trade.buyPrice) / trade.buyPrice) * 100
          : 0;
    const dollarSuffix =
      !hideAmounts && cleanDollar !== null
        ? ` (${formatCurrency(cleanDollar, true)}${buyFeeVal + sellFeeVal > 0 ? ' net' : ''})`
        : '';
    lines.push(
      `Sold: ${formatCurrency(trade.sellPrice)}${
        trade.sellAt ? ` on ${formatDateShort(trade.sellAt)}` : ''
      } · Clean Return ${formatPercent(pct)}${dollarSuffix}`
    );
    if (trade.sellReflection) {
      lines.push(`Reflection: ${trade.sellReflection}`);
    }
  }

  return lines.filter((l): l is string => Boolean(l)).join('\n');
}
