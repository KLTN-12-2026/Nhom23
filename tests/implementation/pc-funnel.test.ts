import db, { resetDb } from './mocks/prisma';
import { recordPcBuilderEvent } from '../../apps/kafka-service/src/services/pc-funnel.service';

const userId = '111111111111111111111111';
const templateId = '8d0000000000000000000001';

beforeEach(resetDb);

test('a funnel event is stored with allowlisted, bounded metadata', async () => {
  db.behaviorLog.create.mockResolvedValue({});
  const stored = await recordPcBuilderEvent({
    action: 'pc_build_completed', eventId: 'abc-123', userId, source: 'pc-builder',
    parts: 8, missing: 0, total: 1234.4, added: '8', kept: -3, budget: 'x',
    slot: 'cpu', goal: 'gaming', templateId, secret: 'must not be stored',
  });
  expect(stored).toBe(true);
  const data = db.behaviorLog.create.mock.calls[0][0].data;
  expect(data).toMatchObject({
    eventId: 'pc_build_completed:abc-123', action: 'pc_build_completed', userId,
    source: 'pc-builder', type: 'funnel', message: 'PC builder funnel: pc_build_completed',
  });
  expect(data.metadata).toEqual({ source: 'pc-builder', slot: 'cpu', goal: 'gaming', templateId, parts: 8, missing: 0, total: 1234, added: 8, kept: 0 });
  expect(JSON.stringify(data.metadata)).not.toContain('must not be stored');
});

test('unknown actions and unknown slots are never persisted', async () => {
  expect(await recordPcBuilderEvent({ action: 'pc_build_hacked' })).toBe(false);
  expect(await recordPcBuilderEvent(null)).toBe(false);
  expect(await recordPcBuilderEvent({ action: 'pc_slot_selected', slot: 'monitor', goal: 'crypto', userId: 'not-an-id' })).toBe(true);
  const data = db.behaviorLog.create.mock.calls[0][0].data;
  expect(data.userId).toBeNull();
  expect(data.metadata).toEqual({});
  expect(db.behaviorLog.create).toHaveBeenCalledTimes(1);
});

test('a retried browser event is ignored instead of failing the queue', async () => {
  const duplicate = Object.assign(new Error('duplicate'), { code: 'P2002' });
  db.behaviorLog.create.mockRejectedValue(duplicate);
  await expect(recordPcBuilderEvent({ action: 'pc_build_started', eventId: 'same' })).resolves.toBe(false);

  db.behaviorLog.create.mockRejectedValue(new Error('database down'));
  await expect(recordPcBuilderEvent({ action: 'pc_build_started', eventId: 'other' })).rejects.toThrow('database down');
});
