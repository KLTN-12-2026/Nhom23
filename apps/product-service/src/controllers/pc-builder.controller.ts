import prisma from '@packages/libs/prisma';
import { handle, objectId, pageArgs } from '@packages/utils/api';
import { ForbiddenError, NotFoundError, ValidationError } from '@packages/error-handler';
import { Prisma } from '@prisma/client';
import { PC_SLOTS, PcSlot, COMPONENT_TERMS, componentMatches, assessCompatibility } from '@packages/utils/pc-build';
import { analyzeBuildBrief } from '@packages/utils/pc-plan-ai';
import { parsePcSelections } from '@packages/utils/pc-build-selection';
import { usdCents } from '@packages/utils/money';
import { recommendPcProducts, pcAvailableStock } from '@packages/utils/pc-recommendations';

const select = { id: true, title: true, slug: true, category: true, subCategory: true, tags: true, colors: true, sizes: true, sale_price: true, stock: true, custom_specification: true, warranty: true, images: { select: { url: true }, take: 1 }, variants: { where: { active: true }, select: { id: true, sku: true, color: true, size: true, price: true, stock: true } } };
const availableProducts = (): Prisma.productsWhereInput => ({
  status: 'Active', isDeleted: false,
  shop: { sellers: { OR: [{ suspendedAt: null }, { suspendedAt: { isSet: false } }, { suspendedUntil: { not: null, isSet: true, lte: new Date() } }] } },
});
function selectionsFrom(value: unknown) {
  try { return parsePcSelections(value); }
  catch (error) { throw new ValidationError(error instanceof Error ? error.message : 'Invalid PC build'); }
}

const CANDIDATE_CACHE_TTL_MS = 15_000;
const CANDIDATE_CACHE_LIMIT = 120;
const candidateCache = new Map<string, { at: number; products: any[] }>();

/** Browse-level cache only: quotes and cart always re-read price and stock. */
async function cachedCandidates(key: string, load: () => Promise<any[]>) {
  if (process.env.NODE_ENV === 'test') return load();
  const hit = candidateCache.get(key);
  if (hit && Date.now() - hit.at < CANDIDATE_CACHE_TTL_MS) return hit.products;
  const products = await load();
  if (candidateCache.size >= CANDIDATE_CACHE_LIMIT) candidateCache.clear();
  candidateCache.set(key, { at: Date.now(), products });
  return products;
}

async function rankedCatalog(slot: PcSlot, q: string, selected: Partial<Record<PcSlot, any>>, sort: 'recommended' | 'priceAsc' | 'priceDesc', includeConflicts = false) {
  const where: Prisma.productsWhereInput = { ...availableProducts(), stock: { gt: 0 }, AND: [
    { OR: COMPONENT_TERMS[slot].flatMap(term => [{ category: { contains: term, mode: 'insensitive' as const } }, { subCategory: { contains: term, mode: 'insensitive' as const } }, { tags: { has: term } }]) },
    ...(q ? [{ title: { contains: q, mode: 'insensitive' as const } }] : []),
  ] };
  const load = () => prisma.products.findMany({ where, select });
  // The interactive catalog must reflect freshly edited seller specifications.
  const products = includeConflicts ? await load() : await cachedCandidates(`${slot}|${q}`, load);
  const candidates = products.filter(product => componentMatches(product, slot));
  return recommendPcProducts(candidates, slot, selected, sort, includeConflicts);
}

async function syncAvailabilityWatches(buildId: string, ownerId: string, parts: ReturnType<typeof selectionsFrom>) {
  await prisma.pcBuildAvailabilityWatch.deleteMany({ where: { buildId } });
  const productIds = [...new Set(parts.map(part => part.id))];
  if (productIds.length) {
    await prisma.pcBuildAvailabilityWatch.createMany({
      data: productIds.map(productId => ({ buildId, ownerId, productId })),
    });
  }
}

async function quoteSelections(selections: ReturnType<typeof selectionsFrom>) {
  const ids = selections.map(part => part.id);
  const products = await prisma.products.findMany({ where: { ...availableProducts(), id: { in: ids } }, select });
  const parts = selections.map(selection => {
    const product = products.find(item => item.id === selection.id);
    if (!product || !componentMatches(product, selection.slot)) throw new ValidationError('A selected component is unavailable or belongs to a different category');
    const variant = product.variants.find(item => item.id === selection.variantId);
    if ((product.variants.length && !variant) || (!product.variants.length && selection.variantId)) throw new ValidationError(`Select a variant for ${product.title}`);
    const options = selection.selectedOptions || {};
    if (!variant && ((product.colors.length && !product.colors.includes(options.color)) || (product.sizes.length && !product.sizes.includes(options.size)))) throw new ValidationError(`Select options for ${product.title}`);
    const stock = Math.min(product.stock, variant?.stock ?? product.stock);
    return { ...product, slot: selection.slot, stock, variantId: variant?.id || null, sale_price: variant?.price ?? product.sale_price, selectedOptions: variant ? { color: variant.color, size: variant.size } : { color: options.color || '', size: options.size || '' } };
  });
  const compatibility = assessCompatibility(Object.fromEntries(parts.map(part => [part.slot, part])));
  const issues: { level: 'error' | 'warning'; message: string; slots?: PcSlot[] }[] = [...compatibility.issues];
  for (const part of parts) if (part.stock < 1) issues.push({ level: 'error', message: `${part.title} is out of stock.`, slots: [part.slot] });
  return {
    parts,
    issues,
    compatibility: { checks: compatibility.checks, notes: compatibility.notes },
    total: parts.reduce((sum, part) => sum + usdCents(part.sale_price), 0) / 100,
    currency: 'usd',
    canAddToCart: !issues.some(issue => issue.level === 'error'),
  };
}

function quoteSnapshot(quote: Awaited<ReturnType<typeof quoteSelections>>) {
  return {
    parts: quote.parts.map(part => ({
      slot: part.slot,
      id: part.id,
      title: part.title,
      sale_price: part.sale_price,
      stock: part.stock,
      variantId: part.variantId,
      selectedOptions: part.selectedOptions,
      custom_specification: part.custom_specification,
    })),
    issues: quote.issues,
    compatibility: quote.compatibility,
    total: quote.total,
    currency: quote.currency,
    canAddToCart: quote.canAddToCart,
    updatedAt: new Date().toISOString(),
  };
}

function pcBuildResponse(build: { id: string; name: string; parts: unknown; quote: unknown; updatedAt: Date }) {
  return { id: build.id, name: build.name, parts: build.parts, quote: build.quote, updatedAt: build.updatedAt };
}

export const getSavedBuild = handle(async (req, res) => {
  if (req.query.ownerId !== req.user!.id) throw new ForbiddenError();
  res.setHeader('Cache-Control', 'no-store');
  const id = req.user!.id;
  let saved;
  try {
    saved = await prisma.savedPcBuild.upsert({ where: { id }, create: { id, ownerId: id, parts: [] }, update: { ownerId: id } });
  } catch (error) {
    // Two devices may create the initial empty record at the same time.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    saved = await prisma.savedPcBuild.findUniqueOrThrow({ where: { id } });
  }
  const parts = selectionsFrom(saved.parts);
  if (parts.length) await syncAvailabilityWatches(id, id, parts);
  res.json({ parts, quote: saved.quote, revision: saved.revision, updatedAt: saved.updatedAt });
});

export const getSavedBuilds = handle(async (req, res) => {
  if (req.query.ownerId !== req.user!.id) throw new ForbiddenError();
  res.setHeader('Cache-Control', 'no-store');
  const builds = await prisma.pcBuild.findMany({ where: { ownerId: req.user!.id }, orderBy: { updatedAt: 'desc' }, take: 50 });
  res.json({ builds: builds.map(pcBuildResponse) });
});

export const saveBuild = handle(async (req, res) => {
  if (req.body.ownerId !== req.user!.id) throw new ForbiddenError();
  res.setHeader('Cache-Control', 'no-store');
  const revision = req.body.revision;
  if (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647) throw new ValidationError('Invalid revision');
  const parts = selectionsFrom(req.body.parts);
  if (!parts.length) throw new ValidationError('Choose at least one component');
  const quote = quoteSnapshot(await quoteSelections(parts));
  const result = await prisma.savedPcBuild.updateMany({
    where: { id: req.user!.id, revision },
    data: { parts, quote, revision: { increment: 1 } },
  });
  if (!result.count) {
    res.status(409).json({ message: 'Saved PC build changed on another device', code: 'PC_BUILD_CONFLICT' });
    return;
  }
  await syncAvailabilityWatches(req.user!.id, req.user!.id, parts);
  res.json({ revision: revision + 1, quote });
});

export const createPcBuild = handle(async (req, res) => {
  if (req.body.ownerId !== req.user!.id) throw new ForbiddenError();
  res.setHeader('Cache-Control', 'no-store');
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 200) throw new ValidationError('Provide a build name');
  const selections = selectionsFrom(req.body.parts);
  if (!selections.length) throw new ValidationError('Choose at least one component');
  if (await prisma.pcBuild.count({ where: { ownerId: req.user!.id } }) >= 50) throw new ValidationError('You can save up to 50 named PC builds');
  const quote = quoteSnapshot(await quoteSelections(selections));
  const created = await prisma.pcBuild.create({ data: { ownerId: req.user!.id, name, parts: selections, quote } });
  await syncAvailabilityWatches(created.id, req.user!.id, selections);
  res.status(201).json(pcBuildResponse(created));
});

export const getPcBuild = handle(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = objectId(req.params.id);
  const build = await prisma.pcBuild.findFirst({ where: { id, ownerId: req.user!.id } });
  if (!build || build.ownerId !== req.user!.id) throw new NotFoundError('PC build not found');
  res.json(pcBuildResponse(build));
});

export const updatePcBuild = handle(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = objectId(req.params.id);
  const build = await prisma.pcBuild.findFirst({ where: { id, ownerId: req.user!.id } });
  if (!build) throw new NotFoundError('PC build not found');
  const data: Prisma.pcBuildUpdateInput = {};
  if (req.body.name !== undefined) {
    if (typeof req.body.name !== 'string' || !req.body.name.trim() || req.body.name.trim().length > 200) throw new ValidationError('Provide a build name');
    data.name = req.body.name.trim();
  }
  let selections: ReturnType<typeof selectionsFrom> | undefined;
  if (req.body.parts !== undefined) {
    selections = selectionsFrom(req.body.parts);
    if (!selections.length) throw new ValidationError('Choose at least one component');
    data.parts = selections;
    data.quote = quoteSnapshot(await quoteSelections(selections));
  }
  if (!Object.keys(data).length) throw new ValidationError('No build changes provided');
  const updated = await prisma.pcBuild.update({ where: { id }, data });
  if (selections) await syncAvailabilityWatches(updated.id, req.user!.id, selections);
  res.json(pcBuildResponse(updated));
});

export const deletePcBuild = handle(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = objectId(req.params.id);
  const build = await prisma.pcBuild.findFirst({ where: { id, ownerId: req.user!.id } });
  if (!build) throw new NotFoundError('PC build not found');
  await prisma.pcBuildAvailabilityWatch.deleteMany({ where: { buildId: id } });
  await prisma.pcBuild.delete({ where: { id } });
  res.json({ ok: true });
});

export const buildCatalog = handle(async (req, res) => {
  const slot = req.query.slot as PcSlot;
  if (!PC_SLOTS.includes(slot)) throw new ValidationError('Invalid component type');
  const sort = req.query.sort ?? 'recommended';
  if (sort !== 'recommended' && sort !== 'priceAsc' && sort !== 'priceDesc') throw new ValidationError('Invalid sort option');
  let rawParts: unknown = [];
  if (req.query.parts !== undefined) {
    if (typeof req.query.parts !== 'string' || req.query.parts.length > 12000) throw new ValidationError('Invalid PC build');
    try { rawParts = JSON.parse(req.query.parts); } catch { throw new ValidationError('Invalid PC build'); }
  }
  const selections = selectionsFrom(rawParts).filter(part => part.slot !== slot);
  const selectedProducts = selections.length ? await prisma.products.findMany({ where: { ...availableProducts(), id: { in: selections.map(part => part.id) } }, select }) : [];
  const selected = Object.fromEntries(selections.map(selection => {
    const product = selectedProducts.find(product => product.id === selection.id);
    if (!product || !componentMatches(product, selection.slot)) throw new ValidationError('A selected component is unavailable or belongs to a different category');
    return [selection.slot, product];
  }));
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const { skip, take } = pageArgs(req.query);
  // Rank/filter the complete category before pagination so later pages cannot hide better matches.
  const ranked = await rankedCatalog(slot, q, selected, sort, true);
  const total = ranked.length;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ products: ranked.slice(skip, skip + take), currency: 'usd', pagination: { page: skip / take + 1, total, totalPages: Math.max(1, Math.ceil(total / take)) } });
});

export const quoteBuild = handle(async (req, res) => {
  const selections = selectionsFrom(req.body.parts);
  if (!selections.length) throw new ValidationError('Choose at least one component');
  res.json(await quoteSelections(selections));
});

const GOAL_WEIGHTS = {
  office: { cpu: 0.22, motherboard: 0.12, ram: 0.16, gpu: 0.02, storage: 0.14, psu: 0.1, case: 0.12, cooler: 0.12 },
  gaming: { cpu: 0.18, motherboard: 0.12, ram: 0.1, gpu: 0.32, storage: 0.08, psu: 0.1, case: 0.05, cooler: 0.05 },
  creative: { cpu: 0.23, motherboard: 0.12, ram: 0.15, gpu: 0.23, storage: 0.11, psu: 0.08, case: 0.04, cooler: 0.04 },
} as const;
type SuggestGoal = keyof typeof GOAL_WEIGHTS;
const SUGGEST_STATUS_RANK: Record<string, number> = { matched: 0, unchecked: 1, unknown: 2 };

function cheapestAvailableVariant(product: any) {
  const variant = (product.variants || [])
    .filter((item: any) => item.stock > 0 && item.active !== false)
    .sort((a: any, b: any) => Number(a.price) - Number(b.price))[0];
  return { product, variant, price: Number(variant ? variant.price : product.sale_price) };
}

/** One round trip instead of one catalog request per component slot. */
export const suggestBuild = handle(async (req, res) => {
  const budget = Number(req.body?.budget);
  if (!Number.isFinite(budget) || budget < 250 || budget > 20000) throw new ValidationError('Enter a budget between $250 and $20,000.');
  const goal = req.body?.goal as SuggestGoal;
  if (!GOAL_WEIGHTS[goal]) throw new ValidationError('Choose what you will use the PC for.');
  const selections: ReturnType<typeof selectionsFrom> = [];
  const chosen: Partial<Record<PcSlot, any>> = {};
  const missing: PcSlot[] = [];
  let total = 0;
  let remainingWeight = 1;
  for (const slot of PC_SLOTS) {
    const share = remainingWeight > 0 ? GOAL_WEIGHTS[goal][slot] / remainingWeight : 1;
    const target = Math.max(0, (budget - total) * share);
    remainingWeight -= GOAL_WEIGHTS[goal][slot];
    const options = (await rankedCatalog(slot, '', chosen, 'priceAsc'))
      .map(cheapestAvailableVariant)
      .filter(option => Number.isFinite(option.price) && option.price > 0 && option.price <= budget - total);
    const affordable = options.filter(option => option.price <= target);
    const pool = (affordable.length ? affordable : options).sort((a, b) =>
      SUGGEST_STATUS_RANK[a.product.recommendation.status] - SUGGEST_STATUS_RANK[b.product.recommendation.status] || b.price - a.price);
    const next = pool[0];
    if (!next) { missing.push(slot); continue; }
    selections.push({
      slot,
      id: next.product.id,
      ...(next.variant ? { variantId: next.variant.id } : {}),
      selectedOptions: { color: next.variant?.color || next.product.colors?.[0] || '', size: next.variant?.size || next.product.sizes?.[0] || '' },
    });
    chosen[slot] = next.product;
    total += next.price;
  }
  if (!selections.length) {
    res.json({ parts: [], quote: null, missing, suggestions: [] });
    return;
  }
  const quote = await quoteSelections(selections);
  const suggestions = quote.parts.map(part => {
    const checks = quote.compatibility.checks.filter(check => check.slots.includes(part.slot));
    const status = checks.length === 0 ? 'unchecked' as const : checks.some(check => check.status === 'unknown') ? 'unknown' as const : checks.some(check => check.status === 'conflict') ? 'unknown' as const : 'matched' as const;
    return {
      slot: part.slot, id: part.id, title: part.title, price: part.sale_price, stock: part.stock,
      variantId: part.variantId, selectedOptions: part.selectedOptions, status,
      compatibility: { issues: checks.filter(check => check.status !== 'passed').map(check => ({ level: check.status === 'conflict' ? 'error' : 'warning', message: check.message })) },
    };
  });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ parts: selections, quote: { ...quote, updatedAt: new Date().toISOString() }, missing, suggestions });
});

const PLAN_OPTION_LIMIT = 8;

/**
 * Budget/goal analysis for the admin template editor.
 * An AI layer reads the free-text goal and decides how the budget is shared; the
 * catalog stays the source of truth, so every dropdown entry is a real product.
 */
export const planBuild = handle(async (req, res) => {
  const budget = Number(req.body?.budget);
  if (!Number.isFinite(budget) || budget < 250 || budget > 20000) throw new ValidationError('Enter a budget between $250 and $20,000.');
  const goal = req.body?.goal as SuggestGoal;
  if (!GOAL_WEIGHTS[goal]) throw new ValidationError('Choose what you will use the PC for.');
  const brief = typeof req.body?.brief === 'string' ? req.body.brief.trim().slice(0, 500) : '';

  // AI decides the split and the search hints; anything doubtful falls back to the goal profile.
  const analysis = await analyzeBuildBrief({ budgetUsd: budget, purpose: goal, brief, baseWeights: GOAL_WEIGHTS[goal] });
  const weights = analysis?.weights ?? GOAL_WEIGHTS[goal];

  const chosen: Partial<Record<PcSlot, any>> = {};
  const allocation: { slot: PcSlot; share: number; picked: { id: string; title: string; price: number } | null; options: any[] }[] = [];
  let remaining = budget;
  let remainingWeight = 1;

  for (const slot of PC_SLOTS) {
    const share = remainingWeight > 0 ? weights[slot] / remainingWeight : 1;
    const target = Math.max(0, remaining * share);
    remainingWeight -= weights[slot];

    const ranked = (await rankedCatalog(slot, '', chosen, 'recommended'))
      .map(cheapestAvailableVariant)
      .filter(option => Number.isFinite(option.price) && option.price > 0 && option.price <= remaining);
    const keywords = analysis?.keywords?.[slot] ?? [];
    const matchesBrief = (option: any) => {
      if (!keywords.length) return true;
      const text = `${option.product.title} ${(option.product.tags ?? []).join(' ')} ${option.product.subCategory ?? ''}`.toLowerCase();
      return keywords.some(word => text.includes(word.toLowerCase()));
    };
    // Keyword fit first (brief-driven), then strongest compatibility, then more headroom.
    const comparator = (a: any, b: any) =>
      (keywords.length ? Number(!matchesBrief(a)) - Number(!matchesBrief(b)) : 0)
      || SUGGEST_STATUS_RANK[a.product.recommendation.status] - SUGGEST_STATUS_RANK[b.product.recommendation.status]
      || b.price - a.price;
    const fitting = ranked.filter(option => option.price <= target);
    const ordered = [...(fitting.length ? fitting : ranked)].sort(comparator);
    const picked = ordered[0];
    if (picked) { chosen[slot] = picked.product; remaining = Math.max(0, remaining - picked.price); }

    allocation.push({
      slot,
      share: Math.round(target * 100) / 100,
      picked: picked ? { id: picked.product.id, title: picked.product.title, price: picked.price } : null,
      options: ordered.slice(0, PLAN_OPTION_LIMIT).map(option => ({
        id: option.product.id,
        title: option.product.title,
        price: option.price,
        stock: option.product.recommendation.stock,
        status: option.product.recommendation.status,
        issues: option.product.recommendation.compatibility.issues.map((issue: any) => issue.message),
        withinShare: option.price <= target,
        matchesBrief: matchesBrief(option),
      })),
    });
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    goal,
    budget,
    currency: 'usd',
    remaining: Math.round(remaining * 100) / 100,
    missing: allocation.filter(entry => !entry.picked).map(entry => entry.slot),
    slots: allocation,
    ai: { source: analysis ? 'ai' : 'fallback', summary: analysis?.summary ?? null, weights },
  });
});

const TEMPLATE_LIMIT = 12;
const TEMPLATE_PRODUCT_LIMIT = 320;

/** Admin-curated starter builds, resolved against current prices and availability. */
export const listBuildTemplates = handle(async (_req, res) => {
  const rows = await prisma.pcBuildTemplate.findMany({ where: { isActive: true }, orderBy: [{ budgetMin: 'asc' }, { name: 'asc' }], take: TEMPLATE_LIMIT });
  const ids = [...new Set(rows.flatMap(row => (Array.isArray(row.productIds) ? row.productIds : [])).filter(id => typeof id === 'string'))].slice(0, TEMPLATE_PRODUCT_LIMIT);
  const products = ids.length ? await prisma.products.findMany({ where: { ...availableProducts(), id: { in: ids } }, select }) : [];
  const templates = rows.flatMap(row => {
    const parts: ReturnType<typeof selectionsFrom> = [];
    const items: { slot: PcSlot; title: string; price: number }[] = [];
    let cents = 0;
    for (const id of Array.isArray(row.productIds) ? row.productIds : []) {
      const product = products.find(item => item.id === id);
      if (!product || pcAvailableStock(product) < 1) continue;
      const slot = PC_SLOTS.find(key => componentMatches(product, key));
      if (!slot || parts.some(part => part.slot === slot)) continue;
      const { variant, price } = cheapestAvailableVariant(product);
      if (!Number.isFinite(price) || price <= 0) continue;
      parts.push({
        slot,
        id: product.id,
        ...(variant ? { variantId: variant.id } : {}),
        selectedOptions: { color: variant?.color || product.colors?.[0] || '', size: variant?.size || product.sizes?.[0] || '' },
      });
      items.push({ slot, title: product.title, price: usdCents(price) / 100 });
      cents += usdCents(price);
    }
    if (!parts.length) return [];
    parts.sort((a, b) => PC_SLOTS.indexOf(a.slot) - PC_SLOTS.indexOf(b.slot));
    items.sort((a, b) => PC_SLOTS.indexOf(a.slot) - PC_SLOTS.indexOf(b.slot));
    return [{
      id: row.id,
      name: String(row.name).slice(0, 150),
      purpose: String(row.purpose).slice(0, 40),
      description: row.description ? String(row.description).slice(0, 400) : null,
      parts, items, total: cents / 100,
    }];
  });
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
  res.json({ templates });
});
