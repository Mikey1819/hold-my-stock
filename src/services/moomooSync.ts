import {
  addTradeNote,
  closeTrade,
  convertWatchlistTrade,
  createTrade,
  listTrades,
  updateTrade,
} from '@/db/tradesRepo';
import {
  fetchMoomooAuthorizedAccounts,
  fetchMoomooOrderFeeUsd,
  fetchMoomooUsFillsHistory,
  fetchMoomooUsPositions,
  getValidMoomooSession,
  pickDefaultLiveAccount,
} from '@/services/moomooApi';
import {
  appendSyncedMoomooOrderIds,
  loadSyncedMoomooOrderIds,
  saveMoomooSession,
} from '@/services/moomooStorage';
import { scheduleSellReminder } from '@/services/notifications';
import {
  buildMoomooSyncPlan,
  groupMoomooFillsByOrder,
  parseMoomooUsSymbol,
} from '@/utils/moomoo';
import { roundPrice } from '@/utils/pricing';

export interface MoomooSyncOptions {
  includePositions?: boolean;
  defaultSellHorizonMonths?: number;
  defaultReminderEnabled?: boolean;
  reminderHour?: number;
  reminderLeadDays?: number;
}

export interface MoomooSyncSummary {
  accountLabel: string;
  newBuys: number;
  watchlistConversions: number;
  closedSells: number;
  partialSells: number;
  importedPositions: number;
  totalFeesSyncedUsd: number;
  skippedOrders: number;
  syncedAt: number;
}

export async function runMoomooUsSync(
  options: MoomooSyncOptions = {}
): Promise<MoomooSyncSummary> {
  let session = await getValidMoomooSession();

  // Refresh authorized account list if we don't have an active accountId yet
  if (!session.accountId || session.accounts.length === 0) {
    const accounts = await fetchMoomooAuthorizedAccounts(session.accessToken);
    const chosen = pickDefaultLiveAccount(accounts);
    if (!chosen) {
      throw new Error(
        'No authorized Moomoo trading account found. Confirm OpenAPI trading permission in your Moomoo app.'
      );
    }
    session = {
      ...session,
      accounts,
      accountId: chosen.accountId,
    };
    await saveMoomooSession(session);
  }

  const accountId = session.accountId!;
  const accountObj = session.accounts.find((a) => a.accountId === accountId);

  const [existingTrades, syncedOrderIds, rawFills, rawPositions] = await Promise.all([
    listTrades(),
    loadSyncedMoomooOrderIds(),
    fetchMoomooUsFillsHistory(session.accessToken, accountId, 90),
    options.includePositions
      ? fetchMoomooUsPositions(session.accessToken, accountId).catch(() => [])
      : Promise.resolve([]),
  ]);

  const syncedSet = new Set(syncedOrderIds);
  const newUsOrderIds = Array.from(
    new Set(
      rawFills
        .filter((f) => parseMoomooUsSymbol(f.code) !== null)
        .map((f) => String(f.order_id || f.deal_id || '').trim())
        .filter((id) => id.length > 0 && !syncedSet.has(id))
    )
  );

  // Fetch exact broker fees & taxes for newly synced US orders (capped at 30 per sync for speed)
  const feesByOrderId: Record<string, number> = {};
  for (const orderId of newUsOrderIds.slice(0, 30)) {
    const fee = await fetchMoomooOrderFeeUsd(session.accessToken, accountId, orderId);
    if (fee !== null && fee > 0) {
      feesByOrderId[orderId] = fee;
    }
  }

  const groupedOrders = groupMoomooFillsByOrder(rawFills, feesByOrderId);
  const plan = buildMoomooSyncPlan({
    existingTrades,
    syncedOrderIds,
    groupedOrders,
    positions: rawPositions,
    includePositions: options.includePositions ?? false,
    defaultSellHorizonMonths: options.defaultSellHorizonMonths ?? 6,
    defaultReminderEnabled: options.defaultReminderEnabled ?? true,
  });

  let totalFeesSyncedUsd = 0;

  // 1. Convert matched Watchlist items -> Holdings (preserving user's pre-buy thesis!)
  for (const conv of plan.watchlistConversions) {
    let reminderId: string | null = null;
    const orig = existingTrades.find((t) => t.id === conv.tradeId);
    if (conv.reminderEnabled && orig) {
      reminderId = await scheduleSellReminder({
        tradeId: conv.tradeId,
        symbol: conv.symbol,
        buyPrice: conv.buyPrice,
        buyReason: orig.buyReason,
        estimatedSellAt: conv.estimatedSellAt,
        reminderHour: options.reminderHour,
        leadDays: options.reminderLeadDays,
      });
    }
    await convertWatchlistTrade(conv.tradeId, {
      buyAt: conv.buyAt,
      buyPrice: conv.buyPrice,
      marketPriceAtBuy: conv.buyPrice,
      priceSource: 'manual',
      shares: conv.shares,
      buyFees: conv.buyFees,
      estimatedSellAt: conv.estimatedSellAt,
      reminderEnabled: conv.reminderEnabled,
      reminderId,
    });
    const feeNote = conv.buyFees ? ` (+$${conv.buyFees.toFixed(2)} fees/tax)` : '';
    await addTradeNote(
      conv.tradeId,
      `Synced fill from Moomoo: Bought ${conv.shares} sh @ $${conv.buyPrice.toFixed(2)}${feeNote}`
    );
    if (conv.buyFees) totalFeesSyncedUsd = roundPrice(totalFeesSyncedUsd + conv.buyFees);
  }

  // 2. Create newly bought US holdings
  for (const buy of plan.newBuys) {
    const created = await createTrade({
      symbol: buy.symbol,
      companyName: buy.companyName,
      buyAt: buy.buyAt,
      buyPrice: buy.buyPrice,
      marketPriceAtBuy: buy.buyPrice,
      priceSource: 'manual',
      shares: buy.shares,
      buyFees: buy.buyFees,
      buyReason: buy.buyReason,
      thesisTags: buy.thesisTags,
      estimatedSellAt: buy.estimatedSellAt,
      estimatedSellLabel: buy.estimatedSellLabel,
      targetSellPrice: null,
      exitCondition: null,
      reminderEnabled: buy.reminderEnabled,
      status: 'open',
    });
    if (buy.reminderEnabled) {
      const reminderId = await scheduleSellReminder({
        tradeId: created.id,
        symbol: created.symbol,
        buyPrice: created.buyPrice,
        buyReason: created.buyReason,
        estimatedSellAt: created.estimatedSellAt,
        reminderHour: options.reminderHour,
        leadDays: options.reminderLeadDays,
      });
      if (reminderId) {
        await updateTrade(created.id, { reminderId });
      }
    }
    if (buy.buyFees) totalFeesSyncedUsd = roundPrice(totalFeesSyncedUsd + buy.buyFees);
  }

  // 3. Apply full sell closures
  for (const sell of plan.closedSells) {
    await closeTrade(sell.tradeId, {
      sellAt: sell.sellAt,
      sellPrice: sell.sellPrice,
      sellFees: sell.sellFees,
      sellReflection: sell.sellReflection,
    });
    if (sell.sellFees) totalFeesSyncedUsd = roundPrice(totalFeesSyncedUsd + sell.sellFees);
  }

  // 4. Apply partial sells with pro-rata remaining buy fees + check-in note
  for (const part of plan.partialSells) {
    await addTradeNote(part.tradeId, part.noteText);
    await updateTrade(part.tradeId, {
      shares: part.remainingShares,
      buyFees: part.remainingBuyFees,
    });
    if (part.sellFees) totalFeesSyncedUsd = roundPrice(totalFeesSyncedUsd + part.sellFees);
  }

  // 5. Optional import of older US positions (>90 days)
  for (const pos of plan.importedPositions) {
    await createTrade({
      symbol: pos.symbol,
      companyName: pos.companyName,
      buyAt: pos.buyAt,
      buyPrice: pos.buyPrice,
      marketPriceAtBuy: pos.buyPrice,
      priceSource: 'manual',
      shares: pos.shares,
      buyReason: pos.buyReason,
      thesisTags: pos.thesisTags,
      estimatedSellAt: pos.estimatedSellAt,
      estimatedSellLabel: pos.estimatedSellLabel,
      targetSellPrice: null,
      exitCondition: null,
      reminderEnabled: pos.reminderEnabled,
      status: 'open',
    });
  }

  if (plan.newlySyncedOrderIds.length > 0) {
    await appendSyncedMoomooOrderIds(plan.newlySyncedOrderIds);
  }

  const syncedAt = Date.now();
  await saveMoomooSession({
    ...session,
    lastSyncAt: syncedAt,
  });

  return {
    accountLabel: accountObj?.label ?? `Moomoo (••${accountId.slice(-4)})`,
    newBuys: plan.newBuys.length,
    watchlistConversions: plan.watchlistConversions.length,
    closedSells: plan.closedSells.length,
    partialSells: plan.partialSells.length,
    importedPositions: plan.importedPositions.length,
    totalFeesSyncedUsd,
    skippedOrders: plan.skippedOrderIds.length,
    syncedAt,
  };
}
