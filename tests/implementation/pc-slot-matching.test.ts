import { componentMatches } from '@packages/utils/pc-build';

const product = (category: string, subCategory: string, tags: string[] = []) => ({ category, subCategory, tags });

const coolingProducts = [
  { label: 'tản nhiệt', category: 'Tản nhiệt', subCategory: 'Tản nhiệt CPU', tags: [] as string[] },
  { label: 'cooling subcategory', category: 'PC', subCategory: 'COOLING', tags: [] as string[] },
  { label: 'cooler tag', category: 'PC', subCategory: 'Accessories', tags: ['cpu cooler'] },
  { label: 'gpu water block', category: 'Tản nhiệt', subCategory: 'Water block GPU', tags: [] as string[] },
];

test.each(coolingProducts)('cooling products never fill the part they cool ($label)', async ({ category, subCategory, tags }) => {
  for (const slot of ['cpu', 'motherboard', 'ram', 'gpu'] as const) {
    expect(componentMatches(product(category, subCategory, tags), slot)).toBe(false);
  }
});

test('cooling products are still discoverable as coolers', () => {
  expect(componentMatches(product('PC', 'Accessories', ['cooling']), 'cooler')).toBe(true);
  expect(componentMatches(product('Tản nhiệt', 'Tản nhiệt CPU', ['tản nhiệt']), 'cooler')).toBe(true);
});

test('accessories for other devices never fill a PC slot', () => {
  expect(componentMatches(product('Phụ kiện', 'Phone case'), 'case')).toBe(false);
  expect(componentMatches(product('Thiết bị mạng', 'NAS storage'), 'storage')).toBe(false);
});

const realComponents = [
  { category: 'CPU', subCategory: 'Bộ xử lý', tags: ['processor', 'AM5'], slot: 'cpu' },
  { category: 'Linh kiện máy tính', subCategory: 'Mainboard', tags: ['mainboard'], slot: 'motherboard' },
  { category: 'Linh kiện', subCategory: 'RAM DDR5', tags: ['memory'], slot: 'ram' },
  { category: 'Linh kiện', subCategory: 'Card đồ họa', tags: ['vga'], slot: 'gpu' },
  { category: 'Linh kiện', subCategory: 'Ổ cứng', tags: ['ssd1tb'], slot: 'storage' },
  { category: 'Linh kiện', subCategory: 'Nguồn', tags: ['psu750w'], slot: 'psu' },
  { category: 'Linh kiện', subCategory: 'Vỏ case', tags: ['case'], slot: 'case' },
];

test.each(realComponents)('real components keep matching their own slot ($subCategory)', async ({ category, subCategory, tags, slot }) => {
  expect(componentMatches(product(category, subCategory, tags), slot as any)).toBe(true);
});

test('a component that merely mentions cooling stays in its own slot', () => {
  expect(componentMatches(product('Linh kiện', 'RAM DDR5 có tản nhiệt'), 'ram')).toBe(true);
  expect(componentMatches(product('Linh kiện', 'Bộ xử lý', ['includes cooler']), 'cpu')).toBe(true);
  expect(componentMatches(product('Linh kiện', 'Ổ cứng NAS', ['hdd']), 'storage')).toBe(true);
});

test('letter adjacency does not create cross-slot matches', () => {
  expect(componentMatches(product('Linh kiện', 'Mainboard hỗ trợ DRAM DDR5'), 'ram')).toBe(false);
});
