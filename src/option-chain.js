import { contract } from "./chain.js";
export const compareBig = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const quoteSize = (orders) =>
  orders.reduce((sum, o) => sum + o.quantity, 0n);
export function depthLevels(orders, side) {
  const levels = new Map();
  for (const o of orders)
    if (o.side === side && o.remaining > 0n) {
      const key = o.price.toString();
      const level = levels.get(key) || { price: o.price, size: 0n, count: 0 };
      level.size += o.remaining;
      level.count++;
      levels.set(key, level);
    }
  return [...levels.values()].sort(
    (a, b) => (side === 0 ? -1 : 1) * compareBig(a.price, b.price),
  );
}
export function filterChain(rows, expiry, grade, slot, liquidOnly) {
  return rows
    .filter(
      (r) =>
        r.expiry === Number(expiry) &&
        (grade === "all" || r.grade === Number(grade)) &&
        (slot === "all" || r.start === Number(slot)) &&
        (!liquidOnly || (r.open && (r.bid > 0n || r.ask > 0n))),
    )
    .sort(
      (a, b) =>
        compareBig(a.strike, b.strike) ||
        a.start - b.start ||
        a.grade - b.grade ||
        a.market.localeCompare(b.market) ||
        a.id - b.id,
    );
}
export async function readOptionChain(
  c,
  markets,
  account,
  block,
  timestamp,
  cancelled = () => false,
) {
  const result = [],
    book = c.addresses.book ? contract(c, "book") : null;
  const overrides = { blockTag: block };
  for (const meta of markets) {
    if (cancelled()) return [];
    const option = contract(c, "option", meta.address);
    const info = book ? await book.marketInfo(meta.address, overrides) : null;
    const registered = Boolean(info?.expiry);
    // Bound RPC fan-out for large local grids.
    for (let offset = 0; offset < meta.seriesCount; offset += 8) {
      if (cancelled()) return [];
      const rows = await Promise.all(
        Array.from(
          { length: Math.min(8, meta.seriesCount - offset) },
          async (_, i) => {
            const id = offset + i;
            const [strike, start, balance, bid, ask, config, akashRateScaled] =
              await Promise.all([
                option.strikePrice(id, overrides),
                option.slotStart(id, overrides),
                account ? option.balanceOf(account, id, overrides) : 0n,
                book && registered
                  ? book.getHighestBid(meta.address, id, overrides)
                  : 0n,
                book && registered
                  ? book.getLowestAsk(meta.address, id, overrides)
                  : 0n,
                book && registered
                  ? book.getTokenIdInfo(meta.address, id, overrides)
                  : null,
                meta.version >= 11 ? option.akashRateScaled(id, overrides) : null,
              ]);
            const [bids, asks] = await Promise.all([
              bid
                ? book.allOrdersAtPrice(0, meta.address, id, bid, overrides)
                : [],
              ask
                ? book.allOrdersAtPrice(1, meta.address, id, ask, overrides)
                : [],
            ]);
            return {
              key: `${meta.address.toLowerCase()}:${id}`,
              market: meta.address,
              id,
              grade: meta.grade,
              expiry: meta.expiry,
              strike,
              akashRateScaled,
              start: Number(start),
              balance,
              bid,
              ask,
              bidSize: quoteSize(bids),
              askSize: quoteSize(asks),
              registered,
              configured: Boolean(config?.tick),
              open:
                registered &&
                timestamp < Number(info.tradingEnd) &&
                timestamp < meta.expiry,
            };
          },
        ),
      );
      result.push(...rows);
    }
  }
  return result;
}
