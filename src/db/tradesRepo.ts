import type {
  CloseTradeInput,
  ConvertWatchlistInput,
  CreateTradeInput,
  PriceSource,
  Trade,
  TradeNote,
  TradeStatus,
  UpdateTradeInput,
} from '../types/trade';
import { type HoldMyStockBackup, mergeBackups } from '../utils/backup';
import { generateId } from '../utils/format';
import { readSafeCopy, writeSafeCopy } from '../services/backupStorage';
import { getDb, isWebFallback } from './client';

interface TradeRow {
  id: string;
  symbol: string;
  company_name: string;
  buy_at: number;
  buy_price: number;
  market_price_at_buy: number | null;
  price_source: string;
  shares: number | null;
  buy_fees: number | null;
  sell_fees: number | null;
  buy_reason: string;
  thesis_tags: string;
  estimated_sell_at: number;
  estimated_sell_label: string | null;
  target_sell_price: number | null;
  exit_condition: string | null;
  reminder_enabled: number;
  reminder_id: string | null;
  status: string;
  sell_at: number | null;
  sell_price: number | null;
  sell_reflection: string | null;
  created_at: number;
  updated_at: number;
}

interface TradeNoteRow {
  id: string;
  trade_id: string;
  content: string;
  created_at: number;
}

function rowToTrade(row: TradeRow): Trade {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.thesis_tags);
    if (Array.isArray(parsed)) {
      tags = parsed.filter((t): t is string => typeof t === 'string');
    }
  } catch {
    tags = [];
  }

  return {
    id: row.id,
    symbol: row.symbol,
    companyName: row.company_name,
    buyAt: row.buy_at,
    buyPrice: row.buy_price,
    marketPriceAtBuy: row.market_price_at_buy,
    priceSource: row.price_source as PriceSource,
    shares: row.shares,
    buyFees: row.buy_fees ?? null,
    sellFees: row.sell_fees ?? null,
    buyReason: row.buy_reason,
    thesisTags: tags,
    estimatedSellAt: row.estimated_sell_at,
    estimatedSellLabel: row.estimated_sell_label,
    targetSellPrice: row.target_sell_price,
    exitCondition: row.exit_condition,
    reminderEnabled: row.reminder_enabled === 1,
    reminderId: row.reminder_id,
    status: row.status as TradeStatus,
    sellAt: row.sell_at,
    sellPrice: row.sell_price,
    sellReflection: row.sell_reflection,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToNote(row: TradeNoteRow): TradeNote {
  return {
    id: row.id,
    tradeId: row.trade_id,
    content: row.content,
    createdAt: row.created_at,
  };
}

const WEB_TRADES_KEY = 'holdmystock_trades_v1';
const WEB_NOTES_KEY = 'holdmystock_notes_v1';

function readWebStore<T>(key: string): T[] {
  try {
    if (typeof globalThis.localStorage === 'undefined') return [];
    const raw = globalThis.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function writeWebStore<T>(key: string, items: T[]): void {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(key, JSON.stringify(items));
    }
  } catch {
    // ignore storage quota errors on web preview
  }
}

async function syncShadowCopy(): Promise<void> {
  try {
    const [trades, notes] = await Promise.all([listTrades(), listAllNotes()]);
    await writeSafeCopy(trades, notes);
  } catch {
    // Never fail a trade mutation if shadow copy fails
  }
}

export async function listTrades(status?: TradeStatus): Promise<Trade[]> {
  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    const filtered = status ? all.filter((t) => t.status === status) : all;
    return filtered.sort((a, b) =>
      status === 'closed'
        ? (b.sellAt ?? b.updatedAt) - (a.sellAt ?? a.updatedAt)
        : a.estimatedSellAt - b.estimatedSellAt
    );
  }

  const db = await getDb();
  const rows = status
    ? await db.getAllAsync<TradeRow>(
        status === 'closed'
          ? 'SELECT * FROM trades WHERE status = ? ORDER BY COALESCE(sell_at, updated_at) DESC'
          : 'SELECT * FROM trades WHERE status = ? ORDER BY estimated_sell_at ASC, created_at DESC',
        [status]
      )
    : await db.getAllAsync<TradeRow>(
        'SELECT * FROM trades ORDER BY status DESC, estimated_sell_at ASC'
      );

  return rows.map(rowToTrade);
}

export async function listAllNotes(): Promise<TradeNote[]> {
  if (isWebFallback()) {
    return readWebStore<TradeNote>(WEB_NOTES_KEY).sort(
      (a, b) => b.createdAt - a.createdAt
    );
  }
  const db = await getDb();
  const rows = await db.getAllAsync<TradeNoteRow>(
    'SELECT * FROM trade_notes ORDER BY created_at DESC'
  );
  return rows.map(rowToNote);
}

/**
 * Startup safety net: if primary storage is empty (e.g., after a system cleanup)
 * but the private safe copy has records, restore them automatically.
 */
export async function ensureRecoveredFromSafeCopy(): Promise<boolean> {
  const current = await listTrades();
  if (current.length > 0) return false;
  const safe = await readSafeCopy();
  if (!safe || safe.trades.length === 0) return false;
  await importBackupRecords(safe, 'merge');
  return true;
}

export async function getTradeById(id: string): Promise<Trade | null> {
  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    return all.find((t) => t.id === id) ?? null;
  }

  const db = await getDb();
  const row = await db.getFirstAsync<TradeRow>(
    'SELECT * FROM trades WHERE id = ?',
    [id]
  );
  return row ? rowToTrade(row) : null;
}

async function upsertTradeRow(trade: Trade): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO trades (
      id, symbol, company_name, buy_at, buy_price, market_price_at_buy, price_source,
      shares, buy_fees, sell_fees, buy_reason, thesis_tags, estimated_sell_at, estimated_sell_label,
      target_sell_price, exit_condition, reminder_enabled, reminder_id,
      status, sell_at, sell_price, sell_reflection, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      trade.id,
      trade.symbol,
      trade.companyName,
      trade.buyAt,
      trade.buyPrice,
      trade.marketPriceAtBuy,
      trade.priceSource,
      trade.shares,
      trade.buyFees ?? null,
      trade.sellFees ?? null,
      trade.buyReason,
      JSON.stringify(trade.thesisTags),
      trade.estimatedSellAt,
      trade.estimatedSellLabel,
      trade.targetSellPrice,
      trade.exitCondition,
      trade.reminderEnabled ? 1 : 0,
      trade.reminderId,
      trade.status,
      trade.sellAt,
      trade.sellPrice,
      trade.sellReflection,
      trade.createdAt,
      trade.updatedAt,
    ]
  );
}

function cleanOptionalFee(val: number | null | undefined): number | null {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
}

export async function createTrade(input: CreateTradeInput): Promise<Trade> {
  const now = Date.now();
  const trade: Trade = {
    id: generateId('trd'),
    symbol: input.symbol.trim().toUpperCase(),
    companyName: input.companyName.trim() || input.symbol.trim().toUpperCase(),
    buyAt: input.buyAt,
    buyPrice: input.buyPrice,
    marketPriceAtBuy: input.marketPriceAtBuy,
    priceSource: input.priceSource,
    shares: input.shares,
    buyFees: cleanOptionalFee(input.buyFees),
    sellFees: cleanOptionalFee(input.sellFees),
    buyReason: input.buyReason.trim(),
    thesisTags: input.thesisTags,
    estimatedSellAt: input.estimatedSellAt,
    estimatedSellLabel: input.estimatedSellLabel?.trim() || null,
    targetSellPrice: input.targetSellPrice,
    exitCondition: input.exitCondition?.trim() || null,
    reminderEnabled: input.reminderEnabled,
    reminderId: input.reminderId ?? null,
    status: input.status ?? 'open',
    sellAt: null,
    sellPrice: null,
    sellReflection: null,
    createdAt: now,
    updatedAt: now,
  };

  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    all.unshift(trade);
    writeWebStore(WEB_TRADES_KEY, all);
  } else {
    await upsertTradeRow(trade);
  }

  void syncShadowCopy();
  return trade;
}

export async function updateTrade(
  id: string,
  patch: UpdateTradeInput
): Promise<Trade | null> {
  const existing = await getTradeById(id);
  if (!existing) return null;

  const updated: Trade = {
    ...existing,
    buyAt: patch.buyAt ?? existing.buyAt,
    buyPrice: patch.buyPrice ?? existing.buyPrice,
    marketPriceAtBuy:
      patch.marketPriceAtBuy !== undefined
        ? patch.marketPriceAtBuy
        : existing.marketPriceAtBuy,
    priceSource: patch.priceSource ?? existing.priceSource,
    shares: patch.shares !== undefined ? patch.shares : existing.shares,
    buyFees:
      patch.buyFees !== undefined
        ? cleanOptionalFee(patch.buyFees)
        : (existing.buyFees ?? null),
    sellFees:
      patch.sellFees !== undefined
        ? cleanOptionalFee(patch.sellFees)
        : (existing.sellFees ?? null),
    buyReason:
      patch.buyReason !== undefined ? patch.buyReason.trim() : existing.buyReason,
    thesisTags: patch.thesisTags ?? existing.thesisTags,
    estimatedSellAt: patch.estimatedSellAt ?? existing.estimatedSellAt,
    estimatedSellLabel:
      patch.estimatedSellLabel !== undefined
        ? patch.estimatedSellLabel?.trim() || null
        : existing.estimatedSellLabel,
    targetSellPrice:
      patch.targetSellPrice !== undefined
        ? patch.targetSellPrice
        : existing.targetSellPrice,
    exitCondition:
      patch.exitCondition !== undefined
        ? patch.exitCondition?.trim() || null
        : existing.exitCondition,
    reminderEnabled:
      patch.reminderEnabled !== undefined
        ? patch.reminderEnabled
        : existing.reminderEnabled,
    reminderId:
      patch.reminderId !== undefined ? patch.reminderId : existing.reminderId,
    updatedAt: Date.now(),
  };

  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    const idx = all.findIndex((t) => t.id === id);
    if (idx >= 0) {
      all[idx] = updated;
      writeWebStore(WEB_TRADES_KEY, all);
    }
  } else {
    await upsertTradeRow(updated);
  }

  void syncShadowCopy();
  return updated;
}

export async function closeTrade(
  id: string,
  input: CloseTradeInput
): Promise<Trade | null> {
  const existing = await getTradeById(id);
  if (!existing) return null;

  const updated: Trade = {
    ...existing,
    status: 'closed',
    sellAt: input.sellAt,
    sellPrice: input.sellPrice,
    sellFees:
      input.sellFees !== undefined
        ? cleanOptionalFee(input.sellFees)
        : (existing.sellFees ?? null),
    sellReflection: input.sellReflection.trim() || null,
    reminderEnabled: false,
    reminderId: null,
    updatedAt: Date.now(),
  };

  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    const idx = all.findIndex((t) => t.id === id);
    if (idx >= 0) {
      all[idx] = updated;
      writeWebStore(WEB_TRADES_KEY, all);
    }
  } else {
    await upsertTradeRow(updated);
  }

  void syncShadowCopy();
  return updated;
}

export async function reopenTrade(id: string): Promise<Trade | null> {
  const existing = await getTradeById(id);
  if (!existing) return null;

  const updated: Trade = {
    ...existing,
    status: 'open',
    sellAt: null,
    sellPrice: null,
    updatedAt: Date.now(),
  };

  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    const idx = all.findIndex((t) => t.id === id);
    if (idx >= 0) {
      all[idx] = updated;
      writeWebStore(WEB_TRADES_KEY, all);
    }
  } else {
    await upsertTradeRow(updated);
  }

  void syncShadowCopy();
  return updated;
}

export async function convertWatchlistTrade(
  id: string,
  input: ConvertWatchlistInput & { reminderId?: string | null }
): Promise<Trade | null> {
  const existing = await getTradeById(id);
  if (!existing) return null;

  const updated: Trade = {
    ...existing,
    status: 'open',
    buyAt: input.buyAt,
    buyPrice: input.buyPrice,
    marketPriceAtBuy: input.marketPriceAtBuy,
    priceSource: input.priceSource,
    shares: input.shares,
    buyFees:
      input.buyFees !== undefined
        ? cleanOptionalFee(input.buyFees)
        : (existing.buyFees ?? null),
    sellFees:
      input.sellFees !== undefined
        ? cleanOptionalFee(input.sellFees)
        : (existing.sellFees ?? null),
    estimatedSellAt: input.estimatedSellAt,
    reminderEnabled: input.reminderEnabled,
    reminderId: input.reminderId ?? null,
    updatedAt: Date.now(),
  };

  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    const idx = all.findIndex((t) => t.id === id);
    if (idx >= 0) {
      all[idx] = updated;
      writeWebStore(WEB_TRADES_KEY, all);
    }
  } else {
    await upsertTradeRow(updated);
  }

  void syncShadowCopy();
  return updated;
}

export async function deleteTrade(id: string): Promise<void> {
  if (isWebFallback()) {
    writeWebStore(
      WEB_TRADES_KEY,
      readWebStore<Trade>(WEB_TRADES_KEY).filter((t) => t.id !== id)
    );
    writeWebStore(
      WEB_NOTES_KEY,
      readWebStore<TradeNote>(WEB_NOTES_KEY).filter((n) => n.tradeId !== id)
    );
  } else {
    const db = await getDb();
    await db.runAsync('DELETE FROM trades WHERE id = ?', [id]);
  }
  void syncShadowCopy();
}

export async function restoreDeletedTrade(
  trade: Trade,
  notes: TradeNote[] = []
): Promise<void> {
  if (isWebFallback()) {
    const all = readWebStore<Trade>(WEB_TRADES_KEY);
    if (!all.some((t) => t.id === trade.id)) {
      all.unshift(trade);
      writeWebStore(WEB_TRADES_KEY, all);
    }
    const allNotes = readWebStore<TradeNote>(WEB_NOTES_KEY);
    for (const n of notes) {
      if (!allNotes.some((x) => x.id === n.id)) allNotes.push(n);
    }
    writeWebStore(WEB_NOTES_KEY, allNotes);
  } else {
    await upsertTradeRow(trade);
    const db = await getDb();
    for (const n of notes) {
      await db.runAsync(
        'INSERT OR IGNORE INTO trade_notes (id, trade_id, content, created_at) VALUES (?, ?, ?, ?)',
        [n.id, n.tradeId, n.content, n.createdAt]
      );
    }
  }
  void syncShadowCopy();
}

export async function importBackupRecords(
  backup: Pick<HoldMyStockBackup, 'trades' | 'notes'>,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ addedTrades: number; updatedTrades: number; addedNotes: number }> {
  const [existingTrades, existingNotes] = await Promise.all([
    listTrades(),
    listAllNotes(),
  ]);

  const target =
    mode === 'replace'
      ? {
          trades: backup.trades,
          notes: backup.notes,
          addedTrades: backup.trades.length,
          updatedTrades: 0,
          addedNotes: backup.notes.length,
        }
      : mergeBackups(existingTrades, existingNotes, backup);

  if (isWebFallback()) {
    writeWebStore(WEB_TRADES_KEY, target.trades);
    writeWebStore(WEB_NOTES_KEY, target.notes);
  } else {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      if (mode === 'replace') {
        await db.runAsync('DELETE FROM trade_notes');
        await db.runAsync('DELETE FROM trades');
      }
      for (const trade of target.trades) {
        await upsertTradeRow(trade);
      }
      for (const note of target.notes) {
        await db.runAsync(
          'INSERT OR REPLACE INTO trade_notes (id, trade_id, content, created_at) VALUES (?, ?, ?, ?)',
          [note.id, note.tradeId, note.content, note.createdAt]
        );
      }
    });
  }

  await writeSafeCopy(target.trades, target.notes);
  return {
    addedTrades: target.addedTrades,
    updatedTrades: target.updatedTrades,
    addedNotes: target.addedNotes,
  };
}

export async function listTradeNotes(tradeId: string): Promise<TradeNote[]> {
  if (isWebFallback()) {
    return readWebStore<TradeNote>(WEB_NOTES_KEY)
      .filter((n) => n.tradeId === tradeId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  const db = await getDb();
  const rows = await db.getAllAsync<TradeNoteRow>(
    'SELECT * FROM trade_notes WHERE trade_id = ? ORDER BY created_at DESC',
    [tradeId]
  );
  return rows.map(rowToNote);
}

export async function addTradeNote(
  tradeId: string,
  content: string
): Promise<TradeNote> {
  const note: TradeNote = {
    id: generateId('note'),
    tradeId,
    content: content.trim(),
    createdAt: Date.now(),
  };

  if (isWebFallback()) {
    const all = readWebStore<TradeNote>(WEB_NOTES_KEY);
    all.unshift(note);
    writeWebStore(WEB_NOTES_KEY, all);
  } else {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO trade_notes (id, trade_id, content, created_at) VALUES (?, ?, ?, ?)',
      [note.id, note.tradeId, note.content, note.createdAt]
    );
  }

  void syncShadowCopy();
  return note;
}

export async function deleteTradeNote(noteId: string): Promise<void> {
  if (isWebFallback()) {
    writeWebStore(
      WEB_NOTES_KEY,
      readWebStore<TradeNote>(WEB_NOTES_KEY).filter((n) => n.id !== noteId)
    );
  } else {
    const db = await getDb();
    await db.runAsync('DELETE FROM trade_notes WHERE id = ?', [noteId]);
  }
  void syncShadowCopy();
}
