import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor, otherId, userId } from './helpers';
import { getOrderById } from '../../apps/order-service/src/routes/order.controller';
import { orderTimelineSteps } from '../../apps/user-ui/src/shared/components/order-timeline';

beforeEach(resetDb);

const iso = (day: number) => `2026-10-${String(day).padStart(2, '0')}T08:00:00.000Z`;

test('a pending order starts at the placed step with its creation time', () => {
  const view = orderTimelineSteps({ status: 'Pending', createdAt: iso(1), events: [] });
  expect(view.outcome).toBe('in_progress');
  expect(view.steps.map(step => step.state)).toEqual(['active', 'todo', 'todo', 'todo', 'todo']);
  expect(view.steps[0].time).toBe(iso(1));
});

test('status history fills step timestamps and drives the active step', () => {
  const view = orderTimelineSteps({
    status: 'Shipped',
    createdAt: iso(1),
    trackingNumber: 'GHTK-123',
    estimatedDelivery: iso(9),
    events: [
      { from: 'Checkout', to: 'Pending', createdAt: iso(1) },
      { from: 'Pending', to: 'Confirmed', createdAt: iso(2) },
      { from: 'Confirmed', to: 'Processing', createdAt: iso(3) },
      { from: 'Processing', to: 'Shipped', createdAt: iso(5) },
    ],
  });
  expect(view.steps.map(step => step.state)).toEqual(['done', 'done', 'done', 'active', 'todo']);
  expect(view.steps.map(step => step.time)).toEqual([iso(1), iso(2), iso(3), iso(5), null]);
  expect(view.trackingNumber).toBe('GHTK-123');
  expect(view.estimatedDelivery).toBe(iso(9));
});

test('legacy packed and out-for-delivery statuses map onto the same steps', () => {
  expect(orderTimelineSteps({ status: 'Packed', createdAt: iso(1) }).steps.map(step => step.state)).toEqual(['done', 'done', 'active', 'todo', 'todo']);
  expect(orderTimelineSteps({ status: 'Out for Delivery', createdAt: iso(1) }).steps.map(step => step.state)).toEqual(['done', 'done', 'done', 'active', 'todo']);
});

test('a delivered order completes every step with the delivery time', () => {
  const view = orderTimelineSteps({ status: 'Delivered', createdAt: iso(1), deliveredAt: iso(6) });
  expect(view.outcome).toBe('delivered');
  expect(view.steps.map(step => step.state)).toEqual(['done', 'done', 'done', 'done', 'done']);
  expect(view.steps[4].time).toBe(iso(6));
});

test('cancellation keeps the reached steps and carries the reason', () => {
  const view = orderTimelineSteps({
    status: 'Cancelled',
    createdAt: iso(1),
    cancelledAt: iso(4),
    cancelReason: 'Changed mind',
    events: [{ from: 'Pending', to: 'Confirmed', createdAt: iso(2) }],
  });
  expect(view.outcome).toBe('cancelled');
  expect(view.steps.map(step => step.state)).toEqual(['done', 'done', 'todo', 'todo', 'todo']);
  expect(view.cancelReason).toBe('Changed mind');
  expect(view.cancelledAt).toBe(iso(4));
});

test('returned and refunded orders mark the journey complete after delivery', () => {
  const returned = orderTimelineSteps({ status: 'Returned', createdAt: iso(1), deliveredAt: iso(5) });
  expect(returned.outcome).toBe('returned');
  expect(returned.steps.map(step => step.state)).toEqual(['done', 'done', 'done', 'done', 'done']);
  const refunded = orderTimelineSteps({ status: 'Refunded', createdAt: iso(1), events: [{ from: 'Return:Escalated', to: 'Return:Refunded', createdAt: iso(7) }] });
  expect(refunded.outcome).toBe('refunded');
});

test('events without a step mapping never overwrite step times', () => {
  const view = orderTimelineSteps({
    status: 'Processing',
    createdAt: iso(1),
    events: [
      { from: 'Return:Requested', to: 'Return:Rejected', reason: 'No evidence', createdAt: iso(2) },
      { from: 'Pending', to: 'Processing', createdAt: iso(3) },
    ],
  });
  expect(view.steps.map(step => step.time)).toEqual([iso(1), null, iso(3), null, null]);
});

test('order details include the recorded status history for the buyer timeline', async () => {
  db.orders.findFirst.mockResolvedValue({ id: otherId, userId, status: 'Shipped', items: [], shop: { id: 'shop', name: 'Gear shop' } });
  db.orderEvent.findMany.mockResolvedValue([
    { id: 'event-1', from: 'Pending', to: 'Confirmed', reason: null, createdAt: new Date(iso(2)) },
    { id: 'event-2', from: 'Confirmed', to: 'Shipped', reason: 'Handed to carrier', createdAt: new Date(iso(5)) },
  ]);
  const response = await request(appFor('get', '/:orderId', getOrderById, 'user')).get('/' + otherId);
  expect(response.status).toBe(200);
  expect(response.body.order.events).toHaveLength(2);
  expect(response.body.order.events[1]).toEqual(expect.objectContaining({ to: 'Shipped', reason: 'Handed to carrier' }));
  expect(db.orderEvent.findMany.mock.calls[0][0]).toEqual(expect.objectContaining({ where: { orderId: otherId }, orderBy: { createdAt: 'asc' } }));
});

test('order details require buyer ownership before exposing history', async () => {
  db.orders.findFirst.mockResolvedValue(null);
  expect((await request(appFor('get', '/:orderId', getOrderById, 'user')).get('/' + otherId)).status).toBe(404);
  expect(db.orders.findFirst.mock.calls[0][0].where).toEqual({ id: otherId, userId });
  expect(db.orderEvent.findMany).not.toHaveBeenCalled();
});