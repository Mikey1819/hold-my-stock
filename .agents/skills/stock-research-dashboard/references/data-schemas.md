# Data Schemas, Migrations & Backup Contracts

## 1. SQLite Database (`holdmystock.db`)

- **Native:** `src/db/client.ts` via `expo-sqlite` (`openDatabaseAsync('holdmystock.db')`), WAL mode + foreign keys enabled.
- **Web preview:** `src/db/client.web.ts` stubs native SQLite (no `expo-sqlite` import) and `tradesRepo.ts` / `settingsRepo.ts` / `eventAlertsRepo.ts` / `marketCacheRepo.ts` fall back to `localStorage` keys (`holdmystock_trades_v1`, `holdmystock_notes_v1`, `holdmystock_user_settings_v1`, `holdmystock_event_reminders_v1`, `holdmystock_quotes_cache_v1`, `holdmystock_intel_cache_v1`, `holdmystock_safe_copy_v1`).
- **Schema version:** Tracked via `PRAGMA user_version` (`CURRENT_SCHEMA_VERSION = 3` in `src/utils/backup.ts`).
  - **v1:** `trades`, `trade_notes`, indexes (`idx_trades_status`, `idx_trades_symbol`, `idx_trades_sell_at`, `idx_trade_notes_trade`).
  - **v2:** `app_meta (key TEXT PK, value TEXT, updated_at INTEGER)` storing `schema_migrated_v2`, `user_settings_v1`, `event_reminders_v1`, `market_quotes_cache_v1`, and `market_intel_cache_v1`.
  - **v3:** Forward-only additive `ALTER TABLE trades ADD COLUMN buy_fees REAL` & `sell_fees REAL` (with `PRAGMA table_info(trades)` existence guard) for total spend, clean profit, and after-tax break-even sell price.
  - **Migration rule:** Future upgrades (`v4+`) must ONLY use `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN` inside `runMigrations()` and increment `CURRENT_SCHEMA_VERSION`. Never drop or truncate user tables.

### `trades` Table Columns (`src/types/trade.ts` ↔ `src/db/tradesRepo.ts`)

| SQLite Column | TS Property | Type / Notes |
|---|---|---|
| `id` | `id` | `TEXT PK` (`trd_<ts>_<rand>`) |
| `symbol` | `symbol` | `TEXT` uppercase US ticker (`AAPL`, `NVDA`) |
| `company_name` | `companyName` | `TEXT` |
| `buy_at` | `buyAt` | `INTEGER` UTC ms |
| `buy_price` | `buyPrice` | `REAL` actual/edited buy price (USD) |
| `market_price_at_buy` | `marketPriceAtBuy` | `REAL` nullable — auto-fetched market price preserved on manual edits |
| `price_source` | `priceSource` | `'auto_live' \| 'auto_intraday' \| 'auto_daily' \| 'manual'` |
| `shares` | `shares` | `REAL` nullable |
| `buy_fees` | `buyFees` | `REAL` nullable — buy-side commission, platform fees & tax (USD) |
| `sell_fees` | `sellFees` | `REAL` nullable — estimated (open) or actual (closed) sell-side fees & tax (USD) |
| `buy_reason` | `buyReason` | `TEXT` required thesis |
| `thesis_tags` | `thesisTags` | `TEXT` JSON string array |
| `estimated_sell_at` | `estimatedSellAt` | `INTEGER` UTC ms |
| `estimated_sell_label` | `estimatedSellLabel` | `TEXT` nullable (e.g., `"6 months"`, `"After next earnings"`) |
| `target_sell_price` | `targetSellPrice` | `REAL` nullable (USD) |
| `exit_condition` | `exitCondition` | `TEXT` nullable |
| `reminder_enabled` | `reminderEnabled` | `INTEGER` (`0` or `1`) |
| `reminder_id` | `reminderId` | `TEXT` nullable local notification ID |
| `status` | `status` | `'open' \| 'watching' \| 'closed'` |
| `sell_at` | `sellAt` | `INTEGER` nullable UTC ms |
| `sell_price` | `sellPrice` | `REAL` nullable (USD) |
| `sell_reflection` | `sellReflection` | `TEXT` nullable |
| `created_at` / `updated_at` | `createdAt` / `updatedAt` | `INTEGER` UTC ms |

### `trade_notes` Table
`id TEXT PK`, `trade_id TEXT FK -> trades(id) ON DELETE CASCADE`, `content TEXT`, `created_at INTEGER`.

---

## 2. Personalization Settings (`src/types/settings.ts` & `src/db/settingsRepo.ts`)

Stored as JSON in `app_meta` under key `user_settings_v1`, normalized defensively by `normalizeUserSettings()`:

```ts
interface UserSettings {
  theme: 'system' | 'dark' | 'oled' | 'light';
  accent: 'teal' | 'emerald' | 'ocean' | 'violet' | 'amber' | 'rose';
  textSize: 'compact' | 'normal' | 'large'; // 0.92 | 1.0 | 1.12
  hideAmounts: boolean;
  defaultSellHorizonMonths: 1 | 3 | 6 | 12 | 24;
  defaultTargetUpsidePct: null | 15 | 20 | 30 | 50; // optional target sell price auto-fill %
  defaultReminderEnabled: boolean;
  reminderHour: number; // 0..23 local hour (presets: 8, 9, 12, 18, 21)
  reminderLeadDays: 0 | 1 | 3 | 7; // same day, 1d, 3d, 1w before estimated sell date
  dueSoonWindowDays: 7 | 14 | 30; // countdown "Due soon" warning threshold
  showChartsOnDetail: boolean; // show/hide interactive SVG price chart on Trade Detail
  defaultChartRange: 'auto' | '1mo' | '3mo' | '6mo' | '1y'; // initial chart timeframe
  showPortfolioAllocation: boolean; // show/hide portfolio weights bar on Holdings
  defaultSort: 'sell_date' | 'best_pnl' | 'newest';
  thesisTags: string[];
  quickTickers: string[]; // up to 12 normalized US tickers for 1-tap Log Buy chips
  displayName: string; // max 40 chars
}
```

---

## 3. Two-Copy Safety Net & Backup Format (`src/utils/backup.ts`, `src/services/backupStorage.ts`)

- **Auto Safe Copy:** Every write in `tradesRepo.ts` triggers `syncShadowCopy()`, writing `holdmystock-safe-copy.json` into `Paths.document` using Expo SDK 58's `File` API (`new File(Paths.document, filename).write(...)`).
- **Auto-Recovery:** `TradesProvider` calls `ensureRecoveredFromSafeCopy()` on startup; if SQLite is empty but the safe copy has trades, it automatically merges them back.
- **Portable Backup JSON (`BACKUP_FORMAT_VERSION = 2`):**
  - Shape: `{ app: 'HoldMyStock', formatVersion, schemaVersion, exportedAt, trades, notes, settings?, eventAlerts? }`.
  - Always backwards-compatible with `formatVersion: 1` backups that omit `settings` and `eventAlerts`.
  - `reminderId` and `eventAlerts[].notificationId` are cleared to `null` on parse (and expired event alerts pruned) so restored devices schedule clean local notifications.
  - **Safe Merge (`mergeBackups`):** Deduplicates trades by `id` (incoming wins only when `incoming.updatedAt > existing.updatedAt`) and deduplicates notes by `id` for existing trades.
- **CSV Export (`tradesToCsv`):** RFC-4180 escaped 23-column export including ISO timestamps, prices, buy/sell fees & tax, total spend, break-even sell price, tags, exit rules, clean return %, clean profit $, and sell reflection.
