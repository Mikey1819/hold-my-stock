---
name: stock-research-dashboard
description: >-
  Architecture, data schema, market-data, UI/UX, and zero-data-loss Android release
  guide for the HoldMyStock US stock thesis journal & news/events dashboard app
  (Expo SDK 58 + React Native + TypeScript + SQLite). Use when adding screens,
  modifying schemas, wiring Yahoo/Nasdaq market or event feeds, refining charts or
  personalization UI, or verifying builds and APK updates in this workspace.
---

# HoldMyStock (`stock-research-dashboard`) Skill

Use this skill for all feature work, refactors, UI refinements, and QA in **HoldMyStock** (`C:\Users\User\.gemini\antigravity\scratch\hold-my-stock`).

## Core Invariants (Never Break)

1. **Local-first & zero paid API keys:** All user trades, notes, and settings live on-device in SQLite (`holdmystock.db`). Market quotes, historical candles, earnings/dividends, and news use verified free Yahoo Finance and Nasdaq public endpoints only.
2. **Zero-data-loss APK updates:**
   - Never change Android `package` / iOS `bundleIdentifier` (`com.personal.holdmystock` in `app.config.js`).
   - Never recreate static `app.json`; `app.config.js` is the single source of truth.
   - Never drop SQLite tables or reset `PRAGMA user_version` (currently `v3`); all future schema changes must be forward-only additive migrations.
   - Keep `plugins/withConsistentSigning.js` and monotonic `versionCode` (`minutesSince2026`, guaranteed `> prevVersionCode`) intact across `.github/workflows/build-apk.yml` and `build-apk.ps1`.
3. **Web preview & Node test isolation:**
   - Keep `src/utils/*`, `src/types/*`, `src/services/http.ts`, `src/services/marketData.ts`, and `src/services/newsAndEvents.ts` free of `react-native` imports so `npm test` and `npm run smoke:market` execute directly under Node 22 via `scripts/ts-loader.mjs`.
   - Keep `src/db/client.web.ts` free of `expo-sqlite` imports so Metro web exports never attempt to bundle `wa-sqlite.wasm`.
4. **Personalization & Privacy compliance:** Every screen and card must consume colors via `usePalette()`, text scaling and privacy via `useSettings()`, and honor `settings.hideAmounts` (masking share counts, cost basis, and `$` P/L while leaving `%` returns visible).

---

## Actual Workspace Architecture & Naming Conventions

```text
hold-my-stock/
├── app.config.js                  # Dynamic Expo SDK 58 config (com.personal.holdmystock, monotonic versionCode)
├── build-apk.ps1                  # Local Windows signed release APK builder
├── .github/workflows/build-apk.yml# CI: typecheck -> test -> prebuild -> signed APK -> update-check -> Release
├── plugins/
│   └── withConsistentSigning.js   # Injects DEBUG_KEYSTORE signing & allowBackup into android/app/build.gradle
├── scripts/
│   ├── preview-server.mjs         # Localhost static server (dist-web/) + allowlisted Yahoo/Nasdaq CORS proxy
│   ├── smoke-market.ts            # Live US search, quote, historical candle, events, news & chart smoke test
│   └── ts-loader.mjs              # Zero-dep Node 22 ESM .ts extension resolver hook
├── tests/
│   ├── core.test.ts               # Node built-in test runner suite (pricing, RSS, Nasdaq, backup, settings, chart)
│   └── update-check.mjs           # aapt2 + apksigner in-place APK upgrade safety gate
└── src/
    ├── app/                       # Expo Router screens ONLY (never place helpers/components here)
    │   ├── _layout.tsx            # ErrorBoundary -> SettingsProvider -> ThemeProvider -> TradesProvider -> Stack
    │   ├── settings.tsx           # Personalization, trading/alert defaults, custom tags, APK updates, backup/restore
    │   ├── (tabs)/
    │   │   ├── _layout.tsx        # 5 bottom tabs + header Privacy eye & Settings options actions
    │   │   ├── index.tsx          # Holdings & Watchlist dashboard (P/L, Next Catalyst, Portfolio Weights, search/sort/Undo)
    │   │   ├── radar.tsx          # News & Upcoming Events Radar (keyword search, catalyst filters, persistent alerts)
    │   │   ├── add.tsx            # Log Buy / Watchlist Idea (ticker search, quick picks, buy time <-> price, fees/spend)
    │   │   ├── calculator.tsx     # Profit Calculator (Holdings/Watchlist/Custom sell simulator, partial exits, reverse goal, scenarios)
    │   │   └── history.tsx        # Closed trades analytics (win rate, tag scorecard, planned-vs-actual exit timing)
    │   └── trade/[id].tsx         # Trade Detail (receipt, SVG price chart, Add Shares avg-in, Calc shortcut, events/news, check-ins)
    ├── components/                # PascalCase UI (AppSwitch, TradeCard, EventCard, NewsCard, StockPriceChart, DateTimeField, ErrorBoundary)
    ├── constants/theme.ts         # Palette (light/dark/oled), 6 ACCENT_SWATCHES, buildPalette(scheme, accent, oled)
    ├── db/                        # camelCase storage (client.ts, client.web.ts, tradesRepo.ts, settingsRepo.ts, eventAlertsRepo.ts, marketCacheRepo.ts)
    ├── hooks/                     # kebab-case hooks/providers (use-settings.tsx, use-trades.tsx, use-palette.ts)
    ├── services/                  # camelCase I/O (http.ts, marketData.ts, newsAndEvents.ts, notifications.ts, backupStorage.ts)
    ├── types/                     # camelCase domain interfaces (trade.ts, settings.ts)
    └── utils/                     # Pure, RN-free logic (pricing.ts, calculator.ts, analytics.ts, chartSeries.ts, marketCache.ts, backup.ts, format.ts, rss.ts)
```

Path alias: `@/*` resolves to `./src/*` (`tsconfig.json`, strict mode). Always install Expo packages with `npx expo install <pkg>` (never raw `npm install <pkg>` for native modules).

---

## Reference Documentation (Load Only When Needed)

- **SQLite tables, migrations, `UserSettings`, and JSON/CSV backup contracts:** [references/data-schemas.md](./references/data-schemas.md)
- **Yahoo Finance & Nasdaq endpoints, price↔time lookup, RSS parsing, timeouts & timezone rules:** [references/market-data.md](./references/market-data.md)
- **UI/UX patterns, theme/accent/privacy tokens, RN 0.88/Expo SDK 58 gotchas, and APK release checks:** [references/ui-and-release.md](./references/ui-and-release.md)

---

## Standard Verification Checklist (Run Before Committing)

```powershell
# 1. TypeScript strict check
npm run typecheck

# 2. Unit test suite (expand tests/core.test.ts for every new helper/bug fix)
npm test

# 3. Live US market data & news/events smoke test (when touching marketData/newsAndEvents/http)
npm run smoke:market

# 4. Web preview build (serves at http://localhost:8090 via `npm run preview`)
npm run preview:build

# 5. Android Hermes bundle verification
npx expo export --platform android --output-dir .expo-verify-dist
Remove-Item -Path '.expo-verify-dist' -Recurse -Force
```

When verifying UI changes in the live side-panel preview (`http://localhost:8090`), check both dark/light contrast, Privacy Mode masking, zero console errors, no bottom-tab clipping, and responsive behavior inside the `460px` phone frame.
