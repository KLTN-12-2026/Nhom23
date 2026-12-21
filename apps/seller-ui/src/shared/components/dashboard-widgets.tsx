'use client';

import React, { ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, GripVertical, LayoutDashboard, RotateCcw } from 'lucide-react';

export const WIDGET_ORDER_KEY = 'seller-dashboard-widget-order';

export type Widget = { id: string; span: string; content: ReactNode };

/** Saved order wins; widgets missing from the saved list stay at the end, removed ones drop out. */
export function rankWidgets(ids: string[], saved: string[] | null | undefined): string[] {
  if (!saved?.length) return ids;
  const present = new Set(ids);
  const known = saved.filter(id => present.has(id));
  const unknown = ids.filter(id => !known.includes(id));
  return [...known, ...unknown];
}

export function moveWidget(order: string[], id: string, delta: number): string[] {
  const index = order.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= order.length) return order;
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function readStoredWidgetOrder(): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(WIDGET_ORDER_KEY) ?? 'null');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : null;
  } catch { return null; }
}

export function storeWidgetOrder(order: string[]) {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(WIDGET_ORDER_KEY, JSON.stringify(order)); } catch { /* ignore */ }
}

export function clearStoredWidgetOrder() {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(WIDGET_ORDER_KEY); } catch { /* ignore */ }
}

export default function WidgetBoard({ widgets, label = 'Dashboard widgets' }: { widgets: Widget[]; label?: string }) {
  const ids = widgets.map(widget => widget.id);
  const defaultOrder = ids.join('|');
  const [order, setOrder] = useState<string[]>(ids);
  const [customizing, setCustomizing] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const hydrated = useRef(false);

  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    setOrder(rankWidgets(ids, readStoredWidgetOrder()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultOrder]);

  const commit = (next: string[]) => {
    setOrder(next);
    storeWidgetOrder(next);
  };
  const byId = new Map(widgets.map(widget => [widget.id, widget]));
  const ranked = [...order.filter(id => byId.has(id)), ...ids.filter(id => !order.includes(id))];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-end gap-2">
        {customizing ? (
          <>
            <button type="button" onClick={() => { clearStoredWidgetOrder(); setOrder(ids); }} className="seller-button border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800">
              <RotateCcw size={14} />Reset layout
            </button>
            <button type="button" onClick={() => setCustomizing(false)} className="seller-button bg-blue-600 text-white hover:bg-blue-500">
              <Check size={14} />Done
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setCustomizing(true)} className="seller-button border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800">
            <LayoutDashboard size={14} />Customize layout
          </button>
        )}
      </div>
      <div role="list" aria-label={label} className={`grid items-start gap-5 lg:grid-cols-6 ${customizing ? 'rounded-2xl border border-dashed border-slate-700 p-2' : ''}`}>
        {ranked.map(id => {
          const widget = byId.get(id);
          if (!widget) return null;
          const position = ranked.indexOf(id);
          return (
            <div
              key={id}
              role="listitem"
              draggable={customizing}
              onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; setDragging(id); }}
              onDragEnd={() => { setDragging(null); setDropTarget(null); }}
              onDragOver={event => { if (customizing && dragging && dragging !== id) { event.preventDefault(); setDropTarget(id); } }}
              onDrop={event => {
                if (!customizing || !dragging || dragging === id) return;
                event.preventDefault();
                const from = ranked.indexOf(dragging);
                const next = [...ranked];
                next.splice(next.indexOf(id), 0, next.splice(from, 1)[0]);
                setDragging(null); setDropTarget(null);
                commit(next);
              }}
              className={`${widget.span} min-w-0 rounded-2xl transition ${customizing ? 'cursor-grab ring-1 ring-slate-800 hover:ring-slate-600' : ''} ${dropTarget === id && dragging !== id ? 'ring-2 ring-blue-500' : ''} ${dragging === id ? 'opacity-60' : ''}`}
            >
              {customizing && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-t-2xl border border-b-0 border-slate-800 bg-slate-900/80 px-3 py-1.5">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400"><GripVertical size={13} />Drag to reorder</span>
                  <span className="flex items-center gap-1">
                    <button type="button" aria-label="Move widget up" disabled={position === 0} onClick={() => commit(moveWidget(ranked, id, -1))} className="rounded border border-slate-700 p-1 text-slate-400 transition hover:text-white disabled:opacity-40"><ArrowUp size={12} /></button>
                    <button type="button" aria-label="Move widget down" disabled={position === ranked.length - 1} onClick={() => commit(moveWidget(ranked, id, 1))} className="rounded border border-slate-700 p-1 text-slate-400 transition hover:text-white disabled:opacity-40"><ArrowDown size={12} /></button>
                  </span>
                </div>
              )}
              {widget.content}
            </div>
          );
        })}
      </div>
    </div>
  );
}