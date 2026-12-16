import { Platform } from 'react-native';
import * as SQLite from 'expo-sqlite';

import { CURRENT_SCHEMA_VERSION } from '../utils/backup';

export const DB_NAME = 'holdmystock.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/**
 * Forward-only, additive SQLite migrations tracked via PRAGMA user_version.
 * Never drops tables or deletes user records when the app updates.
 */
async function runMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `);

  const row = await db.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version'
  );
  let version = row?.user_version ?? 0;

  if (version < 1) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS trades (
        id TEXT PRIMARY KEY NOT NULL,
        symbol TEXT NOT NULL,
        company_name TEXT NOT NULL,
        buy_at INTEGER NOT NULL,
        buy_price REAL NOT NULL,
        market_price_at_buy REAL,
        price_source TEXT NOT NULL DEFAULT 'manual',
        shares REAL,
        buy_reason TEXT NOT NULL,
        thesis_tags TEXT NOT NULL DEFAULT '[]',
        estimated_sell_at INTEGER NOT NULL,
        estimated_sell_label TEXT,
        target_sell_price REAL,
        exit_condition TEXT,
        reminder_enabled INTEGER NOT NULL DEFAULT 1,
        reminder_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        sell_at INTEGER,
        sell_price REAL,
        sell_reflection TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
      CREATE INDEX IF NOT EXISTS idx_trades_symbol ON trades(symbol);
      CREATE INDEX IF NOT EXISTS idx_trades_sell_at ON trades(estimated_sell_at);

      CREATE TABLE IF NOT EXISTS trade_notes (
        id TEXT PRIMARY KEY NOT NULL,
        trade_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (trade_id) REFERENCES trades(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_trade_notes_trade ON trade_notes(trade_id);

      PRAGMA user_version = 1;
    `);
    version = 1;
  }

  if (version < 2) {
    // Metadata table tracks schema history & safe-copy timestamps across updates
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      INSERT OR IGNORE INTO app_meta (key, value, updated_at)
      VALUES ('schema_migrated_v2', 'true', ${Date.now()});

      PRAGMA user_version = 2;
    `);
    version = 2;
  }

  if (version < 3) {
    // Forward-only additive columns for buy/sell fees & tax (total spend + break-even sell price)
    const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(trades)');
    const existing = new Set(cols.map((c) => c.name));
    if (!existing.has('buy_fees')) {
      await db.execAsync('ALTER TABLE trades ADD COLUMN buy_fees REAL;');
    }
    if (!existing.has('sell_fees')) {
      await db.execAsync('ALTER TABLE trades ADD COLUMN sell_fees REAL;');
    }
    await db.execAsync(`
      INSERT OR IGNORE INTO app_meta (key, value, updated_at)
      VALUES ('schema_migrated_v3', 'true', ${Date.now()});

      PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};
    `);
    version = CURRENT_SCHEMA_VERSION;
  }
}

export function isWebFallback(): boolean {
  return Platform.OS === 'web';
}

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const db = await SQLite.openDatabaseAsync(DB_NAME);
        await runMigrations(db);
        return db;
      } catch (err) {
        dbPromise = null;
        throw err;
      }
    })();
  }
  return dbPromise;
}

export async function getSchemaVersion(): Promise<number> {
  if (isWebFallback()) return CURRENT_SCHEMA_VERSION;
  const db = await getDb();
  const row = await db.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version'
  );
  return row?.user_version ?? CURRENT_SCHEMA_VERSION;
}
