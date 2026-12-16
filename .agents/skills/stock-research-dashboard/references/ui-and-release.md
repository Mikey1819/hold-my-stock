# UI/UX Patterns, Expo SDK 58 Rules & Android Release Contract

## 1. Visual System & Personalization Rules (`src/constants/theme.ts`, `src/hooks/use-settings.tsx`)

- **Color consumption:** Always read theme tokens from `usePalette()`. Never hardcode `#2DD4BF` / `#0F766E` in components so all 6 user accents (`teal`, `emerald`, `ocean`, `violet`, `amber`, `rose`) update live across dark (`bg #0B1117`, `surface #141D26`), OLED (`bg #000000`, `surface #0A0E14`), and light (`bg #F4F6F8`, `surface #FFFFFF`) themes. Every theme × accent palette must pass the automated WCAG AA (`≥ 4.5:1`) test in `tests/core.test.ts`.
- **Semantic separation:** Keep `profit`, `loss`, `warning`, `earnings` (violet), and `dividend` (sky) distinct from user accent color so gain/loss and catalyst badges always read unambiguously.
- **Text scaling:** Scale thesis, event, and news body text using `fontScale` from `useSettings()` (`compact: 0.92`, `normal: 1.0`, `large: 1.12`). Use `fontVariant: ['tabular-nums']` on prices, P/L, KPIs, and weights.
- **Privacy Mode (`settings.hideAmounts`):**
  - Header right on all tab screens exposes a 1-tap eye toggle + Settings options button (`src/app/(tabs)/_layout.tsx`).
  - Mask share counts (`•• sh`), position cost/market value (`••••`), `$` P/L (`(••••)`), and copied thesis receipts (`formatTradeReceipt`), while keeping `%` return and per-share market price readable.
- **Cards & Layout:**
  - `14px–16px` border radius, `1px` `c.border` hairline cards, clear section micro-labels (`fontSize: 10–11`, `fontWeight: '800'`, uppercase, `letterSpacing: 0.7–0.8`).
  - Target Price progress bars on `TradeCard` and Hold Timeline progress bars + SVG `StockPriceChart` on `src/app/trade/[id].tsx`.
  - Root web wrapper (`src/app/_layout.tsx`) centers the app in a `maxWidth: 460` mobile frame for clean desktop & side-panel previews.
  - Wrap the root layout in `<ErrorBoundary />` so unexpected errors display a calm *"your data is safe"* recovery card.

---

## 2. Expo SDK 58 / React Native 0.88 / Web Gotchas

- **Icons:** Use `Ionicons` from `@expo/vector-icons` (verify exact icon names — e.g., `options-outline` / `settings-outline`, NOT Feather's `sliders-outline`).
- **RN 0.88 strict types:**
  - In `Tabs` `tabBarIcon`, narrow `color` via `typeof color === 'string' ? color : c.textMuted`.
  - In `FlatList`, pass `undefined` (not `null`) when omitting `ListHeaderComponent`.
- **Bottom tab bar spacing:** Keep `height: Platform.OS === 'ios' ? 86 : 72` and `paddingBottom: Platform.OS === 'ios' ? 24 : 12` with `tabBarIconStyle: { marginBottom: -2 }` so label descenders (`Holdings`, `Log Buy`, `History`) never clip on web/Android.
- **Root web shell (`src/app/_layout.tsx`):** Sync `document.documentElement.style.colorScheme = resolvedScheme` on web so Dark/OLED modes render a matching dark native scrollbar. Use `minWidth: 0` on flex-row `<TextInput>` columns to prevent web focus-outline overflow, and use `<AppSwitch />` (`role="switch"` + `aria-checked`) for cross-platform toggles.
- **Deep-route fallback navigation:** On stack routes (`/settings`, `/trade/[id]`), provide a `< Holdings` `headerLeft` calling `router.replace('/')` whenever `!router.canGoBack()`.
- **Cross-platform modals/dialogs:** `Alert.alert` is a no-op on `react-native-web` — guard confirmations/notices with a `Platform.OS === 'web'` fallback (`window.alert` / `window.confirm`) when needed.
- **Expo SDK 58 `expo-file-system`:** Use the modern `File` / `Paths` class API (`new File(Paths.document, name)`), NOT deprecated `FileSystem.documentDirectory` / `writeAsStringAsync`.
- **Local Notifications (`src/services/notifications.ts`):** Always pass `settings.reminderHour`, guard with `Platform.OS !== 'web'`, and use `SchedulableTriggerInputTypes.DATE` + `shouldShowBanner` / `shouldShowList` inside `try/catch` so Expo Go never crashes.

---

## 3. Zero-Data-Loss Android APK Release Contract

Modeled on `my-ledger` and enforced in `.github/workflows/build-apk.yml`, `app.config.js`, `plugins/withConsistentSigning.js`, `build-apk.ps1`, and `tests/update-check.mjs`:

1. **Fixed App ID:** `com.personal.holdmystock` (never rename).
2. **Consistent Signing:** `plugins/withConsistentSigning.js` patches `android/app/build.gradle` during `expo prebuild --platform android --clean` so both `debug` and `release` sign with `DEBUG_KEYSTORE_PATH` (GitHub secret `DEBUG_KEYSTORE`) or `~/.android/debug.keystore` on PC, and sets `android:allowBackup="true"`.
3. **Unified Monotonic `versionCode`:** Both GitHub Actions and `build-apk.ps1` compute `max(minutesSince2026UTC, prevVersionCode + 1)` so PC builds and GitHub Release builds share one monotonic scale and never fail with downgrade/conflict errors.
4. **Automated Pre-Publish Gate:** GitHub Actions blocks releasing `HoldMyStock.apk` if `npm run typecheck`, `npm test`, `apksigner` SHA-256 verification against `DEBUG_KEYSTORE`, or `tests/update-check.mjs` (verifying identical package ID, signing cert, monotonic `versionCode`, and `holdmystock.db` presence in `assets/index.android.bundle`) fails.
