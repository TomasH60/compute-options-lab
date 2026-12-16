import { test, expect } from "@playwright/test";
import { Contract, encodeBytes32String } from "ethers";
import { abis } from "../src/chain.js";
import { akashProviderAddress, akashTenantAddress, deployFixture } from "./fixture.mjs";
const rpc = process.env.TEST_RPC_URL;
let fixture;
test.beforeAll(async () => {
  if (!rpc)
    throw Error(
      "Set TEST_RPC_URL to a disposable Anvil node; this test deploys contracts.",
    );
  fixture = await deployFixture(rpc);
});
test.afterAll(() => fixture?.provider.destroy());
test("provider and buyer complete the workflow through the UI", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const nav = async (name) =>
    page
      .getByRole("navigation")
      .getByRole("button", { name, exact: true })
      .click();
  const done = async () => {
    await expect(page.getByRole("status")).toHaveCount(0, { timeout: 30000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
  };
  const submit = async (name) => {
    await page.getByRole("button", { name, exact: true }).click();
    await done();
  };
  await page.goto("/");
  await page.getByLabel("Anvil RPC", { exact: true }).fill(rpc);
  await page
    .getByLabel("Registry address", { exact: true })
    .fill(fixture.registry.target);
  await submit("Connect");
  await nav("Wallets");
  await submit("Mint mock USDC");
  await submit("Approve and deposit");
  await expect(page.locator(".sidebar-footer")).toContainText("Anvil");
  await nav("Markets");
  await submit("Create market");
  await expect(
    page.getByLabel("Option market", { exact: true }),
  ).not.toHaveValue("");
  const mintCalendar = page.locator(
    '.slot-calendar[aria-label="Mint calendar"]',
  );
  await mintCalendar.locator(".hour-cell:not(:disabled)").first().click();
  await page
    .getByLabel("Quantity for hour 0", { exact: true })
    .fill("5");
  await page
    .getByLabel("List minted options for sale", { exact: true })
    .uncheck();
  await page.getByLabel("Akash provider address for hour 0", { exact: true }).fill(akashProviderAddress);
  await submit("Mint selected options");
  await nav("Positions");
  const providerSection = page.getByRole("heading", { name: "Provider", exact: true });
  const tenantSection = page.getByRole("heading", { name: "Tenant", exact: true });
  await expect(providerSection).toBeVisible();
  await expect(tenantSection).toBeVisible();
  await expect(page.getByRole("button", { name: "Exercise", exact: true })).toBeDisabled();
  await nav("Order book");
  await expect(page.getByRole("button", { name: "Place limit order", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /^Select strike / }).click();
  const limit = page.getByRole("form", {
    name: "Place limit order",
    exact: true,
  });
  await limit.getByLabel("Side", { exact: true }).selectOption("1");
  await limit.getByLabel("Quantity", { exact: true }).fill("3");
  await submit("Place limit order");
  await expect(
    page.getByRole("button", { name: "Cancel #1", exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: "test-results/order-book.png",
    fullPage: true,
  });
  const buyer = await fixture.buyer.getAddress();
  await page.getByLabel("Active wallet", { exact: true }).selectOption(buyer);
  await nav("Wallets");
  await submit("Mint mock USDC");
  await nav("Order book");
  await submit("Fill market order");
  await expect(
    page.getByText("Your units", { exact: true }).locator(".."),
  ).toContainText("1");
  await nav("Positions");
  await expect(tenantSection).toBeVisible();
  await expect(providerSection).toHaveCount(0);
  const holdings = tenantSection.locator("../..");
  await expect(holdings.locator("tbody tr")).toHaveCount(1);
  const holdingHeaders = await holdings.getByRole("columnheader").allTextContents();
  await expect(holdings.getByRole("cell").nth(holdingHeaders.indexOf("Wallet units"))).toHaveText("1");
  await page.getByRole("button", { name: "Exercise", exact: true }).click();
  const exerciseDialog = page.getByRole("dialog", { name: "Exercise option" });
  const akashAddress = exerciseDialog.getByRole("textbox", { name: "Akash wallet address" });
  const buyerNonce = await fixture.provider.getTransactionCount(buyer);
  await akashAddress.fill(`${akashTenantAddress.slice(0, -1)}z`);
  await exerciseDialog.getByRole("button", { name: "Confirm exercise" }).click();
  await expect(exerciseDialog.getByRole("alert")).toContainText("Enter a valid Akash wallet address");
  expect(await fixture.provider.getTransactionCount(buyer)).toBe(buyerNonce);
  await akashAddress.fill(akashTenantAddress);
  await submit("Confirm exercise");
  await expect(exerciseDialog).toHaveCount(0);
  const market = new Contract(await fixture.registry.options(0), abis.option, fixture.provider);
  const claim = await market.claims(1);
  expect(claim.akashTenantAddress).toBe(akashTenantAddress);
  expect(claim.akashProviderAddress).toBe(akashProviderAddress);
  expect(await market.balanceOf(buyer, 0)).toBe(0n);
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(tenantSection).toHaveCount(0);
  const claims = page.getByRole("heading", { name: "Claims", exact: true }).locator("../..");
  await expect(claims.locator("tbody tr")).toHaveCount(1);
  expect((await claims.getByRole("columnheader").allTextContents()).slice(0, 4))
    .toEqual(holdingHeaders.slice(0, 4));
  await expect(claims.getByRole("cell", { name: "1666.666666", exact: true })).toBeVisible();
  await expect(claims.getByRole("cell", { name: akashTenantAddress })).toBeVisible();
  await expect(claims.getByRole("cell", { name: akashProviderAddress })).toBeVisible();
  await expect(claims.getByRole("cell", { name: "Tenant", exact: true })).toBeVisible();
  const manifestHash = `0x${"ab".repeat(32)}`;
  await claims.getByRole("button", { name: "Bind deployment", exact: true }).click();
  await claims.getByLabel("Deployment binding JSON for claim #1").fill(JSON.stringify({
    chainId: String((await fixture.provider.getNetwork()).chainId),
    market: market.target,
    claimId: "1",
    network: "sandbox-2",
    dseq: "1234",
    gseq: 1,
    manifestHash,
  }));
  await submit("Confirm binding");
  await expect(claims.getByRole("cell", { name: "sandbox-2 · 1234 / 1" })).toBeVisible();
  expect(Array.from(await market.deploymentBindings(1))).toEqual([
    encodeBytes32String("sandbox-2"), 1234n, 1n, manifestHash,
  ]);
  const unrelated = await fixture.provider.getSigner(2);
  await page.getByLabel("Active wallet", { exact: true }).selectOption(await unrelated.getAddress());
  await expect(claims).toContainText("No claims for this wallet in this market.");
  await page
    .getByLabel("Active wallet", { exact: true })
    .selectOption(await fixture.owner.getAddress());
  await nav("Order book");
  await submit("Claim #1");
  await submit("Cancel #1");
  await expect(
    page.getByRole("button", { name: "Cancel #1", exact: true }),
  ).toBeDisabled();
  await nav("Positions");
  await expect(page.getByText("Collateral locked (USDC)", {exact: true})).toBeVisible();
  await expect(claims.getByRole("cell", { name: "Provider", exact: true })).toBeVisible();
  await nav("Contract console");
  await submit("Read");
  await expect(page.getByLabel("Console result")).toContainText(
    await fixture.owner.getAddress(),
  );
  // Create and use a new unlocked wallet; prove it can send a transaction.
  await nav("Wallets");
  await submit("Create test wallet");
  await submit("Set ETH balance");
  await submit("Mint mock USDC");
  await expect(page.locator(".stats")).toContainText("1000.0");
  const createdWallet = await page
    .getByLabel("Active wallet", { exact: true })
    .inputValue();
  await nav("Contract console");
  await page
    .getByLabel("Console contract", { exact: true })
    .selectOption("usdc");
  await page
    .getByLabel("Console function", { exact: true })
    .selectOption("transfer(address,uint256)");
  await page
    .getByLabel("Console arguments")
    .fill(JSON.stringify([buyer, "1000000"]));
  await submit("Simulate");
  expect(await fixture.usdc.balanceOf(createdWallet)).toEqual(1000000000n);
  await submit("Send transaction");
  expect(await fixture.usdc.balanceOf(createdWallet)).toEqual(999000000n);
  // Recover cleanly from an RPC / stale deployment error.
  await nav("Overview");
  await page
    .getByLabel("Registry address", { exact: true })
    .fill("0x0000000000000000000000000000000000000001");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Registry not found");
  await page.getByRole("button", { name: "Dismiss error" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await nav("Markets");
  await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  expect(errors).toEqual([]);
});
