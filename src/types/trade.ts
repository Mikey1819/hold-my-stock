export type PriceSource = 'auto_live' | 'auto_intraday' | 'auto_daily' | 'manual';
export type TradeStatus = 'open' | 'watching' | 'closed';

export interface Trade {
  id: string;
  symbol: string;
  companyName: string;
  buyAt: number; // UTC ms
  buyPrice: number; // USD
  marketPriceAtBuy: number | null;
  priceSource: PriceSource;
  shares: number | null;
  buyFees?: number | null; // Buy-side brokerage, platform fees & tax (USD)
  sellFees?: number | null; // Estimated (while open) or actual (when closed) sell-side fees & tax (USD)
  buyReason: string;
  thesisTags: string[];
  estimatedSellAt: number; // UTC ms
  estimatedSellLabel: string | null;
  targetSellPrice: number | null;
  exitCondition: string | null;
  reminderEnabled: boolean;
  reminderId: string | null;
  status: TradeStatus;
  sellAt: number | null;
  sellPrice: number | null;
  sellReflection: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateTradeInput {
  symbol: string;
  companyName: string;
  buyAt: number;
  buyPrice: number;
  marketPriceAtBuy: number | null;
  priceSource: PriceSource;
  shares: number | null;
  buyFees?: number | null;
  sellFees?: number | null;
  buyReason: string;
  thesisTags: string[];
  estimatedSellAt: number;
  estimatedSellLabel: string | null;
  targetSellPrice: number | null;
  exitCondition: string | null;
  reminderEnabled: boolean;
  reminderId?: string | null;
  status?: 'open' | 'watching';
}

export interface ConvertWatchlistInput {
  buyAt: number;
  buyPrice: number;
  marketPriceAtBuy: number | null;
  priceSource: PriceSource;
  shares: number | null;
  buyFees?: number | null;
  sellFees?: number | null;
  estimatedSellAt: number;
  reminderEnabled: boolean;
}

export interface UpdateTradeInput {
  buyAt?: number;
  buyPrice?: number;
  marketPriceAtBuy?: number | null;
  priceSource?: PriceSource;
  shares?: number | null;
  buyFees?: number | null;
  sellFees?: number | null;
  buyReason?: string;
  thesisTags?: string[];
  estimatedSellAt?: number;
  estimatedSellLabel?: string | null;
  targetSellPrice?: number | null;
  exitCondition?: string | null;
  reminderEnabled?: boolean;
  reminderId?: string | null;
}

export interface CloseTradeInput {
  sellAt: number;
  sellPrice: number;
  sellFees?: number | null;
  sellReflection: string;
}

export interface TradeNote {
  id: string;
  tradeId: string;
  content: string;
  createdAt: number;
}

export interface StockSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

export interface QuoteSnapshot {
  symbol: string;
  price: number;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  marketTime: number | null;
  currency: string;
  companyName?: string;
}

export interface HistoricalPriceLookup {
  symbol: string;
  price: number;
  source: Exclude<PriceSource, 'manual'>;
  matchedTimestamp: number;
  requestedTimestamp: number;
  intervalUsed: 'live' | '1m' | '15m' | '60m' | '1d';
  dayLow: number | null;
  dayHigh: number | null;
  isExactMarketHours: boolean;
  note: string;
}

export type StockEventKind = 'earnings' | 'ex_dividend' | 'dividend_pay' | 'estimated_sell';

export interface StockEvent {
  id: string;
  symbol: string;
  kind: StockEventKind;
  title: string;
  dateMs: number;
  dateDisplay: string;
  subtitle?: string;
  tradeId?: string;
  isEstimated?: boolean;
  beforeEstimatedSell?: boolean;
}

export interface SavedEventAlert {
  eventId: string;
  symbol: string;
  title: string;
  dateMs: number;
  notificationId: string | null;
  createdAt: number;
}

export interface StockNewsItem {
  id: string;
  symbol: string;
  title: string;
  summary: string;
  link: string;
  publisher: string;
  publishedAt: number;
}

export const DEFAULT_THESIS_TAGS = [
  'Undervalued',
  'Earnings Play',
  'Long-Term Compounder',
  'AI / Tech',
  'Dividend',
  'Dip Buy',
  'Swing Trade',
  'Turnaround',
  'Catalyst',
] as const;

export const SELL_HORIZON_PRESETS = [
  { label: '1M', fullLabel: '1 month', months: 1 },
  { label: '3M', fullLabel: '3 months', months: 3 },
  { label: '6M', fullLabel: '6 months', months: 6 },
  { label: '1Y', fullLabel: '1 year', months: 12 },
  { label: '2Y', fullLabel: '2 years', months: 24 },
] as const;
