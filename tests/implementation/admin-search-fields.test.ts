import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor } from './helpers';
import { getAllProducts, getAllEvents, getAllUsers, getAllSellers } from '../../apps/admin-service/src/controllers/admin.controller';

beforeEach(resetDb);

const listArgs = (table: 'products' | 'users' | 'sellers') => db[table].findMany.mock.calls[0][0];

test('product search matches title and category — never email', async () => {
  db.products.findMany.mockResolvedValue([]); db.products.count.mockResolvedValue(0);
  await request(appFor('get', '/', getAllProducts, 'admin')).get('/?search=cpu');
  const where = listArgs('products').where;
  expect(Object.keys(where.OR[0])).toEqual(['title']);
  expect(Object.keys(where.OR[1])).toEqual(['category']);
  expect(JSON.stringify(where)).not.toContain('email');
});

test('promotion search uses the same name and category contract', async () => {
  db.products.findMany.mockResolvedValue([]); db.products.count.mockResolvedValue(0);
  await request(appFor('get', '/', getAllEvents, 'admin')).get('/?search=sale');
  const where = listArgs('products').where;
  expect(where.OR.map((clause: any) => Object.keys(clause)[0])).toEqual(['title', 'category']);
  expect(where.AND).toEqual([{ starting_date: { not: null } }, { ending_date: { not: null } }]);
});

test('people search matches name and email', async () => {
  db.users.findMany.mockResolvedValue([]); db.users.count.mockResolvedValue(0);
  await request(appFor('get', '/', getAllUsers, 'admin')).get('/?search=an');
  expect(listArgs('users').where.OR.map((clause: any) => Object.keys(clause)[0])).toEqual(['name', 'email']);

  resetDb();
  db.sellers.findMany.mockResolvedValue([]); db.sellers.count.mockResolvedValue(0);
  await request(appFor('get', '/', getAllSellers, 'admin')).get('/?search=an');
  expect(listArgs('sellers').where.OR.map((clause: any) => Object.keys(clause)[0])).toEqual(['name', 'email']);
});

test('an empty search does not filter at all', async () => {
  db.products.findMany.mockResolvedValue([]); db.products.count.mockResolvedValue(0);
  await request(appFor('get', '/', getAllProducts, 'admin')).get('/?search=%20%20');
  expect(listArgs('products').where.OR).toBeUndefined();
});

test('search input is trimmed and length-capped before reaching the query', async () => {
  db.products.findMany.mockResolvedValue([]); db.products.count.mockResolvedValue(0);
  await request(appFor('get', '/', getAllProducts, 'admin')).get(`/?search=${'a'.repeat(400)}`);
  expect(listArgs('products').where.OR[0].title.contains).toHaveLength(200);
});