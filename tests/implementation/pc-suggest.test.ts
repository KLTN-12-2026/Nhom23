import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor, shopId } from './helpers';
import { suggestBuild } from '../../apps/product-service/src/controllers/pc-builder.controller';
import { PC_SLOTS, COMPONENT_TERMS } from '@packages/utils/pc-build';

const ids: Record<string, string> = {
  cpu: '5a0000000000000000000001', motherboard: '5a0000000000000000000002', ram: '5a0000000000000000000003',
  gpu: '5a0000000000000000000004', storage: '5a0000000000000000000005', psu: '5a0000000000000000000006',
  case: '5a0000000000000000000007', cooler: '5a0000000000000000000008',
};
const subCategory: Record<string, string> = {
  cpu: 'CPU', motherboard: 'Mainboard', ram: 'RAM', gpu: 'GPU',
  storage: 'Storage', psu: 'PSU', case: 'Case', cooler: 'Cooling',
};
const product = (slot: string, overrides: Record<string, any> = {}) => ({
  id: ids[slot], title: `Test ${slot}`, slug: `test-${slot}`, category: 'Computer', subCategory: subCategory[slot],
  tags: [], colors: [], sizes: [], sale_price: 10, stock: 5, custom_specification: {}, warranty: '1 year',
  images: [], variants: [], shopId, ...overrides,
});

function mockCatalog(bySlot: Record<string, any[]>) {
  const all = Object.values(bySlot).flat();
  const termToSlot = Object.fromEntries(PC_SLOTS.map(slot => [COMPONENT_TERMS[slot][0], slot]));
  db.products.findMany.mockImplementation(async ({ where }: any) => {
    if (where?.id?.in) return all.filter(item => where.id.in.includes(item.id));
    return bySlot[termToSlot[where?.AND?.[0]?.OR?.[0]?.category?.contains]] ?? [];
  });
}

beforeEach(resetDb);

test('one request builds a full suggestion and quotes it server-side', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot)]])));
  const response = await request(appFor('post', '/', suggestBuild)).post('/').send({ budget: 1200, goal: 'gaming' });
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.parts).toHaveLength(PC_SLOTS.length);
  expect(response.body.quote).toMatchObject({ total: 80, currency: 'usd', canAddToCart: true });
  expect(response.body.missing).toEqual([]);
  expect(response.body.suggestions.map((item: any) => item.slot)).toEqual([...PC_SLOTS]);
  expect(response.body.suggestions.map((item: any) => item.status)).toEqual(
    expect.arrayContaining(['unknown', 'unchecked']),
  );
  expect(response.body.suggestions.every((item: any) => ['matched', 'unknown', 'unchecked'].includes(item.status))).toBe(true);
  // One catalog query per slot plus a single authoritative price/stock read for the quote.
  expect(db.products.findMany).toHaveBeenCalledTimes(PC_SLOTS.length + 1);
});

test('the cheapest available variant is selected and priced', async () => {
  mockCatalog({
    ...Object.fromEntries(PC_SLOTS.filter(slot => slot !== 'cpu').map(slot => [slot, [product(slot)]])),
    cpu: [product('cpu', { variants: [
      { id: '6b0000000000000000000001', sku: 'A', color: 'Black', size: '', price: 90, stock: 0, active: true },
      { id: '6b0000000000000000000002', sku: 'B', color: 'Black', size: '', price: 60, stock: 4, active: true },
    ] })],
  });
  const response = await request(appFor('post', '/', suggestBuild)).post('/').send({ budget: 1200, goal: 'office' });
  const cpu = response.body.parts.find((part: any) => part.slot === 'cpu');
  expect(cpu).toMatchObject({ id: ids.cpu, variantId: '6b0000000000000000000002', selectedOptions: { color: 'Black', size: '' } });
  expect(response.body.quote.total).toBe(130);
});

test('a part that conflicts with the build is left out instead of forced in', async () => {
  mockCatalog({
    ...Object.fromEntries(PC_SLOTS.filter(slot => slot !== 'gpu' && slot !== 'case').map(slot => [slot, [product(slot)]])),
    gpu: [product('gpu', { custom_specification: { length: '400 mm' } })],
    case: [product('case', { custom_specification: { maxGpuLength: '300 mm' } })],
  });
  const response = await request(appFor('post', '/', suggestBuild)).post('/').send({ budget: 1200, goal: 'gaming' });
  expect(response.status).toBe(200);
  expect(response.body.missing).toEqual(['case']);
  expect(response.body.parts.map((part: any) => part.slot)).not.toContain('case');
});

test('suggestions report compatibility review data for each component', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot)]])));
  const response = await request(appFor('post', '/', suggestBuild)).post('/').send({ budget: 1200, goal: 'creative' });
  expect(response.body.suggestions[0].compatibility).toEqual({ issues: expect.any(Array) });
  expect(response.body.quote.compatibility.checks.length).toBeGreaterThan(0);
});

test.each([
  [{ budget: 100, goal: 'gaming' }],
  [{ budget: 20000.5, goal: 'gaming' }],
  [{ budget: 1200, goal: 'unknown' }],
  [{ budget: 1200 }],
])('suggestions reject invalid input %#', async body => {
  db.products.findMany.mockResolvedValue([]);
  const response = await request(appFor('post', '/', suggestBuild)).post('/').send(body);
  expect(response.status).toBe(400);
});
