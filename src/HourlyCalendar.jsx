import React, { useEffect, useState } from "react";
import {
  dayKey,
  localDay,
  hoursForDay,
  hourLabel,
  slotLabel,
} from "./calendar-model.js";

export default function HourlyCalendar({
  title,
  anchor,
  selected,
  available,
  detail,
  toggle,
  disabled,
  slotStarts,
}) {
  const anchorKey = dayKey(anchor);
  const [day, setDay] = useState(anchorKey);
  const [month, setMonth] = useState(() => {
    const d = localDay(anchorKey);
    d.setDate(1);
    return d;
  });
  useEffect(() => {
    setDay(anchorKey);
    const d = localDay(anchorKey);
    d.setDate(1);
    setMonth(d);
  }, [anchorKey]);
  const gridStart = new Date(month);
  gridStart.setDate(1 - ((month.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const slotsForDay = (key) =>
    slotStarts
      ? slotStarts.filter((t) => dayKey(t) === key).sort((a, b) => a - b)
      : hoursForDay(key);
  const hours = slotsForDay(day);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <div className="slot-calendar" aria-label={title}>
      <div className="month-panel">
        <div className="month-toolbar">
          <button
            type="button"
            className="secondary small"
            aria-label={`${title}: previous month`}
            disabled={disabled}
            onClick={() =>
              setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
            }
          >
            Previous
          </button>
          <strong>
            {month.toLocaleDateString(undefined, {
              month: "long",
              year: "numeric",
            })}
          </strong>
          <button
            type="button"
            className="secondary small"
            aria-label={`${title}: next month`}
            disabled={disabled}
            onClick={() =>
              setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
            }
          >
            Next
          </button>
        </div>
        <div className="month-grid">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <span className="weekday" key={d}>
              {d}
            </span>
          ))}
          {days.map((d) => {
            const key = dayKey(d.getTime() / 1000);
            const daily = slotsForDay(key);
            const count = daily.filter(selected).length;
            return (
              <button
                type="button"
                key={key}
                data-day={key}
                aria-label={`${title}: ${d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}${count ? `, ${count} selected hours` : ""}`}
                aria-pressed={key === day}
                disabled={disabled || !daily.some(available)}
                className={`calendar-day ${key === day ? "current" : ""} ${d.getMonth() !== month.getMonth() ? "other-month" : ""}`}
                onClick={() => setDay(key)}
              >
                <span>{d.getDate()}</span>
                {count > 0 && <small>{count}h</small>}
              </button>
            );
          })}
        </div>
        <p className="hint">{timezone} · 1h slots</p>
      </div>
      <div className="hours-panel">
        <div className="hours-heading">
          <strong>
            {localDay(day).toLocaleDateString(undefined, {
              weekday: "long",
              month: "short",
              day: "numeric",
            })}
          </strong>
          <span>Click hours to select or remove</span>
        </div>
        <div className="hour-grid">
          {hours.map((t) => (
            <button
              type="button"
              key={t}
              data-start={t}
              aria-label={`${title}: ${slotLabel(t)}`}
              aria-pressed={selected(t)}
              disabled={disabled || !available(t)}
              className={`hour-cell ${selected(t) ? "selected" : ""}`}
              onClick={() => toggle(t)}
            >
              <strong>{hourLabel(t)}</strong>
              <span>
                {detail?.(t) || (available(t) ? "Select hour" : "Unavailable")}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
