# Compute Options Lab

A small React app for testing the compute options protocol against **local Anvil**. It is a separate project; it reads deployment metadata from the sibling protocol repo and sends transactions directly from your browser to Anvil.

## Start

Requires Node 22.12+ (or a newer supported Node version), npm, and a running Anvil deployment.

```sh
cd /Users/tomas/fiit/compute-options-lab
npm install
npm run dev
```

Open **http://127.0.0.1:5173**. In Overview, click **Find local deployment**, then **Connect**. You can also paste a registry address and change the RPC URL. The registry supplies the USDC, vault, and order book addresses.

The expected directory structure is:

```text
fiit/
  compute-options-lab/
  compute-options-protocol/
  samwitch-orderbook-compute-options/
```

If the protocol repo is elsewhere, launch with `PROTOCOL_DIR=/absolute/path/to/compute-options-protocol npm run dev`. Automatic discovery reads its `broadcast/ComputeOptionRegistry.s.sol/31337/run-latest.json`. Discovery is a development-server feature; a production build still supports manually entered addresses.

## Deploy the contracts first

In one terminal:

```sh
anvil
```

In another:

```sh
cd ../compute-options-protocol
make deploy
export ETH_RPC_URL=http://127.0.0.1:8545
export REGISTRY=$(jq -r '.transactions[] | select(.contractName == "ComputeOptionRegistry") | .contractAddress' broadcast/ComputeOptionRegistry.s.sol/31337/run-latest.json)
export USDC=$(cast call "$REGISTRY" 'USDC()(address)')
cd ../samwitch-orderbook-compute-options
# With PRIVATE_KEY unset, this uses Anvil's unlocked accounts.
yarn install
REGISTRY_ADDRESS="$REGISTRY" USDC_ADDRESS="$USDC" yarn deploy --network localhost
```

The registry can create markets and mint inventory before the order book is connected. Trading and exercise require a completed order book purchase. If the deploy signer is not the registry owner, switch to that owner in the app and connect the printed proxy address under Overview. New markets are registered automatically; existing markets can be registered in Order book.

## Market API

Redeploy the **registry and order book** after updating both Solidity repos. Deploying new contracts does not change existing ones, and a fresh deployment starts without your old markets or balances.

- **Create a market:** choose GPU grade, delivery start, a 1–30 day window, and the shared exercise deadline before delivery. One day creates 24 hourly slots in **one contract**. No strikes or premiums are set here.
- **Mint options:** select hours in that market and set **strike**, **premium**, **quantity**, and **Akash provider address** for each. Use **Apply address to selected hours** to reuse one address. Five units represent five matching configurations promised concurrently during that hour.
- **Change the strike later:** start another mint batch and price the same hour differently. Existing options retain their original strike and balances. New hour/strike terms receive a separate internal offer ID inside the same market; repeating the same hour/strike reuses the existing ID.
- **Set premiums independently:** every mint records its initial premium on its provider position. Actual sale prices come from order book orders. The same hour/strike can have several asks with different premiums.

Minting locks **premium × quantity** from the provider's available vault balance. There is no separate bond input. Deposit USDC in Wallets before minting. The mint form shows required collateral, available collateral, and any shortfall; it blocks minting when the balance is insufficient. Resuming a batch only requires collateral for mints not yet confirmed.

A primary fill makes its quantity exercisable and adds it to the delivery queue in fill order. Purchased options retain their exercise rights through resales and wallet transfers. Positions shows the exercisable quantity in the active wallet. Buyer purchase payments are seller proceeds, separate from the provider's mint lock. Changing an ask, cancelling an order, transferring options, or reselling does not change existing collateral. Unused vault balances can be withdrawn. Delivery confirmation releases the assigned unit’s collateral. Expiry alone does not release it.

The exercise deadline remains shared by all hours and is before delivery starts. The delivery-window duration is distinct from that deadline. Dates use your browser timezone; each day here is 24 consecutive 3,600-second slots.

## First test trade

1. Connect and select **Provider / owner**. Mint mock USDC in Wallets, then use **Approve and deposit** to fund the vault.
2. In **Markets**, create the default one-day window. Leave the exercise deadline before the delivery start.
3. Select its first hour in the mint calendar. Enter strike **1**, premium **0.50**, quantity **5**, and a public Akash provider address. The form shows **2.5 USDC required**. Click **Mint and list selected options**.
4. Switch to **Buyer**, mint mock USDC, and buy one option through Order book with a 1 USDC total cost bound.
5. Click **Exercise** in Positions and enter the buyer’s public Akash wallet address. Exercise burns one option and records the reference strike, Akash rate, and both Akash addresses on the claim. Akash bills the lease. Exercise requires no USDC approval or strike transfer.
   Use the COP CLI to register the claim, prepare the SDL with `cop lease prepare <leaseId> --sdl gpu.yaml`, and sign with `cop lease bind <leaseId>`. Positions displays the resulting binding.
6. Switch back to the provider to claim sale proceeds or cancel remaining orders. The 2.5 USDC mint collateral remains locked.
7. To test another strike, start a new mint batch for the same hour with strike **3** and premium **1.20**. The original options still have strike **1**; both offers appear in the same market’s option chain.

New offers register themselves with the book during minting, with tick **0.000001 USDC** and minimum quantity **1**. Providers do not need book ownership to mint and list a new strike. If a market was registered only after offers were minted, its existing offers may need owner configuration first.

Minting and listing use separate transactions. Confirmed mints remain in your wallet if listing fails. **Resume unfinished steps** skips confirmed mints and retries the remaining steps, including offer-ID lookups. Progress survives tab/wallet switches during this session, but not a page reload or reconnect; inspect positions and orders before starting again after either. Resetting a batch never undoes confirmed transactions.

Use Refresh after transactions made elsewhere. Quantity records a compute promise; physical GPU inventory and parallel-capacity verification are not implemented by the contracts.

## Option-chain visualization

The Order book screen starts with a compact, dark option chain inspired by brokerage trading terminals. Expiry tabs use exact on-chain deadlines, including their time; delivery-hour and grade filters narrow the rows. Strikes sit between bids and asks. Each row retains its market address and token ID, so separate contracts are never silently merged.

Bid/ask sizes are remaining option units at the best price, aggregated across orders at that price. A dash means no quote; spreads appear only when both sides exist. Wallet units exclude options held in order book escrow. The detail panel groups the selected token’s live orders by price with quantity bars.

Click a quote, strike, or offer to select its actual market/token for the existing order forms. This only changes selection; it does not place an order. Quotes are a snapshot at the displayed block, updated with Refresh and the app’s normal transaction refreshes. Expired or otherwise closed offers are marked closed; their remaining cancellable orders can still be inspected. **Only open quotes** hides closed and unquoted rows.

The protocol supports compute calls only, so the view does not invent puts, Greeks, implied volatility, volume, or open interest. The visualization reads existing balances and orders; selecting a quote does not submit a transaction.

## Available interactions

- **Wallets:** switch among all unlocked Anvil accounts, label accounts, create or unlock custom test addresses, set their ETH balance, mint/transfer mock USDC, deposit collateral, and withdraw available balances.
- **Markets:** create a delivery window and set strikes and premiums when minting hourly options.
- **Order book:** register existing markets, configure ticks/minimum quantities, inspect depth and best bid/ask, submit buy/sell limit and market orders, inspect remaining quantities, cancel, and claim USDC or option proceeds. Prices are per option; market bounds apply to total gross cost/proceeds. Sell proceeds can have fees deducted.
- **Positions:** view provider positions and locked mint collateral, and claim or exercise options.
- **Contract console:** full read/write ABIs for all five contract types, with JSON arguments and simulations. Includes batch orders, atomic cancel-and-replace, claimAll, approvals/revocations, batch transfers, fees, ownership and upgrade administration. Write calls use the active wallet; normal on-chain permissions still apply. Large integers should be JSON strings. All amounts in the console are **raw base units**.
- **Activity:** transaction hashes, pending/confirmed/failed status, decoded custom errors and emitted events, including failed-to-rest orders.

Curated forms use human USDC amounts with six decimal places. Approvals are exact and sent only when the current allowance is insufficient. A compound action can send an approval successfully before its main transaction fails; each transaction remains visible in Activity.

## Local testing behavior

The app requires a node identifying itself as Anvil. It uses unlocked JSON-RPC signers; it does not request or store private keys. Custom wallets are addresses unlocked with `anvil_impersonateAccount`. Fund their gas balance with **Set ETH balance**. Re-unlock custom addresses after restarting Anvil. Labels, RPC URL and addresses persist in browser local storage; activity is session-only.

This app intentionally runs locally and is not published. Use local mock funds. Use the Contract console to burn held options on the registry or confirm a delivered claim on the option contract. Confirmation requires the exerciser and an ended delivery slot. The console exposes the actual ABI, including restricted functions that may legitimately revert.

Restarting Anvil without restoring state removes deployments. Redeploy, use Find local deployment and reconnect. Old addresses in local storage are not proof of a live deployment.

Order history is derived from on-chain events from block zero, and remaining quantities/claimables are read from current contract state. This is intended for small local test chains, not production indexing. The app shows all orders and positions in the selected market; switch markets to inspect others.

## Build and verify

```sh
npm test
npm run build
npm run test:integration
```

Integration tests require `anvil` on PATH and compiled artifacts in both sibling repos. They launch and dispose of a fresh node on an available port and exercise both sides of the order book, partial fills, cancellation, claims, exercise and expiry.

Browser checks require a running app, Playwright Chromium and a **disposable** Anvil node:

```sh
npx playwright install chromium
# Separate terminals:
anvil --port 18545
npm run dev
# Then:
TEST_RPC_URL=http://127.0.0.1:18545 npm run test:browser
```

The browser test deploys its own contracts to that node and advances chain time. `APP_URL` overrides the app URL. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` can select an already installed Chromium binary. `PROTOCOL_DIR` and `ORDERBOOK_DIR` override fixture artifact directories.

## After changing Solidity interfaces

Build both Solidity projects, then refresh the checked-in ABI snapshots:

```sh
npm run sync-abis
npm run build
```

ABI synchronization only reads the sibling projects and writes this app's `src/abi/` directory. There are no writes to protocol source files.
