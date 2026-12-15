# Free US Market Data, News & Upcoming Events Rules

All data fetches route through `src/services/http.ts` (`httpGetJson` / `httpGetText`):
- **Native Android/iOS & Node scripts:** Direct HTTPS requests with realistic browser `User-Agent`, `Accept-Language`, and an `8000ms` `AbortController` timeout.
- **Localhost Web Preview:** Automatically rewrites URLs to `/api/proxy?url=...` handled by `scripts/preview-server.mjs` (strict allowlist: `query1.finance.yahoo.com`, `query2.finance.yahoo.com`, `feeds.finance.yahoo.com`, `api.nasdaq.com`; 7s timeout; 60s response cache; sequential queue with 120ms spacing for `api.nasdaq.com`).

---

## 1. Ticker Search, Live Quotes & Price History (`src/services/marketData.ts`)

| Capability | Endpoint | Notes & Caching |
|---|---|---|
| **US Stock Search** | `query1.finance.yahoo.com/v1/finance/search?q={q}&quotesCount=12&newsCount=0` | Filters to `EQUITY`/`ETF` on US exchanges (`NMS`, `NYQ`, `NGM`, `NCM`, `ASE`, `PCX`, `BTS`, `NAS`, `NYS`, `BATS`); normalizes `$AAPL`, `BRK.B`, `BRK/B` via `normalizeUsTicker()` (`BRK-B`). |
| **Live Quote** | `query1.finance.yahoo.com/v8/finance/chart/{sym}?range=1d&interval=5m&includePrePost=true` | 60s in-memory cache (`forceRefresh` bypasses). Uses `meta.regularMarketPrice` & `chartPreviousClose ?? previousClose`. |
| **Chart History** | `query1.finance.yahoo.com/v8/finance/chart/{sym}?range={1mo\|3mo\|6mo\|1y}&interval={60m\|1d}` | `1mo` uses `60m` (downsampled to ≤140 pts for crisp SVG), `3mo`/`6mo`/`1y` use `1d`. 5-minute cache. |

### Linked Buy Price ↔ Buy Time (`fetchPriceAtTimestamp` + `src/utils/pricing.ts`)
1. `selectChartInterval(buyAtMs, nowMs)` chooses granularity safely inside Yahoo's retention limits:
   - `<= 5 min` → `'live'`
   - `<= 6.5 days` → `'1m'` (window clamped strictly inside Yahoo's 7-day rolling limit)
   - `<= 55 days` → `'15m'`
   - `<= 700 days` → `'60m'`
   - Older → `'1d'`
2. Intraday calls pass `includePrePost=true` and fall back to `'1d'` if intraday returns empty/errors.
3. `findNearestCandle()` picks the closest candle within market tolerance (`10m` for `1m`, `45m` for `15m`, `2h` for `60m`, `36h` for `1d`); when the selected time falls during market closure/weekends, it falls back to the **nearest prior trading candle** and sets `isExactMarketHours = false`. Intraday day-range bucketing shifts UTC by `-5h` so US pre-market, regular, and after-hours (through 8:00 PM ET) stay in one trading day.
4. Never overwrite a user's manual fill price when they adjust buy time; track `manualPriceOverride` and offer a one-tap **Sync** button (`src/app/(tabs)/add.tsx`).

---

## 2. Stock News & Upcoming Events (`src/services/newsAndEvents.ts`)

### Verified Endpoints & Known Gotchas
- **DO NOT use Yahoo `v10/finance/quoteSummary`:** Returns `401 Invalid Crumb` without authenticated session cookies.
- **DO NOT rely solely on Yahoo `v1/finance/search` `news`:** Frequently returns an empty `news: []` array for major tickers (e.g., `NVDA`).
- **News Primary:** Yahoo Finance RSS (`feeds.finance.yahoo.com/rss/2.0/headline?s={sym}&region=US&lang=en-US`) parsed by pure XML/CDATA/entity decoder `src/utils/rss.ts`.
- **News Fallback:** Nasdaq `api.nasdaq.com/api/news/topic/articlebysymbol?q={sym}|stocks&offset=0&limit={n}&fallback=false`.
- **Upcoming Earnings:** `api.nasdaq.com/api/analyst/{nasdaqSym}/earnings-date` (uses `toNasdaqTicker()` so `BRK-B` queries `BRK.B`; extracts date, estimated vs expected flag, `Before/After market open/close`, and consensus EPS).
- **Upcoming Dividends:** `api.nasdaq.com/api/quote/{nasdaqSym}/dividends?assetclass=stocks` with automatic retry using `assetclass=etf` when `data === null` (so ETFs like `SPY`, `QQQ`, `VOO`, `SCHD` return dividend calendars cleanly; skips `"N/A"` and past dates).

### Anti-Throttling & Timezone Rules
- **Pace Nasdaq calls:** Query `earnings-date` and `dividends` **sequentially** (and iterate tracked symbols sequentially in `fetchRadarBundle`) with 7s timeouts. Simultaneous parallel bursts to `api.nasdaq.com` trigger Akamai connection stalls.
- **Timezone-safe US calendar dates (`parseUsCalendarDate`):** Always parse `"Feb 4, 2027"`, `"02/04/2027"`, and `"2027-02-04"` explicitly into `Date.UTC(year, month, day, 12, 0, 0)`. Never rely on `Date.parse("Feb 4, 2027")` + `getUTCDate()`, which shifts dates backward by 1 day in UTC+8.
- **Unified Radar Timeline (`buildUnifiedEventsForTrades`):** Tracks every trade where `status === 'open' || status === 'watching' || reminderEnabled === true`, merges `estimated_sell` milestones (open holdings only) with external earnings/dividend events, and sets `beforeEstimatedSell = true` on external catalysts occurring before the holding's earliest `estimatedSellAt`.
