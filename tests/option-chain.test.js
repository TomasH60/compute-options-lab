import test from "node:test";
import assert from "node:assert/strict";
import { depthLevels, filterChain, quoteSize } from "../src/option-chain.js";
test("depth sums only remaining quantities at each price and orders best prices first", () => {
  const rows = [
    { side: 0, price: 500000n, remaining: 2n },
    { side: 0, price: 500000n, remaining: 3n },
    { side: 0, price: 400000n, remaining: 1n },
    { side: 0, price: 600000n, remaining: 0n },
    { side: 1, price: 700000n, remaining: 4n },
    { side: 1, price: 600000n, remaining: 2n },
  ];
  assert.deepEqual(depthLevels(rows, 0), [
    { price: 500000n, size: 5n, count: 2 },
    { price: 400000n, size: 1n, count: 1 },
  ]);
  assert.equal(depthLevels(rows, 1)[0].price, 600000n);
  assert.equal(
    quoteSize([{ quantity: 9007199254740993n }, { quantity: 2n }]),
    9007199254740995n,
  );
});
test("chain groups exact expiries, preserves markets, sorts strikes numerically, filters open quotes", () => {
  const base = {
    expiry: 100,
    start: 200,
    grade: 0,
    open: true,
    bid: 0n,
    ask: 0n,
    id: 0,
  };
  const rows = [
    { ...base, market: "b", strike: 10000000n, bid: 1n },
    { ...base, market: "a", strike: 2000000n, ask: 1n },
    { ...base, market: "c", strike: 2000000n },
    { ...base, market: "d", strike: 1000000n, open: false, ask: 1n },
    { ...base, market: "e", strike: 1000000n, expiry: 101, ask: 1n },
  ];
  assert.deepEqual(
    filterChain(rows, "100", "all", "all", false).map((r) => r.market),
    ["d", "a", "c", "b"],
  );
  assert.deepEqual(
    filterChain(rows, "100", "0", "200", true).map((r) => r.market),
    ["a", "b"],
  );
  assert.deepEqual(filterChain(rows, "100", "1", "all", false), []);
});
