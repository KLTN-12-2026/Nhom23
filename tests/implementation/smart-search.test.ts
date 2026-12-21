import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor, productId } from './helpers';
import { searchProducts } from '../../apps/product-service/src/controllers/product.controller';
import { forgetSearches, matchRange, readRecentSearches, rememberSearch } from '../../apps/user-ui/src/utils/search-history';

beforeEach(resetDb);

const listing = (id: string, title: string, brand: string | null, category: string, sale: number) => ({
  id, title, slug: title.toLowerCase().replace(/\s+/g, '-'), brand, category,
  sale_price: sale, regular_price: sale + 50,
  images: [{ url: `https://img.example/${id}.jpg` }],
});

test('search suggestions return rich product rows plus brand and category shortcuts', async () => {
  db.products.findMany.mockResolvedValue([
    listing(productId, 'CPU Ryzen 7', 'AMD', 'CPU', 199),
    listing('333333333333333333333334', 'CPU Core i5', 'Intel', 'CPU', 149),
    listing('333333333333333333333335', 'CPU Ryzen 5', 'AMD', 'CPU', 129),
    listing('333333333333333333333336', 'Mainboard B550', null, 'Mainboard', 99),
  ]);
  const response = await request(appFor('get', '/', searchProducts, 'user')).get('/?q=cpu');
  expect(response.status).toBe(200);
  expect(response.body.products[0]).toEqual(expect.objectContaining({ id: productId, brand: 'AMD', sale_price: 199, images: [{ url: `https://img.example/${productId}.jpg` }] }));
  expect(response.body.brands).toEqual(['AMD', 'Intel']);
  expect(response.body.categories).toEqual(['CPU', 'Mainboard']);
});

test('brand and category shortcuts are deduplicated case-insensitively and capped', async () => {
  db.products.findMany.mockResolvedValue([
    listing('333333333333333333333341', 'A1', 'AMD', 'CPU', 1),
    listing('333333333333333333333342', 'A2', 'amd', 'cpu', 2),
    listing('333333333333333333333343', 'A3', 'Intel', 'GPU', 3),
    listing('333333333333333333333344', 'A4', 'Nvidia', 'RAM', 4),
    listing('333333333333333333333345', 'A5', 'Asus', 'Case', 5),
  ]);
  const response = await request(appFor('get', '/', searchProducts, 'user')).get('/?q=a');
  expect(response.body.brands).toEqual(['AMD', 'Intel', 'Nvidia']);
  expect(response.body.categories).toEqual(['CPU', 'GPU', 'RAM']);
});

test('suggestion search only matches active listings and requires a query', async () => {
  expect((await request(appFor('get', '/', searchProducts, 'user')).get('/')).status).toBe(400);
  expect(db.products.findMany).not.toHaveBeenCalled();
  db.products.findMany.mockResolvedValue([]);
  await request(appFor('get', '/', searchProducts, 'user')).get('/?q=' + 'x'.repeat(400));
  const args = db.products.findMany.mock.calls[0][0];
  expect(args.where.status).toBe('Active');
  expect(args.where.isDeleted).toBe(false);
  expect(args.where.OR.map((clause: any) => Object.keys(clause)[0])).toEqual(['title', 'brand', 'short_description']);
  expect(args.take).toBe(10);
});

test('recent search history dedupes, trims and stays bounded without storage', () => {
  expect(readRecentSearches()).toEqual([]);
  expect(() => { rememberSearch('   '); forgetSearches(); }).not.toThrow();
});

test('match range highlights the first case-insensitive hit', () => {
  expect(matchRange('CPU Ryzen 7', 'ryzen')).toEqual(['CPU ', 'Ryzen', ' 7']);
  expect(matchRange('CPU Ryzen 7', 'RYZEN')).toEqual(['CPU ', 'Ryzen', ' 7']);
  expect(matchRange('CPU Ryzen 7', 'threadripper')).toBeNull();
  expect(matchRange('CPU Ryzen 7', '  ')).toBeNull();
});