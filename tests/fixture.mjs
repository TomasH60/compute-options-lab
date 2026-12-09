import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  ContractFactory,
  Contract,
  JsonRpcProvider,
  ZeroAddress,
} from "ethers";
export const akashProviderAddress = "akash1f667m5r37r6gchhc9jfr7enzl8fvswv7ae3jvj";
export const akashTenantAddress = "akash1wxr49evm8hddnx9ujsdtd86gk46s7ejnccqfmy";
export async function deployFixture(rpc) {
  const root = path.resolve(import.meta.dirname, "..");
  const protocol =
    process.env.PROTOCOL_DIR ||
    path.resolve(root, "../compute-options-protocol");
  const orderbook =
    process.env.ORDERBOOK_DIR ||
    path.resolve(root, "../samwitch-orderbook-compute-options");
  const provider = new JsonRpcProvider(rpc, undefined, { cacheTimeout: -1 });
  provider.pollingInterval = 100;
  const owner = await provider.getSigner(0),
    buyer = await provider.getSigner(1);
  const artifact = async (file) => JSON.parse(await readFile(file, "utf8"));
  const deploy = async (a, args = []) => {
    const bytecode =
      typeof a.bytecode === "string" ? a.bytecode : a.bytecode.object;
    const contract = await new ContractFactory(a.abi, bytecode, owner).deploy(
      ...args,
    );
    await contract.waitForDeployment();
    return contract;
  };
  const usdc = await deploy(
    await artifact(path.join(protocol, "out/MockUSDC.sol/MockUSDC.json")),
  );
  const registry = await deploy(
    await artifact(
      path.join(
        protocol,
        "out/ComputeOptionRegistry.sol/ComputeOptionRegistry.json",
      ),
    ),
    [usdc.target],
  );
  const bookArtifact = await artifact(
    path.join(
      orderbook,
      "artifacts/contracts/SamWitchOrderBook.sol/SamWitchOrderBook.json",
    ),
  );
  const treeArtifact = await artifact(path.join(orderbook, "artifacts/contracts/BokkyPooBahsRedBlackTreeLibrary.sol/BokkyPooBahsRedBlackTreeLibrary.json"));
  const tree = await deploy(treeArtifact);
  for (const libs of Object.values(bookArtifact.linkReferences)) {
    for (const refs of Object.values(libs)) {
      for (const {start, length} of refs) {
        bookArtifact.bytecode = bookArtifact.bytecode.slice(0, 2 + start * 2) + tree.target.slice(2).padStart(length * 2, "0") + bookArtifact.bytecode.slice(2 + (start + length) * 2);
      }
    }
  }
  const implementation = await deploy(bookArtifact);
  const init = implementation.interface.encodeFunctionData("initialize", [
    registry.target,
    usdc.target,
    ZeroAddress,
    0,
    0,
    100,
  ]);
  const proxy = await deploy(
    await artifact(
      path.join(
        orderbook,
        "node_modules/@openzeppelin/contracts/build/contracts/ERC1967Proxy.json",
      ),
    ),
    [implementation.target, init],
  );
  const book = new Contract(proxy.target, bookArtifact.abi, owner);
  await (await registry.setOrderBook(book.target)).wait();
  return { provider, owner, buyer, usdc, registry, book };
}
