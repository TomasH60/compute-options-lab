import React, { useEffect, useMemo, useState } from "react";
import { money, same, explain } from "./chain.js";
import { slotLabel } from "./calendar-model.js";
import { readOptionChain, filterChain, depthLevels } from "./option-chain.js";
const date = (t) =>
  new Date(t * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  });
export function OptionChain({
  connection,
  data,
  account,
  option,
  token,
  busy,
  onSelect,
  onClearSelection,
}) {
  const [result, setResult] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const [expiry, setExpiry] = useState(""),
    [grade, setGrade] = useState("all"),
    [slot, setSlot] = useState(""),
    [liquid, setLiquid] = useState(false);
  const marketsKey = JSON.stringify(data?.markets || []);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let stopped = false;
    setResult(null);
    setError("");
    if (!connection || !data) {
      setLoading(false);
      return;
    }
    setLoading(true);
    readOptionChain(
      connection,
      JSON.parse(marketsKey),
      account,
      data.block,
      data.timestamp,
      () => stopped,
    )
      .then((rows) => {
        if (!stopped) setResult({ rows, block: data.block });
      })
      .catch((e) => {
        if (!stopped) setError(explain(e));
      })
      .finally(() => {
        if (!stopped) setLoading(false);
      });
    return () => {
      stopped = true;
    };
  }, [connection, marketsKey, account, data?.block, data?.timestamp, reload]);
  const rows = result?.rows || [];
  const expiries = useMemo(
    () =>
      [...new Set((data?.markets || []).map((m) => m.expiry))].sort(
        (a, b) => a - b,
      ),
    [marketsKey],
  );
  const selectedExpiry = data?.markets.find((m) =>
    same(m.address, option),
  )?.expiry;
  useEffect(() => {
    if (selectedExpiry) {
      setExpiry(String(selectedExpiry));
      setSlot("");
    }
  }, [selectedExpiry]);
  const chosenExpiry = expiries.includes(Number(expiry))
    ? expiry
    : String(expiries[0] || "");
  const scoped = rows.filter(
    (r) =>
      r.expiry === Number(chosenExpiry) &&
      (grade === "all" || r.grade === Number(grade)),
  );
  const slots = [...new Set(scoped.map((r) => r.start))].sort((a, b) => a - b);
  const selectedOffer = scoped.find((row) => same(row.market, option) && String(row.id) === token);
  const chosenSlot = slots.includes(Number(slot))
    ? slot
    : String(selectedOffer?.start ?? slots[0] ?? "");
  const visible = filterChain(rows, chosenExpiry, grade, chosenSlot, liquid);
  const pick = (row) => onSelect(row.market, String(row.id));
  return (
    <section className="option-chain wide" aria-label="Compute option chain">
      <div className="chain-top">
        <div>
          <h2>Option chain</h2>
        </div>
        <div className="chain-feed">
          <strong>
            {loading
              ? "Loading quotes"
              : error
                ? "Quotes unavailable"
                : result
                  ? `Block ${result.block}`
                  : "Connect to Anvil"}
          </strong>
          <span>On-chain snapshot · Refresh to update</span>
        </div>
      </div>
      <div className="expiry-tabs" role="group" aria-label="Chain expiries">
        {expiries.map((e) => (
          <button
            type="button"
            key={e}
            aria-pressed={String(e) === chosenExpiry}
            className={String(e) === chosenExpiry ? "chosen" : ""}
            onClick={() => {
              if (String(e) === chosenExpiry) return;
              setExpiry(String(e));
              setSlot("");
              onClearSelection();
            }}
          >
            <strong>{date(e)}</strong>
            <span>
              {e <= data.timestamp
                ? "Expired"
                : `${Math.ceil((e - data.timestamp) / 86400)}d to expiry`}
            </span>
          </button>
        ))}
      </div>
      <div className="slot-tabs" role="group" aria-label="Delivery slots">
        {slots.map((t) => (
          <button
            type="button"
            key={t}
            data-slot={t}
            aria-pressed={String(t) === chosenSlot}
            className={String(t) === chosenSlot ? "chosen" : ""}
            onClick={() => {
              if (String(t) === chosenSlot) return;
              setSlot(String(t));
              onClearSelection();
            }}
          >{slotLabel(t)}</button>
        ))}
        {!slots.length && <span className="chain-message">No minted slots for this expiry.</span>}
      </div>
      <div className="chain-filters">
        <label>
          Grade
          <select
            aria-label="Chain grade"
            value={grade}
            onChange={(e) => {
              setGrade(e.target.value);
              setSlot("");
              onClearSelection();
            }}
          >
            <option value="all">All grades</option>
            {["A", "B", "C"].map((g, i) => (
              <option key={g} value={i}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="chain-toggle">
          <input
            type="checkbox"
            checked={liquid}
            onChange={(e) => {
              setLiquid(e.target.checked);
              onClearSelection();
            }}
          />
          Only open quotes
        </label>
        <span className="chain-count">{visible.length} offers</span>
      </div>
      <p className="chain-mobile-hint">
        Scroll the quote table horizontally to compare prices.
      </p>
      <div className="chain-legend">
        <span>STRIKE</span>
        <span className="chain-bid-label">BID · buyers</span>
        <span className="chain-ask-label">ASK · sellers</span>
      </div>
      {loading ? (
        <p className="chain-message" aria-live="polite">
          Loading option quotes across markets…
        </p>
      ) : error ? (
        <div className="chain-message" role="alert">
          {error}{" "}
          <button
            className="secondary small"
            onClick={() => setReload((n) => n + 1)}
          >
            Retry quotes
          </button>
        </div>
      ) : (
        <div className="chain-scroll">
          <table aria-label="Option chain quotes">
            <thead>
              <tr>
                <th>Option</th>
                <th>Delivery hour</th>
                <th className="strike-column">Strike (USDC)</th>
                <th>Akash rate (uact/block)</th>
                <th>Grade</th>
                <th>Bid size</th>
                <th>Bid</th>
                <th>Ask</th>
                <th>Ask size</th>
                <th>Spread</th>
                <th>Wallet units</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const active =
                  same(row.market, option) && String(row.id) === token;
                const state = !row.registered
                  ? "Unregistered"
                  : !row.open
                    ? "Closed"
                    : !row.configured
                      ? "Unconfigured"
                      : "";
                return (
                  <tr
                    key={row.key}
                    data-series={row.key}
                    className={`${active ? "chain-selected " : ""}${!row.open ? "chain-closed" : ""}`}
                    aria-selected={active}
                  >
                    <td title={row.market}>#{row.id}</td>
                    <td>{date(row.start)}</td>
                    <td className="strike-column">
                      <button
                        className="chain-price"
                        disabled={busy}
                        aria-label={`Select strike ${row.key}`}
                        onClick={() => pick(row)}
                      >
                        {money(row.strike)}
                      </button>
                    </td>
                    <td>{row.akashRateScaled == null ? "—" : money(row.akashRateScaled)}</td>
                    <td title={`${row.market} · #${row.id}${state ? ` · ${state}` : ""}`}>{"ABC"[row.grade]}</td>
                    <td className="bid-cell">
                      {row.bid ? String(row.bidSize) : "—"}
                    </td>
                    <td className="bid-cell">
                      <button
                        className="chain-price"
                        disabled={busy}
                        aria-label={`Select bid ${row.key}`}
                        onClick={() => pick(row)}
                      >
                        {row.bid ? money(row.bid) : "—"}
                      </button>
                    </td>
                    <td className="ask-cell">
                      <button
                        className="chain-price"
                        disabled={busy}
                        aria-label={`Select ask ${row.key}`}
                        onClick={() => pick(row)}
                      >
                        {row.ask ? money(row.ask) : "—"}
                      </button>
                    </td>
                    <td className="ask-cell">
                      {row.ask ? String(row.askSize) : "—"}
                    </td>
                    <td>
                      {row.bid && row.ask ? money(row.ask - row.bid) : "—"}
                    </td>
                    <td>{String(row.balance)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!visible.length && (
            <p className="chain-message">
              {!connection
                ? "Connect to a deployment to view its chain."
                : !expiries.length
                  ? "Create option markets to populate the chain."
                  : "No offers match these filters."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
export function DepthLadder({ orders, token }) {
  const bids = depthLevels(orders, 0),
    asks = depthLevels(orders, 1);
  const total = bids
    .concat(asks)
    .reduce((max, r) => (r.size > max ? r.size : max), 1n);
  return (
    <div className="depth-ladder" aria-label={`Price depth for token ${token}`}>
      <table>
        <thead>
          <tr>
            <th>Bid units</th>
            <th>Bid price</th>
            <th>Ask price</th>
            <th>Ask units</th>
          </tr>
        </thead>
        <tbody>
          {Array.from(
            { length: Math.max(bids.length, asks.length) },
            (_, i) => (
              <tr key={i}>
                <td
                  className="depth-bid"
                  style={{
                    "--depth": `${Number(((bids[i]?.size || 0n) * 10000n) / total) / 100}%`,
                  }}
                >
                  {bids[i] ? String(bids[i].size) : "—"}
                </td>
                <td className="buy">{bids[i] ? money(bids[i].price) : "—"}</td>
                <td className="sell">{asks[i] ? money(asks[i].price) : "—"}</td>
                <td
                  className="depth-ask"
                  style={{
                    "--depth": `${Number(((asks[i]?.size || 0n) * 10000n) / total) / 100}%`,
                  }}
                >
                  {asks[i] ? String(asks[i].size) : "—"}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      {!bids.length && !asks.length && (
        <p className="empty">No resting orders for this token.</p>
      )}
    </div>
  );
}
