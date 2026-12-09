import { akashProviderAddress } from "./fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  DAY,
  nextHour,
  windowSlots,
  planCalendarMarkets,
  planCalendarMint,
} from "../src/calendar-model.js";
test("one window creates one unpriced market of 24–720 hours", () => {
  const now = 1800000000,
    start = nextHour(now + DAY),
    expiry = start - 3600;
  const p = planCalendarMarkets({ start, expiry, days: "1", grade: "0" }, now);
  assert.equal(p.slots.length, 24);
  assert.equal(p.args.length, 4);
  assert.equal(p.args[2].length, 24);
  assert.equal(p.end - start, DAY);
  assert.equal(windowSlots(start, "30").length, 720);
  for (const days of ["0", "31", "1.5"])
    assert.throws(() => windowSlots(start, days));
  for (const deadline of [now, start, start + 1])
    assert.throws(() =>
      planCalendarMarkets(
        { start, expiry: deadline, days: "1", grade: "0" },
        now,
      ),
    );
});
test("strike and premium belong to mint drafts, not market creation", () => {
  const slots = windowSlots(nextHour(1800000000), "1");
  const [a] = planCalendarMint(
    [{ id: 0, strike: "2", premium: "0.5", units: "5", akashProviderAddress }],
    slots,
    true,
  );
  assert.equal(a.strike, 2000000n);
  assert.equal(a.premium, 500000n);
  assert.equal(a.units, 5n);
  assert.equal(a.akashProviderAddress, akashProviderAddress);
  const [b] = planCalendarMint(
    [{ id: 0, strike: "1", premium: "0.7", units: "2", akashProviderAddress }],
    slots,
    true,
  );
  assert.notEqual(a.strike, b.strike);
  assert.equal(a.slotIndex, b.slotIndex);
  for (const bad of [
    { strike: "0" },
    { premium: "0" },
    { units: "0" },
    { id: 24 },
  ])
    assert.throws(() =>
      planCalendarMint(
        [{ id: 0, strike: "1", premium: "0.5", units: "1", akashProviderAddress, ...bad }],
        slots,
        true,
      ),
    );
});
test("calendar handles daylight-saving hours without duplicate timestamps", () => {
  const result = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {hoursForDay} from './src/calendar-model.js';console.log(JSON.stringify(['2027-03-28','2027-10-31'].map(d=>hoursForDay(d).length)));`,
    ],
    {
      cwd: new URL("..", import.meta.url),
      env: { ...process.env, TZ: "Europe/Vienna" },
      encoding: "utf8",
    },
  );
  assert.deepEqual(JSON.parse(result), [23, 25]);
});
