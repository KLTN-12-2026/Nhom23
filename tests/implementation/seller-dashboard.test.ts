import request from 'supertest';
import express from 'express';
import { errorMiddleware } from '@packages/error-handler/error-middleware';
import db, { resetDb } from './mocks/prisma';
import { appFor, shopId } from './helpers';
import { getSellerStats } from '../../apps/product-service/src/controllers/seller-stats.controller';
import { chartWindow, periodChange, type RevenuePoint } from '../../apps/seller-ui/src/shared/components/charts/revenue-chart';
import { moveWidget, rankWidgets } from '../../apps/seller-ui/src/shared/components/dashboard-widgets';

beforeEach(resetDb);

const day = (index: number, revenue: number, orders: number): RevenuePoint => ({ date: `2026-10-${String(index).padStart(2, '0')}`, revenue, orders });

test('chart window slices the selected range and its previous period', () => {
  const data = Array.from({ length: 30 }, (_, index) => day(index + 1, index + 1, (index + 1) % 3));
  const { current, previous, metricTotal } = chartWindow(data, 7);
  expect(current).toHaveLength(7);
  expect(current[0].date).toBe('2026-10-24');
  expect(previous).toHaveLength(7);
  expect(previous[0].date).toBe('2026-10-17');
  expect(metricTotal(current, 'revenue')).toBe(24 + 25 + 26 + 27 + 28 + 29 + 30);
  expect(metricTotal(current, 'orders')).toBe(6);
});

test('chart window tolerates short data and period change handles zero baselines', () => {
  const data = [day(1, 10, 1), day(2, 20, 2)];
  const { current, previous } = chartWindow(data, 30);
  expect(current).toHaveLength(2);
  expect(previous).toHaveLength(0);
  expect(periodChange(150, 100)).toBe(50);
  expect(periodChange(50, 100)).toBe(-50);
  expect(periodChange(10, 0)).toBeNull();
});

test('saved widget order wins, unknown widgets land last and removed ones drop', () => {
  const ids = ['revenue', 'attention', 'recent-orders'];
  expect(rankWidgets(ids, null)).toEqual(ids);
  expect(rankWidgets(ids, ['recent-orders', 'revenue', 'attention'])).toEqual(['recent-orders', 'revenue', 'attention']);
  expect(rankWidgets(['stock-watch', 'revenue', 'attention'], ['attention', 'revenue'])).toEqual(['attention', 'revenue', 'stock-watch']);
  expect(rankWidgets(['revenue'], ['revenue', 'gone'])).toEqual(['revenue']);
});

test('widget moves are simple swaps that never leave the board', () => {
  const order = ['a', 'b', 'c'];
  expect(moveWidget(order, 'a', 1)).toEqual(['b', 'a', 'c']);
  expect(moveWidget(order, 'c', -1)).toEqual(['a', 'c', 'b']);
  expect(moveWidget(order, 'a', -1)).toBe(order);
  expect(moveWidget(order, 'c', 1)).toBe(order);
  expect(moveWidget(order, 'missing', 1)).toBe(order);
});

test('seller stats flag orders stuck before fulfillment for over 48 hours', async () => {
  db.products.count.mockResolvedValue(4);
  db.orders.count.mockResolvedValue(2);
  db.orders.aggregate.mockResolvedValue({ _sum: { totalAmount: 320 } });
  db.orders.groupBy.mockResolvedValue([{ status: 'Pending', _count: { _all: 2 } }]);
  db.orders.findMany.mockResolvedValue([]);
  db.orderItems.groupBy.mockResolvedValue([]);
  db.products.findMany.mockResolvedValue([]);
  db.shops.findUnique.mockResolvedValue({ id: shopId, name: 'Gear shop', avatar: [] });

  const response = await request(appFor('get', '/', getSellerStats, 'seller')).get('/');
  expect(response.status).toBe(200);
  expect(response.body.stats).toEqual(expect.objectContaining({ staleOrderCount: 2, pendingOrders: 2 }));

  const staleCall = db.orders.count.mock.calls.map(call => call[0]).find(args => args?.where?.status?.in);
  expect(staleCall.where.status.in).toEqual(['Pending', 'Confirmed']);
  const cutoff = staleCall.where.createdAt.lt as Date;
  expect(Date.now() - cutoff.getTime()).toBeGreaterThan(47 * 60 * 60 * 1000);
  expect(Date.now() - cutoff.getTime()).toBeLessThan(49 * 60 * 60 * 1000);
});

test('a seller without a shop gets empty dashboard counters', async () => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.seller = { id: 'seller-without-shop' }; next(); });
  app.get('/', getSellerStats);
  app.use(errorMiddleware);
  const response = await request(app).get('/');
  expect(response.status).toBe(200);
  expect(response.body.shop).toBeNull();
  expect(response.body.stats.staleOrderCount).toBe(0);
});