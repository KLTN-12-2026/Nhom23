import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor, shopId } from './helpers';
import { planBuild } from '../../apps/product-service/src/controllers/pc-builder.controller';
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
  const termToSlot = Object.fromEntries(PC_SLOTS.map(slot => [COMPONENT_TERMS[slot][0], slot]));
  db.products.findMany.mockImplementation(async ({ where }: any) => {
    if (where?.id?.in) return Object.values(bySlot).flat().filter(item => where.id.in.includes(item.id));
    return bySlot[termToSlot[where?.AND?.[0]?.OR?.[0]?.category?.contains]] ?? [];
  });
}

beforeEach(resetDb);
const originalFetch = global.fetch;
// @prisma/client loads the project's .env at require time, which silently enables
// real AI calls during tests. Keep the provider off unless a test opts in.
beforeEach(() => { delete process.env.GEMINI_API_KEY; });
afterEach(() => {
  global.fetch = originalFetch;
  delete process.env.GEMINI_API_KEY;
});
const aiAnswer = (answer: any) => ({
  ok: true,
  json: async () => ({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(answer) }] }] }),
});

const plan = (body: any) => request(appFor('post', '/', planBuild)).post('/').send(body);

test('every component slot answers with its own dropdown list', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot)]])));
  const response = await plan({ budget: 1200, goal: 'gaming' });
  expect(response.status).toBe(200);
  expect(response.body.slots.map((entry: any) => entry.slot)).toEqual([...PC_SLOTS]);
  expect(response.body.slots.every((entry: any) => entry.options.length > 0)).toBe(true);
  expect(response.body.slots[0].options[0]).toEqual(expect.objectContaining({
    id: expect.any(String), title: expect.any(String), price: 10, stock: 5,
    status: expect.stringMatching(/^(matched|unchecked|unknown)$/), withinShare: expect.any(Boolean),
  }));
  expect(response.headers['cache-control']).toBe('no-store');
});

test('gaming puts more of the budget on the GPU than office does', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot)]])));
  const gaming = await plan({ budget: 2000, goal: 'gaming' });
  resetDb();
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot)]])));
  const office = await plan({ budget: 2000, goal: 'office' });
  const share = (body: any, slot: string) => body.slots.find((entry: any) => entry.slot === slot).share;
  expect(share(gaming.body, 'gpu')).toBeGreaterThan(share(office.body, 'gpu'));
  expect(share(office.body, 'cpu')).toBeGreaterThan(share(gaming.body, 'cpu'));
});

test('options never exceed the remaining budget and each slot records a pick', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot, { sale_price: 100 })]])));
  const response = await plan({ budget: 1000, goal: 'gaming' });
  expect(response.status).toBe(200);
  expect(response.body.slots.filter((entry: any) => entry.picked)).toHaveLength(PC_SLOTS.length);
  const total = response.body.slots.reduce((sum: number, entry: any) => sum + (entry.picked?.price ?? 0), 0);
  expect(total).toBeLessThanOrEqual(1000);
  expect(response.body.remaining).toBeCloseTo(1000 - total, 2);
  expect(response.body.missing).toEqual([]);
});

test('a slot with no affordable part is reported as missing instead of crashing', async () => {
  mockCatalog({ cpu: [product('cpu', { sale_price: 900 })] });
  const response = await plan({ budget: 300, goal: 'office' });
  expect(response.status).toBe(200);
  expect(response.body.slots.find((entry: any) => entry.slot === 'cpu').options).toEqual([]);
  expect(response.body.missing).toContain('cpu');
});

test('out-of-stock parts never appear as dropdown options', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot, { stock: 0 })]])));
  const response = await plan({ budget: 1500, goal: 'gaming' });
  expect(response.body.slots.every((entry: any) => entry.options.length === 0)).toBe(true);
  expect(response.body.missing).toHaveLength(PC_SLOTS.length);
});

test('the dropdown list is capped so the editor stays usable', async () => {
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, Array.from({ length: 20 }, (_, index) => product(slot, { id: slot === 'cpu' ? `${index}`.padStart(24, '0') : ids[slot], sale_price: 10 + index }))])));
  const response = await plan({ budget: 5000, goal: 'office' });
  expect(response.body.slots.every((entry: any) => entry.options.length <= 8)).toBe(true);
});

test('the AI brief decides the budget split and marks the matching options', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  global.fetch = jest.fn().mockResolvedValue(aiAnswer({
    weights: { gpu: 0.6, cpu: 0.3, ram: 0.1 },
    keywords: { cpu: ['Ryzen'] },
    summary: 'Dồn ngân sách cho GPU.',
  }));
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [
    product(slot, { id: ids[slot], title: `Test ${slot}` }),
    ...(slot === 'cpu' ? [product('cpu', { id: '5a00000000000000000000a1', title: 'Ryzen 5 fast' })] : []),
  ]])));
  const response = await request(appFor('post', '/', planBuild)).post('/').send({ budget: 2000, goal: 'gaming', brief: 'chơi game' });
  expect(response.status).toBe(200);
  expect(response.body.ai).toMatchObject({ source: 'ai', summary: 'Dồn ngân sách cho GPU.' });
  const gpu = response.body.slots.find((entry: any) => entry.slot === 'gpu');
  const cpu = response.body.slots.find((entry: any) => entry.slot === 'cpu');
  expect(gpu.share).toBeGreaterThan(cpu.share);
  // The keyword hinted by the AI is listed first and flagged, never invented.
  expect(cpu.options[0].title).toBe('Ryzen 5 fast');
  expect(cpu.options[0].matchesBrief).toBe(true);
});

test('without an AI key the plan still works and says it used the goal profile', async () => {
  delete process.env.GEMINI_API_KEY;
  mockCatalog(Object.fromEntries(PC_SLOTS.map(slot => [slot, [product(slot)]])));
  const response = await request(appFor('post', '/', planBuild)).post('/').send({ budget: 1000, goal: 'office' });
  expect(response.status).toBe(200);
  expect(response.body.ai.source).toBe('fallback');
  expect(response.body.ai.summary).toBeNull();
  expect(response.body.slots).toHaveLength(PC_SLOTS.length);
});

test('budget and goal are validated', async () => {
  expect((await plan({ budget: 100, goal: 'gaming' })).status).toBe(400);
  expect((await plan({ budget: 25000, goal: 'gaming' })).status).toBe(400);
  expect((await plan({ budget: 1000, goal: 'mining' })).status).toBe(400);
  expect(db.products.findMany).not.toHaveBeenCalled();
});