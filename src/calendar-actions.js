import { ZeroAddress } from "ethers";
import { contract } from "./chain.js";

export async function createCalendarMarkets({ c, send, plan, progress }) {
  const registry = contract(c, "registry");
  const key = await registry.optionKey(...plan.args.slice(0, 3));
  let address = await registry.optionForTerms(key);
  if (address === ZeroAddress) {
    await send("registry", "createOption", plan.args);
    address = await registry.optionForTerms(key);
  }
  if (address === ZeroAddress) throw Error("Created market could not be found in the registry.");
  progress({ ...plan, address, done: true });
  return address;
}

export async function mintCalendarOptions({
  c,
  account,
  option,
  send,
  plan,
  progress,
}) {
  const market = contract(c, "option", option);
  const block = await c.provider.getBlock("latest");
  if (Number(await market.expiry()) <= block.timestamp)
    throw Error(
      "This market has expired. Already minted options remain in your wallet.",
    );
  let current = { ...plan, rows: plan.rows.map((r) => ({ ...r })) };
  const required = current.rows.filter((r) => !r.minted)
    .reduce((sum, r) => sum + r.premium * r.units, 0n);
  if (await contract(c, "vault").availableBalance(account) < required)
    throw Error("Insufficient vault balance. Deposit collateral in Wallets before minting.");
  const providerAddresses = new Set(current.rows.filter((row) => !row.minted).map((row) => row.akashProviderAddress));
  for (const address of providerAddresses) {
    if (!(await market.isValidAkashProviderAddress(address))) {
      throw Error(`Invalid Akash provider address: ${address}`);
    }
  }
  let book;
  if (current.list) {
    if (!c.addresses.book)
      throw Error("Connect an order book before minting and listing.");
    book = contract(c, "book");
    const info = await book.marketInfo(option);
    if (!info.expiry)
      throw Error("Register this existing market with the order book first.");
    if (Number(info.tradingEnd) <= block.timestamp)
      throw Error("Order book trading has closed for this market.");
    for (const row of current.rows) {
      const [exists, id] = await market.offerFor(row.slotIndex, row.strike);
      if (exists) {
        const config = await book.getTokenIdInfo(option, id);
        if (
          !config.tick ||
          row.premium % config.tick ||
          row.units < config.minQuantity
        )
          throw Error(
            "A selected offer does not meet its current order book price tick or quantity rules.",
          );
      }
    }
    if (!(await market.isApprovedForAll(account, c.addresses.book)))
      await send(
        "option",
        "setApprovalForAll",
        [c.addresses.book, true],
        option,
      );
  }
  for (let i = 0; i < current.rows.length; i++) {
    if (current.rows[i].minted) continue;
    const row = current.rows[i];
    await send(
      "option",
      "mintOptions",
      [row.slotIndex, row.strike, row.premium, row.units, row.akashProviderAddress],
      option,
    );
    // Record confirmation before any additional RPC read: a failed lookup must never repeat the mint.
    current = {
      ...current,
      rows: current.rows.map((r, j) => (j === i ? { ...r, minted: true } : r)),
    };
    progress(current);
  }
  for (let i = 0; i < current.rows.length; i++) {
    if (current.rows[i].tokenId !== null) continue;
    const row = current.rows[i];
    const [exists, tokenId] = await market.offerFor(row.slotIndex, row.strike);
    if (!exists)
      throw Error(
        "Confirmed mint could not be resolved. Resume to retry the lookup without minting again.",
      );
    current = {
      ...current,
      rows: current.rows.map((r, j) => (j === i ? { ...r, tokenId } : r)),
    };
    progress(current);
  }
  const unlisted = current.rows.filter((r) => !r.listed);
  if (current.list && unlisted.length) {
    await send("book", "limitOrders", [
      unlisted.map((r) => ({
        side: 1,
        option,
        tokenId: r.tokenId,
        price: r.premium,
        quantity: r.units,
      })),
    ]);
    current = {
      ...current,
      rows: current.rows.map((r) => ({ ...r, listed: true })),
    };
  }
  progress({ ...current, done: true });
}
