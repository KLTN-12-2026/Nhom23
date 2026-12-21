import { assessCompatibility, PC_MANUAL_CHECK_NOTE } from '@packages/utils/pc-build';

const part = (custom_specification: unknown) => ({ custom_specification });
const byId = (parts: Record<string, unknown>, id: string) => assessCompatibility(
  Object.fromEntries(Object.entries(parts).map(([slot, specs]) => [slot, part(specs)])),
).checks.find(check => check.id === id)!;

test('cooler socket support is compared against the selected CPU', () => {
  expect(byId({ cpu: { socket: 'AM5' }, cooler: { socket: 'AM4 / AM5 / LGA1700' } }, 'coolerSocket')).toMatchObject({
    status: 'passed', slots: ['cpu', 'cooler'], values: { cpu: 'AM5', cooler: 'AM4 / AM5 / LGA1700' },
  });
  expect(byId({ cpu: { socket: 'LGA1700' }, cooler: { socket: 'AM4 / AM5' } }, 'coolerSocket')).toMatchObject({
    status: 'conflict', missing: [],
  });
  expect(byId({ cpu: { socket: 'LGA1700' }, cooler: {} }, 'coolerSocket')).toMatchObject({
    status: 'unknown', missing: ['cooler'],
  });
});

test('a case must support the motherboard form factor or a larger standard', () => {
  expect(byId({ motherboard: { formFactor: 'Micro-ATX' }, case: { supportedFormFactors: 'ATX, Micro-ATX, Mini-ITX' } }, 'formFactor').status).toBe('passed');
  expect(byId({ motherboard: { formFactor: 'ATX' }, case: { supportedFormFactors: 'ATX' } }, 'formFactor').status).toBe('passed');
  expect(byId({ motherboard: { formFactor: 'E-ATX' }, case: { supportedFormFactors: 'ATX, Micro-ATX' } }, 'formFactor')).toMatchObject({
    status: 'conflict', missing: [], values: { motherboard: 'E-ATX', case: 'ATX / M-ATX' },
  });
  expect(byId({ motherboard: { formFactor: 'ATX' }, case: { formFactors: 'MICRO ATX / MINI ITX' } }, 'formFactor')).toMatchObject({
    status: 'conflict',
  });
});

test('graphics card length must fit the case clearance', () => {
  expect(byId({ case: [{ name: 'Maximum GPU length', value: '426 mm' }], gpu: [{ name: 'Card length', value: '320 mm' }] }, 'gpuLength')).toMatchObject({
    status: 'passed', values: { case: '426 mm', gpu: '320 mm' },
  });
  expect(byId({ case: { maxGpuLength: '426 mm' }, gpu: { 'GPU length': '320 mm' } }, 'gpuLength').status).toBe('passed');
  expect(byId({ case: { maxGpuLength: '400 mm' }, gpu: { length: '336 mm' } }, 'gpuLength')).toMatchObject({
    status: 'passed', values: { case: '400 mm', gpu: '336 mm' },
  });
  expect(byId({ case: { gpuClearance: '330 mm' }, gpu: { cardLength: '336 mm' } }, 'gpuLength')).toMatchObject({
    status: 'conflict', missing: [], message: 'Graphics card is 336 mm; the case allows up to 330 mm.',
  });
  expect(byId({ case: { maxGpuLength: '320-340 mm' }, gpu: { length: '336 mm' } }, 'gpuLength')).toMatchObject({
    status: 'unknown', missing: ['case'],
  });
});

test('CPU cooler height must fit the case clearance and support inches or centimetres', () => {
  expect(byId({ case: { maxCpuCoolerHeight: '17 cm' }, cooler: { height: '165 mm' } }, 'coolerHeight')).toMatchObject({
    status: 'passed', values: { case: '170 mm', cooler: '165 mm' },
  });
  expect(byId({ case: { maxCoolerHeight: '160 mm' }, cooler: { height: '6.5 in' } }, 'coolerHeight').status).toBe('conflict');
  expect(byId({ case: { coolerClearance: '160 mm' }, cooler: { type: 'AIO 360' } }, 'coolerHeight')).toMatchObject({
    status: 'unknown', missing: ['cooler'],
  });
});

test('estimated power draw uses CPU and GPU TDP plus a system baseline', () => {
  const report = byId({ cpu: { tdp: '125 W' }, gpu: { powerConsumption: '320 W' }, psu: { wattage: '750 W' } }, 'power');
  expect(report).toMatchObject({ status: 'passed', missing: [], values: { cpu: '125 W', gpu: '320 W', psu: '750 W' } });
  expect(report.detail).toContain('Estimated draw 505 W');
  const weak = byId({ cpu: { tdp: '125 W' }, gpu: { tdp: '320 W' }, psu: { wattage: '450 W' } }, 'power');
  expect(weak.status).toBe('conflict');
  expect(weak.message).toBe('Estimated system draw is 505 W; the selected PSU is 450 W.');
});

test('power estimate stays silent until every selected part reports TDP', () => {
  const checks = assessCompatibility({ cpu: part({ tdp: '125 W' }), gpu: part({ wattage: '250 W' }), psu: part({ wattage: '750 W' }) }).checks;
  expect(checks.map(check => check.id)).not.toContain('power');
});

test('physical checks only appear when both sides are selected', () => {
  expect(assessCompatibility({ case: part({ maxGpuLength: '330 mm' }) }).checks).toEqual([]);
  expect(assessCompatibility({ cooler: part({ socket: 'AM5' }) }).checks).toEqual([]);
});

test('new checks surface as blocking issues and keep the manual review note', () => {
  const report = assessCompatibility({
    cpu: part({ socket: 'AM5', tdp: '120 W' }),
    motherboard: part({ socket: 'AM5', formFactor: 'E-ATX' }),
    gpu: part({ length: '400 mm', tdp: '350 W' }),
    cooler: part({ socket: 'AM5', height: '170 mm' }),
    case: part({ supportedFormFactors: 'ATX, Micro-ATX', maxGpuLength: '330 mm', maxCoolerHeight: '160 mm' }),
    psu: part({ wattage: '500 W' }),
  });
  const conflicts = report.checks.filter(check => check.status === 'conflict').map(check => check.id);
  expect(conflicts).toEqual(expect.arrayContaining(['formFactor', 'gpuLength', 'coolerHeight', 'power']));
  expect(report.issues.filter(issue => issue.level === 'error')).toHaveLength(conflicts.length);
  expect(report.notes).toEqual([PC_MANUAL_CHECK_NOTE]);
});

test('conflict issues carry the slots that need a compatible replacement', () => {
  const report = assessCompatibility({ cpu: part({ socket: 'AM5' }), motherboard: part({ socket: 'LGA1700' }) });
  expect(report.issues[0]).toMatchObject({ level: 'error', slots: ['cpu', 'motherboard'] });
});
