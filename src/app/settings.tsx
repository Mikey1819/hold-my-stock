import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Stack, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';

import { AppSwitch } from '@/components/AppSwitch';
import { ACCENT_SWATCHES, getCardElevation } from '@/constants/theme';
import { DB_NAME, getSchemaVersion } from '@/db/client';
import { loadEventAlerts } from '@/db/eventAlertsRepo';
import { clearMarketCache } from '@/db/marketCacheRepo';
import { listAllNotes } from '@/db/tradesRepo';
import { usePalette } from '@/hooks/use-palette';
import { useSettings } from '@/hooks/use-settings';
import { useTrades } from '@/hooks/use-trades';
import {
  checkLatestGithubRelease,
  exportCsvFile,
  exportJsonBackup,
  getAppVersionInfo,
  getLastSafeCopyTimestamp,
  type LatestReleaseInfo,
  pickBackupJsonFile,
  readSafeCopy,
} from '@/services/backupStorage';
import {
  completeMoomooOAuthCallback,
  MOOMOO_APP_RETURN_URL,
  prepareMoomooOAuthLogin,
} from '@/services/moomooApi';
import {
  clearMoomooSession,
  loadMoomooSession,
  loadSyncedMoomooOrderIds,
  type MoomooAuthSession,
  saveMoomooSession,
} from '@/services/moomooStorage';
import { type MoomooSyncSummary, runMoomooUsSync } from '@/services/moomooSync';
import { sendTestNotification } from '@/services/notifications';
import { getWatchlistBackgroundStatus } from '@/services/watchlistMonitor';
import {
  CHART_RANGE_PREF_OPTIONS,
  type ChartRangePreference,
  DUE_SOON_OPTIONS,
  type DueSoonWindowDays,
  type HoldingsSortMode,
  REMINDER_HOUR_OPTIONS,
  REMINDER_LEAD_OPTIONS,
  type ReminderLeadDays,
  type SellHorizonMonths,
  TARGET_UPSIDE_OPTIONS,
  type TargetUpsidePreset,
  type TextSizePreference,
  type ThemePreference,
} from '@/types/settings';
import { SELL_HORIZON_PRESETS } from '@/types/trade';
import { parseBackupPayload, serializeBackup } from '@/utils/backup';
import { formatDateTime } from '@/utils/format';

export default function SettingsScreen() {
  const c = usePalette();
  const router = useRouter();
  const {
    settings,
    resolvedScheme,
    updateSettings,
    addCustomTag,
    removeThesisTag,
    resetDefaultTags,
    addQuickTicker,
    removeQuickTicker,
    resetQuickTickers,
    resetAllSettings,
  } = useSettings();
  const {
    trades,
    watchingTrades,
    lastPriceCheckAt,
    importBackup,
    resyncAllReminders,
    checkWatchlistPricesNow,
    refreshAll,
  } = useTrades();
  const versionInfo = getAppVersionInfo();
  const cardElev = getCardElevation(resolvedScheme);

  const [schemaVersion, setSchemaVersion] = useState<number>(versionInfo.schemaVersion);
  const [safeCopyTime, setSafeCopyTime] = useState<number | null>(
    getLastSafeCopyTimestamp()
  );
  const [bgMonitorStatus, setBgMonitorStatus] = useState<
    'active' | 'idle' | 'restricted' | 'web'
  >(Platform.OS === 'web' ? 'web' : 'idle');
  const [checkingPrices, setCheckingPrices] = useState(false);

  // Moomoo OAuth Sync state
  const [moomooSession, setMoomooSession] = useState<MoomooAuthSession | null>(null);
  const [moomooSyncedCount, setMoomooSyncedCount] = useState(0);
  const [moomooBusy, setMoomooBusy] = useState<'connect' | 'sync' | 'code' | null>(null);
  const [moomooError, setMoomooError] = useState<string | null>(null);
  const [moomooSummary, setMoomooSummary] = useState<MoomooSyncSummary | null>(null);
  const [moomooIncludePositions, setMoomooIncludePositions] = useState(true);
  const [showManualCodeBox, setShowManualCodeBox] = useState(false);
  const [manualCallbackText, setManualCallbackText] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [latestRelease, setLatestRelease] = useState<LatestReleaseInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [displayNameDraft, setDisplayNameDraft] = useState(settings.displayName);
  const [newTagText, setNewTagText] = useState('');
  const [newTickerText, setNewTickerText] = useState('');

  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pastedJson, setPastedJson] = useState('');

  useEffect(() => {
    setDisplayNameDraft(settings.displayName);
  }, [settings.displayName]);

  useEffect(() => {
    void getSchemaVersion().then(setSchemaVersion).catch(() => {});
    void getWatchlistBackgroundStatus().then(setBgMonitorStatus).catch(() => {});
    void loadMoomooSession().then(setMoomooSession).catch(() => {});
    void loadSyncedMoomooOrderIds()
      .then((ids) => setMoomooSyncedCount(ids.length))
      .catch(() => {});
    void readSafeCopy()
      .then((copy) => {
        if (copy?.exportedAt) setSafeCopyTime(copy.exportedAt);
      })
      .catch(() => {});
  }, [trades.length]);

  const armedWatchlistCount = watchingTrades.filter(
    (t) => t.reminderEnabled && t.buyPrice > 0
  ).length;

  const notify = (title: string, message: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.alert) {
      window.alert(`${title}\n\n${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  const handleAddTag = async () => {
    const ok = await addCustomTag(newTagText);
    if (ok) {
      setNewTagText('');
    } else if (newTagText.trim()) {
      notify('Tag Already Exists', 'That tag is already in your list (or exceeds 32 chars).');
    }
  };

  const handleConnectMoomoo = async () => {
    setMoomooBusy('connect');
    setMoomooError(null);
    setMoomooSummary(null);
    try {
      const { authUrl } = await prepareMoomooOAuthLogin();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.location.assign(authUrl);
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(
        authUrl,
        MOOMOO_APP_RETURN_URL
      );

      if (result.type === 'success' && result.url) {
        const session = await completeMoomooOAuthCallback(result.url);
        setMoomooSession(session);
        setShowManualCodeBox(false);
        notify(
          'Moomoo Connected',
          session.accounts.length > 0
            ? `Linked ${session.accounts[0].label}. Tap "Sync US Trades Now" to pull your US buys, sells & exact fees.`
            : 'Moomoo OAuth connected! Tap "Sync US Trades Now" to pull your US trades.'
        );
      } else if (result.type === 'dismiss' || result.type === 'cancel') {
        setShowManualCodeBox(true);
      }
    } catch (err) {
      setMoomooError(
        err instanceof Error ? err.message : 'Could not start Moomoo login.'
      );
    } finally {
      setMoomooBusy(null);
    }
  };

  const handleCompleteManualMoomoo = async () => {
    if (!manualCallbackText.trim()) return;
    setMoomooBusy('code');
    setMoomooError(null);
    try {
      const session = await completeMoomooOAuthCallback(manualCallbackText);
      setMoomooSession(session);
      setManualCallbackText('');
      setShowManualCodeBox(false);
      notify(
        'Moomoo Connected',
        'OAuth connection complete! Tap "Sync US Trades Now" to import your US trades & broker fees.'
      );
    } catch (err) {
      setMoomooError(
        err instanceof Error ? err.message : 'Could not complete Moomoo sign-in.'
      );
    } finally {
      setMoomooBusy(null);
    }
  };

  const handleSelectMoomooAccount = async (accountId: string) => {
    if (!moomooSession) return;
    const updated: MoomooAuthSession = { ...moomooSession, accountId };
    await saveMoomooSession(updated);
    setMoomooSession(updated);
  };

  const handleSyncMoomooNow = async () => {
    setMoomooBusy('sync');
    setMoomooError(null);
    try {
      const summary = await runMoomooUsSync({
        includePositions: moomooIncludePositions,
        defaultSellHorizonMonths: settings.defaultSellHorizonMonths,
        defaultReminderEnabled: settings.defaultReminderEnabled,
        reminderHour: settings.reminderHour,
        reminderLeadDays: settings.reminderLeadDays,
      });
      setMoomooSummary(summary);
      const [latestSession, ids] = await Promise.all([
        loadMoomooSession(),
        loadSyncedMoomooOrderIds(),
      ]);
      setMoomooSession(latestSession);
      setMoomooSyncedCount(ids.length);
      await refreshAll(true);
    } catch (err) {
      setMoomooError(
        err instanceof Error ? err.message : 'Moomoo sync failed.'
      );
    } finally {
      setMoomooBusy(null);
    }
  };

  const handleDisconnectMoomoo = async () => {
    await clearMoomooSession();
    setMoomooSession(null);
    setMoomooSummary(null);
    setMoomooError(null);
    setShowManualCodeBox(false);
  };

  const handleAddQuickTicker = async () => {
    const ok = await addQuickTicker(newTickerText);
    if (ok) {
      setNewTickerText('');
    } else if (newTickerText.trim()) {
      notify(
        'Cannot Add Ticker',
        'Enter a valid US ticker (e.g. BRK-B, TSM, QQQ) that is not already in your list (max 12).'
      );
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const rel = await checkLatestGithubRelease();
      if (!rel) {
        setUpdateError(
          'No published GitHub Release found yet (or repository is private). Tap "Releases" to open GitHub directly.'
        );
      }
      setLatestRelease(rel);
    } catch {
      setUpdateError('Could not reach GitHub right now.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      notify('Link', url);
    }
  };

  const handleExportJson = async () => {
    setBusyAction('json');
    try {
      const [notes, alertsMap] = await Promise.all([
        listAllNotes(),
        loadEventAlerts(),
      ]);
      const res = await exportJsonBackup(
        trades,
        notes,
        settings,
        Object.values(alertsMap)
      );
      if (res.method === 'clipboard') {
        notify('Backup Copied', 'Backup JSON (with settings & alerts) copied to clipboard.');
      } else if (res.method === 'download') {
        notify('Backup Downloaded', `Saved ${res.filename}.`);
      }
    } catch (err) {
      notify('Export Failed', err instanceof Error ? err.message : 'Unexpected error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyJson = async () => {
    setBusyAction('copy');
    try {
      const [notes, alertsMap] = await Promise.all([
        listAllNotes(),
        loadEventAlerts(),
      ]);
      const alerts = Object.values(alertsMap);
      const json = serializeBackup(trades, notes, Date.now(), settings, alerts);
      await Clipboard.setStringAsync(json);
      notify(
        'Copied to Clipboard',
        `Copied ${trades.length} trade(s), ${notes.length} note(s), ${alerts.length} event alert(s), and your settings as JSON.`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCsv = async () => {
    setBusyAction('csv');
    try {
      const res = await exportCsvFile(trades);
      if (res.method === 'download') {
        notify('CSV Downloaded', `Saved ${res.filename}.`);
      } else if (res.method === 'clipboard') {
        notify('CSV Copied', 'CSV text copied to clipboard.');
      }
    } catch (err) {
      notify('CSV Export Failed', err instanceof Error ? err.message : 'Unexpected error');
    } finally {
      setBusyAction(null);
    }
  };

  const runImportWithMode = async (
    backup: ReturnType<typeof parseBackupPayload>,
    mode: 'merge' | 'replace'
  ) => {
    const res = await importBackup(backup, mode);
    notify(
      'Restore Complete',
      mode === 'replace'
        ? `Restored ${res.addedTrades} trade(s) and ${res.addedNotes} note(s).`
        : `Merged safely: +${res.addedTrades} new trade(s), ${res.updatedTrades} updated, +${res.addedNotes} note(s).`
    );
  };

  const confirmRestoreMode = (backup: ReturnType<typeof parseBackupPayload>) => {
    if (Platform.OS === 'web') {
      void runImportWithMode(backup, 'merge');
      return;
    }
    Alert.alert(
      `Import ${backup.trades.length} trade(s)?`,
      'Merge keeps your existing entries and adds/updates from the backup. Replace overwrites everything.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Merge (Safe)',
          onPress: () => void runImportWithMode(backup, 'merge'),
        },
        {
          text: 'Replace All',
          style: 'destructive',
          onPress: () => void runImportWithMode(backup, 'replace'),
        },
      ]
    );
  };

  const handleImportFile = async () => {
    setBusyAction('import');
    try {
      const backup = await pickBackupJsonFile();
      if (!backup) return;
      confirmRestoreMode(backup);
    } catch (err) {
      notify('Import Failed', err instanceof Error ? err.message : 'Invalid backup file.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportPasted = async (mode: 'merge' | 'replace') => {
    try {
      const backup = parseBackupPayload(pastedJson);
      setPasteModalOpen(false);
      setPastedJson('');
      await runImportWithMode(backup, mode);
    } catch (err) {
      notify('Invalid JSON', err instanceof Error ? err.message : 'Could not parse backup.');
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Settings & Backup',
          headerLeft: !router.canGoBack()
            ? () => (
                <Pressable
                  onPress={() => router.replace('/')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 12 }}>
                  <Ionicons name="chevron-back" size={20} color={c.accent} />
                  <Text style={{ color: c.accent, fontWeight: '700', fontSize: 15 }}>
                    Holdings
                  </Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <ScrollView
        style={{ flex: 1, backgroundColor: c.bg }}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
      {/* 1. Appearance & Personalization */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeader}>
          <Ionicons name="color-palette-outline" size={18} color={c.accent} />
          <Text style={[styles.sectionTitle, { color: c.text }]}>
            Personalization
          </Text>
        </View>

        {/* Display Name */}
        <View style={{ gap: 5 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Your Name / Ledger Label (optional)
          </Text>
          <View style={styles.inlineRow}>
            <TextInput
              value={displayNameDraft}
              onChangeText={setDisplayNameDraft}
              onBlur={() => {
                if (displayNameDraft.trim() !== settings.displayName) {
                  void updateSettings({ displayName: displayNameDraft.trim() });
                }
              }}
              placeholder="e.g. Mikey"
              placeholderTextColor={c.textMuted}
              style={[
                styles.textInput,
                {
                  backgroundColor: c.surfaceAlt,
                  borderColor: c.border,
                  color: c.text,
                  flex: 1,
                },
              ]}
            />
            {displayNameDraft.trim() !== settings.displayName && (
              <Pressable
                onPress={() =>
                  void updateSettings({ displayName: displayNameDraft.trim() })
                }
                style={[styles.smallBtn, { backgroundColor: c.accent }]}>
                <Text style={{ color: c.accentText, fontWeight: '800', fontSize: 13 }}>
                  Save
                </Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Theme Mode */}
        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Theme
          </Text>
          <View style={styles.segmentRow}>
            {(
              [
                ['system', 'System'],
                ['dark', 'Dark'],
                ['oled', 'OLED'],
                ['light', 'Light'],
              ] as [ThemePreference, string][]
            ).map(([mode, label]) => {
              const active = settings.theme === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => void updateSettings({ theme: mode })}
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Accent Color Swatches */}
        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Accent Color
          </Text>
          <View style={styles.swatchRow}>
            {ACCENT_SWATCHES.map((sw) => {
              const active = settings.accent === sw.id;
              const swatchColor = sw[resolvedScheme].accent;
              return (
                <Pressable
                  key={sw.id}
                  onPress={() => void updateSettings({ accent: sw.id })}
                  style={styles.swatchItem}
                  accessibilityLabel={`${sw.label} accent`}>
                  <View
                    style={[
                      styles.swatchRing,
                      {
                        borderColor: active ? swatchColor : 'transparent',
                      },
                    ]}>
                    <View
                      style={[
                        styles.swatchCircle,
                        {
                          backgroundColor: swatchColor,
                        },
                      ]}>
                      {active && (
                        <Ionicons
                          name="checkmark"
                          size={16}
                          color={sw[resolvedScheme].accentText}
                        />
                      )}
                    </View>
                  </View>
                  <Text
                    style={[
                      styles.swatchLabel,
                      { color: active ? c.text : c.textSecondary },
                    ]}>
                    {sw.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Text Size */}
        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Thesis Text Size
          </Text>
          <View style={styles.segmentRow}>
            {(
              [
                ['compact', 'Compact'],
                ['normal', 'Normal'],
                ['large', 'Large'],
              ] as [TextSizePreference, string][]
            ).map(([size, label]) => {
              const active = settings.textSize === size;
              return (
                <Pressable
                  key={size}
                  onPress={() => void updateSettings({ textSize: size })}
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Privacy Mode */}
        <View style={[styles.switchRow, { borderTopColor: c.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.switchTitle, { color: c.text }]}>
              Privacy Mode (Hide $ & Shares)
            </Text>
            <Text style={[styles.switchSub, { color: c.textSecondary }]}>
              Masks position sizes & dollar P/L while keeping % gains visible
            </Text>
          </View>
          <AppSwitch
            value={settings.hideAmounts}
            onValueChange={(v) => void updateSettings({ hideAmounts: v })}
            accessibilityLabel="Privacy Mode"
          />
        </View>

        <View style={[styles.switchRow, { borderTopColor: c.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.switchTitle, { color: c.text }]}>
              Show Price Chart on Trade Detail
            </Text>
            <Text style={[styles.switchSub, { color: c.textSecondary }]}>
              Displays interactive SVG chart with buy & target markers
            </Text>
          </View>
          <AppSwitch
            value={settings.showChartsOnDetail}
            onValueChange={(v) => void updateSettings({ showChartsOnDetail: v })}
            accessibilityLabel="Show Price Chart on Trade Detail"
          />
        </View>

        {settings.showChartsOnDetail && (
          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
              Default Price Chart Range
            </Text>
            <View style={styles.segmentRow}>
              {CHART_RANGE_PREF_OPTIONS.map((opt) => {
                const active = settings.defaultChartRange === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() =>
                      void updateSettings({
                        defaultChartRange: opt.id as ChartRangePreference,
                      })
                    }
                    style={[
                      styles.segmentBtn,
                      {
                        backgroundColor: active ? c.accent : c.surfaceAlt,
                        borderColor: active ? c.accent : c.border,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.segmentText,
                        { color: active ? c.accentText : c.text },
                      ]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <View style={[styles.switchRow, { borderTopColor: c.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.switchTitle, { color: c.text }]}>
              Show Portfolio Weights Bar
            </Text>
            <Text style={[styles.switchSub, { color: c.textSecondary }]}>
              Shows position allocation breakdown & tap-to-filter pills on Holdings
            </Text>
          </View>
          <AppSwitch
            value={settings.showPortfolioAllocation}
            onValueChange={(v) =>
              void updateSettings({ showPortfolioAllocation: v })
            }
            accessibilityLabel="Show Portfolio Weights Bar"
          />
        </View>
      </View>

      {/* 2. Trading & Reminder Defaults */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeader}>
          <Ionicons name="settings-outline" size={18} color={c.accent} />
          <Text style={[styles.sectionTitle, { color: c.text }]}>
            Trading & Alert Defaults
          </Text>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Default Estimated Sell Horizon
          </Text>
          <View style={styles.segmentRow}>
            {SELL_HORIZON_PRESETS.map((p) => {
              const active = settings.defaultSellHorizonMonths === p.months;
              return (
                <Pressable
                  key={p.label}
                  onPress={() =>
                    void updateSettings({
                      defaultSellHorizonMonths: p.months as SellHorizonMonths,
                    })
                  }
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Default Target Price Upside
          </Text>
          <View style={styles.segmentRow}>
            {TARGET_UPSIDE_OPTIONS.map((opt) => {
              const active = settings.defaultTargetUpsidePct === opt.pct;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() =>
                    void updateSettings({
                      defaultTargetUpsidePct: opt.pct as TargetUpsidePreset,
                    })
                  }
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Default Holdings Sort
          </Text>
          <View style={styles.segmentRow}>
            {(
              [
                ['sell_date', 'Sell Date'],
                ['best_pnl', 'Best P/L'],
                ['newest', 'Newest'],
              ] as [HoldingsSortMode, string][]
            ).map(([sort, label]) => {
              const active = settings.defaultSort === sort;
              return (
                <Pressable
                  key={sort}
                  onPress={() => void updateSettings({ defaultSort: sort })}
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            “Due Soon” Warning Window
          </Text>
          <View style={styles.segmentRow}>
            {DUE_SOON_OPTIONS.map((opt) => {
              const active = settings.dueSoonWindowDays === opt.days;
              return (
                <Pressable
                  key={opt.days}
                  onPress={() =>
                    void updateSettings({
                      dueSoonWindowDays: opt.days as DueSoonWindowDays,
                    })
                  }
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Sell-Date Alert Lead Time
          </Text>
          <View style={styles.segmentRow}>
            {REMINDER_LEAD_OPTIONS.map((opt) => {
              const active = settings.reminderLeadDays === opt.days;
              return (
                <Pressable
                  key={opt.days}
                  onPress={() =>
                    void updateSettings({
                      reminderLeadDays: opt.days as ReminderLeadDays,
                    })
                  }
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.segmentText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
            Preferred Reminder Hour (Local Time)
          </Text>
          <View style={styles.chipsWrap}>
            {REMINDER_HOUR_OPTIONS.map((opt) => {
              const active = settings.reminderHour === opt.hour;
              return (
                <Pressable
                  key={opt.hour}
                  onPress={() => void updateSettings({ reminderHour: opt.hour })}
                  style={[
                    styles.choiceChip,
                    {
                      backgroundColor: active ? c.accent : c.surfaceAlt,
                      borderColor: active ? c.accent : c.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.choiceChipText,
                      { color: active ? c.accentText : c.text },
                    ]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={[styles.switchRow, { borderTopColor: c.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.switchTitle, { color: c.text }]}>
              Enable Sell-Date Alerts by Default
            </Text>
            <Text style={[styles.switchSub, { color: c.textSecondary }]}>
              Pre-toggles reminder ON when logging a new buy
            </Text>
          </View>
          <AppSwitch
            value={settings.defaultReminderEnabled}
            onValueChange={(v) =>
              void updateSettings({ defaultReminderEnabled: v })
            }
            accessibilityLabel="Enable Sell-Date Alerts by Default"
          />
        </View>

        {/* Watchlist Entry Price Alert Monitor */}
        <View
          style={[
            styles.infoBox,
            { backgroundColor: c.surfaceAlt, borderColor: c.border },
          ]}>
          <View style={styles.rowHeaderSpace}>
            <Text style={[styles.switchTitle, { color: c.text }]}>
              Watchlist Price Alerts ({armedWatchlistCount} armed)
            </Text>
            <Pressable
              disabled={checkingPrices || armedWatchlistCount === 0}
              onPress={async () => {
                setCheckingPrices(true);
                try {
                  const res = await checkWatchlistPricesNow();
                  notify(
                    'Watchlist Prices Checked',
                    res.triggeredCount > 0
                      ? `Checked ${res.checkedCount} stock(s) — ${res.triggeredCount} hit your labeled target price!`
                      : `Checked ${res.checkedCount} armed watchlist stock(s) — none hit target yet.`
                  );
                } finally {
                  setCheckingPrices(false);
                }
              }}
              style={[
                styles.tinyBtn,
                {
                  backgroundColor: c.accentSoft,
                  opacity: checkingPrices || armedWatchlistCount === 0 ? 0.5 : 1,
                },
              ]}>
              <Text style={[styles.tinyBtnText, { color: c.accent }]}>
                {checkingPrices ? 'Checking...' : 'Check Now'}
              </Text>
            </Pressable>
          </View>
          <Text style={[styles.switchSub, { color: c.textSecondary }]}>
            {bgMonitorStatus === 'active'
              ? 'Android background check active (~every 15 min even when closed).'
              : bgMonitorStatus === 'web'
                ? 'Checks automatically while open here; Android APK also checks every ~15 min in background.'
                : armedWatchlistCount === 0
                  ? 'Add a Watchlist stock with alerts ON to monitor its target entry price automatically.'
                  : 'Background price check ready when notifications & battery allow.'}
            {lastPriceCheckAt ? ` · Last check: ${formatDateTime(lastPriceCheckAt)}` : ''}
          </Text>
        </View>

        <View style={styles.btnRow}>
          <Pressable
            onPress={async () => {
              const ok = await sendTestNotification();
              notify(
                ok ? 'Test Alert Scheduled' : 'Mobile Device Only',
                ok
                  ? 'A test notification will arrive in 3 seconds.'
                  : 'Local phone notifications run on Android/iOS builds (not web preview).'
              );
            }}
            style={[
              styles.secondaryBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border, flex: 1 },
            ]}>
            <Ionicons name="notifications-outline" size={15} color={c.accent} />
            <Text style={[styles.secondaryBtnText, { color: c.text }]}>
              Test Alert
            </Text>
          </Pressable>

          <Pressable
            onPress={async () => {
              const count = await resyncAllReminders();
              const hour12 = settings.reminderHour % 12 || 12;
              const meridiem = settings.reminderHour >= 12 ? 'PM' : 'AM';
              notify(
                'Alerts Resynced',
                `Updated ${count} open position alert(s) to ${
                  settings.reminderLeadDays === 0
                    ? 'same day'
                    : `${settings.reminderLeadDays}d before`
                } at ${hour12}:00 ${meridiem}.`
              );
            }}
            style={[
              styles.secondaryBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border, flex: 1 },
            ]}>
            <Ionicons name="sync-outline" size={15} color={c.accent} />
            <Text style={[styles.secondaryBtnText, { color: c.text }]}>
              Resync Alerts
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 2B. Moomoo Broker Auto-Sync (US Stocks · OAuth 2.1) */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeaderSpace}>
          <View style={styles.rowHeader}>
            <Ionicons name="sync-circle-outline" size={19} color={c.accent} />
            <Text style={[styles.sectionTitle, { color: c.text }]}>
              Moomoo Auto-Sync (US Stocks)
            </Text>
          </View>
          {moomooSession && (
            <View style={[styles.tinyBtn, { backgroundColor: c.profitBg }]}>
              <Text style={[styles.tinyBtnText, { color: c.profit }]}>
                Connected
              </Text>
            </View>
          )}
        </View>

        <Text style={[styles.desc, { color: c.textSecondary }]}>
          Connect your Moomoo MY account via read-only OAuth (
          <Text style={{ fontWeight: '700', color: c.text }}>trade:read</Text>) to
          auto-record US stock buys, sells, timestamps, and exact broker fees & tax.
          HoldMyStock can never place or cancel orders.
        </Text>

        {moomooSession ? (
          <>
            {moomooSession.accounts.length > 0 && (
              <View style={{ gap: 6 }}>
                <Text style={[styles.fieldLabel, { color: c.textSecondary }]}>
                  Trading Account
                </Text>
                <View style={styles.chipsWrap}>
                  {moomooSession.accounts.map((acc) => {
                    const active = moomooSession.accountId === acc.accountId;
                    return (
                      <Pressable
                        key={acc.accountId}
                        onPress={() => void handleSelectMoomooAccount(acc.accountId)}
                        style={[
                          styles.choiceChip,
                          {
                            backgroundColor: active ? c.accent : c.surfaceAlt,
                            borderColor: active ? c.accent : c.border,
                          },
                        ]}>
                        <Text
                          style={[
                            styles.choiceChipText,
                            { color: active ? c.accentText : c.text },
                          ]}>
                          {acc.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={[styles.switchRow, { borderTopColor: c.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: c.text }]}>
                  Also import older US positions (&gt;90d)
                </Text>
                <Text style={[styles.switchSub, { color: c.textSecondary }]}>
                  Imports open US stocks bought before Moomoo’s 90-day fill history
                </Text>
              </View>
              <AppSwitch
                value={moomooIncludePositions}
                onValueChange={setMoomooIncludePositions}
                accessibilityLabel="Also import older US positions"
              />
            </View>

            <View
              style={[
                styles.infoBox,
                { backgroundColor: c.surfaceAlt, borderColor: c.border },
              ]}>
              <Text style={[styles.switchSub, { color: c.textSecondary }]}>
                Synced orders tracked: {moomooSyncedCount}
                {moomooSession.lastSyncAt
                  ? ` · Last sync: ${formatDateTime(moomooSession.lastSyncAt)}`
                  : ' · Not synced yet'}
              </Text>
            </View>

            {moomooSummary && (
              <View
                style={[
                  styles.releaseBanner,
                  { backgroundColor: c.profitBg, borderColor: c.profit },
                ]}>
                <Text style={[styles.releaseTitle, { color: c.profit }]}>
                  Synced {moomooSummary.accountLabel}
                </Text>
                <Text style={[styles.switchSub, { color: c.profit }]}>
                  {moomooSummary.newBuys +
                    moomooSummary.watchlistConversions +
                    moomooSummary.closedSells +
                    moomooSummary.partialSells +
                    moomooSummary.importedPositions ===
                  0
                    ? `Everything is up to date (${moomooSummary.skippedOrders} order(s) already recorded).`
                    : `+${moomooSummary.newBuys} new buy(s), ${moomooSummary.watchlistConversions} watchlist buy(s), ${moomooSummary.closedSells} closed sell(s), ${moomooSummary.partialSells} partial sell(s)${
                        moomooSummary.importedPositions > 0
                          ? `, ${moomooSummary.importedPositions} older position(s)`
                          : ''
                      }${
                        moomooSummary.totalFeesSyncedUsd > 0
                          ? ` · $${moomooSummary.totalFeesSyncedUsd.toFixed(2)} fees/tax captured`
                          : ''
                      }`}
                </Text>
              </View>
            )}

            <View style={styles.btnRow}>
              <Pressable
                onPress={() => void handleSyncMoomooNow()}
                disabled={moomooBusy !== null}
                style={[styles.primaryBtn, { backgroundColor: c.accent, flex: 1 }]}>
                {moomooBusy === 'sync' ? (
                  <ActivityIndicator size="small" color={c.accentText} />
                ) : (
                  <>
                    <Ionicons name="sync" size={16} color={c.accentText} />
                    <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                      Sync US Trades Now
                    </Text>
                  </>
                )}
              </Pressable>

              <Pressable
                onPress={() => void handleDisconnectMoomoo()}
                disabled={moomooBusy !== null}
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: c.surfaceAlt, borderColor: c.border },
                ]}>
                <Ionicons name="log-out-outline" size={15} color={c.loss} />
                <Text style={[styles.secondaryBtnText, { color: c.loss }]}>
                  Disconnect
                </Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Pressable
              onPress={() => void handleConnectMoomoo()}
              disabled={moomooBusy !== null}
              style={[styles.primaryBtn, { backgroundColor: c.accent }]}>
              {moomooBusy === 'connect' ? (
                <ActivityIndicator size="small" color={c.accentText} />
              ) : (
                <>
                  <Ionicons name="link-outline" size={17} color={c.accentText} />
                  <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                    Connect Moomoo (OAuth)
                  </Text>
                </>
              )}
            </Pressable>

            <Pressable
              onPress={() => setShowManualCodeBox((prev) => !prev)}
              hitSlop={6}>
              <Text style={[styles.resetLink, { color: c.accent }]}>
                {showManualCodeBox
                  ? 'Hide manual callback paste'
                  : 'Browser did not redirect back? Paste callback URL / code'}
              </Text>
            </Pressable>

            {showManualCodeBox && (
              <View style={{ gap: 8 }}>
                <TextInput
                  value={manualCallbackText}
                  onChangeText={setManualCallbackText}
                  placeholder="Paste redirected URL or authorization code here..."
                  placeholderTextColor={c.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: c.surfaceAlt,
                      borderColor: c.border,
                      color: c.text,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => void handleCompleteManualMoomoo()}
                  disabled={moomooBusy !== null || !manualCallbackText.trim()}
                  style={[
                    styles.secondaryBtn,
                    {
                      backgroundColor: c.accentSoft,
                      borderColor: c.accent,
                      opacity:
                        moomooBusy !== null || !manualCallbackText.trim()
                          ? 0.5
                          : 1,
                    },
                  ]}>
                  {moomooBusy === 'code' ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : (
                    <Text style={[styles.secondaryBtnText, { color: c.accent }]}>
                      Complete Moomoo Sign-In
                    </Text>
                  )}
                </Pressable>
              </View>
            )}
          </>
        )}

        {moomooError && (
          <Text style={[styles.errorText, { color: c.warning }]}>
            {moomooError}
          </Text>
        )}
      </View>

      {/* 3. Custom Thesis Tags */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeaderSpace}>
          <View style={styles.rowHeader}>
            <Ionicons name="pricetags-outline" size={18} color={c.accent} />
            <Text style={[styles.sectionTitle, { color: c.text }]}>
              My Thesis Tags ({settings.thesisTags.length})
            </Text>
          </View>
          <Pressable onPress={() => void resetDefaultTags()}>
            <Text style={{ color: c.accent, fontSize: 12, fontWeight: '700' }}>
              Reset Defaults
            </Text>
          </Pressable>
        </View>

        <View style={styles.inlineRow}>
          <TextInput
            value={newTagText}
            onChangeText={setNewTagText}
            onSubmitEditing={() => void handleAddTag()}
            placeholder="Add tag (e.g. Semiconductors, Moat, FOMO Check)"
            placeholderTextColor={c.textMuted}
            style={[
              styles.textInput,
              {
                backgroundColor: c.surfaceAlt,
                borderColor: c.border,
                color: c.text,
                flex: 1,
              },
            ]}
          />
          <Pressable
            onPress={() => void handleAddTag()}
            style={[styles.smallBtn, { backgroundColor: c.accent }]}>
            <Text style={{ color: c.accentText, fontWeight: '800', fontSize: 13 }}>
              + Add
            </Text>
          </Pressable>
        </View>

        <View style={styles.chipsWrap}>
          {settings.thesisTags.map((tag) => (
            <View
              key={tag}
              style={[
                styles.tagManageChip,
                { backgroundColor: c.surfaceAlt, borderColor: c.border },
              ]}>
              <Text style={[styles.choiceChipText, { color: c.text }]}>
                {tag}
              </Text>
              {settings.thesisTags.length > 1 && (
                <Pressable
                  onPress={() => void removeThesisTag(tag)}
                  hitSlop={6}>
                  <Ionicons name="close-circle" size={15} color={c.textMuted} />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      </View>

      {/* 3b. Custom Quick-Pick Tickers */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeaderSpace}>
          <View style={styles.rowHeader}>
            <Ionicons name="flash-outline" size={18} color={c.accent} />
            <Text style={[styles.sectionTitle, { color: c.text }]}>
              Quick-Pick Tickers ({settings.quickTickers.length})
            </Text>
          </View>
          <Pressable onPress={() => void resetQuickTickers()}>
            <Text style={{ color: c.accent, fontSize: 12, fontWeight: '700' }}>
              Reset Defaults
            </Text>
          </Pressable>
        </View>
        <Text style={[styles.desc, { color: c.textSecondary }]}>
          1-tap stock chips shown at the top of Log Buy (supports ETFs & class shares like BRK-B).
        </Text>

        <View style={styles.inlineRow}>
          <TextInput
            value={newTickerText}
            onChangeText={setNewTickerText}
            onSubmitEditing={() => void handleAddQuickTicker()}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="Add ticker (e.g. BRK.B, TSM, QQQ)"
            placeholderTextColor={c.textMuted}
            style={[
              styles.textInput,
              {
                backgroundColor: c.surfaceAlt,
                borderColor: c.border,
                color: c.text,
                flex: 1,
              },
            ]}
          />
          <Pressable
            onPress={() => void handleAddQuickTicker()}
            style={[styles.smallBtn, { backgroundColor: c.accent }]}>
            <Text style={{ color: c.accentText, fontWeight: '800', fontSize: 13 }}>
              + Add
            </Text>
          </Pressable>
        </View>

        <View style={styles.chipsWrap}>
          {settings.quickTickers.map((sym) => (
            <View
              key={sym}
              style={[
                styles.tagManageChip,
                { backgroundColor: c.surfaceAlt, borderColor: c.border },
              ]}>
              <Text style={[styles.choiceChipText, { color: c.text }]}>
                {sym}
              </Text>
              {settings.quickTickers.length > 1 && (
                <Pressable
                  onPress={() => void removeQuickTicker(sym)}
                  hitSlop={6}>
                  <Ionicons name="close-circle" size={15} color={c.textMuted} />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      </View>

      {/* 4. Phone APK Updates & Versioning */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeader}>
          <Ionicons name="cloud-download-outline" size={18} color={c.accent} />
          <Text style={[styles.sectionTitle, { color: c.text }]}>
            Phone APK Updates
          </Text>
        </View>
        <Text style={[styles.desc, { color: c.textSecondary }]}>
          Every GitHub release uses the same app ID and signing key with a
          strictly higher build number, so installing a new APK updates in place
          and keeps all your trades & settings.
        </Text>

        <View style={styles.metaGrid}>
          <View style={[styles.metaBox, { backgroundColor: c.surfaceAlt }]}>
            <Text style={[styles.metaLabel, { color: c.textMuted }]}>VERSION</Text>
            <Text style={[styles.metaVal, { color: c.text }]}>
              v{versionInfo.version}
            </Text>
          </View>
          <View style={[styles.metaBox, { backgroundColor: c.surfaceAlt }]}>
            <Text style={[styles.metaLabel, { color: c.textMuted }]}>BUILD #</Text>
            <Text style={[styles.metaVal, { color: c.text }]}>
              {versionInfo.buildNumber} ({versionInfo.buildLabel})
            </Text>
          </View>
          <View style={[styles.metaBox, { backgroundColor: c.surfaceAlt }]}>
            <Text style={[styles.metaLabel, { color: c.textMuted }]}>DATABASE</Text>
            <Text style={[styles.metaVal, { color: c.text }]}>
              {DB_NAME} (v{schemaVersion})
            </Text>
          </View>
          <View style={[styles.metaBox, { backgroundColor: c.surfaceAlt }]}>
            <Text style={[styles.metaLabel, { color: c.textMuted }]}>SAFE COPY</Text>
            <Text style={[styles.metaVal, { color: c.text }]}>
              {safeCopyTime ? formatDateTime(safeCopyTime) : 'Active'}
            </Text>
          </View>
        </View>

        {latestRelease && (
          <View
            style={[
              styles.releaseBanner,
              {
                backgroundColor: latestRelease.isNewer ? c.profitBg : c.surfaceAlt,
                borderColor: latestRelease.isNewer ? c.profit : c.border,
              },
            ]}>
            <Text
              style={[
                styles.releaseTitle,
                { color: latestRelease.isNewer ? c.profit : c.text },
              ]}>
              {latestRelease.isNewer
                ? `Update available: ${latestRelease.name}`
                : `Latest release: ${latestRelease.name}`}
            </Text>
            <Pressable
              onPress={() =>
                void handleOpenUrl(
                  latestRelease.apkDownloadUrl || latestRelease.releasePageUrl
                )
              }
              style={[styles.downloadBtn, { backgroundColor: c.accent }]}>
              <Ionicons name="download-outline" size={16} color={c.accentText} />
              <Text style={[styles.downloadBtnText, { color: c.accentText }]}>
                Download HoldMyStock.apk
              </Text>
            </Pressable>
          </View>
        )}

        {updateError && (
          <Text style={[styles.errorText, { color: c.warning }]}>
            {updateError}
          </Text>
        )}

        <View style={styles.btnRow}>
          <Pressable
            onPress={handleCheckUpdate}
            disabled={checkingUpdate}
            style={[styles.primaryBtn, { backgroundColor: c.accent, flex: 1 }]}>
            {checkingUpdate ? (
              <ActivityIndicator size="small" color={c.accentText} />
            ) : (
              <>
                <Ionicons name="refresh" size={16} color={c.accentText} />
                <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                  Check for Update
                </Text>
              </>
            )}
          </Pressable>

          <Pressable
            onPress={() => void handleOpenUrl(versionInfo.releasesUrl)}
            style={[
              styles.secondaryBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="logo-github" size={16} color={c.text} />
            <Text style={[styles.secondaryBtnText, { color: c.text }]}>
              Releases
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 5. Backup & Restore */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeader}>
          <Ionicons name="shield-checkmark-outline" size={18} color={c.accent} />
          <Text style={[styles.sectionTitle, { color: c.text }]}>
            Backup & Restore ({trades.length} trades)
          </Text>
        </View>
        <Text style={[styles.desc, { color: c.textSecondary }]}>
          HoldMyStock keeps two local copies (SQLite + private safe copy). JSON
          backups include your trades, notes, event alerts, and personalization
          settings.
        </Text>

        <View style={styles.actionList}>
          <Pressable
            onPress={handleExportJson}
            disabled={busyAction !== null}
            style={[
              styles.actionRowBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="share-outline" size={18} color={c.accent} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.actionTitle, { color: c.text }]}>
                Export Full JSON Backup
              </Text>
              <Text style={[styles.actionSub, { color: c.textSecondary }]}>
                Includes trades, theses, notes & personalization settings
              </Text>
            </View>
          </Pressable>

          <Pressable
            onPress={handleImportFile}
            disabled={busyAction !== null}
            style={[
              styles.actionRowBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="folder-open-outline" size={18} color={c.accent} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.actionTitle, { color: c.text }]}>
                Restore / Merge from Backup File
              </Text>
              <Text style={[styles.actionSub, { color: c.textSecondary }]}>
                Pick a .json backup file (safe merge deduplicates automatically)
              </Text>
            </View>
          </Pressable>

          <Pressable
            onPress={handleExportCsv}
            disabled={busyAction !== null}
            style={[
              styles.actionRowBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="document-text-outline" size={18} color={c.accent} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.actionTitle, { color: c.text }]}>
                Export CSV for Excel / Sheets
              </Text>
              <Text style={[styles.actionSub, { color: c.textSecondary }]}>
                Clean spreadsheet export of all open and closed positions
              </Text>
            </View>
          </Pressable>

          <View style={styles.btnRow}>
            <Pressable
              onPress={handleCopyJson}
              style={[
                styles.secondaryBtn,
                { backgroundColor: c.surfaceAlt, borderColor: c.border, flex: 1 },
              ]}>
              <Ionicons name="copy-outline" size={15} color={c.text} />
              <Text style={[styles.secondaryBtnText, { color: c.text }]}>
                Copy JSON
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setPasteModalOpen(true)}
              style={[
                styles.secondaryBtn,
                { backgroundColor: c.surfaceAlt, borderColor: c.border, flex: 1 },
              ]}>
              <Ionicons name="clipboard-outline" size={15} color={c.text} />
              <Text style={[styles.secondaryBtnText, { color: c.text }]}>
                Paste JSON
              </Text>
            </Pressable>
          </View>

          <Pressable
            onPress={async () => {
              setBusyAction('clear_cache');
              try {
                await clearMarketCache();
                await refreshAll(true);
                notify(
                  'Market Cache Cleared',
                  'Cleared cached quotes, events & news and refreshed live US market data. Your trades and notes were untouched.'
                );
              } finally {
                setBusyAction(null);
              }
            }}
            disabled={busyAction !== null}
            style={[
              styles.secondaryBtn,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="refresh-circle-outline" size={16} color={c.accent} />
            <Text style={[styles.secondaryBtnText, { color: c.text }]}>
              Clear Offline Market Cache
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 6. Update Safety Guarantees & Reset */}
      <View
        style={[
          styles.card,
          cardElev,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <Text style={[styles.sectionLabel, { color: c.accent }]}>
          DATA PERSISTENCE GUARANTEES
        </Text>
        {[
          'Fixed Android package ID (com.personal.holdmystock)',
          'Consistent signing keystore across GitHub & PC builds',
          'Monotonic versionCode so updates never conflict or downgrade',
          'Forward-only SQLite migrations (PRAGMA user_version) + auto safe copy',
        ].map((line) => (
          <View key={line} style={styles.checkRow}>
            <Ionicons name="checkmark-circle" size={16} color={c.profit} />
            <Text style={[styles.checkText, { color: c.textSecondary }]}>
              {line}
            </Text>
          </View>
        ))}

        <Pressable
          onPress={() => void resetAllSettings()}
          style={[
            styles.secondaryBtn,
            { backgroundColor: c.surfaceAlt, borderColor: c.border, marginTop: 4 },
          ]}>
          <Ionicons name="refresh-outline" size={15} color={c.textSecondary} />
          <Text style={[styles.secondaryBtnText, { color: c.textSecondary }]}>
            Reset Personalization Settings
          </Text>
        </Pressable>
      </View>

      {/* Paste JSON Backup Modal */}
      <Modal
        visible={pasteModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPasteModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}>
            <Text style={[styles.sectionTitle, { color: c.text }]}>
              Paste Backup JSON
            </Text>
            <TextInput
              value={pastedJson}
              onChangeText={setPastedJson}
              multiline
              numberOfLines={6}
              textAlignVertical="top"
              placeholder='{"app":"HoldMyStock","trades":[...]}'
              placeholderTextColor={c.textMuted}
              style={[
                styles.pasteInput,
                {
                  backgroundColor: c.surfaceAlt,
                  borderColor: c.border,
                  color: c.text,
                },
              ]}
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setPasteModalOpen(false)}>
                <Text style={{ color: c.textSecondary, fontWeight: '700' }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleImportPasted('replace')}
                style={[
                  styles.secondaryBtn,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    paddingHorizontal: 12,
                  },
                ]}>
                <Text style={[styles.secondaryBtnText, { color: c.loss }]}>
                  Replace All
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleImportPasted('merge')}
                style={[styles.primaryBtn, { backgroundColor: c.accent }]}>
                <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                  Merge (Safe)
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 16,
    paddingBottom: 42,
    gap: 14,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowHeaderSpace: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  desc: {
    fontSize: 13,
    lineHeight: 19,
  },
  inlineRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 14,
  },
  smallBtn: {
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 7,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '800',
  },
  swatchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  swatchItem: {
    alignItems: 'center',
    gap: 4,
    flex: 1,
  },
  swatchRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  choiceChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  choiceChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tagManageChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    paddingRight: 7,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  switchSub: {
    fontSize: 12,
    marginTop: 2,
  },
  infoBox: {
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11,
    gap: 6,
  },
  tinyBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  tinyBtnText: {
    fontSize: 11,
    fontWeight: '800',
  },
  resetLink: {
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metaBox: {
    width: '48%',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  metaLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  metaVal: {
    fontSize: 13,
    fontWeight: '700',
  },
  releaseBanner: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  releaseTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
  },
  downloadBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  actionList: {
    gap: 9,
  },
  actionRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  actionSub: {
    fontSize: 12,
    marginTop: 2,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkText: {
    fontSize: 13,
    flex: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  pasteInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    minHeight: 120,
    fontSize: 12,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 14,
  },
});
