import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { akashProviderAddress, akashTenantAddress, deployFixture } from "../tests/fixture.mjs";
import { connect, snapshot, contract, readWalletClaims, usd } from "../src/chain.js";
import {
  nextHour,
  DAY,
  planCalendarMarkets,
  planCalendarMint,
} from "../src/calendar-model.js";
import {
  createCalendarMarkets,
  mintCalendarOptions,
} from "../src/calendar-actions.js";
const socket = createServer();
await new Promise((r) => socket.listen(0, "127.0.0.1", r));
const port = socket.address().port;
await new Promise((r) => socket.close(r));
const node = spawn("anvil", ["--port", String(port), "--silent"], {
  stdio: ["ignore", "ignore", "pipe"],
});
const rpc = `http://127.0.0.1:${port}`;
let f, c;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_chainId",
          params: [],
        }),
      });
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(100);
  }
  assert(ready);
  f = await deployFixture(rpc);
  c = await connect(rpc, f.registry.target);
  const owner = await f.owner.getAddress(),
    buyer = await f.buyer.getAddress();
  const tx = async (p) => (await p).wait();
  const vault = contract(c, "vault", "", owner),
    usdc = f.usdc;
  await tx(usdc.mint(owner, usd("1000")));
  await tx(usdc.approve(vault.target, usd("10")));
  await tx(vault.deposit(usd("10")));
  await tx(usdc.mint(buyer, usd("1000")));
  const now = (await f.provider.getBlock("latest")).timestamp,
    start = nextHour(now + DAY),
    expiry = start - 3600;
  let creation = planCalendarMarkets(
    { start, expiry, days: "1", grade: "0" },
    now,
  );
  const send = async (kind, method, args, market) =>
    tx(contract(c, kind, market, owner).getFunction(method)(...args));
  await createCalendarMarkets({
    c,
    send,
    plan: creation,
    progress: (p) => (creation = p),
  });
  await createCalendarMarkets({
    c,
    send,
    plan: creation,
    progress: (p) => (creation = p),
  });
  assert.equal(await f.registry.optionCount(), 1n);
  const address = creation.address,
    market = contract(c, "option", address, owner),
    book = f.book;
  assert.equal(await market.slotCount(), 24n);
  assert.equal(await market.seriesCount(), 0n);
  assert.equal((await book.marketInfo(address)).expiry, BigInt(expiry));
  let state = await snapshot(c, owner, address);
  assert.equal(state.slots.length, 24);
  assert.equal(state.series.length, 0);
  let plan = {
    list: true,
    rows: planCalendarMint(
      [
        { id: 0, strike: "1", premium: "0.50", units: "5", akashProviderAddress },
        { id: 1, strike: "2", premium: "0.75", units: "2", akashProviderAddress },
      ],
      state.slots,
      true,
    ),
  };
  const args = () => ({
    c,
    account: owner,
    option: address,
    plan,
    progress: (p) => (plan = p),
  });
  let mints = 0;
  await assert.rejects(
    mintCalendarOptions({
      ...args(),
      send: (...a) => {
        if (a[1] === "mintOptions" && ++mints === 2)
          throw Error("Injected mint interruption");
        return send(...a);
      },
    }),
    /Injected/,
  );
  assert.equal(await market.nextPositionId(), 1n);
  assert.equal(plan.rows[0].minted, true);
  await assert.rejects(
    mintCalendarOptions({
      ...args(),
      send: (...a) => {
        if (a[1] === "limitOrders")
          throw Error("Injected listing interruption");
        return send(...a);
      },
    }),
    /Injected/,
  );
  assert.equal(await market.nextPositionId(), 2n);
  await mintCalendarOptions({ ...args(), send });
  assert.equal(await market.nextPositionId(), 2n);
  assert.equal(await vault.totalLockedPremiums(), usd("4"));
  assert.equal(await vault.availableBalance(owner), usd("6"));
  assert.equal(await book.getLowestAsk(address, 0), usd("0.5"));
  assert.equal(await book.getLowestAsk(address, 1), usd("0.75"));
  assert.equal((await book.marketInfo(address)).seriesCount, 2n);
  // A second strike for hour zero creates a new offer inside the same market.
  await tx(market.mintOptions(0, usd("3"), usd("1.2"), 2, akashProviderAddress));
  await tx(
    book.limitOrders([
      { side: 1, option: address, tokenId: 2, price: usd("1.2"), quantity: 2 },
    ]),
  );
  assert.equal(await market.strikePrice(0), usd("1"));
  assert.equal(await market.strikePrice(2), usd("3"));
  assert.equal(await market.slotStart(0), await market.slotStart(2));
  assert.equal(await f.registry.optionCount(), 1n);
  await tx(market.mintOptions(0, usd("1"), usd("0.6"), 1, akashProviderAddress));
  assert.equal(await market.seriesCount(), 3n);
  assert.equal((await market.mintPositions(4)).initialPremium, usd("0.6"));
  await tx(usdc.connect(f.buyer).approve(book.target, usd("10")));
  const buyBook = book.connect(f.buyer),
    buyMarket = market.connect(f.buyer);
  await tx(
    buyBook.marketOrder({
      side: 0,
      option: address,
      tokenId: 0,
      quantity: 2,
      totalCost: usd("1"),
    }),
  );
  state = await snapshot(c, owner, address);
  assert.equal(state.orders[0].remaining, 3n);
  assert.equal(state.orders[0].claimable, usd("1"));
  assert.equal((await vault.lockedPremiums(address, 1)).amount, usd("2.5"));
  assert.equal(await usdc.balanceOf(vault.target), usd("10"));
  assert.equal(await usdc.balanceOf(owner), usd("990"));
  await tx(book.claimTokens([1]));
  assert.equal(await usdc.balanceOf(owner), usd("991"));
  // A mined failed buyer payment must roll back the fill and all premium credits.
  const unfunded = await f.provider.getSigner(3);
  const premiumBeforeFailure = await vault.totalLockedPremiums();
  const assignedBeforeFailure = (await market.mintPositions(1)).assignedUnits;
  await assert.rejects(tx(book.connect(unfunded).marketOrder({side: 0, option: address, tokenId: 0, quantity: 1, totalCost: usd("0.5")}, {gasLimit: 3000000})));
  assert.equal(await vault.totalLockedPremiums(), premiumBeforeFailure);
  assert.equal((await market.mintPositions(1)).assignedUnits, assignedBeforeFailure);
  const balanceBeforeExercise = await usdc.balanceOf(buyer);
  assert.equal(await usdc.allowance(buyer, address), 0n);
  await tx(buyMarket.exercise(0, akashTenantAddress));
  assert.equal(await usdc.balanceOf(buyer), balanceBeforeExercise);
  assert.equal(await usdc.balanceOf(address), 0n);
  assert.equal((await market.claims(1)).strike, usd("1"));
  assert.equal((await market.claims(1)).akashTenantAddress, akashTenantAddress);
  const [firstWalletClaim] = await readWalletClaims(
    c, buyer, address, (await f.provider.getBlock("latest")).number, () => false,
  );
  assert.equal(firstWalletClaim.claim.akashRateScaled, 1_666_666_666n);
  await tx(
    buyBook.marketOrder({
      side: 0,
      option: address,
      tokenId: 2,
      quantity: 1,
      totalCost: usd("1.2"),
    }),
  );
  await tx(buyMarket.exercise(2, akashTenantAddress));
  assert.equal((await market.claims(2)).strike, usd("3"));
  // Resales do not change the original provider mint lock.
  const trader = await f.provider.getSigner(2), traderAddress = await trader.getAddress();
  await tx(usdc.mint(traderAddress, usd("100")));
  await tx(usdc.connect(trader).approve(book.target, usd("100")));
  await tx(buyMarket.setApprovalForAll(book.target, true));
  const resaleId = await book.nextOrderId();
  const lockedBeforeResale = await vault.totalLockedPremiums();
  await tx(buyBook.limitOrders([{side: 1, option: address, tokenId: 0, price: usd("0.3"), quantity: 1}]));
  await tx(book.connect(trader).marketOrder({side: 0, option: address, tokenId: 0, quantity: 1, totalCost: usd("0.3")}));
  assert.equal(await buyBook.tokensClaimable([resaleId]), usd("0.3"));
  const buyerBeforeClaim = await usdc.balanceOf(buyer);
  await tx(buyBook.claimTokens([resaleId]));
  assert.equal(await usdc.balanceOf(buyer), buyerBeforeClaim + usd("0.3"));
  assert.equal(await vault.totalLockedPremiums(), lockedBeforeResale);
  const bidId = await book.nextOrderId();
  // Resting bids, option claims, and cancellation still work with dynamic offers.
  await tx(
    buyBook.limitOrders([
      { side: 0, option: address, tokenId: 0, price: usd("0.4"), quantity: 1 },
    ]),
  );
  await tx(
    book.marketOrder({
      side: 1,
      option: address,
      tokenId: 0,
      quantity: 1,
      totalCost: usd("0.4"),
    }),
  );
  await tx(buyBook.claimNFTs([bidId]));
  await assert.rejects(
    book.limitOrders([
      { side: 1, option: address, tokenId: 999, price: 1, quantity: 1 },
    ]),
  );
  // Provider other than book owner creates and lists a new strike using default ticks.
  await tx(usdc.connect(f.buyer).approve(vault.target, usd("0.9")));
  await tx(vault.connect(f.buyer).deposit(usd("0.9")));
  await tx(buyMarket.mintOptions(0, usd("4"), usd("0.9"), 1, akashProviderAddress));
  await tx(buyMarket.setApprovalForAll(book.target, true));
  await tx(
    buyBook.limitOrders([
      { side: 1, option: address, tokenId: 3, price: usd("0.9"), quantity: 1 },
    ]),
  );
  assert.equal((await book.getTokenIdInfo(address, 3)).tick, 1n);
  // Cancel an unsold ask, relist, and partially cross bids with a limit sell.
  await tx(buyBook.cancelOrders([await book.nextOrderId() - 1n], [{side: 1, option: address, tokenId: 3, price: usd("0.9")} ]));
  assert.equal(await market.balanceOf(buyer, 3), 1n);
  const bidForNew = await book.nextOrderId();
  await tx(book.connect(trader).limitOrders([{side: 0, option: address, tokenId: 3, price: usd("0.9"), quantity: 1}]));
  const buyerBeforePrimarySale = await usdc.balanceOf(buyer);
  await tx(buyBook.limitOrders([{side: 1, option: address, tokenId: 3, price: usd("0.8"), quantity: 1}]));
  assert.equal(await usdc.balanceOf(buyer), buyerBeforePrimarySale + usd("0.9"));
  await tx(book.connect(trader).claimNFTs([bidForNew]));
  assert.equal((await vault.lockedPremiums(address, 5)).amount, usd("0.9"));

  // Transfers and resales do not add another collateral lock.
  await tx(market.connect(trader).safeTransferFrom(traderAddress, owner, 0, 1, "0x"));
  const paidBid = await book.nextOrderId();
  await tx(buyBook.limitOrders([{side: 0, option: address, tokenId: 0, price: usd("0.4"), quantity: 1}]));
  const premiumBeforeReturn = await vault.totalLockedPremiums();
  const ownerBeforeResale = await usdc.balanceOf(owner);
  await tx(book.marketOrder({side: 1, option: address, tokenId: 0, quantity: 1, totalCost: usd("0.4")}));
  assert.equal(await usdc.balanceOf(owner), ownerBeforeResale + usd("0.4"));
  assert.equal(await vault.totalLockedPremiums(), premiumBeforeReturn);
  await tx(buyBook.claimNFTs([paidBid]));

  // Two tiny fills round fees independently; sale prices do not change mint collateral.
  await tx(book.setFees(owner, 30, 0));
  await tx(market.mintOptions(0, usd("5"), 200, 2, akashProviderAddress));
  await tx(book.limitOrders([
    {side: 1, option: address, tokenId: 4, price: 200, quantity: 1},
    {side: 1, option: address, tokenId: 4, price: 200, quantity: 1},
  ]));
  const beforeTiny = await vault.totalLockedPremiums();
  const bookBeforeTiny = await usdc.balanceOf(book.target);
  await tx(buyBook.marketOrder({side: 0, option: address, tokenId: 4, quantity: 2, totalCost: 400}));
  assert.equal(await vault.totalLockedPremiums(), beforeTiny);
  assert.equal(await usdc.balanceOf(book.target), bookBeforeTiny + 400n);
  await tx(book.setFees("0x0000000000000000000000000000000000000000", 0, 0));
  const totalPremiumBeforeExpiry = await vault.totalLockedPremiums();
  await f.provider.send("evm_setNextBlockTimestamp", [expiry]);
  await f.provider.send("evm_mine", []);
  const lock = await vault.lockedPremiums(address, 1);
  assert.equal(lock.amount, usd("2.5"));
  assert.equal(await vault.totalLockedPremiums(), totalPremiumBeforeExpiry);
  assert.equal(await usdc.balanceOf(vault.target), totalPremiumBeforeExpiry + await vault.availableBalance(owner));
  await tx(
    book.cancelOrders(
      [1],
      [{ side: 1, option: address, tokenId: 0, price: usd("0.5") }],
    ),
  );
  await assert.rejects(market.mintOptions(0, 1, 1, 1, akashProviderAddress));

  // An older, more expensive position cannot be assigned until its own ask fills.
  const nextExpiry = expiry + DAY;
  await tx(f.registry.createOption(1, nextExpiry, [nextExpiry + 3600], ""));
  const nextMarketAddress = await f.registry.options(1);
  const nextMarket = contract(c, "option", nextMarketAddress, owner);
  const cheapMarket = nextMarket.connect(trader);
  const cheapBook = book.connect(trader);
  await tx(usdc.approve(vault.target, usd("2")));
  await tx(vault.deposit(usd("2")));
  await tx(usdc.connect(trader).approve(vault.target, usd("1.5")));
  await tx(vault.connect(trader).deposit(usd("1.5")));
  await tx(nextMarket.mintOptions(0, usd("1"), usd("1"), 2, akashProviderAddress));
  await tx(cheapMarket.mintOptions(0, usd("1"), usd("0.5"), 3, akashTenantAddress));
  await tx(nextMarket.setApprovalForAll(book.target, true));
  await tx(cheapMarket.setApprovalForAll(book.target, true));
  const ask = (price, quantity) => ({side: 1, option: nextMarketAddress, tokenId: 0, price: usd(price), quantity});
  const buy = (totalCost) => ({side: 0, option: nextMarketAddress, tokenId: 0, quantity: 1, totalCost: usd(totalCost)});
  await tx(book.limitOrders([ask("1", 1)]));
  const cheapOrderId = await book.nextOrderId();
  await tx(cheapBook.limitOrders([ask("0.5", 2)]));
  await assert.rejects(nextMarket.exercise.staticCall(0, akashTenantAddress), /InsufficientExercisableOptions/);
  await assert.rejects(nextMarket.safeTransferFrom.staticCall(owner, buyer, 0, 1, "0x"), /InsufficientExercisableOptions/);
  await tx(buyBook.marketOrder(buy("0.5")));
  assert.equal(await nextMarket.exercisableBalanceOf(buyer, 0), 1n);
  await tx(cheapBook.cancelOrders([cheapOrderId], [{side: 1, option: nextMarketAddress, tokenId: 0, price: usd("0.5")} ]));
  assert.equal(await nextMarket.balanceOf(traderAddress, 0), 2n);
  assert.equal(await nextMarket.exercisableBalanceOf(traderAddress, 0), 0n);

  await tx(nextMarket.connect(f.buyer).setApprovalForAll(book.target, true));
  await tx(buyBook.limitOrders([ask("0.5", 1)]));
  await tx(cheapBook.marketOrder(buy("0.5")));
  assert.equal(await nextMarket.exercisableBalanceOf(traderAddress, 0), 1n);
  await tx(cheapBook.limitOrders([ask("0.5", 1)]));
  await tx(buyBook.marketOrder(buy("0.5")));
  assert.equal(await nextMarket.balanceOf(traderAddress, 0), 2n);
  assert.equal(await nextMarket.exercisableBalanceOf(traderAddress, 0), 0n);
  await tx(buyBook.marketOrder(buy("1")));
  const previousClaimCount = await f.registry.claimCount();
  await tx(nextMarket.connect(f.buyer).exercise(0, akashTenantAddress));
  await tx(nextMarket.connect(f.buyer).exercise(0, akashTenantAddress));
  assert.equal((await nextMarket.claims(previousClaimCount + 1n)).provider, traderAddress);
  assert.equal((await nextMarket.claims(previousClaimCount + 1n)).akashProviderAddress, akashTenantAddress);
  assert.equal((await nextMarket.claims(previousClaimCount + 2n)).provider, owner);
  assert.equal(await nextMarket.exercisableBalanceOf(buyer, 0), 0n);
  assert.equal(await nextMarket.exercisableBalanceOf(owner, 0), 0n);
  console.log(
    "PASS: one unpriced 24-hour market; strikes and premiums at mint; immutable old terms; repeated/different strikes; dynamic book registration; non-owner listing; provider-funded premium-times-quantity mint locks; liquid sale proceeds; vault deposits and free withdrawals; partial fills; sale-only exercise assignment; resale; claims; exercise; expiry keeps premiums locked; retry without duplicate mints.",
  );
} finally {
  c?.provider.destroy();
  f?.provider.destroy();
  node.kill("SIGTERM");
}
