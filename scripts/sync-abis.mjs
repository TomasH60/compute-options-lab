import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const protocol =
  process.env.PROTOCOL_DIR || path.resolve(root, "../compute-options-protocol");
const orderbook =
  process.env.ORDERBOOK_DIR ||
  path.resolve(root, "../samwitch-orderbook-compute-options");
for (const name of [
  "ComputeOptionRegistry",
  "ComputeOption",
  "Vault",
  "MockUSDC",
  "SamWitchOrderBook",
]) {
  const file =
    name === "SamWitchOrderBook"
      ? path.join(
          orderbook,
          "artifacts/contracts/SamWitchOrderBook.sol/SamWitchOrderBook.json",
        )
      : path.join(protocol, `out/${name}.sol/${name}.json`);
  const artifact = JSON.parse(await readFile(file, "utf8"));
  await writeFile(
    path.join(root, `src/abi/${name}.json`),
    JSON.stringify(artifact.abi, null, 2) + "\n",
  );
  console.log(`Updated ${name} ABI`);
}
