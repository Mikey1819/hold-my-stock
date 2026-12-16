import { Platform } from 'react-native';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { saveCachedQuotes } from '@/db/marketCacheRepo';
import {
  loadWatchlistAlertStates,
  saveLastWatchlistCheckAt,
  saveWatchlistAlertStates,
} from '@/db/priceAlertsRepo';
import { listTrades } from '@/db/tradesRepo';
import { fetchQuotes } from '@/services/marketData';
import {
  initNotifications,
  sendWatchlistPriceAlertNotification,
} from '@/services/notifications';
import type { QuoteSnapshot, Trade } from '@/types/trade';
import {
  evaluateWatchlistPriceAlerts,
  type TriggeredWatchlistAlert,
  type WatchlistAlertState,
} from '@/utils/priceAlerts';

export const WATCHLIST_PRICE_TASK = 'HOLDMYSTOCK_WATCHLIST_PRICE_CHECK';

export interface WatchlistCheckSummary {
  triggered: TriggeredWatchlistAlert[];
  states: Record<string, WatchlistAlertState>;
  checkedAt: number;
}

/**
 * Evaluates all armed watchlist trades against `quotes`, fires immediate native
 * phone notifications for any newly hit targets, and persists updated alert states.
 */
export async function evaluateAndNotifyWatchlistAlerts(
  trades: Trade[],
  quotes: Record<string, QuoteSnapshot>,
  nowMs: number = Date.now()
): Promise<WatchlistCheckSummary> {
  const existingStates = await loadWatchlistAlertStates();
  const result = evaluateWatchlistPriceAlerts(trades, quotes, existingStates, nowMs);

  for (const hit of result.triggered) {
    await sendWatchlistPriceAlertNotification(hit);
  }

  if (result.changed) {
    await saveWatchlistAlertStates(result.nextStates);
  }
  await saveLastWatchlistCheckAt(nowMs);

  return {
    triggered: result.triggered,
    states: result.nextStates,
    checkedAt: nowMs,
  };
}

// Global-scope background task definition (required by Expo TaskManager so Android
// WorkManager can execute periodic checks even when the app is closed).
// Guarded with try/catch so a native module hiccup can never crash app launch.
if (Platform.OS !== 'web') {
  try {
    if (!TaskManager.isTaskDefined(WATCHLIST_PRICE_TASK)) {
      TaskManager.defineTask(WATCHLIST_PRICE_TASK, async () => {
        try {
          await initNotifications();
          const trades = await listTrades();
          const armedSymbols = Array.from(
            new Set(
              trades
                .filter(
                  (t) => t.status === 'watching' && t.reminderEnabled && t.buyPrice > 0
                )
                .map((t) => t.symbol)
            )
          );

          if (armedSymbols.length === 0) {
            await saveLastWatchlistCheckAt(Date.now());
            return BackgroundTask.BackgroundTaskResult.Success;
          }

          const freshQuotes = await fetchQuotes(armedSymbols, true);
          if (Object.keys(freshQuotes).length > 0) {
            await saveCachedQuotes(freshQuotes);
            await evaluateAndNotifyWatchlistAlerts(trades, freshQuotes);
          } else {
            await saveLastWatchlistCheckAt(Date.now());
          }

          return BackgroundTask.BackgroundTaskResult.Success;
        } catch {
          return BackgroundTask.BackgroundTaskResult.Failed;
        }
      });
    }
  } catch {
    // Non-fatal: background price checks stay inactive if TaskManager is unavailable
  }
}

/**
 * Registers Android WorkManager / iOS BGTaskScheduler periodic watchlist price checks
 * (~15 min minimum interval) whenever at least one Watchlist stock has price alerts ON,
 * and unregisters cleanly when none are armed to save battery.
 */
export async function syncWatchlistBackgroundTask(
  hasArmedAlerts: boolean
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const available = await TaskManager.isAvailableAsync();
    if (!available) return false;

    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
      return false;
    }

    const registered = await TaskManager.isTaskRegisteredAsync(WATCHLIST_PRICE_TASK);

    if (hasArmedAlerts) {
      if (!registered) {
        await BackgroundTask.registerTaskAsync(WATCHLIST_PRICE_TASK, {
          minimumInterval: 15, // Android WorkManager minimum periodic interval (minutes)
        });
      }
      return true;
    }

    if (registered) {
      await BackgroundTask.unregisterTaskAsync(WATCHLIST_PRICE_TASK);
    }
    return false;
  } catch {
    return false;
  }
}

export async function getWatchlistBackgroundStatus(): Promise<
  'active' | 'idle' | 'restricted' | 'web'
> {
  if (Platform.OS === 'web') return 'web';
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
      return 'restricted';
    }
    const registered = await TaskManager.isTaskRegisteredAsync(WATCHLIST_PRICE_TASK);
    return registered ? 'active' : 'idle';
  } catch {
    return 'restricted';
  }
}
