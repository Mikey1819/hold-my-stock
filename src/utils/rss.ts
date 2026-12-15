import type { StockNewsItem } from '../types/trade';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(regex);
  return match ? decodeHtmlEntities(match[1]) : '';
}

export function parseYahooRss(xml: string, symbol: string, limit = 10): StockNewsItem[] {
  const items: StockNewsItem[] = [];
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];

  for (let i = 0; i < itemMatches.length && items.length < limit; i++) {
    const block = itemMatches[i];
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    if (!title || !link) continue;

    const description = extractTag(block, 'description');
    const pubDateStr = extractTag(block, 'pubDate');
    const guid = extractTag(block, 'guid') || `${symbol}_${i}_${link}`;
    const parsedTime = pubDateStr ? Date.parse(pubDateStr) : Date.now();
    const publishedAt = Number.isFinite(parsedTime) ? parsedTime : Date.now();

    items.push({
      id: guid,
      symbol: symbol.toUpperCase(),
      title,
      summary: description && description !== title ? description : '',
      link,
      publisher: 'Yahoo Finance',
      publishedAt,
    });
  }

  return items.sort((a, b) => b.publishedAt - a.publishedAt);
}
