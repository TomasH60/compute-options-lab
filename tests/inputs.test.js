import test from "node:test";
import assert from "node:assert/strict";
import { usd, money, integer, explain } from "../src/chain.js";
import { Interface } from "ethers";
import { abis } from "../src/chain.js";
test("USDC amounts remain exact beyond JavaScript number precision", () => {
  assert.equal(
    money(usd("9007199254740993.123456")),
    "9007199254740993.123456",
  );
  assert.throws(() => usd("0.0000001"));
});

test("revert errors are decoded with the real contract ABI", () => {
  const data = new Interface(abis.option).encodeErrorResult("OptionExpired");
  assert.equal(explain({ data }), "OptionExpired()");
  assert.equal(
    explain({ info: { error: { data: { data } } } }),
    "OptionExpired()",
  );
});
