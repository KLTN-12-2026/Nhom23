import prisma from '@packages/libs/prisma';
import { randomUUID } from 'node:crypto';

const FUNNEL_ACTIONS = new Set(['pc_build_started', 'pc_slot_selected', 'pc_build_saved', 'pc_build_completed']);
const SLOTS = new Set(['cpu', 'motherboard', 'ram', 'gpu', 'storage', 'psu', 'case', 'cooler']);
const GOALS = new Set(['office', 'gaming', 'creative']);
const NUMERIC_FIELDS = ['parts', 'missing', 'total', 'added', 'kept', 'budget'];

const objectId = (value: unknown) => (typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) ? value : undefined);
const boundedText = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
const boundedCount = (value: unknown) => (Number.isFinite(Number(value)) ? Math.min(1_000_000, Math.max(0, Math.round(Number(value)))) : undefined);

/**
 * Stores PC Builder funnel events in the shared behaviour log. Events arrive from the public
 * track-event route, so every field is allowlisted and bounded before it is persisted.
 */
export async function recordPcBuilderEvent(event: any) {
  if (!event || typeof event !== 'object' || !FUNNEL_ACTIONS.has(event.action)) return false;
  const metadata: Record<string, string | number> = {};
  const source = boundedText(event.source, 40);
  if (source) metadata.source = source;
  const slot = boundedText(event.slot, 20);
  if (slot && SLOTS.has(slot)) metadata.slot = slot;
  const goal = boundedText(event.goal, 20);
  if (goal && GOALS.has(goal)) metadata.goal = goal;
  const templateId = objectId(event.templateId);
  if (templateId) metadata.templateId = templateId;
  for (const field of NUMERIC_FIELDS) {
    const value = boundedCount(event[field]);
    if (value !== undefined) metadata[field] = value;
  }
  const eventId = `${event.action}:${boundedText(event.eventId, 80) || randomUUID()}`;
  try {
    await prisma.behaviorLog.create({
      data: {
        eventId,
        action: event.action,
        userId: objectId(event.userId) ?? null,
        source: 'pc-builder',
        type: 'funnel',
        message: `PC builder funnel: ${event.action}`,
        metadata,
      },
    });
    return true;
  } catch (error: any) {
    // A retried browser request reuses its event id; duplicate rows are expected and ignored.
    if (error?.code === 'P2002') return false;
    throw error;
  }
}
