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
import { Ionicons } from '@expo/vector-icons';

import { DB_NAME, getSchemaVersion } from '@/db/client';
import { listAllNotes } from '@/db/tradesRepo';
import { usePalette } from '@/hooks/use-palette';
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
import { parseBackupPayload, serializeBackup } from '@/utils/backup';
import { formatDateTime } from '@/utils/format';

export default function SettingsScreen() {
  const c = usePalette();
  const { trades, importBackup } = useTrades();
  const versionInfo = getAppVersionInfo();

  const [schemaVersion, setSchemaVersion] = useState<number>(versionInfo.schemaVersion);
  const [safeCopyTime, setSafeCopyTime] = useState<number | null>(
    getLastSafeCopyTimestamp()
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [latestRelease, setLatestRelease] = useState<LatestReleaseInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pastedJson, setPastedJson] = useState('');

  useEffect(() => {
    void getSchemaVersion().then(setSchemaVersion).catch(() => {});
    void readSafeCopy()
      .then((copy) => {
        if (copy?.exportedAt) setSafeCopyTime(copy.exportedAt);
      })
      .catch(() => {});
  }, [trades.length]);

  const notify = (title: string, message: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.alert) {
      window.alert(`${title}\n\n${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const rel = await checkLatestGithubRelease();
      if (!rel) {
        setUpdateError(
          'No published GitHub Release found yet (or repository is private). Tap "Open Releases Page" below to download directly when signed into GitHub.'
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
      const notes = await listAllNotes();
      const res = await exportJsonBackup(trades, notes);
      if (res.method === 'clipboard') {
        notify('Backup Copied', 'Backup JSON was copied to your clipboard.');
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
      const notes = await listAllNotes();
      const json = serializeBackup(trades, notes);
      await Clipboard.setStringAsync(json);
      notify(
        'Copied to Clipboard',
        `Copied ${trades.length} trade(s) and ${notes.length} note(s) as JSON.`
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

  const handleImportPasted = async () => {
    try {
      const backup = parseBackupPayload(pastedJson);
      setPasteModalOpen(false);
      setPastedJson('');
      confirmRestoreMode(backup);
    } catch (err) {
      notify('Invalid JSON', err instanceof Error ? err.message : 'Could not parse backup.');
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.content}>
      {/* Phone APK Updates & Versioning */}
      <View
        style={[
          styles.card,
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
          and keeps all your stock theses.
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

      {/* Backup & Restore */}
      <View
        style={[
          styles.card,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}>
        <View style={styles.rowHeader}>
          <Ionicons name="shield-checkmark-outline" size={18} color={c.accent} />
          <Text style={[styles.sectionTitle, { color: c.text }]}>
            Backup & Restore ({trades.length} trades)
          </Text>
        </View>
        <Text style={[styles.desc, { color: c.textSecondary }]}>
          HoldMyStock automatically maintains two local copies (SQLite + private
          safe copy). Export a portable JSON backup anytime before switching
          phones.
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
                Includes every trade, buy reason, tag, sell plan & check-in note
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
        </View>
      </View>

      {/* Update Safety Guarantees */}
      <View
        style={[
          styles.card,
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
                onPress={handleImportPasted}
                style={[styles.primaryBtn, { backgroundColor: c.accent }]}>
                <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                  Restore
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 16,
    paddingBottom: 40,
    gap: 14,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  desc: {
    fontSize: 13,
    lineHeight: 19,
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
