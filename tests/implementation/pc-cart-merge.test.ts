import { mergePcBuildIntoCart } from '@packages/utils/pc-cart';

const part = (id: string, price: number, extra: Record<string, any> = {}) => ({
  id, slot: 'cpu', title: `Part ${id}`, sale_price: price, stock: 5,
  selectedOptions: { color: '', size: '' }, ...extra,
});

test('adding the same build twice never doubles component quantities', () => {
  const first = mergePcBuildIntoCart([], [part('a', 100), part('b', 50)]);
  expect(first.added).toBe(2);
  expect(first.kept).toBe(0);
  expect(first.cart.map(line => line.quantity)).toEqual([1, 1]);

  const second = mergePcBuildIntoCart(first.cart, [part('a', 100), part('b', 50)]);
  expect(second.added).toBe(0);
  expect(second.kept).toBe(2);
  expect(second.cart.map(line => line.quantity)).toEqual([1, 1]);
});

test('an existing component keeps the buyer quantity and only refreshes its price', () => {
  const existing = [{ ...part('a', 90), price: 90, quantity: 3 }];
  const merged = mergePcBuildIntoCart(existing, [part('a', 120), part('b', 40)]);
  expect(merged.kept).toBe(1);
  expect(merged.added).toBe(1);
  const refreshed = merged.cart.find(line => line.id === 'a')!;
  expect(refreshed.quantity).toBe(3);
  expect(refreshed.price).toBe(120);
  expect(refreshed.sale_price).toBe(120);
});

test('different options or a replaced variant stay separate cart lines', () => {
  const existing = [{ ...part('a', 100, { selectedOptions: { color: 'Black', size: '' } }), price: 100 }];
  const merged = mergePcBuildIntoCart(existing, [part('a', 110, { selectedOptions: { color: 'White', size: '' } })]);
  expect(merged.added).toBe(1);
  expect(merged.kept).toBe(0);
  expect(merged.cart).toHaveLength(2);
});

test('incomplete quoted payloads are ignored instead of creating broken cart lines', () => {
  const merged = mergePcBuildIntoCart([], [null, { slot: 'cpu' }, part('ok', 10)]);
  expect(merged.added).toBe(1);
  expect(merged.cart.map(line => line.id)).toEqual(['ok']);
});
