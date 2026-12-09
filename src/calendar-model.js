import { usd, integer } from "./chain.js";
export const DAY = 86400;
export const HOUR = 3600;
export function dayKey(timestamp) {
  const d = new Date(timestamp * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function localDay(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}
export function hoursForDay(key) {
  const start = localDay(key);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const hours = [];
  for (let t = start.getTime(); t < end.getTime(); t += HOUR * 1000)
    hours.push(t / 1000);
  return hours;
}
export function nextHour(timestamp) {
  const d = new Date(timestamp * 1000);
  d.setMinutes(0, 0, 0);
  return d.getTime() / 1000 + HOUR;
}
export const slotLabel = (t) =>
  new Date(t * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  });
export const hourLabel = (t) =>
  new Date(t * 1000).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "shortOffset",
  });
export function expiryAfterDays(days, now) {
  const count = integer(days, 1n);
  if (count > 30n) throw Error("Expiry must be between 1 and 30 days.");
  return Number(now) + Number(count) * DAY;
}
export function localInput(timestamp) {
  const d = new Date(timestamp * 1000);
  return `${dayKey(timestamp)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
export function windowSlots(start, days) {
  const count = integer(days, 1n);
  if (count > 30n)
    throw Error("Delivery window must be between 1 and 30 days.");
  if (!Number.isSafeInteger(start)) throw Error("Choose a delivery start.");
  return Array.from({ length: Number(count) * 24 }, (_, id) => ({
    id,
    start: start + id * HOUR,
    end: start + (id + 1) * HOUR,
  }));
}
export function planCalendarMarkets(
  { start, days, expiry, grade, uri = "" },
  now,
) {
  const begin = Number(start),
    deadline = Number(expiry);
  const slots = windowSlots(begin, days);
  if (!Number.isSafeInteger(deadline) || deadline <= now || deadline >= begin)
    throw Error(
      "Exercise deadline must be in the future and before delivery begins.",
    );
  if (new Date(begin * 1000).getMinutes() !== 0 || begin % 60 !== 0)
    throw Error("Delivery must start on a whole local hour.");
  if (![0, 1, 2].includes(Number(grade)))
    throw Error("Choose grade A, B, or C.");
  return {
    expiry: deadline,
    start: begin,
    end: slots.at(-1).end,
    slots,
    args: [
      Number(grade),
      BigInt(deadline),
      slots.map((s) => BigInt(s.start)),
      uri,
    ],
  };
}
export function planCalendarMint(rows, slots, list) {
  if (!rows.length) throw Error("Select at least one hourly slot.");
  const seen = new Set();
  return rows.map((row) => {
    const slotIndex = integer(row.id);
    if (seen.has(slotIndex.toString()))
      throw Error("An hour was selected twice in this batch.");
    seen.add(slotIndex.toString());
    const slot = slots.find((s) => BigInt(s.id) === slotIndex);
    if (!slot)
      throw Error("This hour is no longer available. Refresh the market.");
    const akashProviderAddress = row.akashProviderAddress.trim();
    if (!akashProviderAddress) throw Error("Enter an Akash provider address for every selected hour.");
    const units = integer(row.units, 1n),
      strike = usd(row.strike),
      premium = usd(row.premium);
    if (strike <= 0n || premium <= 0n)
      throw Error("Strike and premium must be positive.");
    if (list && (premium >= 2n ** 72n || units > 16777215n))
      throw Error("Price or quantity exceeds the order book limit.");
    return {
      slotIndex,
      strike,
      premium,
      units,
      akashProviderAddress,
      start: slot.start,
      minted: false,
      listed: false,
      tokenId: null,
    };
  });
}
