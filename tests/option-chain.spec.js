import { test, expect } from "@playwright/test";
import { Contract } from "ethers";
import { akashProviderAddress, deployFixture } from "./fixture.mjs";
import { abis } from "../src/chain.js";
let f, first, second, third, expiry, start;
const tx = async (p) => (await p).wait();
test.beforeAll(async () => {
  if (!process.env.TEST_RPC_URL)
    throw Error("Use a disposable Anvil TEST_RPC_URL.");
  f = await deployFixture(process.env.TEST_RPC_URL);
  const now = (await f.provider.getBlock("latest")).timestamp;
  expiry = now + 86400;
  start = expiry + 3600;
  await tx(f.registry.createOption(0, expiry, [start, start + 3600], ""));
  await tx(f.registry.createOption(0, expiry, [start, start + 7200], ""));
  await tx(f.registry.createOption(1, expiry + 86400, [start + 86400], ""));
  first = new Contract(await f.registry.options(0), abis.option, f.owner);
  second = new Contract(await f.registry.options(1), abis.option, f.owner);
  third = new Contract(await f.registry.options(2), abis.option, f.owner);
  const owner = await f.owner.getAddress(),
    buyer = await f.buyer.getAddress();
  await tx(f.usdc.mint(owner, 1000000000));
  const vault = new Contract(await f.registry.VAULT(), abis.vault, f.owner);
  await tx(f.usdc.approve(vault.target, 100000000));
  await tx(vault.deposit(100000000));
  await tx(f.usdc.mint(buyer, 1000000000));
  await tx(first.mintOptions(0, 1000000, 600000, 10, akashProviderAddress));
  await tx(first.mintOptions(1, 1000000, 600000, 1, akashProviderAddress));
  await tx(first.mintOptions(0, 3000000, 600000, 1, akashProviderAddress));
  await tx(first.mintOptions(1, 3000000, 600000, 2, akashProviderAddress));
  await tx(third.mintOptions(0, 4000000, 900000, 1, akashProviderAddress));
  await tx(first.setApprovalForAll(f.book.target, true));
  await tx(second.mintOptions(0, 2000000, 800000, 4, akashProviderAddress));
  await tx(second.setApprovalForAll(f.book.target, true));
  await tx(
    f.book.limitOrders([
      { side: 1, option: first.target, tokenId: 0, price: 600000, quantity: 4 },
      { side: 1, option: first.target, tokenId: 0, price: 600000, quantity: 3 },
      {
        side: 1,
        option: second.target,
        tokenId: 0,
        price: 800000,
        quantity: 2,
      },
    ]),
  );
  await tx(f.usdc.connect(f.buyer).approve(f.book.target, 10000000));
  await tx(
    f.book.connect(f.buyer).marketOrder({
      side: 0,
      option: first.target,
      tokenId: 0,
      quantity: 2,
      totalCost: 1200000,
    }),
  );
  await tx(
    f.book.connect(f.buyer).limitOrders([
      {
        side: 0,
        option: first.target,
        tokenId: 0,
        price: 400000,
        quantity: 3,
      },
    ]),
  );
});
test.afterAll(() => f?.provider.destroy());
test("option chain filters and selects actual contracts without sending transactions", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page
    .getByLabel("Anvil RPC", { exact: true })
    .fill(process.env.TEST_RPC_URL);
  await page
    .getByLabel("Registry address", { exact: true })
    .fill(f.registry.target);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("status")).toHaveCount(0, { timeout: 30000 });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Order book", exact: true })
    .click();
  const chain = page.getByRole("region", { name: "Compute option chain" });
  const table = page.getByRole("table", { name: "Option chain quotes" });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(page.getByLabel("Option market", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Place limit order", exact: true })).toBeDisabled();
  const key = (m, id) => `${m.target.toLowerCase()}:${id}`;
  const row = table.locator(`tr[data-series="${key(first, 0)}"]`);
  const headers = await table.getByRole("columnheader").allTextContents();
  const column = (optionRow, name) => optionRow.getByRole("cell").nth(headers.indexOf(name));
  expect(headers.slice(0, 4)).toEqual(["Option", "Delivery hour", "Strike (USDC)", "Akash rate (uact/block)"]);
  await expect(column(row, "Akash rate (uact/block)")).toHaveText("1666.666666");
  await expect(column(row, "Bid size")).toHaveText("3");
  await expect(column(row, "Bid")).toHaveText("0.4");
  await expect(column(row, "Ask")).toHaveText("0.6");
  await expect(column(row, "Ask size")).toHaveText("5");
  await expect(column(row, "Spread")).toHaveText("0.2");
  const slots = page.getByRole("group", {name: "Delivery slots"});
  await slots.locator(`button[data-slot="${start + 3600}"]`).click();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const missing = table.locator(`tr[data-series="${key(first, 1)}"]`);
  await expect(column(missing, "Bid")).toHaveText("—");
  await slots.locator(`button[data-slot="${start}"]`).click();
  await expect(table.locator("tbody tr")).toHaveCount(3);
  expect(await table.locator("tbody .strike-column").allTextContents()).toEqual(
    ["1.0", "2.0", "3.0"],
  );
  await page.getByLabel("Only open quotes", { exact: true }).check();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await page.getByLabel("Only open quotes", { exact: true }).uncheck();

  const before = await f.provider.getTransactionCount(
    await f.owner.getAddress(),
  );
  await page
    .getByRole("button", { name: `Select ask ${key(second, 0)}`, exact: true })
    .click();
  await expect(page.getByLabel("Option market", { exact: true })).toHaveValue(
    second.target,
  );
  await expect(
    page.getByRole("button", { name: "Place limit order", exact: true }),
  ).toBeEnabled();
  await slots.locator(`button[data-slot="${start + 3600}"]`).click();
  await expect(page.getByRole("button", { name: "Place limit order", exact: true })).toBeDisabled();
  await page
    .getByRole("button", {
      name: `Select strike ${key(first, 3)}`,
      exact: true,
    })
    .click();
  await expect(page.getByLabel("Option market", { exact: true })).toHaveValue(
    first.target,
  );
  await expect(page.getByLabel("Minted offer", { exact: true })).toHaveCount(0);
  await expect(page.locator(".trading-panels")).toContainText("3.0 strike");
  await expect(
    page.getByRole("button", { name: "Place limit order", exact: true }),
  ).toBeEnabled();
  expect(await f.provider.getTransactionCount(await f.owner.getAddress())).toBe(
    before,
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  await slots.locator(`button[data-slot="${start}"]`).click();
  await page
    .getByRole("button", {
      name: `Select strike ${key(first, 0)}`,
      exact: true,
    })
    .click();
  await expect(
    page.locator('[aria-label="Price depth for token 0"]').locator("tbody tr"),
  ).toHaveCount(1);
  await chain.screenshot({ path: "test-results/option-chain.png" });
  await page
    .getByRole("group", { name: "Chain expiries" })
    .getByRole("button")
    .nth(1)
    .click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("Chain grade", { exact: true }).selectOption("0");
  await expect(
    page.getByText("No offers match these filters.", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Chain grade", { exact: true }).selectOption("all");
  await page
    .getByRole("group", { name: "Chain expiries" })
    .getByRole("button")
    .nth(0)
    .click();
  await f.provider.send("evm_setNextBlockTimestamp", [expiry + 1]);
  await f.provider.send("evm_mine", []);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("status")).toHaveCount(0, { timeout: 30000 });
  await expect(table.locator("tr.chain-closed")).toHaveCount(3);
  await page.getByLabel("Only open quotes", { exact: true }).check();
  await expect(table.locator("tbody tr")).toHaveCount(0);
  await page.getByLabel("Only open quotes", { exact: true }).uncheck();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await chain.screenshot({ path: "test-results/option-chain-mobile.png" });
  expect(errors).toEqual([]);
});
