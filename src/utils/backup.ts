import { normalizeUserSettings, type UserSettings } from '../types/settings';
import type {
  PriceSource,
  SavedEventAlert,
  Trade,
  TradeNote,
  TradeStatus,
} from '../types/trade';
import { calculatePnl, normalizeUsTicker } from './pricing';

export const BACKUP_FORMAT_VERSION = 2;
export const CURRENT_SCHEMA_VERSION = 3;

export interface HoldMyStockBackup {
  app: 'HoldMyStock';
  formatVersion: number;
  schemaVersion: number;
  exportedAt: number;
  trades: Trade[];
  notes: TradeNote[];
  settings?: UserSettings;
  eventAlerts?: SavedEventAlert[];
}

const VALID_PRICE_SOURCES = new Set<PriceSource>([
  'auto_live',
  'auto_intraday',
  'auto_daily',
  'manual',
]);

const VALID_STATUSES = new Set<TradeStatus>(['open', 'watching', 'closed']);

export function serializeBackup(
  trades: Trade[],
  notes: TradeNote[],
  exportedAt: number = Date.now(),
  settings?: UserSettings,
  eventAlerts?: SavedEventAlert[]
): string {
  const payload: HoldMyStockBackup = {
    app: 'HoldMyStock',
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt,
    trades,
    notes,
    ...(settings ? { settings } : {}),
    ...(eventAlerts && eventAlerts.length > 0 ? { eventAlerts } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

function asFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function asPositiveNumber(val: unknown): number | null {
  const n = asFiniteNumber(val);
  return n !== null && n > 0 ? n : null;
}

function normalizeTrade(raw: unknown): Trade | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : null;
  const symbol =
    typeof r.symbol === 'string' && r.symbol.trim()
      ? normalizeUsTicker(r.symbol)
      : null;
  const buyAt = asFiniteNumber(r.buyAt);
  const buyPrice = asFiniteNumber(r.buyPrice);
  const estimatedSellAt = asFiniteNumber(r.estimatedSellAt);

  if (!id || !symbol || buyAt === null || buyPrice === null || buyPrice <= 0) {
    return null;
  }

  let thesisTags: string[] = [];
  if (Array.isArray(r.thesisTags)) {
    thesisTags = r.thesisTags.filter((t): t is string => typeof t === 'string');
  } else if (typeof r.thesisTags === 'string') {
    try {
      const parsed = JSON.parse(r.thesisTags);
      if (Array.isArray(parsed)) {
        thesisTags = parsed.filter((t): t is string => typeof t === 'string');
      }
    } catch {
      thesisTags = [];
    }
  }

  const rawSource = typeof r.priceSource === 'string' ? r.priceSource : 'manual';
  const priceSource: PriceSource = VALID_PRICE_SOURCES.has(rawSource as PriceSource)
    ? (rawSource as PriceSource)
    : 'manual';

  const rawStatus = typeof r.status === 'string' ? r.status : 'open';
  const status: TradeStatus = VALID_STATUSES.has(rawStatus as TradeStatus)
    ? (rawStatus as TradeStatus)
    : 'open';

  const now = Date.now();
  return {
    id,
    symbol,
    companyName:
      typeof r.companyName === 'string' && r.companyName.trim()
        ? r.companyName.trim()
        : symbol,
    buyAt,
    buyPrice,
    marketPriceAtBuy: asPositiveNumber(r.marketPriceAtBuy),
    priceSource,
    shares: asPositiveNumber(r.shares),
    buyFees: asPositiveNumber(r.buyFees),
    sellFees: asPositiveNumber(r.sellFees),
    buyReason: typeof r.buyReason === 'string' ? r.buyReason : '',
    thesisTags,
    estimatedSellAt: estimatedSellAt ?? buyAt + 180 * 24 * 60 * 60 * 1000,
    estimatedSellLabel:
      typeof r.estimatedSellLabel === 'string' ? r.estimatedSellLabel : null,
    targetSellPrice: asPositiveNumber(r.targetSellPrice),
    exitCondition: typeof r.exitCondition === 'string' ? r.exitCondition : null,
    reminderEnabled: Boolean(r.reminderEnabled),
    reminderId: null, // Re-scheduled cleanly on the restored device
    status,
    sellAt: asFiniteNumber(r.sellAt),
    sellPrice: asPositiveNumber(r.sellPrice),
    sellReflection:
      typeof r.sellReflection === 'string' ? r.sellReflection : null,
    createdAt: asFiniteNumber(r.createdAt) ?? now,
    updatedAt: asFiniteNumber(r.updatedAt) ?? now,
  };
}

function normalizeNote(raw: unknown, validTradeIds: Set<string>): TradeNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : null;
  const tradeId =
    typeof r.tradeId === 'string' && r.tradeId.trim() ? r.tradeId.trim() : null;
  const content = typeof r.content === 'string' ? r.content.trim() : '';
  if (!id || !tradeId || !content || !validTradeIds.has(tradeId)) return null;

  return {
    id,
    tradeId,
    content,
    createdAt: asFiniteNumber(r.createdAt) ?? Date.now(),
  };
}

function normalizeEventAlert(
  raw: unknown,
  nowMs: number = Date.now()
): SavedEventAlert | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const eventId =
    typeof r.eventId === 'string' && r.eventId.trim() ? r.eventId.trim() : null;
  const symbol =
    typeof r.symbol === 'string' && r.symbol.trim()
      ? normalizeUsTicker(r.symbol)
      : null;
  const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim() : null;
  const dateMs = asFiniteNumber(r.dateMs);
  if (!eventId || !symbol || !title || dateMs === null) return null;
  // Drop alerts expired more than 2 days ago
  if (dateMs < nowMs - 2 * 24 * 60 * 60 * 1000) return null;

  return {
    eventId,
    symbol,
    title,
    dateMs,
    notificationId: null, // Re-scheduled cleanly on the restored device
    createdAt: asFiniteNumber(r.createdAt) ?? nowMs,
  };
}

export function parseBackupPayload(rawJson: string): HoldMyStockBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup JSON must be an object.');
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.trades)) {
    throw new Error('Backup JSON is missing a "trades" array.');
  }

  const trades: Trade[] = [];
  const seenTradeIds = new Set<string>();
  for (const item of obj.trades) {
    const t = normalizeTrade(item);
    if (t && !seenTradeIds.has(t.id)) {
      seenTradeIds.add(t.id);
      trades.push(t);
    }
  }

  const notes: TradeNote[] = [];
  const seenNoteIds = new Set<string>();
  if (Array.isArray(obj.notes)) {
    for (const item of obj.notes) {
      const n = normalizeNote(item, seenTradeIds);
      if (n && !seenNoteIds.has(n.id)) {
        seenNoteIds.add(n.id);
        notes.push(n);
      }
    }
  }

  const eventAlerts: SavedEventAlert[] = [];
  const seenEventIds = new Set<string>();
  const nowMs = Date.now();
  if (Array.isArray(obj.eventAlerts)) {
    for (const item of obj.eventAlerts) {
      const a = normalizeEventAlert(item, nowMs);
      if (a && !seenEventIds.has(a.eventId)) {
        seenEventIds.add(a.eventId);
        eventAlerts.push(a);
      }
    }
  }

  return {
    app: 'HoldMyStock',
    formatVersion: asFiniteNumber(obj.formatVersion) ?? BACKUP_FORMAT_VERSION,
    schemaVersion: asFiniteNumber(obj.schemaVersion) ?? CURRENT_SCHEMA_VERSION,
    exportedAt: asFiniteNumber(obj.exportedAt) ?? nowMs,
    trades,
    notes,
    ...(obj.settings && typeof obj.settings === 'object'
      ? { settings: normalizeUserSettings(obj.settings) }
      : {}),
    ...(eventAlerts.length > 0 ? { eventAlerts } : {}),
  };
}

export function mergeBackups(
  existingTrades: Trade[],
  existingNotes: TradeNote[],
  incoming: Pick<HoldMyStockBackup, 'trades' | 'notes'>
): {
  trades: Trade[];
  notes: TradeNote[];
  addedTrades: number;
  updatedTrades: number;
  addedNotes: number;
} {
  const tradeMap = new Map<string, Trade>(existingTrades.map((t) => [t.id, t]));
  let addedTrades = 0;
  let updatedTrades = 0;

  for (const inc of incoming.trades) {
    const prev = tradeMap.get(inc.id);
    if (!prev) {
      tradeMap.set(inc.id, inc);
      addedTrades += 1;
    } else if (inc.updatedAt > prev.updatedAt) {
      tradeMap.set(inc.id, { ...inc, reminderId: prev.reminderId });
      updatedTrades += 1;
    }
  }

  const noteMap = new Map<string, TradeNote>(existingNotes.map((n) => [n.id, n]));
  let addedNotes = 0;
  for (const inc of incoming.notes) {
    if (!noteMap.has(inc.id) && tradeMap.has(inc.tradeId)) {
      noteMap.set(inc.id, inc);
      addedNotes += 1;
    }
  }

  return {
    trades: Array.from(tradeMap.values()),
    notes: Array.from(noteMap.values()),
    addedTrades,
    updatedTrades,
    addedNotes,
  };
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function tradesToCsv(trades: Trade[]): string {
  const headers = [
    'Symbol',
    'Company',
    'Status',
    'Buy Date (ISO)',
    'Buy Price (USD)',
    'Market Price at Buy',
    'Price Source',
    'Shares',
    'Buy Fees & Tax (USD)',
    'Total Spend (USD)',
    'Sell Fees & Tax (USD)',
    'Break-Even Sell Price (USD)',
    'Why I Bought',
    'Tags',
    'Est. Sell Date (ISO)',
    'Sell Horizon Label',
    'Target Price (USD)',
    'Exit Condition',
    'Sell Date (ISO)',
    'Sell Price (USD)',
    'Clean Return %',
    'Clean Profit (USD)',
    'Sell Reflection',
  ];

  const rows = trades.map((t) => {
    const comparePrice = t.status === 'closed' && t.sellPrice !== null ? t.sellPrice : t.buyPrice;
    const pnl = calculatePnl(
      t.buyPrice,
      comparePrice,
      t.shares,
      t.buyFees ?? null,
      t.sellFees ?? null
    );
    const realizedPct =
      t.status === 'closed' && t.sellPrice !== null
        ? pnl.changePercent.toFixed(2)
        : '';
    const realizedDollar =
      t.status === 'closed' && t.sellPrice !== null && pnl.dollarPnl !== null
        ? pnl.dollarPnl.toFixed(2)
        : '';
    return [
      t.symbol,
      t.companyName,
      t.status,
      new Date(t.buyAt).toISOString(),
      t.buyPrice.toFixed(2),
      t.marketPriceAtBuy !== null ? t.marketPriceAtBuy.toFixed(2) : '',
      t.priceSource,
      t.shares ?? '',
      t.buyFees ? t.buyFees.toFixed(2) : '',
      pnl.totalSpend !== null ? pnl.totalSpend.toFixed(2) : '',
      t.sellFees ? t.sellFees.toFixed(2) : '',
      pnl.breakEvenSellPrice !== null ? pnl.breakEvenSellPrice.toFixed(2) : '',
      t.buyReason,
      t.thesisTags.join('; '),
      new Date(t.estimatedSellAt).toISOString(),
      t.estimatedSellLabel ?? '',
      t.targetSellPrice !== null ? t.targetSellPrice.toFixed(2) : '',
      t.exitCondition ?? '',
      t.sellAt !== null ? new Date(t.sellAt).toISOString() : '',
      t.sellPrice !== null ? t.sellPrice.toFixed(2) : '',
      realizedPct,
      realizedDollar,
      t.sellReflection ?? '',
    ]
      .map(csvEscape)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}
