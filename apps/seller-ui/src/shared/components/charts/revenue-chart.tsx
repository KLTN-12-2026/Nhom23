"use client";

import { useState } from "react";

export interface RevenuePoint {
  date: string;
  revenue: number;
  orders: number;
}

export type ChartMetric = "revenue" | "orders";
export type ChartRange = 7 | 14 | 30;

/** Window slices and period-over-period change for the revenue chart. */
export function chartWindow(data: RevenuePoint[], range: ChartRange) {
  const current = data.slice(-range);
  const previous = data.slice(-range * 2, -range);
  const metricTotal = (points: RevenuePoint[], metric: ChartMetric) =>
    points.reduce((sum, point) => sum + (metric === "revenue" ? point.revenue : point.orders), 0);
  return { current, previous, metricTotal };
}

export function periodChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return ((current - previous) / previous) * 100;
}

const RevenueChart = ({ data, monthly = false }: { data: RevenuePoint[]; monthly?: boolean }) => {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [metric, setMetric] = useState<ChartMetric>("revenue");
  const [range, setRange] = useState<ChartRange>(30);

  const { current, previous, metricTotal } = chartWindow(data, range);
  const value = (point: RevenuePoint) => (metric === "revenue" ? point.revenue : point.orders);
  const max = Math.max(...current.map(value), 1);
  const hasData = current.some((point) => value(point) > 0);
  const total = metricTotal(current, metric);
  const previousTotal = metricTotal(previous, metric);
  const change = previous.length ? periodChange(total, previousTotal) : null;
  const best = current.reduce<{ point: RevenuePoint; value: number } | null>(
    (top, point) => (!top || value(point) > top.value ? { point, value: value(point) } : top),
    null,
  );
  const active = activeIndex !== null ? current[activeIndex] : null;

  const formatDate = (date: string) => {
    const d = new Date(`${date.length === 7 ? `${date}-01` : date}T00:00:00`);
    return d.toLocaleDateString("en-US", monthly ? { month: "short" } : { month: "short", day: "numeric" });
  };
  const formatValue = (point: RevenuePoint) =>
    metric === "revenue"
      ? `$${point.revenue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : `${point.orders} order${point.orders !== 1 ? "s" : ""}`;

  return (
    <div className="w-full relative">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950/50 p-0.5" role="group" aria-label="Chart metric">
          {([["revenue", "Revenue"], ["orders", "Orders"]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={metric === key}
              onClick={() => { setMetric(key); setActiveIndex(null); }}
              className={`rounded-md px-3 py-1.5 text-[11px] font-medium transition ${metric === key ? "bg-blue-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950/50 p-0.5" role="group" aria-label="Chart range">
          {([7, 14, 30] as ChartRange[]).map((days) => (
            <button
              key={days}
              type="button"
              aria-pressed={range === days}
              onClick={() => { setRange(days); setActiveIndex(null); }}
              className={`rounded-md px-3 py-1.5 text-[11px] font-medium transition ${range === days ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"}`}
            >
              {days}d
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-lg font-semibold tabular-nums text-slate-200">
          {metric === "revenue" ? `$${total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${total} orders`}
        </span>
        <span className="text-xs text-slate-500">last {current.length} days</span>
        {change !== null && (
          <span className={`text-xs font-medium ${change >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(1)}% vs previous {previous.length} days
          </span>
        )}
      </div>

      <div className="relative mt-3 flex h-52 items-end gap-1 border-b border-slate-700 bg-[linear-gradient(to_top,rgba(148,163,184,0.08)_1px,transparent_1px)] bg-[length:100%_25%]">
        {current.map((point, index) => {
          const heightPct = (value(point) / max) * 100;
          const isActive = activeIndex === index;
          return (
            <div
              key={point.date}
              className="relative min-w-0 flex-1 h-full flex flex-col justify-end cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
              onMouseEnter={() => setActiveIndex(index)}
              onMouseLeave={() => setActiveIndex(null)}
              tabIndex={0}
              onFocus={() => setActiveIndex(index)}
              onBlur={() => setActiveIndex(null)}
              aria-label={`${formatDate(point.date)}: $${point.revenue.toFixed(2)}, ${point.orders} paid orders`}
            >
              <div
                className={`w-full rounded-t transition-colors ${
                  isActive
                    ? metric === "revenue"
                      ? "bg-blue-400"
                      : "bg-violet-400"
                    : value(point) > 0
                      ? metric === "revenue"
                        ? "bg-blue-500/80"
                        : "bg-violet-500/80"
                      : "bg-gray-800"
                }`}
                style={{
                  height: value(point) > 0 ? `${Math.max(heightPct, 2)}%` : "2px",
                }}
              />
            </div>
          );
        })}
      </div>

      {!hasData && (
        <div className="absolute inset-x-0 top-24 flex items-center justify-center pointer-events-none">
          <p className="text-sm text-gray-500">No {metric === "revenue" ? "revenue" : "paid orders"} recorded in this period</p>
        </div>
      )}

      <div className="relative mt-3 h-5 text-[10px] text-slate-500">
        {current.filter((_, index) => index === 0 || index === current.length - 1 || (current.length > 2 && index === Math.floor(current.length / 2))).map((point, index, labels) => <span key={point.date} className={`absolute ${index === 0 ? 'left-0' : index === labels.length - 1 ? 'right-0' : 'left-1/2 -translate-x-1/2'}`}>{formatDate(point.date)}</span>)}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span>Hover or focus a bar for details{active ? ` · ${formatDate(active.date)}: ${formatValue(active)}, ${active.orders} paid orders` : ""}</span>
        {best && value(best.point) > 0 && (
          <span>Best day: <span className="font-medium text-slate-300">{formatDate(best.point.date)}</span> ({formatValue(best.point)})</span>
        )}
      </div>
    </div>
  );
};

export default RevenueChart;