'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronLeft, ChevronRight, Cloud, Copy, Cpu, Fan, GitCompareArrows, HardDrive, Layers3, LayoutGrid, Loader2, MemoryStick, Monitor, Pencil, RotateCcw, Save, Search, Share2, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Zap } from 'lucide-react';
import { useStorefrontText } from '@packages/components/storefront-language';
import { PC_SLOTS, PcSlot } from '@packages/utils/pc-build';
import { parsePcSelections, PcSelection } from '@packages/utils/pc-build-selection';
import { useStore } from '@/store';
import axios from '@/utils/axioInstance';
import useSavedPcBuild from '@/hooks/useSavedPcBuild';
import useUser from '@/hooks/useUser';
import useLocationTracking from '@/hooks/useLocationTracking';
import useDeviceTracking from '@/hooks/useDeviceTracking';
import { mergePcBuildIntoCart } from '@packages/utils/pc-cart';
import { formatUSD } from '@packages/utils/money';
import toast from 'react-hot-toast';
import PcProductCard from '@/shared/components/pc-builder/product-card';
import PcComparison from '@/shared/components/pc-builder/comparison';
import PcBuildSummary from '@/shared/components/pc-builder/build-summary';
import PcBuildVisual from '@/shared/components/pc-builder/pc-build-visual';
import PcBuildGuide from '@/shared/components/pc-builder/build-guide';
import PcBuildComparison, { type SavedPcBuild } from '@/shared/components/pc-builder/build-comparison';
import { trackPcEvent } from '@/utils/trackPcEvent';

const slots = {
  cpu: { name: 'Processor', full: 'Processor (CPU)', icon: Cpu, hint: 'The starting point for your PC. Choose the processor that suits your work and play.' },
  motherboard: { name: 'Motherboard', full: 'Motherboard', icon: Layers3, hint: 'Connect your components. Match the CPU socket and memory type.' },
  ram: { name: 'Memory', full: 'Memory (RAM)', icon: MemoryStick, hint: 'Keep your applications running smoothly. Check the memory type your motherboard supports.' },
  gpu: { name: 'Graphics card', full: 'Graphics card (GPU)', icon: Monitor, hint: 'Find a graphics card for your games, design work and display needs.' },
  storage: { name: 'Storage', full: 'Storage', icon: HardDrive, hint: 'Make room for your operating system, games and files.' },
  psu: { name: 'Power supply', full: 'Power supply (PSU)', icon: Zap, hint: 'Choose enough power for your graphics card and the rest of your system.' },
  case: { name: 'PC case', full: 'PC case', icon: LayoutGrid, hint: 'Give your build a home. Review component dimensions and airflow.' },
  cooler: { name: 'Cooling', full: 'CPU cooling', icon: Fan, hint: 'Keep temperatures under control. Check socket support and case clearance.' },
};
const secondaryButton = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40';

const GUEST_DRAFT_KEY = 'pc-builder-draft:guest';
const draftKeyFor = (ownerId: string | null) => `pc-builder-draft:${ownerId || 'guest'}`;
const TEMPLATE_PURPOSE_LABELS: Record<string, string> = {
  gaming: 'Gaming', office: 'Office', design: 'Design', streaming: 'Streaming', learning: 'Learning',
};
function readDraft(key: string): PcSelection[] {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? parsePcSelections(JSON.parse(raw)) : [];
  } catch { return []; }
}

export default function PcBuilderPage() {
  const ownerId = useStore(state => state.ownerId);
  return <PcBuilderEditor key={ownerId || 'guest'} ownerId={ownerId} />;
}

function PcBuilderEditor({ ownerId }: { ownerId: string | null }) {
  const { t } = useStorefrontText();
  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const queryClient = useQueryClient();
  const workspace = useRef<HTMLDivElement>(null);
  const summaryPanel = useRef<HTMLDivElement>(null);
  const comparisonPanel = useRef<HTMLDivElement>(null);
  const draftReady = useRef(false);
  const draftKey = draftKeyFor(ownerId);
  const [parts, setParts] = useState<PcSelection[]>([]);
  const [slot, setSlot] = useState<PcSlot>('cpu');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('recommended');
  const [compared, setCompared] = useState<any[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [buildName, setBuildName] = useState('');
  const [buildAId, setBuildAId] = useState('');
  const [buildBId, setBuildBId] = useState('');
  const [buildComparisonOpen, setBuildComparisonOpen] = useState(false);
  const [renamingId, setRenamingId] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [buildActionBusy, setBuildActionBusy] = useState('');
  const [templateConfirmId, setTemplateConfirmId] = useState('');
  const startedTracking = useRef(false);
  // Cart lines carry a build id so the cart can show and remove the whole configuration.
  const cartBuild = useRef({ buildId: '', buildName: '' });
  function setCartBuild(buildId: string, buildName: string) { cartBuild.current = { buildId, buildName: String(buildName || '').slice(0, 80) }; }
  function cartBuildTag() {
    if (!cartBuild.current.buildId) {
      const random = (globalThis as any).crypto?.randomUUID?.() || `${Date.now()}${Math.random()}`;
      cartBuild.current.buildId = `pc-${String(random).replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}`;
    }
    return cartBuild.current;
  }
  const [openedSnapshot, setOpenedSnapshot] = useState<{ total?: number; updatedAt?: string } | null>(null);
  const [message, setMessage] = useState('');
  const [adding, setAdding] = useState(false);
  const savedBuilds = useQuery({
    queryKey: ['pc-saved-builds', ownerId],
    enabled: !!ownerId,
    queryFn: async ({ signal }) => {
      const { data } = await axios.get('/product/api/pc-builder/builds', { params: { ownerId }, signal });
      return (Array.isArray(data?.builds) ? data.builds : []).map((build: any) => ({
        ...build,
        parts: parsePcSelections(build.parts),
      })) as SavedPcBuild[];
    },
  });
  const templates = useQuery({
    queryKey: ['pc-templates'],
    staleTime: 5 * 60 * 1000,
    queryFn: async ({ signal }) => {
      const { data } = await axios.get('/product/api/pc-builder/templates', { signal });
      return Array.isArray(data?.templates) ? data.templates : [];
    },
  });
  const saved = useSavedPcBuild(ownerId, async (selections, snapshot) => {
    if (useStore.getState().ownerId !== ownerId) return;
    setMessage(''); setParts(selections);
    setOpenedSnapshot(typeof snapshot?.total === 'number' ? { total: snapshot.total, updatedAt: snapshot.updatedAt } : null);
    await queryClient.invalidateQueries({ queryKey: ['pc-quote', ownerId] });
  });

  // Keep a local draft so refreshing, opening a product or signing in never loses the build.
  useEffect(() => {
    if (!draftReady.current) return;
    const timer = setTimeout(() => {
      try {
        if (parts.length) localStorage.setItem(draftKey, JSON.stringify(parts));
        else localStorage.removeItem(draftKey);
      } catch { /* A full or blocked storage must not break the builder. */ }
    }, 500);
    return () => clearTimeout(timer);
  }, [parts, draftKey]);

  useEffect(() => {
    let restored = false;
    try {
      const raw = new URLSearchParams(window.location.search).get('build');
      if (raw) { setParts(parsePcSelections(JSON.parse(raw))); restored = true; }
    } catch { setMessage('Liên kết cấu hình không hợp lệ. Hãy chọn lại linh kiện.'); }
    if (!restored) {
      let draft = readDraft(draftKey);
      // A build started before signing in belongs to the account the visitor just used.
      if (!draft.length && ownerId) {
        const guestDraft = readDraft(GUEST_DRAFT_KEY);
        if (guestDraft.length) {
          draft = guestDraft;
          try { localStorage.setItem(draftKey, JSON.stringify(guestDraft)); } catch { /* ignore */ }
          setMessage('Đã chuyển cấu hình đang làm trên thiết bị này vào tài khoản của bạn.');
        }
      }
      if (draft.length) {
        setParts(draft);
        setSlot(PC_SLOTS.find(key => !draft.some(part => part.slot === key)) || 'cpu');
      }
    }
    draftReady.current = true;
    // Drafts are account-scoped, so signing in never restores another account's build.
  }, [draftKey, ownerId]);

  useEffect(() => {
    if (compareOpen) comparisonPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [compareOpen]);

  const catalogParts = JSON.stringify(parts.filter(part => part.slot !== slot));
  useEffect(() => { setPage(1); setCompared([]); setCompareOpen(false); }, [catalogParts]);

  const catalog = useQuery({
    queryKey: ['pc-catalog', slot, q, page, sort, catalogParts],
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => (await axios.get('/product/api/pc-builder/catalog', { params: { slot, q, page, sort, parts: catalogParts, limit: 12 }, signal })).data,
  });
  const quote = useQuery({
    queryKey: ['pc-quote', ownerId, parts], enabled: parts.length > 0,
    queryFn: async ({ signal }) => (await axios.post('/product/api/pc-builder/quote', { parts }, { signal })).data,
    retry: false, staleTime: 0,
  });
  const namedBuildA = savedBuilds.data?.find(build => build.id === buildAId);  const namedBuildB = savedBuilds.data?.find(build => build.id === buildBId);
  const products = catalog.data?.products || [];
  const pagination = catalog.data?.pagination;
  const totalPages = pagination?.totalPages || (products.length === 12 ? page + 1 : page);
  const ActiveIcon = slots[slot].icon;

  function selectSlot(value: PcSlot) {
    setSlot(value); setSearch(''); setQ(''); setPage(1); setCompared([]); setCompareOpen(false);
    trackPcEvent('pc_slot_selected', { slot: value, parts: parts.length }, ownerId);
  }
  function markBuildStarted(source: string, templateId?: string) {
    if (startedTracking.current) return;
    startedTracking.current = true;
    trackPcEvent('pc_build_started', { source, parts: parts.length, ...(templateId ? { templateId } : {}) }, ownerId);
  }
  function choose(product: any, variantId?: string, selectedOptions?: { color: string; size: string }) {
    markBuildStarted('manual');
    setMessage(''); saved.clearMessage();
    setOpenedSnapshot(null);
    setParts(current => [...current.filter(part => part.slot !== slot), { slot, id: product.id, ...(variantId ? { variantId } : {}), selectedOptions: selectedOptions || { color: '', size: '' } }]);
  }
  function applyTemplate(template: any) {
    let selection: PcSelection[] = [];
    try { selection = parsePcSelections(template?.parts); } catch { selection = []; }
    if (!selection.length) return;
    setOpenedSnapshot(null);
    saved.clearMessage();
    setParts(selection);
    setSlot(PC_SLOTS.find(key => !selection.some(part => part.slot === key)) || 'cpu');
    setTemplateConfirmId('');
    setMessage(t('Loaded a starter build. Review compatibility and current stock before adding it to your cart.'));
    setCartBuild(template?.id ? `t-${template.id}` : cartBuildTag().buildId, String(template?.name || ''));
    markBuildStarted('template', template?.id);
    void queryClient.invalidateQueries({ queryKey: ['pc-quote', ownerId] });
  }
  async function saveNamedBuild() {
    if (!ownerId || !parts.length || !buildName.trim() || useStore.getState().ownerId !== ownerId) return;
    try {
      const { data } = await axios.post('/product/api/pc-builder/builds', { ownerId, name: buildName.trim(), parts });
      if (useStore.getState().ownerId !== ownerId) return;
      await savedBuilds.refetch();
      setBuildName('');
      setBuildAId(data.id);
      setMessage(t('Build saved with a price snapshot.'));
      setCartBuild(`b-${data.id}`, buildName.trim());
      toast.success(t('Build saved.'));
      trackPcEvent('pc_build_saved', { parts: parts.length, total: Number(data?.quote?.total) || 0 }, ownerId);
    } catch (error: any) {
      const failure = error.response?.data?.message || t('Could not save this build. Please try again.');
      setMessage(failure);
      toast.error(t(failure));
    }
  }
  function openNamedBuild(build: SavedPcBuild) {
    setParts(build.parts);
    setCartBuild(`b-${build.id}`, build.name);
    setOpenedSnapshot(typeof build.quote?.total === 'number' ? {
      total: build.quote.total,
      updatedAt: build.quote.updatedAt || build.updatedAt,
    } : null);
    setMessage(t('Opened saved build. Checking current prices, stock and compatibility.'));
    setSlot(PC_SLOTS.find(key => !build.parts.some(part => part.slot === key)) || 'cpu');
    saved.clearMessage();
    void queryClient.invalidateQueries({ queryKey: ['pc-quote', ownerId] });
  }
  async function deleteNamedBuild(build: SavedPcBuild) {
    setBuildActionBusy(build.id);
    try {
      await axios.delete(`/product/api/pc-builder/builds/${encodeURIComponent(build.id)}`);
      await savedBuilds.refetch();
      if (buildAId === build.id) setBuildAId('');
      if (buildBId === build.id) setBuildBId('');
      setConfirmDeleteId('');
      setMessage(t('Saved build deleted.'));
    } catch (error: any) {
      const failure = error.response?.data?.message || t('Could not delete this build. Please try again.');
      setMessage(failure);
      toast.error(t(failure));
    } finally { setBuildActionBusy(''); }
  }
  async function renameNamedBuild(build: SavedPcBuild) {
    const name = renameValue.trim();
    if (!ownerId || !name || name.length > 200) return;
    setBuildActionBusy(build.id);
    try {
      await axios.patch(`/product/api/pc-builder/builds/${encodeURIComponent(build.id)}`, { name });
      await savedBuilds.refetch();
      setRenamingId(''); setRenameValue('');
      setMessage(t('Saved build renamed.'));
    } catch (error: any) {
      const failure = error.response?.data?.message || t('Could not rename this build. Please try again.');
      setMessage(failure); toast.error(t(failure));
    } finally { setBuildActionBusy(''); }
  }
  async function duplicateNamedBuild(build: SavedPcBuild) {
    if (!ownerId) return;
    setBuildActionBusy(build.id);
    try {
      const { data } = await axios.post('/product/api/pc-builder/builds', { ownerId, name: `${build.name} (copy)`.slice(0, 200), parts: build.parts });
      await savedBuilds.refetch();
      if (data?.id) setBuildAId(data.id);
      setMessage(t('Saved build duplicated.'));
    } catch (error: any) {
      const failure = error.response?.data?.message || t('Could not duplicate this build. Please try again.');
      setMessage(failure); toast.error(t(failure));
    } finally { setBuildActionBusy(''); }
  }
  function toggleCompared(product: any) {
    setCompared(current => current.some(item => item.id === product.id) ? current.filter(item => item.id !== product.id) : current.length < 3 ? [...current, product] : current);
  }
  async function share() {
    const url = new URL(window.location.href); url.search = ''; url.searchParams.set('build', JSON.stringify(parts));
    try { await navigator.clipboard.writeText(url.toString()); setMessage('Đã sao chép liên kết. Giá và tồn kho sẽ cập nhật khi mở.'); }
    catch { setMessage(url.toString()); }
  }
  async function addBuild() {
    if (adding || useStore.getState().ownerId !== ownerId) return;
    setAdding(true); setMessage('');
    try {
      const { data } = await axios.post('/product/api/pc-builder/quote', { parts });
      if (useStore.getState().ownerId !== ownerId) return;
      if (!data.canAddToCart) { setMessage('Kiểm tra lỗi tương thích hoặc tồn kho trước khi thêm.'); await quote.refetch(); return; }
      const tag = cartBuildTag();
      const { added, kept, addedLines } = mergePcBuildIntoCart(useStore.getState().cart, data.parts, tag);
      addedLines.forEach((line: any) => useStore.getState().addToCart(line, user, location, deviceInfo));
      if (kept) useStore.setState(state => ({ cart: mergePcBuildIntoCart(state.cart, data.parts, tag).cart }));
      const missing = PC_SLOTS.filter(key => !data.parts.some((part: any) => part.slot === key)).length;
      const summary = added
        ? `${added} ${t('components added to cart')}${kept ? ` · ${kept} ${t('already in your cart')}` : ''}`
        : t('All components are already in your cart.');
      setMessage(missing ? `${summary} · ${missing} ${t('slots still empty')}` : summary);
      toast.success(t(added ? 'Components added to cart' : 'All components are already in your cart.'));
      trackPcEvent('pc_build_completed', { parts: data.parts.length, missing, total: Number(data.total) || 0, added, kept }, ownerId);
    } catch (error: any) {
      if (useStore.getState().ownerId === ownerId) {
        const failure = error.response?.data?.message || 'Không thêm được cấu hình.';
        setMessage(failure); toast.error(t(failure));
      }
    } finally { setAdding(false); }
  }

  return <main className="bg-[#f5f7fb] pb-28 pt-5 font-Roboto text-slate-900 sm:pt-7 lg:pb-16">
    <div className="mx-auto w-[94%] max-w-[1440px] space-y-6">
      <nav aria-label={t('Breadcrumb')} className="flex items-center gap-2 text-xs font-medium text-slate-500 sm:text-sm">
        <Link href="/" className="transition hover:text-blue-600">{t('Home')}</Link><ChevronRight size={13} aria-hidden="true" /><span className="text-slate-800">PC Builder</span>
      </nav>

      <section className="relative isolate overflow-hidden rounded-[24px] bg-[#101d36] px-6 py-8 text-white sm:px-9 sm:py-10 lg:px-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-2/3 bg-[radial-gradient(ellipse_at_80%_50%,rgba(59,130,246,0.22),transparent_65%)]" />
        <div className="relative z-10 max-w-2xl md:w-3/5">
          <p className="mb-3 flex items-center gap-2 text-[11px] font-semibold tracking-[0.2em] text-blue-200"><span className="h-1.5 w-1.5 rounded-full bg-blue-400" />ESHOP · PC BUILDER</p>
          <h1 className="max-w-lg text-[30px] font-bold leading-tight tracking-tight sm:text-[38px]">{t('Build a PC that is yours.')}</h1>
          <p className="mt-4 max-w-lg text-sm leading-6 text-slate-300">{t('From the first processor to the final detail. Choose your components and bring your next PC together.')}</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 text-xs font-medium text-slate-200">
            <span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-blue-300" aria-hidden="true" />{t('Compatibility checks')}</span>
            <span className="inline-flex items-center gap-2"><Zap size={16} className="text-blue-300" aria-hidden="true" />{t('Live component prices')}</span>
            <span className="inline-flex items-center gap-2"><Cloud size={16} className="text-blue-300" aria-hidden="true" />{t('Save your configuration')}</span>
          </div>
          <button type="button" onClick={() => workspace.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-white underline decoration-blue-500 underline-offset-[6px] transition hover:text-blue-200">{t('Start your build')}<ArrowDown size={15} aria-hidden="true" /></button>
        </div>
        <div className="pointer-events-none absolute -bottom-2 right-0 hidden h-[290px] w-[38%] md:block lg:right-7"><PcBuildVisual /></div>
      </section>

      {templates.data?.length ? <section aria-labelledby="pc-templates-title" className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Sparkles size={19} aria-hidden="true" /></span>
          <div className="min-w-0"><h2 id="pc-templates-title" className="text-base font-bold tracking-tight">{t('Starter builds')}</h2><p className="mt-0.5 text-xs leading-5 text-slate-500">{t('Ready-made configurations curated by our team. Load one and adjust any component.')}</p></div>
        </div>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {templates.data.slice(0, 6).map((template: any) => {
            const templateParts: PcSelection[] = Array.isArray(template.parts) ? template.parts : [];
            const items: any[] = Array.isArray(template.items) ? template.items : [];
            const confirming = templateConfirmId === template.id;
            return <li key={template.id} className="flex flex-col rounded-xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{template.name}</p>
                  <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-blue-600">{t(TEMPLATE_PURPOSE_LABELS[template.purpose] || String(template.purpose))}</p>
                </div>
                <span className="shrink-0 rounded-md bg-slate-50 px-2 py-1 text-[11px] font-semibold tabular-nums text-slate-500">{templateParts.length}/8</span>
              </div>
              {template.description && <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-500">{template.description}</p>}
              <p className="mt-3 text-lg font-bold tabular-nums text-slate-900">{formatUSD(Number(template.total) || 0)}</p>
              <div className="mt-2 flex flex-wrap gap-1">{items.slice(0, 4).map((item: any) => <span key={item.slot} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{t(slots[item.slot as PcSlot]?.name || String(item.slot))}</span>)}</div>
              <div className="mt-auto pt-3">
                {confirming ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                  <p className="text-[11px] leading-4 text-amber-900">{t('This build replaces the components currently selected. Your saved build will not be changed.')}</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => applyTemplate(template)} className="min-h-8 rounded-lg bg-amber-700 px-2.5 text-[11px] font-semibold text-white">{t('Use this build')}</button>
                    <button type="button" onClick={() => setTemplateConfirmId('')} className="min-h-8 rounded-lg border border-amber-300 bg-white px-2.5 text-[11px] font-semibold text-amber-900">{t('Keep current build')}</button>
                  </div>
                </div> : <button type="button" onClick={() => parts.length ? setTemplateConfirmId(template.id) : applyTemplate(template)} className="inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">{t('Use this build')}<ArrowRight size={14} aria-hidden="true" /></button>}
              </div>
            </li>;
          })}
        </ul>
      </section> : null}

      <PcBuildGuide currentPartCount={parts.length} onApply={suggested => { markBuildStarted('guide'); setOpenedSnapshot(null); setCartBuild('', ''); setParts(suggested); setSlot(PC_SLOTS.find(key => !suggested.some(part => part.slot === key)) || 'cpu'); setMessage(t('Cấu hình khởi điểm đã sẵn sàng. Hãy kiểm tra tương thích và tồn kho hiện tại trước khi thêm vào giỏ.')); saved.clearMessage(); }} />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-blue-600 shadow-sm ring-1 ring-slate-200/70"><SlidersHorizontal size={20} aria-hidden="true" /></span>
          <div><h2 className="text-lg font-bold tracking-tight">{t('Your build, your choices')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('Select a component category to get started.')}</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButton} disabled={!parts.length || !saved.canSave} onClick={() => { setMessage(''); void saved.save(parts); }}><Save size={16} aria-hidden="true" />{t('Save build')}</button>
          <button type="button" className={secondaryButton} disabled={saved.busy} onClick={() => { setMessage(''); void saved.open(); }}><Cloud size={16} aria-hidden="true" />{t('Open saved build')}</button>
          {ownerId && saved.hasDeviceBuild && <button type="button" className={secondaryButton} disabled={saved.busy} onClick={() => { setMessage(''); void saved.open(true); }}><HardDrive size={16} aria-hidden="true" />{t('Open device build')}</button>}
          <button type="button" className={secondaryButton} disabled={!parts.length} onClick={share}><Share2 size={16} aria-hidden="true" />{t('Share')}</button>
          <button type="button" className={secondaryButton} disabled={!parts.length || adding} onClick={() => { setOpenedSnapshot(null); setParts([]); setCartBuild('', ''); saved.clearMessage(); setMessage('Started a new build. Your saved configuration is kept.'); }}><RotateCcw size={15} aria-hidden="true" />{t('Start over')}</button>
        </div>
      </div>

      {ownerId && <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="font-bold text-slate-900">{t('Saved PC builds')}</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">{t('Save named configurations with their quoted price, then open or compare complete builds.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input aria-label={t('Build name')} value={buildName} onChange={event => setBuildName(event.target.value)} maxLength={200} placeholder={t('Name this configuration')} className="min-h-10 min-w-48 flex-1 rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
          <button type="button" className={secondaryButton} disabled={!parts.length || !buildName.trim() || savedBuilds.isFetching} onClick={() => void saveNamedBuild()}><Save size={15} aria-hidden="true" />{t('Save as named build')}</button>
        </div>
        {savedBuilds.isLoading ? <p role="status" className="text-xs text-slate-500">{t('Loading saved builds…')}</p>
          : savedBuilds.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-xs text-rose-700"><span>{t('Could not load saved builds.')}</span><button type="button" onClick={() => savedBuilds.refetch()} className="font-semibold underline">{t('Retry')}</button></div>
            : savedBuilds.data?.length ? <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-600">{t('Build A')}
                  <select value={buildAId} onChange={event => setBuildAId(event.target.value)} className="mt-1 block min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                    <option value="">{t('Select a saved build')}</option>{savedBuilds.data.map(build => <option key={build.id} value={build.id}>{build.name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-medium text-slate-600">{t('Build B')}
                  <select value={buildBId} onChange={event => setBuildBId(event.target.value)} className="mt-1 block min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                    <option value="">{t('Select a saved build')}</option>{savedBuilds.data.map(build => <option key={build.id} value={build.id}>{build.name}</option>)}
                  </select>
                </label>
              </div>
              <button type="button" className={secondaryButton} disabled={!namedBuildA || !namedBuildB || buildAId === buildBId} onClick={() => setBuildComparisonOpen(true)}><GitCompareArrows size={16} aria-hidden="true" />{t('Compare complete builds')}</button>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                {savedBuilds.data.map(build => <li key={build.id} className="space-y-2 px-3 py-2.5">
                  {renamingId === build.id ? <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void renameNamedBuild(build); }}>
                    <input aria-label={t('New build name')} value={renameValue} onChange={event => setRenameValue(event.target.value)} maxLength={200} autoFocus className="min-h-9 min-w-40 flex-1 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
                    <button type="submit" className="min-h-9 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white disabled:opacity-40" disabled={!renameValue.trim() || buildActionBusy === build.id}>{t('Save name')}</button>
                    <button type="button" className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600" onClick={() => { setRenamingId(''); setRenameValue(''); }}>{t('Cancel')}</button>
                  </form> : <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <button type="button" className="rounded p-1 text-slate-400 transition hover:bg-blue-50 hover:text-blue-600" aria-label={`${t('Rename saved build')} ${build.name}`} onClick={() => { setRenamingId(build.id); setRenameValue(build.name); setConfirmDeleteId(''); }}><Pencil size={14} aria-hidden="true" /></button>
                      <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{build.name}</span><span className="text-xs text-slate-500">{build.parts.length}/8 · {typeof build.quote?.total === 'number' ? formatUSD(build.quote.total) : t('No price snapshot')}</span></span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => openNamedBuild(build)}>{t('Open')}</button>
                      <button type="button" className="rounded p-1 text-slate-400 transition hover:bg-blue-50 hover:text-blue-600 disabled:opacity-40" aria-label={`${t('Duplicate saved build')} ${build.name}`} title={t('Duplicate')} disabled={buildActionBusy === build.id} onClick={() => void duplicateNamedBuild(build)}><Copy size={14} aria-hidden="true" /></button>
                      <button type="button" className="rounded p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600" aria-label={`${t('Delete saved build')} ${build.name}`} onClick={() => setConfirmDeleteId(build.id)}><Trash2 size={15} aria-hidden="true" /></button>
                    </span>
                  </div>}
                  {confirmDeleteId === build.id && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
                    <p className="min-w-0 text-xs font-medium text-rose-900">{t('Delete this saved build? This cannot be undone.')}</p>
                    <span className="flex shrink-0 gap-2">
                      <button type="button" disabled={buildActionBusy === build.id} className="min-h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white disabled:opacity-50" onClick={() => void deleteNamedBuild(build)}>{t('Delete')}</button>
                      <button type="button" className="min-h-8 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-900" onClick={() => setConfirmDeleteId('')}>{t('Cancel')}</button>
                    </span>
                  </div>}
                </li>)}
              </ul>
            </> : <p className="text-xs text-slate-500">{t('No named builds saved yet.')}</p>}
      </section>}

      {openedSnapshot && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-xs text-blue-900">
        <span>{t('Saved estimate')}: <strong>{openedSnapshot.total === undefined ? '—' : formatUSD(openedSnapshot.total)}</strong>{openedSnapshot.updatedAt && <span className="ml-2 text-blue-700">· {new Date(openedSnapshot.updatedAt).toLocaleString()}</span>}</span>
        <span>{t('Current price')}: <strong>{quote.isFetching ? t('Checking…') : quote.data && typeof quote.data.total === 'number' ? formatUSD(quote.data.total) : quote.isError ? t('Unavailable') : '—'}</strong></span>
      </div>}

      {(saved.busy || message || saved.message || saved.conflict) && <div role={saved.conflict ? 'alert' : 'status'} className={`rounded-2xl border px-4 py-3 text-sm leading-6 ${saved.conflict ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-blue-100 bg-blue-50 text-blue-800'}`}>
        <p className="flex items-start gap-2 break-words">{saved.busy ? <Loader2 size={17} className="mt-1 shrink-0 animate-spin" aria-hidden="true" /> : <Cloud size={17} className="mt-1 shrink-0" aria-hidden="true" />}<span className="min-w-0 [overflow-wrap:anywhere]">{saved.busy ? t('Updating saved build…') : t(saved.conflict ? saved.message : message || saved.message)}</span></p>
        {saved.conflict && <div className="mt-3 flex flex-wrap gap-2"><button className={secondaryButton} disabled={saved.busy} onClick={() => saved.open()}>{t('Use account build')}</button><button className={secondaryButton} disabled={saved.busy || !parts.length} onClick={() => saved.save(parts, true)}>{t('Replace with current build')}</button></div>}
      </div>}

      {compareOpen && compared.length > 0 && <div ref={comparisonPanel} className="scroll-mt-24"><PcComparison products={compared} slot={slot} onRemove={id => setCompared(current => current.filter(product => product.id !== id))} onClose={() => setCompareOpen(false)} /></div>}

      <div ref={workspace} className="grid scroll-mt-24 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[205px_minmax(0,1fr)_330px]">
        <aside className="min-w-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm lg:col-span-2 xl:sticky xl:top-24 xl:col-span-1">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-4"><h2 className="text-sm font-bold">{t('Components')}</h2><span className="rounded-md bg-blue-50 px-2 py-1 text-[11px] font-semibold tabular-nums text-blue-700">{parts.length}/8</span></div>
          <nav aria-label={t('Component categories')} className="flex gap-1 overflow-x-auto p-2 xl:flex-col xl:overflow-visible">
            {PC_SLOTS.map((key, index) => {
              const Icon = slots[key].icon; const chosen = parts.some(part => part.slot === key); const active = slot === key;
              return <button type="button" key={key} aria-pressed={active} onClick={() => selectSlot(key)} className={`group flex min-w-max items-center gap-3 rounded-xl px-3 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 xl:min-w-0 ${active ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'}`}>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-blue-600 text-white shadow-sm shadow-blue-200' : 'bg-slate-100 text-slate-500'}`}><Icon size={17} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1"><span className={`block text-xs font-semibold ${active ? 'text-blue-700' : 'text-slate-700'}`}>{t(slots[key].name)}</span><span className="mt-0.5 hidden text-[10px] text-slate-400 xl:block">{String(index + 1).padStart(2, '0')} · {key === 'cpu' ? 'CPU' : key === 'gpu' ? 'GPU' : key === 'ram' ? 'RAM' : t(chosen ? 'Selected' : 'Not selected')}</span></span>
                {chosen ? <Check size={15} className="shrink-0 text-emerald-500" aria-hidden="true" /> : active ? <ChevronRight size={14} className="hidden shrink-0 xl:block" aria-hidden="true" /> : null}
              </button>;
            })}
          </nav>
          <div className="hidden border-t border-slate-100 p-4 xl:block"><p className="flex items-center gap-2 text-[11px] font-medium text-slate-600"><Cloud size={15} className="shrink-0 text-blue-500" aria-hidden="true" />{t(ownerId ? 'Account storage' : 'Build at your own pace')}</p><p className="mt-2 text-[11px] leading-5 text-slate-400">{t(ownerId ? 'Save your progress and continue on another device.' : 'Sign in to save and open your build on other devices.')}</p>{!ownerId && <Link href="/login?next=/pc-builder" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-blue-600">{t('Sign in')}<ArrowUpRight size={13} aria-hidden="true" /></Link>}</div>
        </aside>

        <section aria-labelledby="component-catalog-heading" className="min-w-0 space-y-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><ActiveIcon size={23} aria-hidden="true" /></span><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">{t('Choose your component')}</p><h2 id="component-catalog-heading" className="mt-1 text-lg font-bold tracking-tight">{t(slots[slot].full)}</h2></div></div><span className="shrink-0 rounded-lg bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-400">{PC_SLOTS.indexOf(slot) + 1} / 8</span></div>
            <p className="mb-4 text-xs leading-5 text-slate-500">{t(slots[slot].hint)}</p>
            <form className="relative" onSubmit={event => { event.preventDefault(); setQ(search); setPage(1); }}><Search size={17} className="pointer-events-none absolute left-3 top-3 text-slate-400" aria-hidden="true" /><input aria-label={t('Search components')} value={search} onChange={event => setSearch(event.target.value)} placeholder={t('Search by product name…')} className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-20 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-100" /><button type="submit" className="absolute right-1.5 top-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-blue-600 shadow-sm ring-1 ring-slate-200 transition hover:bg-blue-600 hover:text-white">{t('Search')}</button></form>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-500"><p>{catalog.isFetching ? t('Finding components…') : <><span className="font-semibold text-slate-800">{pagination?.total ?? products.length}</span> {t('products available')}</>}</p><label className="inline-flex items-center gap-2"><span>{t('Sort by')}</span><select aria-label={t('Sort components')} value={sort} onChange={event => { setSort(event.target.value); setPage(1); }} className="max-w-[170px] rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700 outline-none focus:border-blue-400"><option value="recommended">{t('Recommended')}</option><option value="priceAsc">{t('Price: low to high')}</option><option value="priceDesc">{t('Price: high to low')}</option></select></label></div>
          <p className="px-1 text-xs leading-5 text-slate-500">{t('Suggestions update with your build. Recommended shows matches first. Incompatible components show the reason they cannot be selected.')}</p>
          {compared.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-800"><span className="flex items-center gap-2"><GitCompareArrows size={17} aria-hidden="true" />{compared.length}/3 {t('components to compare')}</span><button type="button" onClick={() => setCompareOpen(value => !value)} className="inline-flex items-center gap-1 font-semibold hover:underline">{t(compareOpen ? 'Hide comparison' : 'Compare now')}<ArrowRight size={13} aria-hidden="true" /></button></div>}
          {catalog.isLoading ? <div aria-label={t('Loading components…')} role="status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 min-[1180px]:grid-cols-2">{[0, 1, 2, 3].map(index => <div key={index} className="animate-pulse rounded-2xl border border-slate-200/80 bg-white p-4"><div className="mb-5 h-36 rounded-xl bg-slate-100"/><div className="mb-3 h-4 w-3/4 rounded-md bg-slate-100"/><div className="mb-6 h-3 w-1/2 rounded-md bg-slate-100"/><div className="h-10 rounded-xl bg-slate-100"/></div>)}</div>
            : catalog.isError ? <div role="alert" className="rounded-2xl border border-rose-100 bg-white p-8 text-center"><p className="text-sm text-slate-600">{t('Could not load components. Please try again.')}</p><button className={`${secondaryButton} mt-4`} onClick={() => catalog.refetch()}><RotateCcw size={14} aria-hidden="true" />{t('Retry')}</button></div>
              : products.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 min-[1180px]:grid-cols-2">{products.map((product: any) => <PcProductCard key={product.id} product={product} slot={slot} selected={parts.find(part => part.slot === slot)} compared={compared.some(item => item.id === product.id)} comparisonFull={compared.length >= 3} onChoose={choose} onCompare={toggleCompared} />)}</div>
                : <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-50 text-slate-300"><Search size={26} aria-hidden="true" /></span><h3 className="mt-4 text-base font-semibold">{t('No components found')}</h3><p className="mx-auto mt-2 max-w-xs text-sm leading-6 text-slate-500">{t('Try another search or explore a different component category.')}</p>{q && <button type="button" className={`${secondaryButton} mt-5`} onClick={() => { setSearch(''); setQ(''); setPage(1); }}>{t('Clear search')}</button>}</div>}
          {totalPages > 1 && <nav aria-label={t('Component pages')} className="flex items-center justify-center gap-4 pt-3"><button type="button" aria-label={t('Previous page')} className={secondaryButton} disabled={page === 1 || catalog.isFetching} onClick={() => setPage(value => value - 1)}><ChevronLeft size={16} aria-hidden="true" /></button><span className="text-xs text-slate-500">{t('Page')} <strong className="text-slate-800">{page}</strong> / {totalPages}</span><button type="button" aria-label={t('Next page')} className={secondaryButton} disabled={page >= totalPages || catalog.isFetching} onClick={() => setPage(value => value + 1)}><ChevronRight size={16} aria-hidden="true" /></button></nav>}
        </section>

        <div ref={summaryPanel} className="min-w-0 scroll-mt-24 space-y-4 lg:sticky lg:top-24">
          <PcBuildSummary selections={parts} quote={quote.data} quoteLoading={quote.isFetching} quoteError={quote.isError ? t((quote.error as any).response?.data?.message || 'Không kiểm tra được cấu hình.') : null} onSelectSlot={value => { selectSlot(value); workspace.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} onRemove={value => { setOpenedSnapshot(null); setParts(current => current.filter(part => part.slot !== value)); setMessage(''); saved.clearMessage(); }} onAdd={addBuild} adding={adding} onRetry={() => quote.refetch()} />
          <Link href="/cart" className="group flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-600 transition hover:border-blue-300 hover:text-blue-600"><span>{t('Open cart')}</span><ArrowUpRight size={15} className="transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" /></Link>
        </div>
        {buildComparisonOpen && namedBuildA && namedBuildB && <PcBuildComparison a={namedBuildA} b={namedBuildB} onClose={() => setBuildComparisonOpen(false)} />}
      </div>
      <div className="flex items-start gap-3 rounded-2xl border border-slate-200/70 bg-white/70 px-5 py-4 text-xs leading-6 text-slate-500"><Sparkles size={18} className="mt-0.5 shrink-0 text-blue-500" aria-hidden="true" /><p>{t('A great build starts with the right match. Review product specifications, dimensions and connection requirements before ordering.')}</p></div>
    </div>
    {parts.length > 0 && <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-3 border-t border-slate-200 bg-white/95 py-3 pl-4 pr-24 shadow-[0_-4px_24px_rgba(15,23,42,0.06)] backdrop-blur-md lg:hidden">
      <div className="min-w-0"><p className="text-[10px] text-slate-500">{parts.length}/8 {t('components selected')}</p><p className="mt-0.5 text-sm font-bold text-slate-900">{!quote.isFetching && !quote.isError && quote.data ? formatUSD(quote.data.total) : '—'}</p></div>
      <button type="button" onClick={() => summaryPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700">{t('View build')}<ArrowRight size={14} aria-hidden="true" /></button>
    </div>}
  </main>;
}
