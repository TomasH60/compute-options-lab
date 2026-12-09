import { defineConfig } from "vite";
import { readFile } from "node:fs/promises";
import { isAddress } from "ethers";
import path from "node:path";

export default defineConfig({
  server: { port: 5173, strictPort: true },
  plugins: [
    {
      name: "local-deployment-discovery",
      configureServer(server) {
        server.middlewares.use("/api/deployment", async (req, res) => {
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          try {
            const root =
              process.env.PROTOCOL_DIR ||
              path.resolve(import.meta.dirname, "../compute-options-protocol");
            const file = path.join(
              root,
              "broadcast/ComputeOptionRegistry.s.sol/31337/run-latest.json",
            );
            const data = JSON.parse(await readFile(file, "utf8"));
            const tx = data.transactions.find(
              (tx) => tx.contractName === "ComputeOptionRegistry",
            );
            if (!tx || !isAddress(tx.contractAddress)) {
              throw Error("The broadcast file does not contain a valid registry address.");
            }
            res.end(JSON.stringify({ registry: tx.contractAddress }));
          } catch (error) {
            res.statusCode = error.code === "ENOENT" ? 404 : 500;
            res.end(
              JSON.stringify({
                message: error.code === "ENOENT"
                  ? "No local deployment broadcast found. Run make deploy or enter the registry address."
                  : `Could not read the deployment broadcast: ${error.message}`,
              }),
            );
          }
        });
      },
    },
  ],
});
