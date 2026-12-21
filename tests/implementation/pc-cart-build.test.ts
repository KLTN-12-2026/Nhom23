import request from 'supertest';
import db, { resetDb } from './mocks/prisma';
import { appFor, productId, shopId } from './helpers';
import { cartLineKey } from '@packages/utils/cart';
import { groupCartBuilds, mergePcBuildIntoCart, normalizeBuildTag, removeCartBuild } from '@packages/utils/pc-cart';
import { shoppingPayload } from '../../apps/auth-service/src/controllers/shopping-state.controller';
import { trustedCartItems } from '../../apps/order-service/src/routes/checkout-quote';
import { inspectCart } from '../../apps/order-service/src/routes/customer-tools.controller';

const tag = { buildId: 'pc-abc123', buildName: 'Gaming rig' };
const part = (id: string, price: number) => ({ id, title: `Part ${id}`, sale_price: price, stock: 5, selectedOptions: { color: '', size: '' } });

beforeEach(() => { resetDb(); });

test('every component of a build is tagged, including ones already in the cart', () => {
  const existing = { ...part('aaaaaaaaaaaaaaaaaaaaaaaa', 90), quantity: 2 };
  const merged = mergePcBuildIntoCart([existing], [part('aaaaaaaaaaaaaaaaaaaaaaaa', 95), part('bbbbbbbbbbbbbbbbbbbbbbbb', 50)], tag);
  expect(merged.added).toBe(1);
  expect(merged.kept).toBe(1);
  expect(merged.cart.every(line => line.buildId === tag.buildId && line.buildName === tag.buildName)).toBe(true);
  // The buyer's quantity survives and a repeated add never doubles the order.
  expect(merged.cart[0].quantity).toBe(2);
  const again = mergePcBuildIntoCart(merged.cart, [part('aaaaaaaaaaaaaaaaaaaaaaaa', 95), part('bbbbbbbbbbbbbbbbbbbbbbbb', 50)], tag);
  expect(again.cart).toHaveLength(2);
  expect(again.addedLines).toHaveLength(0);
});

test('a build group reports its components and live line prices, ignoring untagged lines', () => {
  const cart = [
    { ...part('aaaaaaaaaaaaaaaaaaaaaaaa', 100), ...tag },
    { ...part('bbbbbbbbbbbbbbbbbbbbbbbb', 50.5), ...tag },
    { ...part('cccccccccccccccccccccccc', 10) },
    { ...part('dddddddddddddddddddddddd', 10), buildId: 'bad id!', buildName: 'x' },
  ];
  const groups = groupCartBuilds(cart);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ buildId: tag.buildId, buildName: tag.buildName, count: 2, subtotal: 150.5 });
  expect(groups[0].keys).toEqual([cartLineKey(cart[0]), cartLineKey(cart[1])]);
});

test('removing a build keeps components the buyer added on their own', () => {
  const own = part('cccccccccccccccccccccccc', 10);
  const cart = [{ ...part('aaaaaaaaaaaaaaaaaaaaaaaa', 100), ...tag }, own];
  expect(removeCartBuild(cart, tag.buildId)).toEqual([own]);
  expect(removeCartBuild(cart, 'pc-other')).toHaveLength(2);
});

test('a malformed build tag is dropped instead of rejecting the cart', () => {
  expect(normalizeBuildTag({ buildId: 'pc ok', buildName: 'x' })).toBeNull();
  expect(normalizeBuildTag({ buildName: 'no id' })).toBeNull();
  expect(normalizeBuildTag(null)).toBeNull();
  expect(normalizeBuildTag({ buildId: 'pc-abc123', buildName: `  ${'a'.repeat(120)}  ` })?.buildName).toHaveLength(80);
});

test('saved shopping state keeps a valid build tag and strips an invalid one', () => {
  const stored = shoppingPayload({ cart: [{ id: productId, title: 'GPU', price: 10, ...tag }], wishlist: [] }).cart[0];
  expect(stored).toMatchObject(tag);
  const stripped = shoppingPayload({ cart: [{ id: productId, price: 10, buildId: '<script>', buildName: 'x' }], wishlist: [] }).cart[0];
  expect(stripped).not.toHaveProperty('buildId');
  expect(stripped).not.toHaveProperty('buildName');
});

test('checkout trusts the build tag for grouping but never for pricing', async () => {
  db.products.findMany.mockResolvedValue([{ id: productId, title: 'GPU', shopId, stock: 5, sale_price: 90, colors: [], sizes: [], variants: [], images: [], discount_codes: [] }]);
  const [line] = await trustedCartItems([{ id: productId, quantity: 1, sale_price: 1, ...tag }]);
  expect(line).toMatchObject({ ...tag, sale_price: 90 });
});

test('cart review rows expose the build so the cart page can group them', async () => {
  db.products.findMany.mockResolvedValue([{ id: productId, title: 'GPU', slug: 'gpu', shopId, sale_price: 90, stock: 5, colors: [], sizes: [], variants: [], images: [], shop: { name: 'Shop', sellers: {} } }]);
  const res = await request(appFor('post', '/', inspectCart)).post('/').send({ cart: [{ id: productId, quantity: 1, ...tag }] });
  expect(res.status).toBe(200);
  expect(res.body.rows[0]).toMatchObject({ ...tag, available: true });
});
