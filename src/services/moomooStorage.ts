import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { getDb, isWebFallback } from '@/db/client';
import type { MoomooAccount } from '@/utils/moomoo';

export interface MoomooAuthSession {
  clientId: string;
  redirectUri: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string;
  accountId: string | null;
  accounts: MoomooAccount[];
  connectedAt: number;
  lastSyncAt: number | null;
}

export interface PendingMoomooPkce {
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  state: string;
  createdAt: number;
}

const SESSION_SECURE_KEY = 'holdmystock_moomoo_session_v1';
const PENDING_SECURE_KEY = 'holdmystock_moomoo_pkce_v1';
const CLIENT_META_KEY = 'moomoo_client_reg_v1';
const SYNCED_ORDERS_META_KEY = 'moomoo_synced_orders_v1';
const SYNCED_ORDERS_WEB_KEY = 'holdmystock_moomoo_synced_orders_v1';

async function readSecret(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      return typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage.getItem(key)
        : null;
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeSecret(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(key, value);
      }
      return;
    }
    await SecureStore.setItemAsync(key, value);
  } catch {
    // non-fatal
  }
}

async function deleteSecret(key: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.removeItem(key);
      }
      return;
    }
    await SecureStore.deleteItemAsync(key);
  } catch {
    // non-fatal
  }
}

export async function loadMoomooSession(): Promise<MoomooAuthSession | null> {
  const raw = await readSecret(SESSION_SECURE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as MoomooAuthSession;
    if (!parsed || typeof parsed.accessToken !== 'string' || !parsed.accessToken) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveMoomooSession(session: MoomooAuthSession): Promise<void> {
  await writeSecret(SESSION_SECURE_KEY, JSON.stringify(session));
}

export async function clearMoomooSession(): Promise<void> {
  await Promise.all([
    deleteSecret(SESSION_SECURE_KEY),
    deleteSecret(PENDING_SECURE_KEY),
  ]);
}

export async function loadPendingMoomooPkce(): Promise<PendingMoomooPkce | null> {
  const raw = await readSecret(PENDING_SECURE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PendingMoomooPkce;
    if (!parsed || !parsed.codeVerifier || !parsed.clientId) return null;
    // Expire stale pending handshakes after 30 minutes
    if (Date.now() - parsed.createdAt > 30 * 60 * 1000) {
      await deleteSecret(PENDING_SECURE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function savePendingMoomooPkce(
  pending: PendingMoomooPkce
): Promise<void> {
  await writeSecret(PENDING_SECURE_KEY, JSON.stringify(pending));
}

export async function clearPendingMoomooPkce(): Promise<void> {
  await deleteSecret(PENDING_SECURE_KEY);
}

export async function loadRegisteredMoomooClient(
  redirectUri: string
): Promise<string | null> {
  const raw = await readSecret(CLIENT_META_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { clientId?: string; redirectUri?: string };
    if (parsed.clientId && parsed.redirectUri === redirectUri) {
      return parsed.clientId;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveRegisteredMoomooClient(
  clientId: string,
  redirectUri: string
): Promise<void> {
  await writeSecret(
    CLIENT_META_KEY,
    JSON.stringify({ clientId, redirectUri, savedAt: Date.now() })
  );
}

export async function loadSyncedMoomooOrderIds(): Promise<string[]> {
  try {
    let raw: string | null = null;
    if (isWebFallback()) {
      raw =
        typeof globalThis.localStorage !== 'undefined'
          ? globalThis.localStorage.getItem(SYNCED_ORDERS_WEB_KEY)
          : null;
    } else {
      const db = await getDb();
      const row = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM app_meta WHERE key = ?',
        [SYNCED_ORDERS_META_KEY]
      );
      raw = row?.value ?? null;
    }
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr)
      ? arr.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

export async function appendSyncedMoomooOrderIds(
  newIds: string[]
): Promise<string[]> {
  const existing = await loadSyncedMoomooOrderIds();
  const merged = Array.from(new Set([...existing, ...newIds]));
  // Keep up to the most recent 2,000 synced order IDs cleanly
  const trimmed = merged.slice(-2000);
  const serialized = JSON.stringify(trimmed);
  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(SYNCED_ORDERS_WEB_KEY, serialized);
      }
    } else {
      const db = await getDb();
      await db.runAsync(
        'INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)',
        [SYNCED_ORDERS_META_KEY, serialized, Date.now()]
      );
    }
  } catch {
    // non-fatal
  }
  return trimmed;
}
