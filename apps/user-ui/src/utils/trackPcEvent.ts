'use client';

export type PcFunnelAction = 'pc_build_started' | 'pc_slot_selected' | 'pc_build_saved' | 'pc_build_completed';

type PcFunnelMetadata = Record<string, string | number | boolean | undefined>;

/**
 * PC Builder funnel events go through the existing Kafka event pipe; the Kafka service stores them
 * in the behaviour log so drop-off between choosing parts, saving and adding to cart is measurable.
 */
export function trackPcEvent(action: PcFunnelAction, metadata: PcFunnelMetadata = {}, userId?: string | null) {
  if (typeof window === 'undefined') return;
  const eventId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  void fetch('/api/track-event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ ...metadata, action, eventId, source: 'pc-builder', userId: userId || 'anonymous' }),
  }).catch(() => { /* Tracking must never block the builder. */ });
}
