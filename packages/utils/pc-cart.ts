import { cartLineKey } from './cart';

export type PcCartLine = {
  id: string;
  variantId?: string | null;
  selectedOptions?: { color?: string; size?: string };
  quantity?: number;
  buildId?: string;
  buildName?: string;
  [key: string]: any;
};

export const MAX_BUILD_NAME = 80;
/** Build ids come from the client, so only a conservative alphabet reaches storage. */
const BUILD_ID = /^[A-Za-z0-9_-]{4,64}$/;

export type CartBuildTag = { buildId: string; buildName: string };

/**
 * Validates the build a cart line belongs to. A malformed tag is dropped instead of failing the
 * whole cart: the line still sells, it just stops being grouped.
 */
export function normalizeBuildTag(value: unknown): CartBuildTag | null {
  if (!value || typeof value !== 'object') return null;
  const { buildId, buildName } = value as { buildId?: unknown; buildName?: unknown };
  if (typeof buildId !== 'string' || !BUILD_ID.test(buildId)) return null;
  const name = typeof buildName === 'string' ? buildName.trim().slice(0, MAX_BUILD_NAME) : '';
  return { buildId, buildName: name };
}

const linePrice = (line: PcCartLine) => {
  const price = Number(line.sale_price ?? line.price ?? 0);
  return Number.isFinite(price) && price > 0 ? price : 0;
};

export type CartBuildGroup = { buildId: string; buildName: string; count: number; subtotal: number; keys: string[] };

/** Groups the PC components in a cart, in cart order, so the cart can show and remove a whole build. */
export function groupCartBuilds(cart: PcCartLine[]): CartBuildGroup[] {
  const groups = new Map<string, CartBuildGroup>();
  for (const line of cart || []) {
    const tag = normalizeBuildTag(line);
    if (!tag) continue;
    const group = groups.get(tag.buildId);
    if (!group) {
      groups.set(tag.buildId, { ...tag, count: 1, subtotal: Math.round(linePrice(line) * 100), keys: [cartLineKey(line)] });
      continue;
    }
    group.count += 1;
    group.subtotal += Math.round(linePrice(line) * 100);
    group.keys.push(cartLineKey(line));
    if (!group.buildName) group.buildName = tag.buildName;
  }
  return [...groups.values()].map(group => ({ ...group, subtotal: group.subtotal / 100 }));
}

/** Removes one build from the cart without touching components the buyer added on their own. */
export function removeCartBuild<T extends PcCartLine>(cart: T[], buildId: string): T[] {
  return (cart || []).filter(line => normalizeBuildTag(line)?.buildId !== buildId);
}

/**
 * Adds every quoted component once. A component that is already in the cart keeps the buyer's
 * quantity and only has its price and stock snapshot refreshed, so adding the same build twice
 * never doubles the order. Both added and already-present lines are tagged with the same build so
 * the cart can show them together.
 */
export function mergePcBuildIntoCart<T extends PcCartLine>(cart: T[], parts: any[], tag?: unknown) {
  const next = [...cart];
  const touched = new Set<number>();
  const addedIndices: number[] = [];
  let kept = 0;
  for (const product of parts) {
    if (!product || typeof product.id !== 'string') continue;
    const line = { ...product, price: product.sale_price, quantity: 1 } as T;
    const index = next.findIndex(item => cartLineKey(item) === cartLineKey(line));
    if (index < 0) {
      next.push(line);
      touched.add(next.length - 1);
      addedIndices.push(next.length - 1);
      continue;
    }
    kept += 1;
    touched.add(index);
    next[index] = { ...next[index], ...line, quantity: next[index].quantity ?? 1 };
  }
  const normalized = normalizeBuildTag(tag);
  const merged = normalized ? next.map((item, index) => (touched.has(index) ? { ...item, ...normalized } : item)) : next;
  return { cart: merged, addedLines: addedIndices.map(index => merged[index]), added: addedIndices.length, kept };
}
