import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor } from './helpers';
import { getFilteredShops } from '../../apps/product-service/src/controllers/product.controller';

beforeEach(resetDb);

const shops = () => db.shops.findMany.mock.calls[0][0];

test('shop listing never filters on fields the shops model does not have', async () => {
  db.shops.findMany.mockResolvedValue([]); db.shops.count.mockResolvedValue(0);
  const response = await request(appFor('get', '/', getFilteredShops, 'user')).get('/?page=1&limit=12');
  expect(response.status).toBe(200);
  const where = shops().where;
  // shops has no status/isDeleted column: those filters made every request fail.
  expect(where).not.toHaveProperty('status');
  expect(where).not.toHaveProperty('isDeleted');
  expect(Object.keys(where)).toEqual(['sellers']);
});

test('currently suspended sellers are excluded from the storefront', async () => {
  db.shops.findMany.mockResolvedValue([]); db.shops.count.mockResolvedValue(0);
  await request(appFor('get', '/', getFilteredShops, 'user')).get('/');
  const sellerFilter = shops().where.sellers.is;
  expect(sellerFilter.OR).toEqual([{ suspendedAt: null }, { suspendedUntil: { not: null, lt: expect.any(Date) } }]);
});

test('country filters merge into the same seller constraint as the suspension rule', async () => {
  db.shops.findMany.mockResolvedValue([]); db.shops.count.mockResolvedValue(0);
  await request(appFor('get', '/', getFilteredShops, 'user')).get('/?countries=Vietnam,Cambodia');
  const sellerFilter = shops().where.sellers.is;
  expect(sellerFilter.country).toEqual({ in: ['Vietnam', 'Cambodia'], mode: 'insensitive' });
  expect(sellerFilter.OR).toHaveLength(2);
});

test('category filters apply to the shop category', async () => {
  db.shops.findMany.mockResolvedValue([]); db.shops.count.mockResolvedValue(0);
  await request(appFor('get', '/', getFilteredShops, 'user')).get('/?categories=Computer,Phone');
  expect(shops().where.category).toEqual({ in: ['Computer', 'Phone'], mode: 'insensitive' });
});

test('pagination is bounded and reported in the response shape the page expects', async () => {
  db.shops.findMany.mockResolvedValue([{ id: 'shop-1' }]); db.shops.count.mockResolvedValue(41);
  const response = await request(appFor('get', '/', getFilteredShops, 'user')).get('/?page=3&limit=1000');
  expect(response.status).toBe(200);
  expect(shops()).toMatchObject({ skip: 200, take: 100 });
  expect(response.body.pagination).toEqual({ total: 41, page: 3, totalPages: 1 });
  expect(Array.isArray(response.body.shops)).toBe(true);
});

test('an empty marketplace returns an empty page instead of an error', async () => {
  db.shops.findMany.mockResolvedValue([]); db.shops.count.mockResolvedValue(0);
  const response = await request(appFor('get', '/', getFilteredShops, 'user')).get('/');
  expect(response.status).toBe(200);
  expect(response.body.shops).toEqual([]);
  expect(response.body.pagination).toEqual({ total: 0, page: 1, totalPages: 1 });
});

test('filter values are trimmed, deduped of blanks and capped', async () => {
  db.shops.findMany.mockResolvedValue([]); db.shops.count.mockResolvedValue(0);
  const many = Array.from({ length: 40 }, (_, i) => `C${i}`).join(',');
  await request(appFor('get', '/', getFilteredShops, 'user')).get(`/?categories=%20${many}%20,,`);
  expect(shops().where.category.in).toHaveLength(30);
  expect(shops().where.category.in).not.toContain('');
});