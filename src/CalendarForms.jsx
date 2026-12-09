import React, { useState } from "react";
import HourlyCalendar from "./HourlyCalendar.jsx";
import {
  DAY,
  nextHour,
  localInput,
  windowSlots,
  slotLabel,
} from "./calendar-model.js";
import { explain, integer, money, usd } from "./chain.js";

export function MarketCalendar({
  timestamp,
  disabled,
  plan,
  onCreate,
  onReset,
}) {
  const [startText, setStartText] = useState(() =>
    localInput(plan?.start ?? nextHour(timestamp + DAY)),
  );
  const [expiryText, setExpiryText] = useState(() =>
    localInput(plan?.expiry ?? nextHour(timestamp + DAY) - 3600),
  );
  const [days, setDays] = useState(plan?.draft?.days ?? "1"),
    [grade, setGrade] = useState(plan?.draft?.grade ?? "0"),
    [uri, setUri] = useState(plan?.draft?.uri ?? "");
  const start = plan?.start ?? new Date(startText).getTime() / 1000;
  let slots = [];
  let windowError = "";
  try {
    slots = plan?.slots || windowSlots(start, days);
  } catch (error) {
    windowError = explain(error);
  }
  const end = slots.at(-1)?.end;
  const frozen = disabled || Boolean(plan);
  const chooseStart = (t) => {
    if (!Number.isFinite(t)) {
      setStartText("");
      return;
    }
    setStartText(localInput(t));
    setExpiryText(localInput(t - 3600));
  };
  return (
    <section className="card wide" aria-label="Create market calendar">
      <div className="card-heading">
        <h2>Create market</h2>
      </div>
      <form
        aria-label="Create market"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate({
            start,
            days,
            expiry: new Date(expiryText).getTime() / 1000,
            grade,
            uri,
          });
        }}
      >
        <fieldset disabled={disabled}>
          <div className="calendar-settings">
            <label>
              GPU configuration
              <input value="RTX 5090 · 32 GB VRAM" readOnly />
            </label>
            <label>
              Compute grade
              <select
                aria-label="Compute grade"
                value={grade}
                disabled={frozen}
                onChange={(e) => setGrade(e.target.value)}
              >
                {["A", "B", "C"].map((g, i) => (
                  <option key={g} value={i}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Window duration (days)
              <input
                aria-label="Window duration (days)"
                type="number"
                min="1"
                max="30"
                step="1"
                value={days}
                disabled={frozen}
                required
                onChange={(e) => setDays(e.target.value)}
              />
            </label>
          </div>
          <div className="fields">
            <label>
              Delivery window starts
              <input
                aria-label="Delivery window starts"
                type="datetime-local"
                step="3600"
                value={startText}
                disabled={frozen}
                required
                onChange={(e) =>
                  chooseStart(new Date(e.target.value).getTime() / 1000)
                }
              />
            </label>
            <label>
              Shared exercise deadline
              <input
                aria-label="Shared exercise deadline"
                type="datetime-local"
                value={expiryText}
                disabled={frozen}
                required
                onChange={(e) => setExpiryText(e.target.value)}
              />
            </label>
          </div>
          <HourlyCalendar
            title="Delivery calendar"
            anchor={Number.isFinite(start) ? start : nextHour(timestamp + DAY)}
            selected={(t) => t >= start && t < end}
            available={(t) => t > timestamp + 3600}
            disabled={frozen}
            detail={(t) =>
              t >= start && t < end ? "Included hour" : "Start window here"
            }
            toggle={chooseStart}
          />
          <label>
            Metadata URI (optional)
            <input
              aria-label="Metadata URI (optional)"
              value={uri}
              disabled={frozen}
              onChange={(e) => setUri(e.target.value)}
            />
          </label>
          <div className="calendar-submit">
            <div>
              <strong>{slots.length} hourly slots · 1 market</strong>
              <p>
                {end
                  ? `${slotLabel(start)} to ${slotLabel(end)}`
                  : windowError}
              </p>
            </div>
            <button disabled={!slots.length || plan?.done}>
              {plan?.done
                ? "Market created"
                : plan
                  ? "Resume market creation"
                  : "Create market"}
            </button>
          </div>
          {plan && (
            <div className="batch-status">
              <p>
                {plan.done
                  ? `Market: ${plan.address}`
                  : "Ready to submit."}
              </p>
              <button type="button" className="secondary" onClick={onReset}>
                Create another market
              </button>
            </div>
          )}
        </fieldset>
      </form>
    </section>
  );
}

export function MintCalendar({
  free = 0n,
  slots = [],
  timestamp,
  expired,
  disabled,
  hasBook,
  plan,
  onMint,
  onReset,
}) {
  const [picked, setPicked] = useState({}),
    [defaults, setDefaults] = useState({
      strike: "1",
      premium: "0.50",
      units: "1",
      akashProviderAddress: "",
    }),
    [list, setList] = useState(true);
  const frozen = disabled || Boolean(plan),
    listing = plan ? plan.list : list;
  const draft = slots
    .filter((s) => picked[s.id])
    .map((s) => ({ ...s, ...picked[s.id] }));
  const rows = plan
    ? plan.rows.map((r) => ({
        id: Number(r.slotIndex),
        start: r.start,
        strike: money(r.strike),
        premium: money(r.premium),
        units: r.units.toString(),
        akashProviderAddress: r.akashProviderAddress,
      }))
    : draft;
  let required = null;
  let collateralError = "";
  try {
    required = plan
      ? plan.rows.filter((r) => !r.minted).reduce((sum, r) => sum + r.premium * r.units, 0n)
      : rows.reduce((sum, r) => {
          const premium = usd(r.premium);
          const units = integer(r.units, 1n);
          if (premium <= 0n) throw Error("Premium must be greater than zero.");
          return sum + premium * units;
        }, 0n);
  } catch (error) {
    collateralError = explain(error);
  }
  const insufficient = required !== null && required > free;
  const patch = (id, k, value) =>
    setPicked((old) => ({ ...old, [id]: { ...old[id], [k]: value } }));
  const labels = {
    strike: "Strike",
    premium: "Premium",
    units: "Quantity",
    akashProviderAddress: "Akash provider address",
  };
  return (
    <section className="card wide" aria-label="Mint calendar">
      <div className="card-heading">
        <h2>Mint options</h2>
      </div>
      <form
        aria-label="Mint hourly options"
        onSubmit={(e) => {
          e.preventDefault();
          onMint(draft, list);
        }}
      >
        <fieldset disabled={disabled}>
          <HourlyCalendar
            title="Mint calendar"
            slotStarts={slots.map((s) => s.start)}
            anchor={slots[0]?.start || nextHour(timestamp)}
            disabled={frozen || expired}
            available={(t) => slots.some((s) => s.start === t)}
            selected={(t) => rows.some((r) => r.start === t)}
            detail={(t) => {
              const r = rows.find((r) => r.start === t);
              return r
                ? `Strike ${r.strike} · premium ${r.premium}`
                : "Set strike and premium";
            }}
            toggle={(t) => {
              const s = slots.find((s) => s.start === t);
              setPicked((old) => {
                const next = { ...old };
                if (next[s.id]) delete next[s.id];
                else next[s.id] = { ...defaults };
                return next;
              });
            }}
          />
          <div className="calendar-bulk">
            {["strike", "premium", "units"].map((k) => (
              <label key={k}>
                Default {labels[k].toLowerCase()}
                {k === "units" ? "" : " (USDC)"}
                <input
                  aria-label={`Default ${labels[k].toLowerCase()}`}
                  value={defaults[k]}
                  disabled={frozen}
                  onChange={(e) =>
                    setDefaults((old) => ({ ...old, [k]: e.target.value }))
                  }
                />
              </label>
            ))}
            <button
              type="button"
              className="secondary"
              disabled={frozen || !rows.length}
              onClick={() =>
                setPicked(
                  Object.fromEntries(rows.map((r) => [r.id, {
                    ...defaults,
                    akashProviderAddress: r.akashProviderAddress,
                  }])),
                )
              }
            >
              Apply defaults to selected hours
            </button>
          </div>
          <div className="calendar-bulk calendar-provider-bulk">
            <label>
              Default Akash provider address
              <input
                value={defaults.akashProviderAddress}
                disabled={frozen}
                placeholder="akash1…"
                onChange={(e) => setDefaults((old) => ({ ...old, akashProviderAddress: e.target.value }))}
              />
            </label>
            <button
              type="button"
              className="secondary"
              disabled={frozen || !rows.length || !defaults.akashProviderAddress.trim()}
              onClick={() => setPicked((old) => Object.fromEntries(
                Object.entries(old).map(([id, row]) => [id, {
                  ...row,
                  akashProviderAddress: defaults.akashProviderAddress.trim(),
                }]),
              ))}
            >
              Apply address to selected hours
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Delivery hour</th>
                  <th>Strike (USDC)</th>
                  <th>Premium (USDC)</th>
                  <th>Quantity</th>
                  <th>Akash provider address</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{slotLabel(r.start)}</td>
                    {Object.keys(labels).map((k) => (
                      <td key={k}>
                        <input
                          aria-label={`${labels[k]} for hour ${r.id}`}
                          inputMode={k === "units" ? "numeric" : k === "akashProviderAddress" ? "text" : "decimal"}
                          className={k === "akashProviderAddress" ? "provider-address-input" : undefined}
                          value={r[k]}
                          disabled={frozen}
                          required
                          onChange={(e) => patch(r.id, k, e.target.value)}
                        />
                      </td>
                    ))}
                    <td>
                      <button
                        type="button"
                        className="text-button"
                        disabled={frozen}
                        onClick={() =>
                          setPicked((old) => {
                            const next = { ...old };
                            delete next[r.id];
                            return next;
                          })
                        }
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && (
              <p className="empty">
                Select delivery hours to set strikes, premiums, and quantities.
              </p>
            )}
          </div>
          <label className="check-label">
            <input
              type="checkbox"
              aria-label="List minted options for sale"
              checked={listing}
              disabled={frozen}
              onChange={(e) => setList(e.target.checked)}
            />
            List for sale
          </label>
          <div className="calendar-submit">
            <div aria-label="Mint collateral">
              {collateralError ? (
                <p className="calendar-warning">{collateralError}</p>
              ) : (
                <strong>{money(required)} USDC required</strong>
              )}
              <p>Premium × quantity · Available: {money(free)} USDC</p>
              {insufficient && <p className="calendar-warning">Deposit {money(required - free)} USDC in Wallets.</p>}
            </div>
            <button
              disabled={
                expired || !rows.length || required === null || insufficient || (listing && !hasBook) || plan?.done
              }
            >
              {plan?.done
                ? "Batch complete"
                : plan
                  ? "Resume unfinished steps"
                  : listing
                    ? "Mint and list selected options"
                    : "Mint selected options"}
            </button>
          </div>
          {listing && !hasBook && (
            <p className="calendar-warning">
              Connect an order book to list options.
            </p>
          )}
          {expired && (
            <p className="calendar-warning">
              Market expired.
            </p>
          )}
          {plan && (
            <div className="batch-status">
              <p>
                {plan.rows.filter((r) => r.minted).length} / {plan.rows.length}{" "}
                hours minted ·{" "}
                {plan.list
                  ? plan.rows.every((r) => r.listed)
                    ? "Listing submitted"
                    : "Listing pending"
                  : "Mint only"}
                
              </p>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  onReset();
                  setPicked({});
                }}
              >
                Start a new mint batch
              </button>
            </div>
          )}
        </fieldset>
      </form>
    </section>
  );
}
