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

  console.log('2) Testing live quote (AAPL)...');
  const quote = await fetchQuote('AAPL', true);
  console.log('   Quote:', quote.symbol, `$${quote.price}`, quote.changePercent?.toFixed(2) + '%');

  console.log('3) Testing historical price-by-timestamp linking (AAPL)...');
  for (const [label, ts] of [
    ['Live (now)', now],
    ['3 days ago (1m intraday / weekend fallback)', now - 3 * DAY],
    ['25 days ago (15m intraday)', now - 25 * DAY],
    ['180 days ago (60m / daily)', now - 180 * DAY],
  ] as const) {
    const res = await fetchPriceAtTimestamp('AAPL', ts, now);
    console.log(`   [${label}] -> $${res.price} (${res.source}, ${res.intervalUsed}): ${res.note}`);
  }

  console.log('4) Testing upcoming events (AAPL, JPM, NVDA)...');
  for (const sym of ['AAPL', 'JPM', 'NVDA']) {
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
