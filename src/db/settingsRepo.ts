import {
  DEFAULT_USER_SETTINGS,
  normalizeUserSettings,
  type UserSettings,
} from '../types/settings';
import { getDb, isWebFallback } from './client';

const SETTINGS_META_KEY = 'user_settings_v1';
const WEB_SETTINGS_KEY = 'holdmystock_user_settings_v1';

export async function loadUserSettings(): Promise<UserSettings> {
  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage === 'undefined') {
        return { ...DEFAULT_USER_SETTINGS, thesisTags: [...DEFAULT_USER_SETTINGS.thesisTags] };
      }
      const raw = globalThis.localStorage.getItem(WEB_SETTINGS_KEY);
      return raw ? normalizeUserSettings(JSON.parse(raw)) : normalizeUserSettings(null);
    }

    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM app_meta WHERE key = ?',
      [SETTINGS_META_KEY]
    );
    if (!row?.value) return normalizeUserSettings(null);
    return normalizeUserSettings(JSON.parse(row.value));
  } catch {
    return normalizeUserSettings(null);
  }
}

export async function saveUserSettings(settings: UserSettings): Promise<void> {
  const normalized = normalizeUserSettings(settings);
  const serialized = JSON.stringify(normalized);

  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(WEB_SETTINGS_KEY, serialized);
      }
      return;
    }

    const db = await getDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)',
      [SETTINGS_META_KEY, serialized, Date.now()]
    );
  } catch {
    // Keep in-memory settings even if persistence fails transiently
  }
}
