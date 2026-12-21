import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor, shopId } from './helpers';
import { suggestBuild, listBuildTemplates } from '../../apps/product-service/src/controllers/pc-builder.controller';
import { quoteBuild } from '../../apps/product-service/src/controllers/pc-builder.controller';
import { PC_SLOTS } from '@packages/utils/pc-build';
import { groupCartBuilds, mergePcBuildIntoCart } from '@packages/utils/pc-cart';

/**
 * End-to-end smoke test for the PC Builder flow with an in-memory product catalogue: suggest →
 * quote → add to cart → template. It runs the real controller and the real compatibility engine, so
 * a component that stops matching, a slot that stops quoting or a template that stops resolving
 * fails here instead of only in the browser.
 */
const ids: Record<string, string> = {
  cpu: '7b0000000000000000000001', motherboard: '7b0000000000000000000002', ram: '7b0000000000000000000003',
  gpu: '7b0000000000000000000004', storage: '7b0000000000000000000005', psu: '7b0000000000000000000006',
  case: '7b0000000000000000000007', cooler: '7b0000000000000000000008',
};
const subCategory: Record<string, string> = {
  cpu: 'CPU', motherboard: 'Mainboard', ram: 'RAM', gpu: 'GPU',
  storage: 'Storage', psu: 'PSU', case: 'Case', cooler: 'Cooling',
};
const prices: Record<string, number> = { cpu: 300, motherboard: 180, ram: 90, gpu: 600, storage: 80, psu: 110, case: 90, cooler: 60 };
const specs: Record<string, Record<string, any>> = {
  cpu: { socket: 'AM5', tdp: 105, memoryType: 'DDR5' },
  motherboard: { socket: 'AM5', memoryType: 'DDR5', formFactor: 'ATX', chipset: 'B650' },
  ram: { memoryType: 'DDR5', capacity: '32GB' },
  gpu: { length: '320 mm', tdp: 220, recommendedPsu: '750W' },
  storage: { interface: 'NVMe', capacity: '1TB' },
  psu: { wattage: '750W' },
  case: { formFactor: 'ATX', maxGpuLength: '360 mm', maxCoolerHeight: '170 mm' },
  cooler: { socket: 'AM5', height: '150 mm', tdp: 180 },
};
const catalog = PC_SLOTS.map(slot => ({
  id: ids[slot], title: `Smoke ${slot}`, slug: `smoke-${slot}`, category: 'Computer', subCategory: subCategory[slot],
  tags: [], colors: [], sizes: [], sale_price: prices[slot], stock: 5, custom_specification: specs[slot],
  warranty: '1 year', images: [], variants: [], shopId,
}));

function mockCatalog(items = catalog) {
  db.products.findMany.mockImplementation(async ({ where }: any) => {
    if (where?.id?.in) return items.filter(item => where.id.in.includes(item.id));
    // Mirrors the database clause: category, sub category or tags contain any component term.
    const terms = (where?.AND?.[0]?.OR || []).map((clause: any) => clause.category?.contains || clause.subCategory?.contains || clause.tags?.has).filter(Boolean).map((term: any) => String(term).toLowerCase());
    if (!terms.length) return [];
    return items.filter(item => terms.some((term: string) => [item.category, item.subCategory, ...(item.tags || [])].some(value => String(value).toLowerCase().includes(term))));
  });
}

const post = (_url: string, handler: any, body: any) => request(appFor('post', '/', handler)).post('/').send(body);

beforeEach(() => { resetDb(); mockCatalog(); });

test('a suggested build quotes without conflicts and can be added to the cart as one build', async () => {
  const suggestion = await post('/suggest', suggestBuild, { budget: 2000, goal: 'gaming' });
  expect(suggestion.status).toBe(200);
  expect(suggestion.body.parts).toHaveLength(PC_SLOTS.length);
  expect(suggestion.body.missing).toEqual([]);
  expect(suggestion.body.quote.issues.filter((issue: any) => issue.level === 'error')).toEqual([]);
  expect(suggestion.body.quote.compatibility.checks.some((check: any) => check.id === 'socket' && check.status === 'passed')).toBe(true);

  const quoted = await post('/quote', quoteBuild, { parts: suggestion.body.parts });
  expect(quoted.status).toBe(200);
  expect(quoted.body.total).toBe(suggestion.body.quote.total);
  expect(quoted.body.canAddToCart).toBe(true);

  const merged = mergePcBuildIntoCart([], quoted.body.parts, { buildId: 'pc-smoke01', buildName: 'Smoke build' });
  expect(merged.added).toBe(PC_SLOTS.length);
  const [group] = groupCartBuilds(merged.cart);
  expect(group).toMatchObject({ buildId: 'pc-smoke01', buildName: 'Smoke build', count: PC_SLOTS.length, subtotal: quoted.body.total });
});

test('a starter template resolves to parts that quote successfully', async () => {
  db.pcBuildTemplate.findMany.mockResolvedValue([{ id: '7c0000000000000000000001', name: 'Smoke starter', purpose: 'gaming', budgetMin: 500, budgetMax: 2000, description: null, productIds: PC_SLOTS.map(slot => ids[slot]) }]);
  const templates = await request(appFor('get', '/', listBuildTemplates)).get('/');
  expect(templates.status).toBe(200);
  const [template] = templates.body.templates;
  expect(template.parts.map((part: any) => part.slot)).toEqual(PC_SLOTS);
  expect(template.total).toBeGreaterThan(0);

  const quoted = await post('/quote', quoteBuild, { parts: template.parts });
  expect(quoted.status).toBe(200);
  expect(quoted.body.total).toBe(template.total);
  expect(quoted.body.issues.filter((issue: any) => issue.level === 'error')).toEqual([]);
});

test('a missing component is reported as an empty slot instead of breaking the flow', async () => {
  mockCatalog(catalog.filter(item => item.id !== ids.gpu));
  const suggestion = await post('/suggest', suggestBuild, { budget: 2000, goal: 'gaming' });
  expect(suggestion.status).toBe(200);
  expect(suggestion.body.missing).toContain('gpu');
  const quoted = await post('/quote', quoteBuild, { parts: suggestion.body.parts });
  expect(quoted.status).toBe(200);
  expect(quoted.body.canAddToCart).toBe(true);
});
