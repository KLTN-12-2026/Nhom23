import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor } from './helpers';
import { listBuildTemplates } from '../../apps/product-service/src/controllers/pc-builder.controller';

const ids = {
  cpu: '7c0000000000000000000001', cpuDuplicate: '7c0000000000000000000009', motherboard: '7c0000000000000000000002',
  gpu: '7c0000000000000000000003', case: '7c0000000000000000000004', accessory: '7c0000000000000000000005',
  soldOut: '7c0000000000000000000006',
};
const product = (id: string, subCategory: string, overrides: Record<string, any> = {}) => ({
  id, title: `Test ${subCategory}`, slug: `test-${id}`, category: 'Computer', subCategory, tags: [], colors: [], sizes: [],
  sale_price: 100, stock: 5, custom_specification: {}, warranty: '1 year', images: [], variants: [], ...overrides,
});
const allProducts = [
  product(ids.cpu, 'CPU', { sale_price: 300 }),
  product(ids.cpuDuplicate, 'CPU', { sale_price: 250 }),
  product(ids.motherboard, 'Mainboard', { sale_price: 150 }),
  product(ids.gpu, 'GPU', { sale_price: 400 }),
  product(ids.case, 'Case', { sale_price: 80 }),
  product(ids.accessory, 'Accessories', { sale_price: 20, tags: ['keyboard'] }),
  product(ids.soldOut, 'PSU', { sale_price: 90, stock: 0 }),
];

beforeEach(resetDb);

test('active templates resolve products into ordered component slots with live prices', async () => {
  db.pcBuildTemplate.findMany.mockResolvedValue([{
    id: '8d0000000000000000000001', name: 'Gaming Entry', purpose: 'gaming', budgetMin: 500, budgetMax: 900,
    description: 'A solid start', isActive: true,
    productIds: [ids.gpu, ids.cpu, ids.motherboard, ids.case],
  }]);
  db.products.findMany.mockResolvedValue(allProducts);
  const response = await request(appFor('get', '/', listBuildTemplates)).get('/');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('max-age=60');
  const template = response.body.templates[0];
  expect(template).toMatchObject({ id: '8d0000000000000000000001', name: 'Gaming Entry', purpose: 'gaming', total: 930 });
  expect(template.parts.map((part: any) => part.slot)).toEqual(['cpu', 'motherboard', 'gpu', 'case']);
  expect(template.items.map((item: any) => item.slot)).toEqual(['cpu', 'motherboard', 'gpu', 'case']);
  expect(db.pcBuildTemplate.findMany.mock.calls[0][0]).toMatchObject({ where: { isActive: true }, take: 12 });
});

test('templates drop unavailable, out-of-stock, unknown and duplicated slots', async () => {
  db.pcBuildTemplate.findMany.mockResolvedValue([{
    id: '8d0000000000000000000002', name: 'Mixed', purpose: 'office', budgetMin: 0, budgetMax: 2000, description: null, isActive: true,
    productIds: [ids.cpu, ids.cpuDuplicate, ids.accessory, ids.soldOut, '7c00000000000000000000ff'],
  }]);
  db.products.findMany.mockResolvedValue(allProducts);
  const response = await request(appFor('get', '/', listBuildTemplates)).get('/');
  const parts = response.body.templates[0].parts;
  // The duplicate CPU, the unrelated accessory, the sold-out PSU and a missing product never fill a slot.
  expect(parts).toEqual([{ slot: 'cpu', id: ids.cpu, selectedOptions: { color: '', size: '' } }]);
  expect(response.body.templates[0].total).toBe(300);
});

test('templates without a single usable product are not exposed', async () => {
  db.pcBuildTemplate.findMany.mockResolvedValue([
    { id: '8d0000000000000000000003', name: 'Empty', purpose: 'gaming', budgetMin: 0, budgetMax: 100, description: null, isActive: true, productIds: [] },
    { id: '8d0000000000000000000004', name: 'Sold out', purpose: 'gaming', budgetMin: 0, budgetMax: 100, description: null, isActive: true, productIds: [ids.soldOut] },
  ]);
  db.products.findMany.mockResolvedValue(allProducts);
  const response = await request(appFor('get', '/', listBuildTemplates)).get('/');
  expect(response.body.templates).toEqual([]);
  expect(db.products.findMany).toHaveBeenCalledTimes(1);
});

test('the cheapest in-stock variant is used for a template component', async () => {
  db.pcBuildTemplate.findMany.mockResolvedValue([{
    id: '8d0000000000000000000005', name: 'Variant', purpose: 'creative', budgetMin: 0, budgetMax: 900, description: null, isActive: true,
    productIds: [ids.cpu],
  }]);
  db.products.findMany.mockResolvedValue([product(ids.cpu, 'CPU', {
    sale_price: 400,
    variants: [
      { id: '9e0000000000000000000001', sku: 'A', color: 'Black', size: '', price: 420, stock: 0, active: true },
      { id: '9e0000000000000000000002', sku: 'B', color: 'Black', size: '', price: 380, stock: 3, active: true },
    ],
  })]);
  const response = await request(appFor('get', '/', listBuildTemplates)).get('/');
  expect(response.body.templates[0].parts[0]).toMatchObject({ variantId: '9e0000000000000000000002', selectedOptions: { color: 'Black', size: '' } });
  expect(response.body.templates[0].total).toBe(380);
});
