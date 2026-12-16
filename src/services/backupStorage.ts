import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { UserSettings } from '../types/settings';
import type { SavedEventAlert, Trade, TradeNote } from '../types/trade';
import {
  type HoldMyStockBackup,
  parseBackupPayload,
  serializeBackup,
  tradesToCsv,
} from '../utils/backup';

const SAFE_COPY_FILENAME = 'holdmystock-safe-copy.json';
const WEB_SAFE_COPY_KEY = 'holdmystock_safe_copy_v1';

let lastSafeCopyMs: number | null = null;

export function getLastSafeCopyTimestamp(): number | null {
  return lastSafeCopyMs;
}

/**
 * Writes a second private JSON copy of all trades & notes on every save
 * (two-copy safety net, modeled after My Ledger).
 */
export async function writeSafeCopy(
  trades: Trade[],
  notes: TradeNote[]
): Promise<number | null> {
  const now = Date.now();
  const payload = serializeBackup(trades, notes, now);

  try {
    if (Platform.OS === 'web') {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(WEB_SAFE_COPY_KEY, payload);
      }
      lastSafeCopyMs = now;
      return now;
    }

    const safeFile = new File(Paths.document, SAFE_COPY_FILENAME);
    await safeFile.write(payload);
    lastSafeCopyMs = now;
    return now;
  } catch {
    return null;
  }
}

export async function readSafeCopy(): Promise<HoldMyStockBackup | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw =
        typeof globalThis.localStorage !== 'undefined'
          ? globalThis.localStorage.getItem(WEB_SAFE_COPY_KEY)
          : null;
    } else {
      const safeFile = new File(Paths.document, SAFE_COPY_FILENAME);
      if (!safeFile.exists) return null;
      raw = await safeFile.text();
      if (safeFile.lastModified) {
        lastSafeCopyMs = safeFile.lastModified;
      }
    }

    if (!raw) return null;
    const parsed = parseBackupPayload(raw);
    lastSafeCopyMs = parsed.exportedAt;
    return parsed;
  } catch {
    return null;
  }
}

function triggerWebDownload(filename: string, content: string, mime: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function dateStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function exportJsonBackup(
  trades: Trade[],
  notes: TradeNote[],
  settings?: UserSettings,
  eventAlerts?: SavedEventAlert[]
): Promise<{ method: 'share' | 'download' | 'clipboard'; filename: string }> {
  const filename = `holdmystock-backup-${dateStamp()}.json`;
  const json = serializeBackup(trades, notes, Date.now(), settings, eventAlerts);

  if (Platform.OS === 'web') {
    triggerWebDownload(filename, json, 'application/json');
    return { method: 'download', filename };
  }

  const outFile = new File(Paths.cache, filename);
  await outFile.write(json);

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(outFile.uri, {
      mimeType: 'application/json',
      dialogTitle: 'Save HoldMyStock Backup',
      UTI: 'public.json',
    });
    return { method: 'share', filename };
  }

  await Clipboard.setStringAsync(json);
  return { method: 'clipboard', filename };
}

export async function exportCsvFile(
  trades: Trade[]
): Promise<{ method: 'share' | 'download' | 'clipboard'; filename: string }> {
  const filename = `holdmystock-trades-${dateStamp()}.csv`;
  const csv = tradesToCsv(trades);

  if (Platform.OS === 'web') {
    triggerWebDownload(filename, csv, 'text/csv;charset=utf-8');
    return { method: 'download', filename };
  }

  const outFile = new File(Paths.cache, filename);
  await outFile.write(csv);

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(outFile.uri, {
      mimeType: 'text/csv',
      dialogTitle: 'Export HoldMyStock CSV',
      UTI: 'public.comma-separated-values-text',
    });
    return { method: 'share', filename };
  }

  await Clipboard.setStringAsync(csv);
  return { method: 'clipboard', filename };
}

export async function pickBackupJsonFile(): Promise<HoldMyStockBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  let rawText: string;

  if (Platform.OS === 'web') {
    const res = await fetch(asset.uri);
    rawText = await res.text();
  } else {
    const pickedFile = new File(asset.uri);
    rawText = await pickedFile.text();
  }

  return parseBackupPayload(rawText);
}

export interface AppVersionInfo {
  version: string;
  buildNumber: number;
  buildLabel: string;
  schemaVersion: number;
  repoSlug: string;
  releasesUrl: string;
}

export function getAppVersionInfo(): AppVersionInfo {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const repoSlug =
    typeof extra.repoSlug === 'string'
      ? extra.repoSlug
      : 'Mikey1819/hold-my-stock';
  const buildNumber =
    typeof extra.buildNumber === 'number' ? extra.buildNumber : 1;
  const buildLabel =
    typeof extra.buildLabel === 'string' ? extra.buildLabel : 'local';
  const schemaVersion =
    typeof extra.schemaVersion === 'number' ? extra.schemaVersion : 3;

  return {
    version: Constants.expoConfig?.version ?? '1.0.1',
    buildNumber,
    buildLabel,
    schemaVersion,
    repoSlug,
    releasesUrl: `https://github.com/${repoSlug}/releases/latest`,
  };
}

export interface LatestReleaseInfo {
  tagName: string;
  name: string;
  publishedAt: string | null;
  apkDownloadUrl: string | null;
  releasePageUrl: string;
  isNewer: boolean;
}

export async function checkLatestGithubRelease(): Promise<LatestReleaseInfo | null> {
  const info = getAppVersionInfo();
  const url = `https://api.github.com/repos/${info.repoSlug}/releases/latest`;
  const res = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) return null;

  const data = (await res.json()) as {
    tag_name?: string;
    name?: string;
    html_url?: string;
    published_at?: string;
    assets?: { name?: string; browser_download_url?: string }[];
  };

  const apk = data.assets?.find((a) =>
    (a.name ?? '').toLowerCase().endsWith('.apk')
  );
  const tagName = data.tag_name ?? 'latest';
  const numMatch = tagName.match(/(\d+)/);
  const remoteNum = numMatch ? Number.parseInt(numMatch[1], 10) : null;
  const isNewer = remoteNum !== null ? remoteNum > info.buildNumber : false;

  return {
    tagName,
    name: data.name || tagName,
    publishedAt: data.published_at ?? null,
    apkDownloadUrl: apk?.browser_download_url ?? null,
    releasePageUrl: data.html_url || info.releasesUrl,
    isNewer,
  };
}
