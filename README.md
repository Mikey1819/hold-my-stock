# HoldMyStock 📈

A local-first personal mobile app (**React Native + Expo SDK 58 + TypeScript + SQLite**) built to record **why** you bought a US stock, automatically link your **buy price and timestamp** (editable to your exact broker fill), track your **estimated sell time** with customizable reminders, and monitor **per-stock news & upcoming events** (earnings + dividends) for every holding and watchlist stock.

**Zero backend. Zero paid API keys.** All trades, check-in notes, event alerts, and personalization settings stay locally on your phone in SQLite (`holdmystock.db`).

---

## Key Features

- **Linked Buy Price ↔ Buy Time:** Search any US equity, ETF, or class share (`NYSE` / `NASDAQ` / `NYSEArca`, auto-normalizing `$AAPL`, `BRK.B` → `BRK-B`), pick when you bought (`Now`, `1D ago`, `1W ago`, or any exact date/time), and HoldMyStock auto-fills the market price for that timestamp (live quote, `1m` / `15m` / `60m` intraday candles with US Eastern day Low–High range, or daily close with weekend/holiday fallback). Edit anytime or tap **Sync** to re-link.
- **Why I Bought + Estimated Sell Time + Cost Averaging:** Capture your thesis before hindsight kicks in, tag it, set a planned sell date (`1M`/`3M`/`6M`/`1Y`/`2Y` or custom date), optional target price (with live upside % & progress bar), invalidation rule, and local reminders. Supports **Edit Buy Receipt** and **Add Shares (Average In)** with live weighted cost-basis previews and automatic tranche check-in receipts.
- **Interactive SVG Stock Charts & Hold Timeline:** Pure SVG price charts (`1M` / `3M` / `6M` / `1Y`) on Trade Detail with glowing `(buy_at, buy_price)` pin, buy & target dashed guides, closed sell pin, and a holding-horizon progress bar.
- **Watchlist ("Thinking About Buying") Mode:** Save pre-buy theses & target entry prices in Watchlist, track their upcoming earnings/dividends/news on Radar without premature sell dates, and convert to an active Holding in 1 tap (**Mark as Bought**).
- **News & Upcoming Events Radar:** Tracks every open, watchlist, and alert-enabled US stock in one unified feed — combining **upcoming earnings dates** (consensus EPS & BMO/AMC timing), **ex-dividend / payout dates** (including ETF `assetclass=etf` auto-fallback), your **planned sell dates**, and **latest ticker-specific headlines**. Includes keyword search, catalyst filters (`All Events`, `Before Sell`, `Earnings`, `Dividends`, `Sell Dates`), urgent *"Happens before your sell date"* flags, and persistent 1-day-before alerts.
- **Offline-First Cache & Holdings Dashboard:** Persists last-known quotes, events, and headlines in SQLite so Holdings, Radar, and Trade Detail hydrate instantaneously offline with live/cached/offline freshness pills and 1-tap refresh. Features a **Portfolio Weights** bar with tap-to-filter ticker pills and a zero-latency **Next Catalyst** callout jumping straight to Radar.
- **History Analytics & Thesis Scorecard:** Tracks win rate, avg return, **Which Buy Reasons Work Best?** (interactive tag win-rate scorecard), target-price hit rate, and **Planned vs Actual Sell Timing** (`Early` / `On Plan ±7d` / `Past Target`).
- **Deep Personalization & Privacy Mode:**
  - **Themes & Contrast:** `System`, `Dark`, `OLED` true-black (`#000000`), and `Light`, plus **6 Accent Swatches** (`Teal`, `Emerald`, `Ocean`, `Violet`, `Amber`, `Rose`) — all verified ≥ 4.5:1 WCAG AA contrast.
  - **Display & Workflow:** `Compact` / `Normal` / `Large` text scaling, 1-tap header **Privacy Mode** (masks share counts, position value, dollar P/L, and copied receipts while keeping `%` visible), optional Display Name, Default Sell Horizon, Default Target Price Upside (`Manual` / `+15%`–`+50%`), Default Sort, `"Due Soon"` Warning Window (`7d`/`14d`/`30d`), Sell-Date Alert Lead Time (`Same day`–`1w before`), Preferred Reminder Hour (incl. `9:00 PM Pre-US Open`), Show/Hide Price Chart & Portfolio Weights toggles, Custom Thesis Tags, and Custom Quick-Pick Tickers.
- **Zero-Data-Loss Updates & Backup:**
  - Fixed Android package ID (`com.personal.holdmystock`), consistent signing key (`DEBUG_KEYSTORE`), and unified monotonic `versionCode` (minutes since `2026-01-01 UTC`, guaranteed `> prevVersionCode`) so GitHub Release APKs and PC APKs **always install directly over the existing app and keep all SQLite data**.
  - Forward-only SQLite migrations (`PRAGMA user_version = 2`), automatic two-copy private safe backup (`holdmystock-safe-copy.json` with startup auto-recovery), full portable JSON Backup/Restore (`trades`, `notes`, `eventAlerts`, and `settings` via safe Merge or Replace), and 18-column RFC-4180 CSV export.

---

## Download on Android Phone (No PC Needed)

Every push to `main` automatically runs `typecheck` + unit tests, prebuilds Android, builds a signed release APK, verifies the signing certificate and upgrade compatibility (`tests/update-check.mjs`) against the previous release, and publishes **HoldMyStock.apk** to **GitHub Releases**:

1. On your Android phone, open `https://github.com/Mikey1819/hold-my-stock/releases/latest` (or open **Settings → Phone APK Updates → Check for Update** inside the app).
2. Tap **HoldMyStock.apk** to download and install directly over your current version — all existing trades, notes, alerts, and settings stay intact.

### One-Time GitHub Setup (Same Key as My-Ledger)

1. Create an empty repository named `hold-my-stock` under `Mikey1819` on GitHub.
2. Copy your existing Android debug keystore (base64) to your clipboard:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.android\debug.keystore")) | Set-Clipboard
```

3. In GitHub → **Settings → Secrets and variables → Actions → New repository secret**:
   - Name: `DEBUG_KEYSTORE`
   - Value: paste from clipboard
4. Push `main` (`git push -u origin main`) — GitHub Actions will automatically build and publish `HoldMyStock.apk` under **Releases**.

---

## Local Preview & Verification

```powershell
# Build & serve live web preview (with local allowlisted Yahoo/Nasdaq CORS proxy)
npm run preview:build
npm run preview
# Open http://localhost:8090

# Or run on your phone via Expo Go
npx expo start

# Run strict TypeScript check, 23+ unit tests, and live US market/events/news smoke test
npm run typecheck
npm test
npm run smoke:market

# Build a signed Android release APK locally on Windows (requires Android SDK)
.\build-apk.ps1
```
