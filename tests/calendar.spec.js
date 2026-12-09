import { test, expect } from "@playwright/test";
import { Contract } from "ethers";
import { akashProviderAddress, deployFixture } from "./fixture.mjs";
import { abis } from "../src/chain.js";
let f;
test.beforeAll(async () => {
  if (!process.env.TEST_RPC_URL)
    throw Error("Use disposable Anvil TEST_RPC_URL.");
  f = await deployFixture(process.env.TEST_RPC_URL);
});
test.afterAll(() => f?.provider.destroy());
test("one day market, mint-time strikes and premiums, later strike changes preserve old offers", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const nav = (name) =>
    page
      .getByRole("navigation")
      .getByRole("button", { name, exact: true })
      .click();
  const submit = async (name) => {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("status")).toHaveCount(0, { timeout: 30000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
  };
  await page.goto("/");
  await page
    .getByLabel("Anvil RPC", { exact: true })
    .fill(process.env.TEST_RPC_URL);
  await page
    .getByLabel("Registry address", { exact: true })
    .fill(f.registry.target);
  await submit("Connect");
  await nav("Wallets");
  await submit("Mint mock USDC");
  await submit("Approve and deposit");
  await nav("Markets");
  const create = page.locator('[aria-label="Create market calendar"]');
  await expect(
    create.getByRole("textbox", { name: /strike|premium/i }),
  ).toHaveCount(0);
  const duration = page.getByLabel("Window duration (days)", { exact: true });
  await duration.fill("31");
  expect(await duration.evaluate((e) => e.checkValidity())).toBe(false);
  await duration.fill("1");
  const deliveryStart = page.getByLabel("Delivery window starts", { exact: true });
  const [deliveryDate] = (await deliveryStart.inputValue()).split("T");
  await deliveryStart.fill(`${deliveryDate}T12:00`);
  await expect(
    page.getByText("24 hourly slots · 1 market", { exact: true }),
  ).toBeVisible();
  await submit("Create market");
  expect(await f.registry.optionCount()).toBe(1n);
  const address = await f.registry.options(0),
    market = new Contract(address, abis.option, f.owner);
  expect(await market.slotCount()).toBe(24n);
  expect(await market.seriesCount()).toBe(0n);
  const mint = page.locator('.slot-calendar[aria-label="Mint calendar"]');
  await mint.locator(".hour-cell:not(:disabled)").first().click();
  const firstStart = Number(
    await mint.locator(".hour-cell.selected").getAttribute("data-start"),
  );
  const slot = Number(
    (BigInt(firstStart) - (await market.slotStartAt(0))) / 3600n,
  );
  await page.getByLabel(`Strike for hour ${slot}`, { exact: true }).fill("1");
  await page
    .getByLabel(`Premium for hour ${slot}`, { exact: true })
    .fill("0.50");
  await page
    .getByLabel(`Quantity for hour ${slot}`, { exact: true })
    .fill("5");
  await expect(page.getByLabel("Mint collateral", {exact: true})).toContainText("2.5 USDC required");
  await page.getByLabel(`Quantity for hour ${slot}`, {exact: true}).fill("1000");
  await expect(page.getByLabel("Mint collateral", {exact: true})).toContainText("500.0 USDC required");
  await expect(page.getByRole("button", {name: "Mint and list selected options", exact: true})).toBeDisabled();
  await page.getByLabel(`Quantity for hour ${slot}`, {exact: true}).fill("5");
  const nextHour = mint.locator(`button[data-start="${firstStart + 3600}"]`);
  await nextHour.click();
  await page.getByLabel("Default Akash provider address", { exact: true }).fill(akashProviderAddress);
  await page.getByRole("button", { name: "Apply address to selected hours" }).click();
  await expect(page.getByLabel(`Akash provider address for hour ${slot}`, { exact: true })).toHaveValue(akashProviderAddress);
  await expect(page.getByLabel(`Akash provider address for hour ${slot + 1}`, { exact: true })).toHaveValue(akashProviderAddress);
  await expect(page.getByLabel(`Quantity for hour ${slot}`, { exact: true })).toHaveValue("5");
  await nextHour.click();
  await submit("Mint and list selected options");
  const vault = new Contract(await f.registry.VAULT(), abis.vault, f.owner);
  expect((await vault.lockedPremiums(address, 1)).amount).toBe(2500000n);
  expect(await vault.availableBalance(await f.owner.getAddress())).toBe(97500000n);
  expect(await market.nextPositionId()).toBe(1n);
  expect((await market.mintPositions(1)).akashProviderAddress).toBe(akashProviderAddress);
  expect(await market.seriesCount()).toBe(1n);
  expect(await f.book.getLowestAsk(address, 0)).toBe(500000n);
  await submit("Start a new mint batch");
  await mint.locator(`button[data-start="${firstStart}"]`).click();
  await page.getByLabel(`Strike for hour ${slot}`, { exact: true }).fill("3");
  await page
    .getByLabel(`Premium for hour ${slot}`, { exact: true })
    .fill("1.20");
  await page
    .getByLabel(`Quantity for hour ${slot}`, { exact: true })
    .fill("2");
  await page.screenshot({
    path: "test-results/mint-time-pricing.png",
    fullPage: true,
  });
  await submit("Mint and list selected options");
  expect(await vault.lockedBalance(await f.owner.getAddress())).toBe(4900000n);
  expect(await f.registry.optionCount()).toBe(1n);
  expect(await market.seriesCount()).toBe(2n);
  expect(await market.slotStart(0)).toBe(await market.slotStart(1));
  expect(await market.strikePrice(0)).toBe(1000000n);
  expect(await market.strikePrice(1)).toBe(3000000n);
  expect((await market.mintPositions(1)).initialPremium).toBe(500000n);
  expect((await market.mintPositions(2)).initialPremium).toBe(1200000n);
  expect(
    (await f.book.allOrdersAtPrice(1, address, 0, 500000))[0].quantity,
  ).toBe(5n);
  expect(
    (await f.book.allOrdersAtPrice(1, address, 1, 1200000))[0].quantity,
  ).toBe(2n);
  await nav("Wallets");
  await nav("Markets");
  await expect(
    page.getByRole("button", { name: "Batch complete", exact: true }),
  ).toBeDisabled();
  await nav("Order book");
  await expect(
    page
      .getByRole("table", { name: "Option chain quotes" })
      .locator("tbody tr"),
  ).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
