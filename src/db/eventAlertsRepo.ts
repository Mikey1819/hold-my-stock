import type { SavedEventAlert } from '@/types/trade';
import { getDb, isWebFallback } from './client';

export type { SavedEventAlert };

const META_KEY = 'event_reminders_v1';
const WEB_KEY = 'holdmystock_event_reminders_v1';

function pruneExpired(
  map: Record<string, SavedEventAlert>,
  nowMs: number = Date.now()
): Record<string, SavedEventAlert> {
  const cutoff = nowMs - 2 * 24 * 60 * 60 * 1000;
  const out: Record<string, SavedEventAlert> = {};
  for (const [k, v] of Object.entries(map)) {
    if (v && typeof v.dateMs === 'number' && v.dateMs >= cutoff) {
      out[k] = v;
    }
  }
  return out;
}

export async function loadEventAlerts(): Promise<Record<string, SavedEventAlert>> {
  try {
    let raw: string | null = null;
    if (isWebFallback()) {
      raw =
        typeof globalThis.localStorage !== 'undefined'
          ? globalThis.localStorage.getItem(WEB_KEY)
          : null;
    } else {
      const db = await getDb();
      const row = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM app_meta WHERE key = ?',
        [META_KEY]
      );
      raw = row?.value ?? null;
    }
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedEventAlert>;
    return pruneExpired(parsed);
  } catch {
    return {};
  }
}

async function saveEventAlertsMap(
  map: Record<string, SavedEventAlert>
): Promise<void> {
  const cleaned = pruneExpired(map);
  const serialized = JSON.stringify(cleaned);
  try {
    if (isWebFallback()) {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(WEB_KEY, serialized);
      }
      return;
    }
    const db = await getDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)',
      [META_KEY, serialized, Date.now()]
    );
  } catch {
    // non-fatal
  }
}

export async function saveEventAlert(
  alert: SavedEventAlert
): Promise<Record<string, SavedEventAlert>> {
  const current = await loadEventAlerts();
  const next = { ...current, [alert.eventId]: alert };
  await saveEventAlertsMap(next);
  return next;
}

export async function removeEventAlert(
  eventId: string
): Promise<{ removed: SavedEventAlert | null; alerts: Record<string, SavedEventAlert> }> {
  const current = await loadEventAlerts();
  const removed = current[eventId] ?? null;
  const next = { ...current };
  delete next[eventId];
  await saveEventAlertsMap(next);
  return { removed, alerts: next };
}

export async function importEventAlerts(
  incoming: SavedEventAlert[],
  mode: 'merge' | 'replace'
): Promise<Record<string, SavedEventAlert>> {
  const base: Record<string, SavedEventAlert> =
    mode === 'replace' ? {} : await loadEventAlerts();
  const next: Record<string, SavedEventAlert> = { ...base };
  for (const item of incoming) {
    if (!next[item.eventId]) {
      next[item.eventId] = { ...item, notificationId: null };
    }
  }
  await saveEventAlertsMap(next);
  return pruneExpired(next);
}
