import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Wallet,
  getAddress,
  formatEther,
  parseEther,
  isAddress,
  toQuantity,
  Interface,
  encodeBytes32String,
  decodeBytes32String,
  isHexString,
  ZeroHash,
} from "ethers";
import {
  abis,
  connect,
  contract,
  snapshot,
  readPositionRoles,
  readWalletClaims,
  money,
  usd,
  same,
  short,
  json,
  integer,
  explain,
  requireAnvil,
} from "./chain.js";
import { MarketCalendar, MintCalendar } from "./CalendarForms.jsx";
import { planCalendarMarkets, planCalendarMint } from "./calendar-model.js";
import {
  createCalendarMarkets,
  mintCalendarOptions,
} from "./calendar-actions.js";
import { OptionChain, DepthLadder } from "./OptionChain.jsx";
import "./style.css";

const storageKey = "compute-options-lab-v1";
function saved() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    return {};
  }
}
const initial = saved();
const tabs = [
  "Overview",
  "Wallets",
  "Markets",
  "Order book",
  "Positions",
  "Contract console",
];
const date = (s) => new Date(Number(s) * 1000).toLocaleString();
const optionHeaders = ["Option", "Delivery hour", "Strike (USDC)", "Akash rate (uact/block)"];

function OptionTermsCells({ tokenId, start, strike, akashRateScaled }) {
  return (
    <>
      <td>#{String(tokenId)}</td>
      <td>{start == null ? "—" : date(start)}</td>
      <td>{strike == null ? "—" : money(strike)}</td>
      <td>{akashRateScaled == null ? "—" : money(akashRateScaled)}</td>
    </>
  );
}
const field = (name, label, value = "", extra = {}) => ({
  name,
  label,
  value,
  ...extra,
});
function Address({ value }) {
  return <code title={value}>{value || "Not connected"}</code>;
}
function Card({ title, subtitle, children, wide = false }) {
  return (
    <section className={`card ${wide ? "wide" : ""}`}>
      <div className="card-heading">
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}
function PositionSections({ connection, account, markets, block, provider, renderHoldings }) {
  const [roles, setRoles] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setError("");
    readPositionRoles(connection, account, markets, block, () => cancelled)
      .then((result) => { if (!cancelled) setRoles(result); })
      .catch((e) => { if (!cancelled) setError(explain(e)); });
    return () => { cancelled = true; };
  }, [connection, account, markets, block]);

  if (error) return <p className="notice error wide" role="alert">{error}</p>;
  if (!roles) return <p className="hint" role="status">Checking wallet…</p>;
  return (
    <>
      {roles.provider && provider}
      {renderHoldings(roles.tenant)}
    </>
  );
}
function ClaimsCard({ connection, account, market, data, busy, onBind }) {
  const [claims, setClaims] = useState(null);
  const [error, setError] = useState("");
  const [bindingId, setBindingId] = useState(null);
  const [bindingJson, setBindingJson] = useState("");
  const block = data?.block;
  const ready = Boolean(connection && account && market && block !== undefined);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    readWalletClaims(connection, account, market, block, () => cancelled)
      .then((result) => { if (!cancelled) setClaims(result); })
      .catch((e) => { if (!cancelled) setError(`Could not load claims: ${explain(e)}`); });
    return () => { cancelled = true; };
  }, [ready, connection, account, market, block]);

  const options = new Map((data?.series || []).map((s) => [String(s.id), s]));
  return (
    <Card title="Claims" wide>
      {error ? <p className="notice error" role="alert">{error}</p> : (ready && !claims) ? (
        <p className="empty" role="status">Loading claims…</p>
      ) : (
        <Table
          headers={[...optionHeaders, "Claim", "Your role", "Akash tenant address", "Akash provider address", "Status", "Deployment binding"]}
          empty={!ready ? "Select a market to view claims." : !claims.length ? "No claims for this wallet in this market." : ""}
        >
          {claims?.map(({ id, claim, confirmed, binding }) => {
            const tenant = same(claim.exerciser, account);
            const provider = same(claim.provider, account);
            const offer = options.get(String(claim.tokenId));
            const status = confirmed ? "Delivery confirmed" : offer && data.timestamp >= offer.end
              ? "Awaiting confirmation" : "Pending delivery";
            return (
              <tr key={String(id)}>
                <OptionTermsCells
                  tokenId={claim.tokenId}
                  start={offer?.start}
                  strike={claim.strike}
                  akashRateScaled={claim.akashRateScaled}
                />
                <td>#{String(id)}</td>
                <td>{tenant && provider ? "Tenant & provider" : tenant ? "Tenant" : "Provider"}</td>
                <td><code>{claim.akashTenantAddress}</code></td>
                <td><code>{claim.akashProviderAddress}</code></td>
                <td>{status}</td>
                <td>{binding?.dseq
                  ? <span title={binding.manifestHash}>{decodeBytes32String(binding.network)} · {String(binding.dseq)} / {String(binding.gseq)}</span>
                  : binding && tenant && !confirmed && offer && data.timestamp < offer.start
                    ? <button className="small secondary" disabled={busy} onClick={() => {
                        setBindingId(id);
                        setBindingJson("");
                      }}>Bind deployment</button>
                    : "—"}</td>
              </tr>
            );
          })}
        </Table>
      )}
      {bindingId !== null && (
        <form aria-label="Bind claim deployment" onSubmit={(event) => {
          event.preventDefault();
          onBind(bindingId, bindingJson);
        }}>
          <label>
            Deployment binding JSON for claim #{String(bindingId)}
            <textarea required value={bindingJson} onChange={(event) => setBindingJson(event.target.value)} />
          </label>
          <p>Paste the output of <code>leasefi lease prepare</code> for this claim.</p>
          <button type="submit" disabled={busy}>Confirm binding</button>
          <button type="button" className="secondary" onClick={() => setBindingId(null)}>Cancel</button>
        </form>
      )}
    </Card>
  );
}
function Form({
  title,
  fields = [],
  action,
  onSubmit,
  disabled,
  children,
  secondary = false,
}) {
  return (
    <form
      aria-label={title || action}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(Object.fromEntries(new FormData(e.currentTarget)));
      }}
    >
      <fieldset disabled={disabled}>
        {title && <h3>{title}</h3>}
        <div className="fields">
          {fields.map((f) => (
            <label key={f.name}>
              {f.label}
              {f.options ? (
                <select
                  aria-label={f.label}
                  name={f.name}
                  defaultValue={f.value}
                >
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.multiline ? (
                <textarea
                  aria-label={f.label}
                  name={f.name}
                  defaultValue={f.value}
                  required={!f.optional}
                  rows={f.rows || 3}
                />
              ) : (
                <input
                  aria-label={f.label}
                  name={f.name}
                  type={f.type || "text"}
                  defaultValue={f.value}
                  placeholder={f.placeholder}
                  required={!f.optional}
                  step={f.step}
                  min={f.min}
                  list={f.list}
                />
              )}
            </label>
          ))}
        </div>
        {children}
        <button className={secondary ? "secondary" : ""} type="submit">
          {action}
        </button>
      </fieldset>
    </form>
  );
}
function ExerciseDialog({ strike, busy, error, onSubmit, onCancel }) {
  const dialog = useRef(null);
  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="exercise-dialog"
      aria-labelledby="exercise-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id="exercise-dialog-title">Exercise option</h2>
      <p>Strike: {money(strike)} USDC. The Akash address is public on-chain.</p>
      <Form
        fields={[field("akashTenantAddress", "Akash wallet address", "", { placeholder: "akash1…" })]}
        action="Confirm exercise"
        disabled={busy}
        onSubmit={onSubmit}
      />
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      {error && <p className="notice error" role="alert">{error}</p>}
    </dialog>
  );
}
function Table({ headers, children, empty }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <p className="empty">{empty}</p>}
    </div>
  );
}
function sample(p) {
  if (p.baseType === "array") return [sample(p.arrayChildren)];
  if (p.baseType === "tuple") return p.components.map(sample);
  if (p.type === "address") return "0x0000000000000000000000000000000000000000";
  if (p.type === "bool") return false;
  if (p.type.startsWith("bytes"))
    return p.type === "bytes"
      ? "0x"
      : "0x" + "00".repeat(Number(p.type.slice(5)));
  if (p.type === "string") return "";
  return "0";
}
function Console({ c, account, option, busy, run, send }) {
  const [kind, setKind] = useState("registry");
  const funcs = new Interface(abis[kind]).fragments
    .filter((f) => f.type === "function")
    .sort((a, b) => a.name.localeCompare(b.name));
  const [signature, setSignature] = useState("OWNER()");
  const fn =
    funcs.find((f) => f.format("sighash") === signature) ||
    funcs.find(
      (f) => ["view", "pure"].includes(f.stateMutability) && !f.inputs.length,
    ) ||
    funcs[0];
  const [args, setArgs] = useState("[]");
  const [result, setResult] = useState("");
  useEffect(() => {
    setArgs(json(fn.inputs.map(sample)));
    setResult("");
  }, [kind, fn.format("sighash")]);
  const read = ["view", "pure"].includes(fn.stateMutability);
  return (
    <Card
      title="Every contract function"
                subtitle="Raw base units. Quote large integers as strings."
      wide
    >
      <div className="fields">
        <label>
          Contract
          <select
            aria-label="Console contract"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setSignature("");
            }}
          >
            {Object.keys(abis).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          Function
          <select
            aria-label="Console function"
            value={fn.format("sighash")}
            onChange={(e) => setSignature(e.target.value)}
          >
            {funcs.map((f) => (
              <option key={f.format("sighash")} value={f.format("sighash")}>
                {f.name} · {f.stateMutability}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mono signature">{fn.format("full")}</p>
      <label>
        Arguments as a JSON array
        <textarea
          aria-label="Console arguments"
          rows="7"
          value={args}
          onChange={(e) => setArgs(e.target.value)}
        />
      </label>
      <div className="button-row">
        <button
          disabled={busy || !c || !account}
          onClick={() =>
            run(
              read ? "Read contract" : "Simulate call",
              async () => {
                const parsed = JSON.parse(args);
                if (!Array.isArray(parsed))
                  throw Error("Arguments must be a JSON array.");
                const value = await contract(c, kind, option, account)
                  .getFunction(fn.format("sighash"))
                  .staticCall(...parsed);
                setResult(
                  value === undefined ? "Call succeeded." : json(value),
                );
              },
              false,
            )
          }
        >
          {read ? "Read" : "Simulate"}
        </button>
        {!read && (
          <button
            disabled={busy || !c || !account}
            className="secondary"
            onClick={() =>
              run(`Call ${fn.name}`, async () => {
                const parsed = JSON.parse(args);
                if (!Array.isArray(parsed))
                  throw Error("Arguments must be a JSON array.");
                const receipt = await send(kind, fn.format("sighash"), parsed);
                setResult(`Confirmed in block ${receipt.blockNumber}`);
              })
            }
          >
            Send transaction
          </button>
        )}
      </div>
      {result && <pre aria-label="Console result">{result}</pre>}
    </Card>
  );
}
function App() {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("compute-options-theme");
    return saved === "dark" || saved === "light" ? saved
      : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("compute-options-theme", theme);
  }, [theme]);
  const [tab, setTab] = useState("Overview");
  const [rpc, setRpc] = useState(initial.rpc || "http://127.0.0.1:8545");
  const [registry, setRegistry] = useState(initial.registry || "");
  const [c, setC] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [custom, setCustom] = useState(initial.custom || []);
  const [labels, setLabels] = useState(initial.labels || {});
  const [account, setAccount] = useState("");
  const [option, setOption] = useState("");
  const [token, setToken] = useState("");
  const [exerciseRequest, setExerciseRequest] = useState(null);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [logs, setLogs] = useState([]);
  const [calendarPlans, setCalendarPlans] = useState({});
  const lock = useRef(false),
    generation = useRef(0),
    connection = useRef(null);
  const append = (label, detail, status = "ok") =>
    setLogs((rows) =>
      [
        {
          id: crypto.randomUUID(),
          time: new Date().toLocaleTimeString(),
          label,
          detail,
          status,
        },
        ...rows,
      ].slice(0, 60),
    );
  const refresh = async (conn = c, wallet = account, market = option) => {
    if (!conn) return;
    const requestId = ++generation.current;
    const next = await snapshot(conn, wallet, market);
    if (requestId !== generation.current) return;
    setData(next);
  };
  const run = async (label, task, reload = true) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setError("");
    try {
      await task();
      if (reload && c) {
        try {
          await refresh();
        } catch (e) {
          setError(`Action completed, but refresh failed: ${explain(e)}`);
        }
      }
    } catch (e) {
      const message = explain(e);
      setError(message);
      append(label, message, "error");
      // A multi-transaction action can fail after earlier steps confirmed.
      if (reload && c) {
        try {
          await refresh();
        } catch (refreshError) {
          setError(`${message} Refresh failed: ${explain(refreshError)}`);
        }
      }
    } finally {
      lock.current = false;
      setBusy("");
    }
  };
  const open = async (url = rpc, address = registry) => {
    const next = await connect(url, address);
    try {
      const wallets = (await next.provider.send("eth_accounts", [])).map(
        getAddress,
      );
      const who = wallets[0] || "";
      const first = await snapshot(next, who, "");
      generation.current++;
      connection.current?.provider.destroy();
      connection.current = next;
      setC(next);
      setAccounts(wallets);
      setAccount(who);
      setData(first);
      setOption(first.option);
      setToken("");
      setCalendarPlans({});
      setRpc(url);
      setRegistry(address);
      append("Connected to Anvil", `Chain ${next.chainId} · ${short(address)}`);
    } catch (e) {
      next.provider.destroy();
      throw e;
    }
  };
  useEffect(() => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ rpc, registry, custom, labels }),
    );
  }, [rpc, registry, custom, labels]);
  useEffect(() => () => connection.current?.provider.destroy(), []);
  useEffect(() => {
    if (!c) return;
    refresh().catch((e) => setError(explain(e)));
  }, [c, account, option]);
  const send = async (kind, method, args = [], market = option) => {
    if (!c || !account) throw Error("Connect and select a wallet first.");
    await requireAnvil(c.provider);
    const tx = await contract(c, kind, market, account).getFunction(method)(
      ...args,
    );
    append(method, tx.hash, "pending");
    let receipt;
    try {
      receipt = await tx.wait();
    } catch (error) {
      setLogs((rows) =>
        rows.map((row) =>
          row.detail === tx.hash ? { ...row, status: "error" } : row,
        ),
      );
      throw error;
    }
    setLogs((rows) =>
      rows.map((row) =>
        row.detail === tx.hash ? { ...row, status: "ok" } : row,
      ),
    );
    // Decode all receipt logs, including fills and failed-to-rest orders.
    for (const log of receipt.logs)
      for (const abi of Object.values(abis)) {
        try {
          const event = new Interface(abi).parseLog(log);
          if (
            event &&
            ![
              "Transfer",
              "Approval",
              "TransferSingle",
              "ApprovalForAll",
            ].includes(event.name)
          ) {
            append(event.name, json(event.args));
            break;
          }
        } catch {
          /* Other contract's event. */
        }
      }
    return receipt;
  };
  const approve = async (spender, amount) => {
    const existing = await contract(c, "usdc").allowance(account, spender);
    if (existing < amount) await send("usdc", "approve", [spender, amount]);
  };
  const approveOptions = async () => {
    if (
      !(await contract(c, "option", option).isApprovedForAll(
        account,
        c.addresses.book,
      ))
    )
      await send("option", "setApprovalForAll", [c.addresses.book, true]);
  };
  const wallets = [...new Set([...accounts, ...custom])];
  const label = (a) =>
    labels[a.toLowerCase()] ||
    `Wallet ${wallets.findIndex((w) => same(w, a)) + 1}`;
  const selected = data?.markets.find((m) => same(m.address, option));
  const series = same(data?.option, option)
    ? data.series.find((s) => String(s.id) === token)
    : undefined;
  const expired = selected && data.timestamp >= selected.expiry;
  const disabled = Boolean(busy || !c || !account);
  const marketDisabled = disabled || !option || !same(data?.option, option);
  const bookDisabled = marketDisabled || !c?.addresses.book;
  const tradeDisabled = bookDisabled || !series || expired;
  const orderFields = [
    field("side", "Side", "0", {
      options: [
        { value: "0", label: "Buy" },
        { value: "1", label: "Sell" },
      ],
    }),
    field("quantity", "Quantity", "1"),
  ];
  const myPositions = (data?.positions || []).filter((p) => same(p.provider, account));
  const offersById = new Map((data?.series || []).map((offer) => [offer.id, offer]));
  const myOrders = (data?.orders || []).filter((o) => same(o.maker, account));
  const myHoldings = (data?.series || []).map((s) => {
    const pending = myOrders.filter((o) => o.isNFT && String(o.tokenId) === String(s.id) && o.claimable > 0n);
    return {...s, pending, claimable: pending.reduce((sum, o) => sum + o.claimable, 0n)};
  }).filter((s) => s.balance > 0n || s.claimable > 0n);
  const liveOrders = (data?.orders || []).filter(
    (o) => String(o.tokenId) === token && o.remaining > 0n,
  );
  const trade = (type, v) =>
    run(
      type === "limit" ? "Place limit order" : "Fill market order",
      async () => {
        const side = Number(v.side),
          quantity = integer(v.quantity, 1n);
        if (quantity > 16777215n) throw Error("Quantity exceeds uint24.");
        if (!series?.tick)
          throw Error("Configure this token ID before trading.");
        const price = usd(v.price || v.totalCost);
        if (price < 0n || (type === "limit" && price === 0n))
          throw Error("Enter a valid price or cost bound.");
        if (type === "limit" && price % series.tick)
          throw Error(
            `Price must be a multiple of ${money(series.tick)} USDC.`,
          );
        if (!side)
          await approve(
            c.addresses.book,
            type === "limit" ? price * quantity : price,
          );
        else await approveOptions();
        const base = { side, option, tokenId: integer(token), quantity };
        await send(
          "book",
          type === "limit" ? "limitOrders" : "marketOrder",
          type === "limit"
            ? [[{ ...base, price }]]
            : [{ ...base, totalCost: price }],
        );
      },
    );
  return (
    <div className="shell">
      <aside>
        <nav>
          {tabs.map((t) => (
            <button
              key={t}
              className={tab === t ? "active" : ""}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className={c ? "connected" : ""}>
            {c ? `Anvil · chain ${c.chainId}` : "Not connected"}
          </span>
        </div>
      </aside>
      <main>
        <header>
          <div>
            <h1>{tab}</h1>
          </div>
          <div className="header-actions">
            <button
              className="secondary"
              aria-label="Dark mode"
              aria-pressed={theme === "dark"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >{theme === "dark" ? "Light mode" : "Dark mode"}</button>
            <label>
              Active wallet
              <select
                aria-label="Active wallet"
                value={account}
                disabled={Boolean(busy || !c)}
                onChange={(e) => setAccount(e.target.value)}
              >
                {!wallets.length && <option value="">Connect to Anvil</option>}
                {wallets.map((a) => (
                  <option key={a} value={a}>
                    {label(a)} · {short(a)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="secondary"
              disabled={!c || Boolean(busy)}
              onClick={() => run("Refresh", () => refresh(), false)}
            >
              Refresh
            </button>
          </div>
        </header>
        <datalist id="wallet-addresses">
          {wallets.map((a) => (
            <option key={a} value={a}>
              {label(a)}
            </option>
          ))}
        </datalist>
        {error && !exerciseRequest && (
          <div className="notice error" role="alert">
            <span>{error}</span>
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              ×
            </button>
          </div>
        )}
        {busy && (
          <div className="notice progress" role="status">
            {busy}…
          </div>
        )}
        <div className="stats">
          <div>
            <span>Wallet USDC</span>
            <strong>{data ? money(data.usdc) : "—"}</strong>
          </div>
          <div>
            <span>Available collateral</span>
            <strong>{data ? money(data.free) : "—"} <small>USDC</small></strong>
          </div>
          <div>
            <span>Locked collateral</span>
            <strong>
              {data ? money(data.lockedPremiums) : "—"} <small>USDC</small>
            </strong>
          </div>
          <div>
            <span>Wallet ETH</span>
            <strong>
              {data ? Number(formatEther(data.eth)).toFixed(4) : "—"}
            </strong>
          </div>
          <div>
            <span>Chain time · block {data?.block ?? "—"}</span>
            <strong className="timestamp">
              {data ? date(data.timestamp) : "Connect to begin"}
            </strong>
          </div>
        </div>
        {!c && tab !== "Overview" && (
          <div className="notice">
            Connect to your deployment in Overview to use these actions.
          </div>
        )}
        {[
          "Markets",
          "Order book",
          "Positions",
          "Contract console",
        ].includes(tab) && (
          <div className="selection">
            <label>
              Option market
              <select
                aria-label="Option market"
                value={option}
                disabled={Boolean(busy)}
                onChange={(e) => {
                  setOption(e.target.value);
                  setToken("");
                }}
              >
                <option value="">{data?.markets.length ? "Select market" : "No markets yet"}</option>
                {data?.markets.map((m, i) => (
                  <option key={m.address} value={m.address}>
                    Market {i + 1} · Grade {"ABC"[m.grade]} · {short(m.address)}
                    {data.timestamp >= m.expiry ? " · expired" : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div className="grid">
          {tab === "Overview" && (
            <>
              <Card
                title="Connect your deployment"
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    run("Connect", () => open(), false);
                  }}
                >
                  <fieldset disabled={Boolean(busy)}>
                    <label>
                      Anvil RPC
                      <input
                        aria-label="Anvil RPC"
                        value={rpc}
                        onChange={(e) => setRpc(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      Registry address
                      <input
                        aria-label="Registry address"
                        value={registry}
                        onChange={(e) => setRegistry(e.target.value)}
                        placeholder="0x…"
                        required
                      />
                    </label>
                    <div className="button-row">
                      <button>Connect</button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          run(
                            "Find deployment",
                            async () => {
                              const response = await fetch("/api/deployment");
                              if (!response.headers.get("content-type")?.includes("application/json")) {
                                throw Error("Deployment discovery is available from the Vite dev server.");
                              }
                              const deployment = await response.json();
                              if (!response.ok) throw Error(deployment.message);
                              setRegistry(deployment.registry);
                            },
                            false,
                          )
                        }
                      >
                        Find local deployment
                      </button>
                    </div>
                  </fieldset>
                </form>
              </Card>
              <Card title="Contracts" wide>
                <div className="contracts">
                  {["registry", "usdc", "vault", "book"].map((k) => (
                    <div key={k}>
                      <span>{k}</span>
                      <Address value={c?.addresses[k]} />
                    </div>
                  ))}
                </div>
                {c && !c.addresses.book && <p>No order book connected.</p>}
              </Card>
              <Card
                title="Registry administration"
                subtitle="Owner only · one-time connection"
              >
                <Form
                  title="Connect order book"
                  fields={[field("book", "Order book proxy address")]}
                  action="Connect order book"
                  disabled={
                    disabled ||
                    !same(c?.owner, account) ||
                    Boolean(c?.addresses.book)
                  }
                  onSubmit={(v) =>
                    run("Connect order book", () =>
                      send("registry", "setOrderBook", [v.book]),
                    )
                  }
                />
              </Card>
              <Card
                title="Anvil time controls"
                subtitle="Affects all markets on this node."
              >
                <Form
                  fields={[field("seconds", "Advance by seconds", "3600")]}
                  action="Advance time and mine"
                  disabled={disabled}
                  onSubmit={(v) =>
                    run("Advance chain time", async () => {
                      await requireAnvil(c.provider);
                      const seconds = integer(v.seconds, 1n);
                      if (seconds > BigInt(Number.MAX_SAFE_INTEGER))
                        throw Error("Time increment is too large.");
                      await c.provider.send("evm_increaseTime", [
                        Number(seconds),
                      ]);
                      await c.provider.send("evm_mine", []);
                      append("Advanced time", `${seconds} seconds`);
                    })
                  }
                />
              </Card>
            </>
          )}
          {tab === "Wallets" && (
            <>
              <Card
                title="Wallet details"
              >
                <Address value={account} />
                <Form
                  key={account}
                  fields={[
                    field(
                      "label",
                      "Wallet label",
                      account ? label(account) : "",
                    ),
                  ]}
                  action="Save label"
                  disabled={disabled}
                  onSubmit={(v) =>
                    setLabels((old) => ({
                      ...old,
                      [account.toLowerCase()]: v.label,
                    }))
                  }
                />
                <div className="button-row">
                  <button
                    className="secondary"
                    disabled={disabled}
                    onClick={() =>
                      run(
                        "Create test wallet",
                        async () => {
                          await requireAnvil(c.provider);
                          const address = Wallet.createRandom().address;
                          await c.provider.send("anvil_impersonateAccount", [
                            address,
                          ]);
                          setCustom((v) => [...v, address]);
                          setAccount(address);
                          append("Created local wallet", address);
                        },
                        false,
                      )
                    }
                  >
                    Create test wallet
                  </button>
                </div>
              </Card>
              <Card title="Wallet controls">
                <Form
                  title="Use an address"
                  fields={[
                    field("address", "Address to unlock", "", {
                      list: "wallet-addresses",
                    }),
                  ]}
                  action="Unlock on Anvil"
                  disabled={disabled}
                  onSubmit={(v) =>
                    run(
                      "Unlock wallet",
                      async () => {
                        if (!isAddress(v.address))
                          throw Error("Invalid address.");
                        v.address = getAddress(v.address);
                        await requireAnvil(c.provider);
                        await c.provider.send("anvil_impersonateAccount", [
                          v.address,
                        ]);
                        if (!wallets.some((a) => same(a, v.address)))
                          setCustom((rows) => [...rows, v.address]);
                        setAccount(v.address);
                        append("Unlocked wallet", v.address);
                      },
                      false,
                    )
                  }
                />
                <Form
                  title="Gas balance"
                  fields={[field("eth", "ETH balance", "100")]}
                  action="Set ETH balance"
                  disabled={disabled}
                  onSubmit={(v) =>
                    run("Fund gas", async () => {
                      await requireAnvil(c.provider);
                      const amount = parseEther(v.eth);
                      if (amount < 0n)
                        throw Error("Balance cannot be negative.");
                      await c.provider.send("anvil_setBalance", [
                        account,
                        toQuantity(amount),
                      ]);
                      append("Gas balance updated", `${v.eth} ETH`);
                    })
                  }
                />
              </Card>
              <Card
                title="Mock USDC faucet"
              >
                <Form
                  fields={[field("amount", "USDC amount", "1000")]}
                  action="Mint mock USDC"
                  disabled={disabled}
                  onSubmit={(v) =>
                    run("Mint USDC", () =>
                      send("usdc", "mint", [account, usd(v.amount)]),
                    )
                  }
                />
              </Card>
              <Card title="Vault">
                <Form
                  fields={[field("amount", "USDC amount", "100")]}
                  action="Approve and deposit"
                  disabled={disabled}
                  onSubmit={(v) => run("Deposit collateral", async () => {
                    const amount = usd(v.amount);
                    await approve(c.addresses.vault, amount);
                    await send("vault", "deposit", [amount]);
                  })}
                />
                <Form
                  fields={[field("amount", "USDC amount", "10")]}
                  action="Withdraw"
                  disabled={disabled}
                  onSubmit={(v) => run("Withdraw", () => send("vault", "withdraw", [usd(v.amount)]))}
                />
              </Card>
            </>
          )}
          {tab === "Markets" && (
            <>
              <MarketCalendar
                key={`create:${c?.rpc}:${c?.addresses.registry}:${account}`}
                timestamp={data?.timestamp || Math.floor(Date.now() / 1000)}
                disabled={disabled}
                plan={
                  calendarPlans[
                    `create:${c?.rpc}:${c?.addresses.registry}:${account}`
                  ]
                }
                onReset={() =>
                  setCalendarPlans((old) => ({
                    ...old,
                    [`create:${c?.rpc}:${c?.addresses.registry}:${account}`]:
                      null,
                  }))
                }
                onCreate={(values) =>
                  run("Create market", async () => {
                    const key = `create:${c.rpc}:${c.addresses.registry}:${account}`;
                    const progress = (plan) =>
                      setCalendarPlans((old) => ({ ...old, [key]: plan }));
                    const block = await c.provider.getBlock("latest");
                    const plan = calendarPlans[key] || {
                      ...planCalendarMarkets(values, block.timestamp),
                      draft: values,
                      completed: 0,
                    };
                    progress(plan);
                    const address = await createCalendarMarkets({ c, send, plan, progress });
                    setOption(address);
                    setToken("");
                    await refresh(c, account, address);
                  }, false)
                }
              />
              <MintCalendar
                free={data?.free || 0n}
                key={`mint:${c?.rpc}:${c?.addresses.registry}:${account}:${option}`}
                slots={data?.slots || []}
                timestamp={data?.timestamp || Math.floor(Date.now() / 1000)}
                expired={expired}
                disabled={marketDisabled || !same(data?.option, option)}
                hasBook={Boolean(c?.addresses.book)}
                isOwner={same(account, data?.bookOwner)}
                plan={
                  calendarPlans[
                    `mint:${c?.rpc}:${c?.addresses.registry}:${account}:${option}`
                  ]
                }
                onReset={() =>
                  setCalendarPlans((old) => ({
                    ...old,
                    [`mint:${c?.rpc}:${c?.addresses.registry}:${account}:${option}`]:
                      null,
                  }))
                }
                onMint={(rows, list) =>
                  run("Mint calendar options", async () => {
                    const key = `mint:${c.rpc}:${c.addresses.registry}:${account}:${option}`;
                    const progress = (plan) =>
                      setCalendarPlans((old) => ({ ...old, [key]: plan }));
                    const plan = calendarPlans[key] || {
                      rows: planCalendarMint(rows, data.slots, list),
                      list,
                    };
                    progress(plan);
                    await mintCalendarOptions({
                      c,
                      account,
                      option,
                      send,
                      plan,
                      progress,
                    });
                  })
                }
              />
            </>
          )}
          {tab === "Order book" && (
            <>
              {!c?.addresses.book && (
                <div className="notice wide">
                  Connect the global order book before trading.
                </div>
              )}
              <OptionChain
                connection={c}
                data={data}
                account={account}
                option={option}
                token={token}
                busy={Boolean(busy)}
                onSelect={(market, id) => {
                  setOption(market);
                  setToken(id);
                }}
                onClearSelection={() => setToken("")}
              />
              <div className="trading-panels wide">
              <Card
                title="Market depth"
                subtitle={series ? `${date(series.start)} · ${money(series.strike)} strike · ${expired ? "Closed" : "USDC"}` : "Select an option in the chain"}
              >
                <div className="quotes">
                  <div>
                    <span>Best bid</span>
                    <strong className="buy">
                      {series?.bid ? money(series.bid) : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>Best ask</span>
                    <strong className="sell">
                      {series?.ask ? money(series.ask) : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>Your units</span>
                    <strong>{series ? String(series.balance) : "—"}</strong>
                  </div>
                </div>
                <DepthLadder orders={liveOrders} token={token} />
              </Card>
              <Card
                title="Limit order"
              >
                <Form
                  fields={[
                    ...orderFields,
                    field("price", "Price per option in USDC", "0.50"),
                  ]}
                  action="Place limit order"
                  disabled={tradeDisabled}
                  onSubmit={(v) => trade("limit", v)}
                />
              </Card>
              <Card
                title="Market order"
                subtitle="Buy: maximum cost. Sell: minimum proceeds before fees."
              >
                <Form
                  fields={[
                    ...orderFields,
                    field("totalCost", "Total cost bound in USDC", "1"),
                  ]}
                  action="Fill market order"
                  disabled={tradeDisabled}
                  onSubmit={(v) => trade("market", v)}
                />
              </Card>
              </div>
              <Card
                title="Your orders in this market"
                wide
              >
                <Table
                  headers={[
                    ...optionHeaders,
                    "Order",
                    "Side",
                    "Premium (USDC)",
                    "Remaining",
                    "Claimable",
                    "Actions",
                  ]}
                  empty={
                    !myOrders.length
                      ? "Place a resting order with this wallet to see it here."
                      : ""
                  }
                >
                  {myOrders.map((o) => (
                    <tr key={String(o.id)}>
                      <OptionTermsCells {...offersById.get(Number(o.tokenId))} tokenId={o.tokenId} />
                      <td>#{String(o.id)}</td>
                      <td>{o.side ? "Sell" : "Buy"}</td>
                      <td>{money(o.price)}</td>
                      <td>
                        {String(o.remaining)} / {String(o.original)}
                      </td>
                      <td>
                        {o.isNFT
                          ? `${o.claimable} options`
                          : `${money(o.claimable)} USDC`}
                      </td>
                      <td>
                        <div className="button-row">
                          <button
                            className="small secondary"
                            disabled={bookDisabled || o.remaining === 0n}
                            onClick={() =>
                              run("Cancel order", () =>
                                send("book", "cancelOrders", [
                                  [o.id],
                                  [
                                    {
                                      side: o.side,
                                      option,
                                      tokenId: o.tokenId,
                                      price: o.price,
                                    },
                                  ],
                                ]),
                              )
                            }
                          >
                            Cancel #{String(o.id)}
                          </button>
                          <button
                            className="small"
                            disabled={bookDisabled || o.claimable === 0n}
                            onClick={() =>
                              run("Claim order proceeds", () =>
                                send(
                                  "book",
                                  o.isNFT ? "claimNFTs" : "claimTokens",
                                  [[o.id]],
                                ),
                              )
                            }
                          >
                            Claim #{String(o.id)}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </Table>
              </Card>
            </>
          )}
          {tab === "Positions" && (
            <>
              {c && same(data?.account, account) && data.option === option && (
                <PositionSections
                  key={`${c.rpc}:${c.addresses.registry}:${account}:${data.block}`}
                  connection={c}
                  account={account}
                  markets={data.markets}
                  block={data.block}
                  provider={
                    <Card
                      title="Provider"
                      subtitle="Burning held options or confirming delivery releases collateral."
                      wide
                    >
                      <Table
                        headers={[
                          ...optionHeaders,
                          "Provider",
                          "Akash provider address",
                          "Units / exercised",
                          "Initial premium (USDC)",
                          "Collateral locked (USDC)",
                        ]}
                        empty={
                          !myPositions.length
                            ? "No provider positions in this market."
                            : ""
                        }
                      >
                        {myPositions.map((p) => (
                          <tr key={p.id}>
                            <OptionTermsCells {...offersById.get(Number(p.tokenId))} tokenId={p.tokenId} />
                            <td title={p.provider}>
                              {same(p.provider, account) ? "You" : short(p.provider)}
                            </td>
                            <td><code>{p.akashProviderAddress}</code></td>
                            <td>
                              {String(p.units)} / {String(p.assigned)}
                            </td>
                            <td>{money(p.premium)}</td>
                            <td>{money(p.locked)}</td>
                          </tr>
                        ))}
                      </Table>
                    </Card>
                  }
                  renderHoldings={(tenant) => (tenant || myHoldings.some((s) => s.claimable > 0n)) && (
                    <Card title={tenant ? "Tenant" : "Options awaiting claim"} wide>
                      <Table
                        headers={[...optionHeaders, "Wallet units", "Exercisable", "Awaiting claim", "Actions"]}
                        empty={!myHoldings.length ? "No options held in this market." : ""}
                      >
                        {myHoldings.map((s) => (
                          <tr key={s.id}>
                            <OptionTermsCells {...s} tokenId={s.id} />
                            <td>{String(s.balance)}</td>
                            <td>{String(s.exercisable)}</td>
                            <td>{String(s.claimable)}</td>
                            <td>
                              <div className="row-actions">
                                {s.claimable > 0n && <button
                                  className="small secondary"
                                  disabled={marketDisabled || !c?.addresses.book}
                                  onClick={() => run("Claim options", () => send("book", "claimNFTs", [s.pending.map((o) => o.id)]))}
                                >Claim options</button>}
                                <button
                                  className="small secondary"
                                  disabled={marketDisabled || expired || s.exercisable === 0n}
                                  onClick={() => {
                                    setError("");
                                    setExerciseRequest({ tokenId: s.id, strike: s.strike });
                                  }}
                                >Exercise</button>
                                <button className="small secondary" disabled={Boolean(busy)} onClick={() => {
                                  setToken(String(s.id));
                                  setTab("Order book");
                                }}>Trade</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </Table>
                    </Card>
                  )}
                />
              )}
              <ClaimsCard
                key={`${c?.rpc}:${c?.addresses.registry}:${account}:${option}:${data?.block}`}
                connection={c}
                account={account}
                market={option}
                data={data?.option === option ? data : null}
                busy={Boolean(busy)}
                onBind={(claimId, input) => run("Bind deployment", async () => {
                  const plan = JSON.parse(input);
                  if (String(plan.chainId) !== c.chainId || !same(plan.market, option) || plan.claimId !== String(claimId)) {
                    throw Error("The binding plan belongs to a different chain, market, or claim.");
                  }
                  if (typeof plan.network !== "string" || !/^[a-zA-Z0-9._-]{1,31}$/.test(plan.network) ||
                    typeof plan.dseq !== "string" || !/^[1-9][0-9]*$/.test(plan.dseq) ||
                    BigInt(plan.dseq) > 18446744073709551615n || plan.gseq !== 1 ||
                    !isHexString(plan.manifestHash, 32) || plan.manifestHash === ZeroHash) {
                    throw Error("The plan must specify a valid Akash network, DSEQ, group 1, and manifest hash.");
                  }
                  await send("option", "bindDeployment",
                    [claimId, encodeBytes32String(plan.network), BigInt(plan.dseq), plan.gseq, plan.manifestHash]);
                })}
              />
            </>
          )}
          {tab === "Contract console" && (
            <Console
              c={c}
              account={account}
              option={option}
              busy={Boolean(busy)}
              run={run}
              send={send}
            />
          )}
        </div>
        {exerciseRequest && (
          <ExerciseDialog
            strike={exerciseRequest.strike}
            busy={Boolean(busy)}
            error={error}
            onCancel={() => {
              setError("");
              setExerciseRequest(null);
            }}
            onSubmit={({ akashTenantAddress }) => run("Exercise option", async () => {
              const address = akashTenantAddress.trim();
              const market = contract(c, "option", option);
              if (!(await market.isValidAkashTenantAddress(address))) {
                throw Error("Enter a valid Akash wallet address starting with akash1.");
              }
              await approve(option, exerciseRequest.strike);
              await send("option", "exercise", [exerciseRequest.tokenId, address]);
              setExerciseRequest(null);
            })}
          />
        )}
        <section className="activity">
          <div className="section-title">
            <h2>Activity</h2>
            <button className="text-button" onClick={() => setLogs([])}>
              Clear
            </button>
          </div>
          {!logs.length ? (
            <p className="empty">
              Your transactions, emitted events, and errors will appear here.
            </p>
          ) : (
            <div className="log-list">
              {logs.map((row) => (
                <div className={`log-row ${row.status}`} key={row.id}>
                  <span>{row.time}</span>
                  <strong>{row.label}</strong>
                  <pre>{row.detail}</pre>
                  <span className="badge">
                    {row.status === "ok"
                      ? "Done"
                      : row.status === "pending"
                        ? "Pending"
                        : "Failed"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
