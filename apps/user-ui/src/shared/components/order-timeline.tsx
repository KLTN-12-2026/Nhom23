'use client';

import { useStorefrontText } from '@packages/components/storefront-language';
import {
  CalendarClock,
  CheckCircle,
  Package,
  PackageCheck,
  RotateCcw,
  ShoppingCart,
  Ticket,
  Truck,
  XCircle,
} from 'lucide-react';

export type TimelineEvent = { from: string; to: string; reason?: string | null; createdAt: string };
export type TimelineOrder = {
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  deliveredAt?: string | null;
  estimatedDelivery?: string | null;
  trackingNumber?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  events?: TimelineEvent[];
};

export type TimelineStep = { key: string; state: 'done' | 'active' | 'todo'; time?: string | null };
export type TimelineView = {
  steps: TimelineStep[];
  trackingNumber?: string | null;
  estimatedDelivery?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  outcome: 'in_progress' | 'delivered' | 'cancelled' | 'returned' | 'refunded';
};

const STEP_ORDER = ['placed', 'confirmed', 'processing', 'shipped', 'delivered'] as const;
const STATUS_STEP: Record<string, number> = {
  Pending: 0,
  Ordered: 0,
  Confirmed: 1,
  Processing: 2,
  Packed: 2,
  Shipped: 3,
  'Out for Delivery': 3,
  Delivered: 4,
};
const EVENT_STEP: Record<string, number> = {
  Pending: 0,
  Ordered: 0,
  Confirmed: 1,
  Processing: 2,
  Packed: 2,
  Shipped: 3,
  'Out for Delivery': 3,
  Delivered: 4,
};

/** Pure timeline derivation so the buyer timeline can be regression tested without a browser. */
export function orderTimelineSteps(order: TimelineOrder): TimelineView {
  const status = order.status ?? 'Pending';
  const events = order.events ?? [];
  const outcome: TimelineView['outcome'] =
    status === 'Delivered' ? 'delivered'
      : status === 'Cancelled' ? 'cancelled'
        : status === 'Returned' ? 'returned'
          : status === 'Refunded' ? 'refunded'
            : 'in_progress';

  // First timestamp that reached each step, from the recorded status history.
  const timeByStep: (string | null)[] = [order.createdAt ?? null, null, null, null, null];
  for (const event of events) {
    const index = EVENT_STEP[event.to];
    if (index !== undefined && index > 0 && !timeByStep[index]) timeByStep[index] = event.createdAt;
    if (event.to === 'Pending' && !timeByStep[0]) timeByStep[0] = event.createdAt;
  }
  if (order.deliveredAt) timeByStep[4] = order.deliveredAt;

  // How far the order actually progressed, including before a cancel/return.
  const lastEventRank = events.reduce((max, event) => Math.max(max, EVENT_STEP[event.to] ?? -1), -1);
  const reached =
    outcome === 'delivered' ? 4
      : outcome === 'returned' || outcome === 'refunded' ? (order.deliveredAt ? 4 : Math.max(0, lastEventRank))
        : outcome === 'cancelled' ? Math.max(0, lastEventRank)
          : (STATUS_STEP[status] ?? 0);

  const steps: TimelineStep[] = STEP_ORDER.map((key, index) => ({
    key,
    state: outcome === 'in_progress'
      ? index < reached ? 'done' : index === reached ? 'active' : 'todo'
      : index <= reached ? 'done' : 'todo',
    time: timeByStep[index],
  }));

  return {
    steps,
    trackingNumber: order.trackingNumber ?? null,
    estimatedDelivery: order.estimatedDelivery ?? null,
    deliveredAt: order.deliveredAt ?? null,
    cancelledAt: order.cancelledAt ?? null,
    cancelReason: order.cancelReason ?? null,
    outcome,
  };
}

const STEP_ICONS = { placed: ShoppingCart, confirmed: Package, processing: PackageCheck, shipped: Truck, delivered: CheckCircle } as const;
const STEP_LABELS = {
  placed: 'Đặt hàng thành công',
  confirmed: 'Cửa hàng xác nhận',
  processing: 'Đang chuẩn bị hàng',
  shipped: 'Đang vận chuyển',
  delivered: 'Đã giao hàng',
} as const;
const STEP_HINTS = {
  placed: 'Đơn hàng đã được ghi nhận và chờ cửa hàng xác nhận.',
  confirmed: 'Cửa hàng đã xác nhận và bắt đầu chuẩn bị hàng.',
  processing: 'Hàng đang được đóng gói để bàn giao cho đơn vị vận chuyển.',
  shipped: 'Đơn vị vận chuyển đã nhận hàng và đang giao tới bạn.',
  delivered: 'Bạn đã nhận được hàng.',
} as const;

export default function OrderTimeline({ order }: { order: TimelineOrder }) {
  const { t, locale } = useStorefrontText();
  const view = orderTimelineSteps(order);
  const stamp = (value?: string | null) => value ? new Date(value).toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <section aria-label={t('Hành trình đơn hàng')} className="rounded-xl border border-gray-100 bg-white p-5">
      <h2 className="mb-1 text-sm font-semibold text-gray-700">{t('Hành trình đơn hàng')}</h2>
      <p className="mb-5 text-xs text-gray-500">{t('Cập nhật theo trạng thái xử lý và vận chuyển của đơn hàng.')}</p>

      {/* Estimated delivery / tracking summary */}
      {(view.estimatedDelivery || view.trackingNumber) && view.outcome !== 'cancelled' && (
        <div className="mb-5 flex flex-wrap gap-2">
          {view.estimatedDelivery && view.outcome !== 'delivered' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700">
              <CalendarClock size={14} />{t('Dự kiến giao:')} {stamp(view.estimatedDelivery)}
            </span>
          )}
          {view.deliveredAt && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle size={14} />{t('Đã giao lúc:')} {stamp(view.deliveredAt)}
            </span>
          )}
          {view.trackingNumber && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700">
              <Ticket size={14} />{t('Mã vận đơn:')} <span className="font-semibold">{view.trackingNumber}</span>
            </span>
          )}
        </div>
      )}

      {/* Vertical timeline */}
      <ol className="relative ml-1">
        <span aria-hidden="true" className="absolute left-[15px] top-2 bottom-2 w-0.5 rounded bg-gray-200" />
        {view.steps.map((step, index) => {
          const Icon = STEP_ICONS[step.key as keyof typeof STEP_ICONS];
          const done = step.state === 'done';
          const active = step.state === 'active';
          return (
            <li key={step.key} className="relative flex gap-4 pb-6 last:pb-0">
              <span aria-hidden="true" className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${done ? 'border-emerald-500 bg-emerald-500 text-white' : active ? 'border-blue-500 bg-blue-500 text-white shadow-md shadow-blue-200' : 'border-gray-200 bg-white text-gray-300'}`}>
                <Icon size={15} />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className={`text-sm font-semibold ${done ? 'text-gray-800' : active ? 'text-blue-600' : 'text-gray-400'}`}>{t(STEP_LABELS[step.key as keyof typeof STEP_LABELS])}</p>
                  {step.time && <p className="text-xs tabular-nums text-gray-500">{stamp(step.time)}</p>}
                </div>
                <p className={`mt-0.5 text-xs leading-5 ${active ? 'text-blue-600' : 'text-gray-500'}`}>{t(STEP_HINTS[step.key as keyof typeof STEP_HINTS])}</p>
              </div>
            </li>
          );
        })}
      </ol>

      {/* Cancel / return outcome */}
      {view.outcome !== 'in_progress' && view.outcome !== 'delivered' && (
        <div className={`mt-5 flex items-start gap-3 rounded-lg border px-4 py-3 ${view.outcome === 'cancelled' ? 'border-rose-100 bg-rose-50' : 'border-amber-100 bg-amber-50'}`}>
          {view.outcome === 'cancelled' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" /> : <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />}
          <div className="text-sm">
            <p className={`font-semibold ${view.outcome === 'cancelled' ? 'text-rose-700' : 'text-amber-700'}`}>
              {t(view.outcome === 'cancelled' ? 'Đơn hàng đã bị hủy' : view.outcome === 'returned' ? 'Đơn hàng đã được trả lại' : 'Hoàn tiền cho đơn hàng')}
            </p>
            {view.cancelReason && <p className="mt-0.5 text-xs text-gray-600">{t('Lý do:')} {view.cancelReason}</p>}
            {view.cancelledAt && <p className="mt-0.5 text-xs text-gray-500">{stamp(view.cancelledAt)}</p>}
          </div>
        </div>
      )}
    </section>
  );
}