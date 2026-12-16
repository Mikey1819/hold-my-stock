import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { formatCurrency } from '../utils/format';
import {
  formatPriceAlertNotification,
  type TriggeredWatchlistAlert,
} from '../utils/priceAlerts';
import { computeReminderFireDate } from '../utils/pricing';

let initialized = false;

export async function initNotifications(): Promise<void> {
  if (initialized || Platform.OS === 'web') return;
  initialized = true;

  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('sell-reminders', {
        name: 'Sell & Event Reminders',
        importance: Notifications.AndroidImportance.HIGH,
      });
      await Notifications.setNotificationChannelAsync('price-alerts', {
        name: 'Watchlist Price Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 150, 250],
      });
    }
  } catch {
    // Safe fallback if notification handler setup is unsupported in runtime
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    await initNotifications();
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const requested = await Notifications.requestPermissionsAsync();
    return requested.granted;
  } catch {
    return false;
  }
}

export async function scheduleSellReminder(params: {
  tradeId: string;
  symbol: string;
  buyPrice: number;
  buyReason: string;
  estimatedSellAt: number;
  reminderHour?: number;
  leadDays?: number;
}): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return null;

    const leadDays = params.leadDays ?? 1;
    const fireAt = computeReminderFireDate(
      params.estimatedSellAt,
      leadDays,
      params.reminderHour ?? 9
    );

    const snippet =
      params.buyReason.length > 90
        ? `${params.buyReason.slice(0, 87)}...`
        : params.buyReason;

    const leadPrefix =
      leadDays === 0
        ? 'Your planned sell date is today'
        : leadDays === 1
          ? 'Your planned sell date is tomorrow'
          : `Your planned sell date is in ${leadDays} days`;

    return await Notifications.scheduleNotificationAsync({
      content: {
        title: `HoldMyStock: Review ${params.symbol}`,
        body: `${leadPrefix} (bought @ ${formatCurrency(
          params.buyPrice
        )}). Reason: "${snippet}"`,
        data: { tradeId: params.tradeId, symbol: params.symbol },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: fireAt,
        channelId: Platform.OS === 'android' ? 'sell-reminders' : undefined,
      },
    });
  } catch {
    return null;
  }
}

export async function scheduleEventReminder(params: {
  symbol: string;
  title: string;
  eventDateMs: number;
  subtitle?: string;
  reminderHour?: number;
}): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return null;

    const fireAt = computeReminderFireDate(
      params.eventDateMs,
      1,
      params.reminderHour ?? 9
    );

    return await Notifications.scheduleNotificationAsync({
      content: {
        title: `Upcoming Event: ${params.title}`,
        body: params.subtitle
          ? `${params.subtitle} — check your ${params.symbol} thesis in HoldMyStock.`
          : `Check your ${params.symbol} thesis in HoldMyStock.`,
        data: { symbol: params.symbol },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: fireAt,
        channelId: Platform.OS === 'android' ? 'sell-reminders' : undefined,
      },
    });
  } catch {
    return null;
  }
}

export async function sendWatchlistPriceAlertNotification(
  hit: TriggeredWatchlistAlert
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return false;

    const { title, body } = formatPriceAlertNotification(hit);
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: true,
        data: {
          tradeId: hit.trade.id,
          symbol: hit.trade.symbol,
          kind: 'watchlist_price_hit',
        },
      },
      trigger:
        Platform.OS === 'android'
          ? { channelId: 'price-alerts' }
          : null,
    });
    return true;
  } catch {
    return false;
  }
}

export async function sendTestNotification(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return false;

    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'HoldMyStock Alerts Active',
        body: 'Sell-date and upcoming earnings/dividend reminders are working on this phone.',
        data: { test: true },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(Date.now() + 3000),
        channelId: Platform.OS === 'android' ? 'sell-reminders' : undefined,
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelReminder(reminderId: string | null | undefined): Promise<void> {
  if (!reminderId || Platform.OS === 'web') return;
  try {
    await Notifications.cancelScheduledNotificationAsync(reminderId);
  } catch {
    // Ignore if already fired or invalid
  }
}
