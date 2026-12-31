import { useEffect, useRef, useState } from "react";
import { formatPrice } from "../utils";

const DAY = 86400000;
const HEIGHT = 170;
const MARGIN = { top: 12, right: 10, bottom: 24, left: 64 };

const formatDay = (time, options = { dateStyle: "medium" }) =>
  new Date(time).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });

// The smallest round number that is not below the highest price.
const roundUp = (value) => {
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 6, 8, 10].find((n) => n * unit >= value) * unit;
};

// changes: [{ day: "2027-01-31", price: 49.5 }], oldest first. Each price is
// valid until the next change, so the line has steps instead of slopes.
export default function PriceChart({ changes, region }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState(null);
  const [today] = useState(() => Math.floor(Date.now() / DAY) * DAY);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(boxRef.current);
    return () => observer.disconnect();
  }, []);

  const points = changes.map(({ day, price }) => ({
    time: Date.parse(day),
    price,
  }));
  const start = points[0].time;
  const end = Math.max(today, points.at(-1).time, start + DAY);
  const top = roundUp(Math.max(...points.map((p) => p.price)) || 1);
  const right = width - MARGIN.right;
  const bottom = HEIGHT - MARGIN.bottom;
  const x = (time) =>
    MARGIN.left + ((time - start) / (end - start)) * (right - MARGIN.left);
  const y = (price) => bottom - (price / top) * (bottom - MARGIN.top);
  const priceAt = (time) => points.findLast((p) => p.time <= time).price;

  const line =
    points
      .map((p, i) =>
        i ? `H${x(p.time)}V${y(p.price)}` : `M${x(p.time)},${y(p.price)}`,
      )
      .join("") + `H${x(end)}`;
  const last = points.at(-1);
  const lowest = points.reduce((low, p) => (p.price < low.price ? p : low));

  const selectAt = (event) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    const share =
      (event.clientX - left - MARGIN.left) / (right - MARGIN.left);
    const days = Math.round((share * (end - start)) / DAY);
    setSelected(Math.min(end, Math.max(start, start + days * DAY)));
  };

  // Arrow keys jump from one price change to the next.
  const selectWithKeys = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const current = points.findLastIndex((p) => p.time <= (selected ?? end));
    const next = Math.min(points.length - 1, Math.max(0, current + step));
    setSelected(points[next].time);
  };

  return (
    <div>
      <div ref={boxRef} className="relative" style={{ height: HEIGHT }}>
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            tabIndex={0}
            aria-label={`Price history from ${formatDay(start)}. Now ${formatPrice(last.price, region)}, lowest ${formatPrice(lowest.price, region)}.`}
            className="block touch-pan-y rounded-lg text-blue-600 dark:text-blue-500 focus-visible:outline-2 focus-visible:outline-blue-500"
            onPointerMove={selectAt}
            onPointerDown={selectAt}
            onPointerLeave={() => setSelected(null)}
            onFocus={(e) =>
              e.currentTarget.matches(":focus-visible") &&
              setSelected(last.time)
            }
            onBlur={() => setSelected(null)}
            onKeyDown={selectWithKeys}
          >
            {[0, top / 2, top].map((tick) => (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  x2={right}
                  y1={y(tick)}
                  y2={y(tick)}
                  className="stroke-slate-200 dark:stroke-slate-700"
                />
                <text
                  x={MARGIN.left - 8}
                  y={y(tick)}
                  dy="0.35em"
                  textAnchor="end"
                  className="fill-slate-500 dark:fill-slate-400 text-[11px] tabular-nums"
                >
                  {tick === 0 ? "0" : formatPrice(tick, region)}
                </text>
              </g>
            ))}
            {[start, end].map((time, i) => (
              <text
                key={time}
                x={x(time)}
                y={HEIGHT - 6}
                textAnchor={i ? "end" : "start"}
                className="fill-slate-500 dark:fill-slate-400 text-[11px]"
              >
                {time === today ? "Today" : formatDay(time)}
              </text>
            ))}
            <path
              d={`${line}V${bottom}H${x(start)}Z`}
              fill="currentColor"
              opacity={0.1}
            />
            <path
              d={line}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {selected !== null && (
              <line
                x1={x(selected)}
                x2={x(selected)}
                y1={MARGIN.top}
                y2={bottom}
                className="stroke-slate-400 dark:stroke-slate-500"
              />
            )}
            <circle
              cx={x(selected ?? end)}
              cy={y(priceAt(selected ?? end))}
              r={5}
              fill="currentColor"
              strokeWidth={2}
              className="stroke-white dark:stroke-slate-900"
            />
          </svg>
        )}
        {selected !== null && (
          <div
            role="status"
            className="absolute top-0 pointer-events-none whitespace-nowrap rounded-lg bg-slate-900 dark:bg-white px-2.5 py-1.5 text-xs text-slate-300 dark:text-slate-600 shadow-lg"
            style={
              x(selected) > width / 2
                ? { right: width - x(selected) + 10 }
                : { left: x(selected) + 10 }
            }
          >
            <b className="block text-sm text-white dark:text-slate-900">
              {formatPrice(priceAt(selected), region)}
            </b>
            {formatDay(selected)}
          </div>
        )}
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-slate-500">
          Lowest: {formatPrice(lowest.price, region)}, {formatDay(lowest.time)}.
          Show all changes
        </summary>
        <ul className="mt-3 space-y-1.5">
          {points.toReversed().map((p) => (
            <li key={p.time} className="flex justify-between">
              <span className="text-slate-500">{formatDay(p.time)}</span>
              <b className="tabular-nums">{formatPrice(p.price, region)}</b>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
