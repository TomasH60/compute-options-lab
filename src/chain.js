import {
  Contract,
  Interface,
  FetchRequest,
  JsonRpcProvider,
  JsonRpcSigner,
  ZeroAddress,
  formatUnits,
  parseUnits,
  isAddress,
} from "ethers";
import registryAbi from "./abi/ComputeOptionRegistry.json" with { type: "json" };
import optionAbi from "./abi/ComputeOption.json" with { type: "json" };
import vaultAbi from "./abi/Vault.json" with { type: "json" };
import usdcAbi from "./abi/MockUSDC.json" with { type: "json" };
import bookAbi from "./abi/SamWitchOrderBook.json" with { type: "json" };
export const abis = {
  registry: registryAbi,
  option: optionAbi,
  vault: vaultAbi,
  usdc: usdcAbi,
  book: bookAbi,
};
export const money = (value) => formatUnits(value ?? 0n, 6);
export const usd = (value) => parseUnits(String(value).trim(), 6);
export const same = (a, b) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());
export const short = (value) =>
  value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "—";
export const json = (value) =>
  JSON.stringify(
    value,
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  );
export const integer = (value, min = 0n) => {
  if (!/^\d+$/.test(String(value)))
    throw Error("Enter a whole, non-negative number.");
  const n = BigInt(value);
  if (n < min) throw Error(`Value must be at least ${min}.`);
  return n;
};
export function explain(error) {
  const data = error.data || error.info?.error?.data;
  const hex = typeof data === "string" ? data : data?.data;
  if (hex)
    for (const abi of Object.values(abis)) {
      try {
        const decoded = new Interface(abi).parseError(hex);
        if (decoded)
          return `${decoded.name}(${decoded.args.map(String).join(", ")})`;
      } catch {
        /* Try next ABI. */
      }
    }
  return (
    error.reason ||
    error.shortMessage ||
    error.info?.error?.message ||
    error.message ||
    String(error)
  );
}
export async function requireAnvil(provider) {
  const client = await provider.send("web3_clientVersion", []);
  if (!/anvil/i.test(client))
    throw Error("This testing app requires an Anvil node.");
}
export async function connect(rpc, address) {
  const url = new URL(rpc);
  if (!["http:", "https:"].includes(url.protocol))
    throw Error("Use an HTTP RPC URL.");
  if (!isAddress(address)) throw Error("Enter a valid registry address.");
  const request = new FetchRequest(rpc);
  request.timeout = 10000;
  const provider = new JsonRpcProvider(request, undefined, {
    cacheTimeout: -1,
  });
  provider.pollingInterval = 250;
  try {
    await requireAnvil(provider);
    if ((await provider.getCode(address)) === "0x")
      throw Error(
        "Registry not found on this node. Redeploy after restarting Anvil.",
      );
    const registry = new Contract(address, registryAbi, provider);
    const [usdc, vault, book, owner, chain] = await Promise.all([
      registry.USDC(),
      registry.VAULT(),
      registry.orderBook(),
      registry.OWNER(),
      provider.getNetwork(),
    ]);
    if (book !== ZeroAddress) {
      const b = new Contract(book, bookAbi, provider);
      if (
        !same(await b.registry(), address) ||
        !same(await b.quoteToken(), usdc)
      )
        throw Error("The connected order book does not match this registry.");
    }
    if ((await new Contract(usdc, usdcAbi, provider).decimals()) !== 6n)
      throw Error("This app expects a six-decimal quote token.");
    return {
      provider,
      addresses: {
        registry: address,
        usdc,
        vault,
        book: book === ZeroAddress ? "" : book,
      },
      owner,
      chainId: chain.chainId.toString(),
      rpc,
    };
  } catch (error) {
    provider.destroy();
    throw error;
  }
}
export function contract(connection, kind, option, account) {
  const address = kind === "option" ? option : connection.addresses[kind];
  if (!address) throw Error(`Select or connect a ${kind} contract first.`);
  return new Contract(
    address,
    abis[kind],
    account
      ? new JsonRpcSigner(connection.provider, account)
      : connection.provider,
  );
}
export async function readPositionRoles(c, account, markets, block, cancelled) {
  let provider = false;
  let tenant = false;
  const blockTag = { blockTag: block };
  for (const { address, seriesCount } of markets) {
    if (cancelled() || (provider && tenant)) break;
    if (!seriesCount) continue;
    const market = contract(c, "option", address);
    if (!provider) {
      const mints = await market.queryFilter(
        market.filters.OptionsMinted(null, account),
        0,
        block,
      );
      provider = mints.length > 0;
    }
    for (let offset = 0; !tenant && offset < seriesCount; offset += 100) {
      if (cancelled()) break;
      const ids = Array.from({ length: Math.min(100, seriesCount - offset) }, (_, i) => offset + i);
      const balances = await market.balanceOfBatch(ids.map(() => account), ids, blockTag);
      tenant = balances.some((balance) => balance > 0n);
    }
  }
  return { provider, tenant };
}
export async function readWalletClaims(c, account, market, block, cancelled) {
  const option = contract(c, "option", market);
  const events = await option.queryFilter(option.filters.OptionExercised(), 0, block);
  const ids = events
    .filter(({ args }) => same(args.exerciser, account) || same(args.provider, account))
    .map(({ args }) => args.claimId)
    .reverse();
  const claims = [];
  if (ids.length === 0 || cancelled()) return claims;
  const blockTag = { blockTag: block };
  const version = await option.marketVersion(blockTag);
  const claimReader = version >= 11n ? option : new Contract(market, [
    "function claims(uint256) view returns (address exerciser, address provider, uint256 tokenId, uint256 positionId, uint256 strike, string akashTenantAddress, string akashProviderAddress)",
  ], c.provider);
  for (let offset = 0; offset < ids.length && !cancelled(); offset += 12) {
    const batch = await Promise.all(ids.slice(offset, offset + 12).map(async (id) => {
      const [claim, confirmed, binding] = await Promise.all([
        claimReader.claims(id, blockTag),
        option.deliveryConfirmed(id, blockTag),
        version >= 12n ? option.deploymentBindings(id, blockTag) : null,
      ]);
      return { id, claim, confirmed, binding };
    }));
    claims.push(...batch);
  }
  return claims;
}
export async function snapshot(c, account, selectedOption) {
  const r = contract(c, "registry");
  const block = await c.provider.getBlock("latest");
  const bookAddress = await r.orderBook();
  c.addresses.book = bookAddress === ZeroAddress ? "" : bookAddress;
  const blockTag = { blockTag: block.number };
  const count = Number(await r.optionCount(blockTag));
  const markets = await Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const address = await r.options(i, blockTag);
      const m = contract(c, "option", address);
      const [grade, expiry, seriesCount, version] = await Promise.all([
        m.grade(blockTag),
        m.expiry(blockTag),
        m.seriesCount(blockTag),
        m.marketVersion(blockTag),
      ]);
      return {
        address,
        grade: Number(grade),
        expiry: Number(expiry),
        seriesCount: Number(seriesCount),
        version: Number(version),
      };
    }),
  );
  const selectedMarket = markets.find((market) => same(market.address, selectedOption));
  if (selectedOption && !selectedMarket) throw Error("Selected market is not registered.");
  const option = selectedMarket ? selectedMarket.address : "";
  const [eth, usdc] = account
    ? await Promise.all([
        c.provider.getBalance(account),
        contract(c, "usdc").balanceOf(account),
      ])
    : [0n, 0n];
  const result = {
    block: block.number,
    timestamp: block.timestamp,
    account,
    markets,
    option,
    eth,
    usdc,
    lockedPremiums: account ? await contract(c, "vault").lockedBalance(account) : 0n,
    free: account ? await contract(c, "vault").availableBalance(account) : 0n,
    slots: [],
    series: [],
    positions: [],
    orders: [],
    bookOwner: "",
    marketInfo: null,
  };
  if (c.addresses.book) result.bookOwner = await contract(c, "book").owner();
  if (!option) return result;
  const m = contract(c, "option", option);
  const b = c.addresses.book ? contract(c, "book") : null;
  if (b) result.marketInfo = await b.marketInfo(option);
  const slotCount = Number(await m.slotCount());
  result.slots = await Promise.all(
    Array.from({ length: slotCount }, async (_, id) => {
      const start = Number(await m.slotStartAt(id));
      return { id, start, end: start + 3600 };
    }),
  );
  result.series = await Promise.all(
    Array.from({ length: selectedMarket.seriesCount }, async (_, id) => {
      const [strike, start, end, balance, exercisable, info, bid, ask, akashRateScaled] = await Promise.all([
        m.strikePrice(id),
        m.slotStart(id),
        m.slotEnd(id),
        account ? m.balanceOf(account, id) : 0n,
        account ? m.exercisableBalanceOf(account, id) : 0n,
        b ? b.getTokenIdInfo(option, id) : null,
        b ? b.getHighestBid(option, id) : 0n,
        b ? b.getLowestAsk(option, id) : 0n,
        selectedMarket.version >= 11 ? m.akashRateScaled(id, blockTag) : null,
      ]);
      return {
        id,
        strike,
        akashRateScaled,
        start: Number(start),
        end: Number(end),
        balance,
        exercisable,
        tick: info?.tick ?? 0n,
        minQuantity: info?.minQuantity ?? 0n,
        bid,
        ask,
      };
    }),
  );
  const positions = await m.nextPositionId();
  result.positions = await Promise.all(
    Array.from({ length: Number(positions) }, async (_, i) => {
      const id = i + 1;
      const [p, lock] = await Promise.all([
        m.mintPositions(id),
        contract(c, "vault").lockedPremiums(option, id),
      ]);
      return {
        id,
        provider: p.provider,
        akashProviderAddress: p.akashProviderAddress,
        tokenId: p.tokenId,
        units: p.units,
        premium: p.initialPremium,
        assigned: p.assignedUnits,
        locked: lock.amount,
      };
    }),
  );
  if (b) {
    // Events identify price levels; live contract reads determine remaining quantities and claims.
    const events = await b.queryFilter(
      b.filters.AddedToBook(),
      0,
      block.number,
    );
    const relevant = events.filter((e) => same(e.args.option, option));
    const levels = new Map();
    for (const e of relevant) {
      const a = e.args,
        key = `${a.side}:${a.tokenId}:${a.price}`;
      if (!levels.has(key))
        levels.set(key, b.allOrdersAtPrice(a.side, option, a.tokenId, a.price));
    }
    const live = new Map();
    for (const orders of await Promise.all(levels.values()))
      for (const o of orders) live.set(o.id.toString(), o.quantity);
    result.orders = await Promise.all(
      relevant.map(async (e) => {
        const a = e.args,
          claim = await b.getClaimableTokenInfo(a.orderId);
        return {
          id: a.orderId,
          maker: a.maker,
          side: Number(a.side),
          tokenId: a.tokenId,
          price: a.price,
          original: a.quantity,
          remaining: live.get(a.orderId.toString()) ?? 0n,
          claimable: claim.amount,
          isNFT: claim.isNFT,
        };
      }),
    );
  }
  return result;
}
