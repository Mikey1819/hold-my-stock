# HoldMyStock 📈

A local-first personal mobile app (**React Native + Expo + TypeScript + SQLite**) to record **why** you bought a US stock, automatically link your **buy price and timestamp** (editable to your exact fill), set your **estimated sell time** with reminders, and monitor **related stock news & upcoming events** (earnings + dividends) for every stock you hold.

Zero backend. Zero paid API keys. All your trades and notes stay on your phone.

## Features

- **Linked Buy Price ↔ Buy Time:** Search any US stock (NYSE / NASDAQ / ETF), pick when you bought it (`Now`, `1D ago`, `1W ago`, or any exact date/time), and HoldMyStock auto-fills the market price for that timestamp (live quote, `1m` / `15m` / `60m` intraday candles, or daily close with day Low–High range). Edit anytime to your exact broker fill or tap **Sync** to re-link.
- **Why I Bought + Estimated Sell Time:** Write down your thesis before hindsight kicks in, tag it, set a planned sell date (`1M`/`3M`/`6M`/`1Y`/`2Y` or custom date), optional target price (with live upside % & progress bar), invalidation rule, and local sell-date reminder.
- **News & Upcoming Events Radar:** Tracks every open position and alert-enabled stock in one feed — combining **upcoming earnings dates** (with consensus EPS & BMO/AMC timing), **ex-dividend / payout dates**, your **planned sell dates**, and **latest ticker-specific headlines**. Flags events that occur *before* your planned sell date and lets you set 1-day-before alerts.
- **Holdings, Check-In Notes & History:** Search/filter/sort holdings, log check-in updates while holding, copy thesis receipts, undo accidental deletes, close trades with post-mortem reflections, or reopen closed positions.
- **Zero-Data-Loss Updates & Backup:**
  - Fixed Android package ID (`com.personal.holdmystock`), consistent signing key (`DEBUG_KEYSTORE`), and unified monotonic `versionCode` (minutes since 2026-01-01) so GitHub Release APKs and PC APKs **always install directly over the existing app and keep all SQLite data**.
  - Forward-only SQLite migrations (`PRAGMA user_version`) + automatic second private safe copy (`holdmystock-safe-copy.json`) + 1-tap JSON Backup/Restore (safe Merge or Replace) and CSV export.

## Download on Android Phone (No PC Needed)

Every push to `main` automatically runs typecheck + unit tests, builds a signed release APK, verifies upgrade compatibility against the previous release, and publishes **HoldMyStock.apk** to **GitHub Releases**:

1. On your Android phone, open `https://github.com/Mikey1819/hold-my-stock/releases/latest` (or tap **Shield icon → Check for Update** inside the app).
2. Tap **HoldMyStock.apk** to download and install directly over your current version — all your existing trades and notes stay intact.

### One-Time GitHub Secret Setup (Same Key as My-Ledger)

To let GitHub Actions sign with your exact PC keystore so updates never conflict:

```powershell
# Copies your existing Android debug keystore (base64) to your clipboard
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.android\debug.keystore")) | Set-Clipboard
```

Then in GitHub → **Settings → Secrets and variables → Actions → New repository secret**:
- Name: `DEBUG_KEYSTORE`
- Value: paste from clipboard

## Local Preview & Development

```powershell
# Run in browser (live side-panel preview with local Yahoo/Nasdaq proxy)
npm run preview:build
npm run preview
# Open http://localhost:8090

# Or run on your phone via Expo Go
npx expo start

# Verify typecheck, unit tests, and live US market data endpoints
npm run typecheck
npm test
npm run smoke:market
```
