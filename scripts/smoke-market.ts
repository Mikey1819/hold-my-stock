import {
  fetchPriceAtTimestamp,
  fetchPriceHistory,
  fetchQuote,
  searchUsStocks,
} from '../src/services/marketData.ts';
import {
  fetchStockNews,
  fetchStockUpcomingEvents,
} from '../src/services/newsAndEvents.ts';

async function main() {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;

  console.log('1) Testing US stock search ("nvidia")...');
  const search = await searchUsStocks('nvidia');
  console.log('   Results:', search.slice(0, 3).map((s) => `${s.symbol} (${s.exchange})`));

  console.log('2) Testing live quotes (AAPL, BRK.B -> BRK-B, SPY ETF)...');
  for (const sym of ['AAPL', 'BRK.B', 'SPY']) {
    const quote = await fetchQuote(sym, true);
    console.log(
      `   Quote ${sym} -> ${quote.symbol}: $${quote.price} (${quote.changePercent?.toFixed(2)}%)`
    );
  }

  console.log('3) Testing historical price-by-timestamp linking (AAPL & BRK-B)...');
  for (const [label, sym, ts] of [
    ['AAPL Live (now)', 'AAPL', now],
    ['AAPL 3 days ago (1m / weekend fallback)', 'AAPL', now - 3 * DAY],
    ['BRK.B 25 days ago (15m intraday)', 'BRK.B', now - 25 * DAY],
    ['AAPL 180 days ago (60m)', 'AAPL', now - 180 * DAY],
    ['AAPL 3 years ago (1d daily)', 'AAPL', now - 1095 * DAY],
  ] as const) {
    const res = await fetchPriceAtTimestamp(sym, ts, now);
    console.log(`   [${label}] -> $${res.price} (${res.source}, ${res.intervalUsed}): ${res.note}`);
  }

  console.log('4) Testing upcoming events (AAPL, JPM, NVDA, TSM, QQQ ETF)...');
  for (const sym of ['AAPL', 'JPM', 'NVDA', 'TSM', 'QQQ']) {
    const evs = await fetchStockUpcomingEvents(sym, true);
    console.log(
      `   ${sym} events (${evs.length}):`,
      evs.map((e) => `${e.kind} on ${e.dateDisplay} (${e.subtitle})`)
    );
  }

  console.log('5) Testing stock news (NVDA)...');
  const news = await fetchStockNews('NVDA', 3, true);
  console.log(
    `   NVDA news (${news.length}):`,
    news.map((n) => `[${n.publisher}] ${n.title}`)
  );

  console.log('6) Testing price history series (AAPL 1mo & 6mo)...');
  const hist1m = await fetchPriceHistory('AAPL', '1mo', true);
  const hist6m = await fetchPriceHistory('AAPL', '6mo', true);
  console.log(`   AAPL 1mo points=${hist1m.length}, 6mo points=${hist6m.length}`);
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
