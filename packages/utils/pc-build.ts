export const PC_SLOTS = ['cpu', 'motherboard', 'ram', 'gpu', 'storage', 'psu', 'case', 'cooler'] as const;
export type PcSlot = typeof PC_SLOTS[number];
export const PC_SLOT_LABELS: Record<PcSlot, string> = {
  cpu: 'CPU / Processor', motherboard: 'Motherboard', ram: 'Memory / RAM',
  gpu: 'Graphics card', storage: 'Storage', psu: 'Power supply',
  case: 'PC case', cooler: 'CPU cooler',
};
export const COMPONENT_TERMS: Record<PcSlot, string[]> = {
  cpu: ['cpu', 'processor', 'bộ xử lý'], motherboard: ['motherboard', 'mainboard', 'bo mạch'],
  ram: ['ram', 'memory', 'bộ nhớ'], gpu: ['gpu', 'vga', 'graphics', 'card đồ họa'],
  storage: ['ssd', 'hdd', 'storage', 'ổ cứng'], psu: ['psu', 'power supply', 'nguồn'],
  case: ['case', 'vỏ máy'], cooler: ['cooler', 'cooling', 'tản nhiệt'],
};
function normalizeComponentText(value: unknown) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
}

const SLOT_TERMS = Object.fromEntries(PC_SLOTS.map(slot => [slot, COMPONENT_TERMS[slot].map(normalizeComponentText)])) as Record<PcSlot, string[]>;

const COOLING_HEAD = /^(?:pc |may tinh )?(?:tan nhiet|cooler|cooling|thermal|aio|water ?block|quat)/;

/**
 * A product whose own classification leads with another part must not fill this slot. Head-of-field
 * matching keeps products that only mention the word, such as "RAM DDR5 có tản nhiệt".
 */
const SLOT_EXCLUSIONS: Record<PcSlot, RegExp[]> = {
  cpu: [COOLING_HEAD],
  motherboard: [COOLING_HEAD],
  ram: [COOLING_HEAD],
  gpu: [COOLING_HEAD],
  storage: [/^(?:thiet bi mang|nas|network attached|luu tru mang)/],
  psu: [/^(?:ups|bo luu dien)/],
  case: [/^(?:op lung|phone case|bao da|tui|balo|phu kien dien thoai)/],
  cooler: [],
};

// A tag that names a cooling product describes a cooler, not the part it cools.
const COOLING_TAG = /^(?:cpu |gpu |vga |ram |mainboard |motherboard )?(?:cooler|cooling|tan nhiet|thermal|aio|water ?block)\b/;

// Substring matching so compact tags such as "ssd1tb" still match, but letters never do ("DRAM" is not RAM).
function containsComponentTerm(text: string, term: string) {
  for (let index = text.indexOf(term); index >= 0; index = text.indexOf(term, index + 1)) {
    const before = index === 0 ? '' : text[index - 1];
    const after = text[index + term.length] || '';
    const isLetter = (character: string) => /[a-z]/.test(character);
    if (!isLetter(before) && !isLetter(after)) return true;
  }
  return false;
}

export function componentMatches(product: any, slot: PcSlot) {
  const category = normalizeComponentText(product?.category);
  const subCategory = normalizeComponentText(product?.subCategory);
  const primary = `${category} ${subCategory}`;
  const tags = (Array.isArray(product?.tags) ? product.tags : []).map((tag: string) => normalizeComponentText(tag));
  if (SLOT_EXCLUSIONS[slot].some(pattern => pattern.test(category) || pattern.test(subCategory))) return false;
  if (slot !== 'cooler' && tags.some((tag: string) => COOLING_TAG.test(tag))) return false;
  const matches = (text: string) => SLOT_TERMS[slot].some(term => containsComponentTerm(text, term));
  return matches(primary) || tags.some(matches);
}
function specificationKey(key: string) {
  return key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Read seller labels without guessing specifications from titles or model numbers. */
export function specifications(raw: unknown): Record<string, string> {
  const result: Record<string, string> = Object.create(null);
  const valueText = (value: unknown): string => {
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim().toUpperCase();
    if (Array.isArray(value)) return value.filter(item => typeof item === 'string' || typeof item === 'number').map(valueText).filter(Boolean).join(' / ');
    return '';
  };
  let count = 0;
  const add = (key: unknown, value: unknown) => {
    if (typeof key !== 'string' || count++ >= 200) return;
    const normalized = specificationKey(key);
    const text = valueText(value);
    if (!normalized || !text) return;
    // Keep contradictory duplicates visible to the checker instead of trusting the last row.
    result[normalized] = result[normalized] && result[normalized] !== text ? `${result[normalized]} / ${text}` : text;
  };
  const visit = (value: unknown, depth = 0) => {
    if (depth > 3 || count >= 200 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const row of value.slice(0, 200)) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        add([row.name, row.key, row.label].find(label => typeof label === 'string' && label.trim()), row.value);
      }
    } else {
      for (const [key, item] of Object.entries(value).slice(0, 200)) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          if ('value' in item) add(key, item.value);
          else visit(item, depth + 1);
        } else add(key, item);
      }
    }
  };
  if (typeof raw === 'string' && raw.length <= 20000) {
    try { visit(JSON.parse(raw)); } catch { /* Malformed legacy data remains unknown. */ }
  } else visit(raw);
  return result;
}

const FIELD_ALIASES = {
  socket: ['socket', 'cpusocket', 'processorsocket', 'sockettype', 'socketcpu', 'socketboxuly', 'loaisocket', 'socketmainboard', 'socketmotherboard', 'socketbomachchu', 'socketbomach', 'sockethotro', 'supportedsocket', 'khecamcpu', 'chancamcpu'],
  memory: ['memorytype', 'ramtype', 'typeofmemory', 'typeofram', 'rammemorytype', 'memorytechnology', 'ramtechnology', 'supportedmemorytype', 'supportedmemory', 'memorysupport', 'ram', 'memory', 'loairam', 'chuanram', 'kieuram', 'loaibonho', 'loaibonhoram', 'loaibonhohotro', 'kieubonho', 'congnghebonho', 'loairamhotro', 'ramhotro', 'bonhohotro', 'hotrobonho'],
  wattage: ['wattage', 'wattagew', 'power', 'psuwattage', 'psupower', 'ratedpower', 'outputpower', 'poweroutput', 'powersupplywattage', 'congsuat', 'congsuatw', 'congsuatnguon', 'congsuatdinhmuc', 'congsuatthuc'],
  recommended: ['recommendedpsuwatts', 'recommendedpsuw', 'recommendedpsu', 'recommendedpowersupply', 'recommendedpsuwattage', 'minimumpsuwatts', 'minimumpsu', 'minimumpowersupply', 'psurequirement', 'requiredpsuwatts', 'nguondenghi', 'nguonkhuyennghi', 'congsuatnguonkhuyennghi', 'nguontoithieu', 'congsuatnguontoithieu'],
};

/** Physical and power fields are checked in the builder but are not required seller inputs. */
const PHYSICAL_ALIASES = {
  tdp: ['tdp', 'tdpcpu', 'tdpgpu', 'gputdp', 'cpupower', 'powerconsumption', 'powerdraw', 'consumption', 'boardpower', 'totalboardpower', 'congsuattieuthu', 'congsuattdp', 'dienangtieuthu', 'mucdienangtieuthu'],
  length: ['length', 'cardlength', 'gpulength', 'graphicscardlength', 'videocardlength', 'gputlength', 'chieudai', 'chieudaicard', 'chieudaigpu', 'dodaicard', 'dodaigpu', 'dodaivga'],
  gpuClearance: ['maxgpulength', 'gpuclearance', 'maximumgpulength', 'maxcardlength', 'maximumcardlength', 'gpulengthsupport', 'chodai gpucard', 'hotrochieudaigpu', 'toidachieudaigpu', 'chieudaigputoida'],
  coolerHeight: ['height', 'coolerheight', 'chieucao', 'chieucaotan', 'chieucaocooler', 'docaotannhiet', 'chieucaotannhiet'],
  coolerClearance: ['maxcoolerheight', 'coolerheightlimit', 'maxcpucoolerheight', 'coolerclearance', 'toidachieucao', 'chieucaotoi da', 'chieucaotoida'],
  formFactor: ['formfactor', 'mainboardformfactor', 'motherboardformfactor', 'kichthuocmainboard', 'kichthuocmain', 'kichthuocbomachchu'],
  supportedFormFactors: ['motherboardsupport', 'supportedmotherboards', 'supportedformfactors', 'supportedformfactor', 'formfactors', 'mainboardsupport', 'formfactorsupported', 'hotromainboard', 'hotroformfactor', 'hotrokichthuocmainboard', 'kichthuocmainboardhotro'],
};

const ALIASES = { ...FIELD_ALIASES, ...PHYSICAL_ALIASES };

/** Shared with the seller editor so adding required fields respects existing labels. */
export function pcSpecificationFieldName(label: string): 'socket' | 'memoryType' | 'wattage' | 'recommendedPsuWatts' | 'cardLength' | undefined {
  const key = specificationKey(label);
  if (PHYSICAL_ALIASES.length.some(alias => specificationKey(alias) === key)) return 'cardLength';
  const names = { socket: 'socket', memory: 'memoryType', wattage: 'wattage', recommended: 'recommendedPsuWatts' } as const;
  for (const field of Object.keys(FIELD_ALIASES) as (keyof typeof FIELD_ALIASES)[]) {
    if (FIELD_ALIASES[field].some(alias => specificationKey(alias) === key)) return names[field];
  }
  return undefined;
}

function fieldValues(specs: Record<string, string>, field: keyof typeof ALIASES): string[] {
  return [...new Set(ALIASES[field].map(alias => specs[specificationKey(alias)]).filter(Boolean))];
}

function hardwareTokens(values: string[], kind: 'socket' | 'memory'): string[] {
  if (!values.length) return [];
  const result = new Set<string>();
  for (const value of values) {
    const text = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[‐‑–—]/g, '-').toUpperCase();
    // Negated and unrecognized entries need review, even if another alias is usable.
    if (/\b(NO|NOT|WITHOUT|UNSUPPORTED|EXCEPT|EXCLUDES|EXCLUDING|UNKNOWN|UNSPECIFIED|TBD|KHONG)\b/.test(text)) return [];
    const compact = text.replace(/\b(?:FC)?LGA\s*-?\s*(\d+)/g, 'LGA$1')
      .replace(/\b(LGA\d{3,4})\s*-\s*V?(\d+)\b/g, '$1V$2')
      .replace(/\b((?:LP)?DDR)\s*-?\s*(\d)/g, '$1$2').replace(/\b(AM|FM)\s*-?\s*(\d)/g, '$1$2');
    const matches = kind === 'socket'
      ? compact.match(/\b(?:LGA\d{3,4}(?:-?V\d)?|AM\d\+?|FM\d\+?|S?TRX?\d|TR4|SP\d)\b\+?/g)
      : compact.match(/\b(?:LP)?DDR[1-6]\b/g);
    // A numeric LGA socket is accepted only from an explicitly named socket field.
    const tokens = matches || (kind === 'socket' && /^\d{3,4}$/.test(compact.trim()) ? [`LGA${compact.trim()}`] : []);
    if (!tokens.length) return [];
    for (const token of tokens) result.add(token.replace(/-V/g, 'V'));
  }
  return [...result].sort();
}

function watts(values: string[]): number | undefined {
  const parsed = values.map(value => {
    // Do not mistake GPU consumption, ranges, efficiency ratings or kW for PSU watts.
    const match = /^(\d{1,4}|\d{1,2}[,.]\d{3})\s*(?:W|WATTS?)?$/.exec(value.trim());
    if (!match) return NaN;
    return Number(match[1].replace(/[,.]/g, ''));
  });
  return parsed.length && parsed.every(value => Number.isFinite(value) && value > 0 && value <= 10000 && value === parsed[0]) ? parsed[0] : undefined;
}

function millimeters(values: string[]): number | undefined {
  const parsed = values.map(value => {
    // Parenthesised notes are ignored, but ranges, decimals per locale and feet stay unknown.
    const text = value.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    const match = /^(\d{1,4}(?:[.,]\d)?)\s*(MM|CM|IN|INCH|")?$/.exec(text);
    if (!match) return NaN;
    const amount = Number(match[1].replace(',', '.'));
    const unit = match[2] || 'MM';
    const mm = unit === 'CM' ? amount * 10 : unit === 'MM' ? amount : amount * 25.4;
    return Math.round(mm * 10) / 10;
  });
  return parsed.length && parsed.every(value => Number.isFinite(value) && value >= 20 && value <= 1000 && value === parsed[0]) ? parsed[0] : undefined;
}

const FORM_FACTOR_RANK: Record<string, number> = { 'E-ATX': 4, ATX: 3, 'M-ATX': 2, 'M-ITX': 1 };

/** Larger boards fit smaller standards, so an ATX case also accepts M-ATX and Mini-ITX. */
function formFactors(values: string[]): string[] {
  const found = new Set<string>();
  for (const value of values) {
    for (const token of value.split(/[,;/|+&()]/)) {
      const text = token.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
      if (!text) continue;
      if (/\bE\s?-?\s?ATX\b|\bEXTENDED\s?ATX\b/.test(text)) found.add('E-ATX');
      else if (/\bM(?:ICRO)?\s?-?\s?ATX\b/.test(text)) found.add('M-ATX');
      else if (/\bATX\b/.test(text)) found.add('ATX');
      else if (/\bM(?:INI)?\s?-?\s?ITX\b|\bITX\b/.test(text)) found.add('M-ITX');
    }
  }
  return [...found];
}

export type PcCompatibilityCheck = {
  id: 'socket' | 'memory' | 'psu' | 'coolerSocket' | 'formFactor' | 'gpuLength' | 'coolerHeight' | 'power';
  status: 'passed' | 'unknown' | 'conflict';
  label: string;
  field: string;
  slots: PcSlot[];
  values: Partial<Record<PcSlot, string>>;
  missing: PcSlot[];
  message: string;
  detail?: string;
};
export const PC_MANUAL_CHECK_NOTE = 'Also check BIOS support, radiator and RAM clearance, connector counts and cooling with the product specifications. These checks are not exhaustive.';
/** Always-on draw used for motherboard, memory, drives, fans and peripherals when a CPU/GPU TDP is known. */
const SYSTEM_BASELINE_WATTS = 60;
const PSU_HEADROOM_PERCENT = 30;

export function assessCompatibility(parts: Partial<Record<PcSlot, any>>) {
  const checks: PcCompatibilityCheck[] = [];
  const specs = Object.fromEntries(Object.entries(parts).map(([slot, part]) => [slot, specifications(part?.custom_specification)]));
  const compare = (a: PcSlot, b: PcSlot, id: 'socket' | 'memory', label: string, field: string) => {
    if (!parts[a] || !parts[b]) return;
    const valuesA = hardwareTokens(fieldValues(specs[a], id), id);
    const valuesB = hardwareTokens(fieldValues(specs[b], id), id);
    const missing: PcSlot[] = [];
    if (valuesA.length !== 1) missing.push(a);
    // A family listing several sockets/DDR generations does not identify the selected model.
    if (valuesB.length !== 1) missing.push(b);
    if (id === 'socket' && valuesA.length === 1 && valuesB.length === 1 && valuesA[0] !== valuesB[0]) {
      const sameUnspecifiedRevision = valuesA[0].replace(/V\d+$/, '') === valuesB[0].replace(/V\d+$/, '') &&
        (!/V\d+$/.test(valuesA[0]) || !/V\d+$/.test(valuesB[0]));
      const differentPrefix = valuesA[0].replace(/^S(?=TR)/, '') === valuesB[0].replace(/^S(?=TR)/, '');
      if (sameUnspecifiedRevision || differentPrefix) missing.push(...[a, b].filter(slot => !missing.includes(slot)));
    }
    const left = valuesA.join(' / '), right = valuesB.join(' / ');
    const status = missing.length ? 'unknown' : valuesB.includes(valuesA[0]) ? 'passed' : 'conflict';
    checks.push({ id, label, field, slots: [a, b], values: { ...(left ? { [a]: left } : {}), ...(right ? { [b]: right } : {}) }, missing, status,
      message: status === 'unknown' ? `Cannot verify ${label}: specifications are missing.` : status === 'conflict' ? `${label} mismatch: ${left} / ${right}.` : '' });
  };
  compare('cpu', 'motherboard', 'socket', 'CPU / motherboard socket', 'Socket');
  compare('ram', 'motherboard', 'memory', 'RAM / motherboard memory type', 'Memory type');
  if (parts.psu && parts.gpu) {
    const supply = watts(fieldValues(specs.psu, 'wattage')), recommended = watts(fieldValues(specs.gpu, 'recommended'));
    const missing: PcSlot[] = [...(supply ? [] : ['psu' as const]), ...(recommended ? [] : ['gpu' as const])];
    const status = missing.length ? 'unknown' : supply! < recommended! ? 'conflict' : 'passed';
    checks.push({ id: 'psu', label: 'PSU capacity', field: 'Wattage / recommended PSU', slots: ['psu', 'gpu'], status, missing,
      values: { ...(supply ? { psu: `${supply} W` } : {}), ...(recommended ? { gpu: `${recommended} W` } : {}) },
      message: status === 'unknown' ? 'Cannot verify PSU capacity: wattage or recommended PSU watts is missing.' : status === 'conflict' ? `GPU recommends at least ${recommended} W; selected PSU is ${supply} W.` : '' });
  }
  if (parts.cpu && parts.cooler) {
    const cpuSockets = hardwareTokens(fieldValues(specs.cpu, 'socket'), 'socket');
    const coolerSockets = hardwareTokens(fieldValues(specs.cooler, 'socket'), 'socket');
    const missing: PcSlot[] = [...(cpuSockets.length === 1 ? [] : ['cpu' as const]), ...(coolerSockets.length ? [] : ['cooler' as const])];
    const status = missing.length ? 'unknown' : coolerSockets.includes(cpuSockets[0]) ? 'passed' : 'conflict';
    checks.push({ id: 'coolerSocket', label: 'CPU cooler / CPU socket', field: 'Socket', slots: ['cpu', 'cooler'], status, missing,
      values: { ...(cpuSockets.length ? { cpu: cpuSockets.join(' / ') } : {}), ...(coolerSockets.length ? { cooler: coolerSockets.join(' / ') } : {}) },
      message: status === 'unknown' ? 'Cannot verify CPU cooler socket support: specifications are missing.' : status === 'conflict' ? `CPU cooler does not list ${cpuSockets[0]} support (listed: ${coolerSockets.join(' / ')}).` : '' });
  }
  if (parts.motherboard && parts.case) {
    const board = formFactors(fieldValues(specs.motherboard, 'formFactor'));
    const support = formFactors(fieldValues(specs.case, 'supportedFormFactors'));
    const missing: PcSlot[] = [...(board.length === 1 ? [] : ['motherboard' as const]), ...(support.length ? [] : ['case' as const])];
    const fits = board.length === 1 && support.length > 0 && Math.max(...support.map(form => FORM_FACTOR_RANK[form] ?? 0)) >= (FORM_FACTOR_RANK[board[0]] ?? 0);
    const status = missing.length ? 'unknown' : fits ? 'passed' : 'conflict';
    checks.push({ id: 'formFactor', label: 'Motherboard / case form factor', field: 'Form factor', slots: ['motherboard', 'case'], status, missing,
      values: { ...(board.length ? { motherboard: board.join(' / ') } : {}), ...(support.length ? { case: support.join(' / ') } : {}) },
      message: status === 'unknown' ? 'Cannot verify motherboard / case form factor: specifications are missing.' : status === 'conflict' ? `Case supports ${support.join(' / ')}, but the motherboard is ${board[0]}.` : '' });
  }
  if (parts.case && parts.gpu) {
    const clearance = millimeters(fieldValues(specs.case, 'gpuClearance'));
    const length = millimeters(fieldValues(specs.gpu, 'length'));
    const missing: PcSlot[] = [...(clearance ? [] : ['case' as const]), ...(length ? [] : ['gpu' as const])];
    const status = missing.length ? 'unknown' : length! > clearance! ? 'conflict' : 'passed';
    checks.push({ id: 'gpuLength', label: 'Graphics card / case clearance', field: 'Card length / max GPU length', slots: ['case', 'gpu'], status, missing,
      values: { ...(clearance ? { case: `${clearance} mm` } : {}), ...(length ? { gpu: `${length} mm` } : {}) },
      message: status === 'unknown' ? 'Cannot verify graphics card clearance: length or maximum GPU length is missing.' : status === 'conflict' ? `Graphics card is ${length} mm; the case allows up to ${clearance} mm.` : '' });
  }
  if (parts.case && parts.cooler) {
    const clearance = millimeters(fieldValues(specs.case, 'coolerClearance'));
    const height = millimeters(fieldValues(specs.cooler, 'coolerHeight'));
    const missing: PcSlot[] = [...(clearance ? [] : ['case' as const]), ...(height ? [] : ['cooler' as const])];
    const status = missing.length ? 'unknown' : height! > clearance! ? 'conflict' : 'passed';
    checks.push({ id: 'coolerHeight', label: 'CPU cooler / case clearance', field: 'Cooler height / max cooler height', slots: ['case', 'cooler'], status, missing,
      values: { ...(clearance ? { case: `${clearance} mm` } : {}), ...(height ? { cooler: `${height} mm` } : {}) },
      message: status === 'unknown' ? 'Cannot verify CPU cooler clearance: height or maximum cooler height is missing.' : status === 'conflict' ? `CPU cooler is ${height} mm; the case allows up to ${clearance} mm.` : '' });
  }
  const drawSlots = (['cpu', 'gpu'] as const).filter(slot => parts[slot]);
  if (parts.psu && drawSlots.length) {
    const draws = drawSlots.map(slot => ({ slot, watts: watts(fieldValues(specs[slot], 'tdp')) }));
    // A partial estimate would read as a guarantee, so the check stays silent until every selected part reports TDP.
    if (draws.every(draw => draw.watts !== undefined)) {
      const supply = watts(fieldValues(specs.psu, 'wattage'));
      const estimate = draws.reduce((sum, draw) => sum + (draw.watts || 0), SYSTEM_BASELINE_WATTS);
      const recommended = Math.ceil(estimate * (1 + PSU_HEADROOM_PERCENT / 100) / 50) * 50;
      const missing: PcSlot[] = supply ? [] : ['psu'];
      const status = missing.length ? 'unknown' : supply! < estimate ? 'conflict' : 'passed';
      checks.push({ id: 'power', label: 'Estimated system power draw', field: 'TDP / PSU wattage', slots: [...drawSlots, 'psu'], status, missing,
        values: { ...Object.fromEntries(draws.map(draw => [draw.slot, `${draw.watts} W`])), ...(supply ? { psu: `${supply} W` } : {}) },
        detail: `Estimated draw ${estimate} W · ${PSU_HEADROOM_PERCENT}% headroom target ${recommended} W`,
        message: status === 'unknown' ? 'Cannot verify estimated power draw: PSU wattage is missing.' : status === 'conflict' ? `Estimated system draw is ${estimate} W; the selected PSU is ${supply} W.` : '' });
    }
  }
  // Slots travel with each issue so the builder can offer a jump to compatible replacements.
  const issues = checks.filter(check => check.status !== 'passed').map(check => ({ level: check.status === 'conflict' ? 'error' as const : 'warning' as const, message: check.message, slots: check.slots }));
  return { checks, issues, notes: [PC_MANUAL_CHECK_NOTE] };
}

export function checkCompatibility(parts: Partial<Record<PcSlot, any>>) {
  return assessCompatibility(parts).issues;
}
