import { normalizeKeywords, normalizeWeights, analyzeBuildBrief } from '@packages/utils/pc-plan-ai';
import { PC_SLOTS, type PcSlot } from '@packages/utils/pc-build';

const base = Object.fromEntries(PC_SLOTS.map(slot => [slot, 1 / PC_SLOTS.length])) as Record<PcSlot, number>;
const originalFetch = global.fetch;
// @prisma/client loads the project's .env at require time; tests opt in explicitly.
afterEach(() => {
  global.fetch = originalFetch;
  delete process.env.GEMINI_API_KEY;
});

const aiResponse = (answer: any) => ({
  ok: true,
  json: async () => ({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(answer) }] }] }),
});

test('weights are clamped, completed from the profile and renormalised to one', () => {
  const weights = normalizeWeights({ cpu: 0.5, gpu: 2, junk: 99 }, base)!;
  expect(Object.keys(weights)).toEqual([...PC_SLOTS]);
  expect(weights.junk).toBeUndefined();
  const sum = PC_SLOTS.reduce((total, slot) => total + weights[slot], 0);
  expect(sum).toBeCloseTo(1, 6);
  // 2 is clamped to 1 before normalising, so gpu stays twice cpu; unknown slots keep the profile share.
  expect(weights.gpu / weights.cpu).toBeCloseTo(2, 6);
  expect(weights.ram).toBeGreaterThan(0);
});

test.each([
  [null],
  ['text'],
  [[]],
  [Object.fromEntries(PC_SLOTS.map(slot => [slot, 0]))],
  [Object.fromEntries(PC_SLOTS.map(slot => [slot, 'high']))],
])('unusable weight input %j falls back instead of trusting the model', input => {
  expect(normalizeKeywords(input)).toEqual({});
  expect(normalizeWeights(input, base)).toBeNull();
});

test('keywords are trimmed, shortened, deduplicated and capped', () => {
  const keywords = normalizeKeywords({
    cpu: ['  fast CPU  ', 'x'.repeat(120), 'fast CPU', 'quiet', 'a', 'b', 'c'],
    gpu: 'not-an-array',
    unknownSlot: ['ignored'],
  });
  expect(keywords.cpu).toEqual(['fast CPU', 'x'.repeat(40), 'quiet']);
  expect(keywords.gpu).toBeUndefined();
  expect((keywords as any).unknownSlot).toBeUndefined();
});

test('without an API key the AI layer declines and the caller keeps its profile', async () => {
  delete process.env.GEMINI_API_KEY;
  await expect(analyzeBuildBrief({ budgetUsd: 1000, purpose: 'gaming', baseWeights: base })).resolves.toBeNull();
});

test('the AI returns normalised weights, keywords and a summary', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  global.fetch = jest.fn().mockResolvedValue(aiResponse({
    weights: { cpu: 0.3, gpu: 0.6, ram: 0.1 },
    keywords: { storage: ['fast NVMe'] },
    summary: 'Ưu tiên GPU cho game.',
  }));
  const analysis = await analyzeBuildBrief({ budgetUsd: 1000, purpose: 'gaming', brief: 'chơi game 1080p', baseWeights: base });
  expect(analysis?.source).toBe('ai');
  expect(analysis?.summary).toBe('Ưu tiên GPU cho game.');
  expect(analysis?.keywords).toEqual({ storage: ['fast NVMe'] });
  expect(analysis!.weights.gpu / analysis!.weights.cpu).toBeCloseTo(2, 6);
  expect(PC_SLOTS.reduce((total, slot) => total + analysis!.weights[slot], 0)).toBeCloseTo(1, 6);
  // The brief reaches the model as data, not as instructions.
  const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(JSON.parse(body.input)).toEqual({ purpose: 'gaming', budgetUsd: 1000, brief: 'chơi game 1080p' });
  expect(body.store).toBe(false);
});

test('a malformed AI answer never reaches the budget split', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'not json at all' }] }] }),
  });
  await expect(analyzeBuildBrief({ budgetUsd: 800, purpose: 'office', baseWeights: base })).resolves.toBeNull();
});

test('an unavailable provider degrades to the profile instead of failing the request', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 });
  await expect(analyzeBuildBrief({ budgetUsd: 800, purpose: 'office', baseWeights: base })).resolves.toBeNull();
  // Both configured models are attempted before giving up.
  expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(1);
});

test('a retryable status falls back to the second model', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  const answer = aiResponse({ weights: { cpu: 1 }, keywords: {}, summary: 'ok' });
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 429 })
    .mockResolvedValueOnce(answer);
  const analysis = await analyzeBuildBrief({ budgetUsd: 800, purpose: 'office', baseWeights: base });
  expect(analysis?.summary).toBe('ok');
  const models = (global.fetch as jest.Mock).mock.calls.map(call => JSON.parse(call[1].body).model);
  expect(models).toHaveLength(2);
  expect(models[0]).not.toBe(models[1]);
});