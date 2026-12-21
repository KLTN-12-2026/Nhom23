'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { Clock, Search, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useStorefrontText } from '@packages/components/storefront-language';
import { formatUSD } from '@packages/utils/money';
import axios from '@/utils/axioInstance';
import { forgetSearches, matchRange, readRecentSearches, rememberSearch } from '@/utils/search-history';

const RECENT_LIMIT = 6;

type Suggestion = {
  id: string; title: string; slug: string; brand?: string | null; category?: string | null;
  sale_price: number; regular_price: number; images?: { url: string }[];
};
type SearchResponse = { products: Suggestion[]; brands?: string[]; categories?: string[] };

/** Highlights the matched part of a suggestion label. */
export function highlightMatch(label: string, query: string) {
  const range = matchRange(label, query);
  if (!range) return <>{label}</>;
  return <>{range[0]}<mark className="bg-transparent font-semibold text-blue-600">{range[1]}</mark>{range[2]}</>;
}

type Option = { id: string; label: string; kind: 'query' | 'brand' | 'category' | 'product' | 'recent'; href: string; value: string; suggestion?: Suggestion };

export default function SearchBox({ variant = 'header', buildUrl, initialValue = '' }: { variant?: 'header' | 'catalog'; buildUrl?: (query: string) => string; initialValue?: string }) {
  const { t } = useStorefrontText();
  const router = useRouter();
  const pathname = usePathname();
  const listId = useId();
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState(initialValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const trimmed = term.trim();

  useEffect(() => { setRecent(readRecentSearches()); }, []);
  // Close the panel whenever the user clicks outside or the route changes.
  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', dismiss);
    return () => document.removeEventListener('mousedown', dismiss);
  }, []);
  useEffect(() => { setOpen(false); setActive(-1); }, [pathname]);

  const suggestions = useQuery<SearchResponse>({
    queryKey: ['search-suggestions', trimmed],
    enabled: open && trimmed.length >= 2,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => (await axios.get(`/product/api/search-products?q=${encodeURIComponent(trimmed)}`, { signal })).data,
  });
  const categories = useQuery<{ categories?: string[] }>({
    queryKey: ['categories'],
    enabled: open && trimmed.length < 2,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => (await axios.get('/product/api/get-categories', { signal })).data,
  });

  const hrefFor = (query: string) => buildUrl ? buildUrl(query) : `/products?q=${encodeURIComponent(query)}`;
  const options = useMemo<Option[]>(() => {
    const list: Option[] = [];
    if (trimmed.length >= 2) {
      list.push({ id: 'query', label: trimmed, kind: 'query', href: hrefFor(trimmed), value: trimmed });
      (suggestions.data?.brands ?? []).slice(0, 3).forEach(brand => list.push({ id: `brand-${brand}`, label: brand, kind: 'brand', href: hrefFor(brand), value: brand }));
      (suggestions.data?.categories ?? []).slice(0, 3).forEach(category => list.push({ id: `category-${category}`, label: category, kind: 'category', href: `/products?categories=${encodeURIComponent(category)}`, value: category }));
      (suggestions.data?.products ?? []).slice(0, 6).forEach(product => list.push({ id: `product-${product.id}`, label: product.title, kind: 'product', href: `/product/${product.slug}`, value: product.title, suggestion: product }));
    } else {
      recent.slice(0, RECENT_LIMIT).forEach(value => list.push({ id: `recent-${value}`, label: value, kind: 'recent', href: hrefFor(value), value }));
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, suggestions.data, recent]);

  const choose = (option: Option) => {
    rememberSearch(option.value);
    setRecent(readRecentSearches());
    setOpen(false);
    setActive(-1);
    if (option.kind !== 'product') setTerm(option.value);
    router.push(option.href);
    input.current?.blur();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (open) { event.preventDefault(); setOpen(false); setActive(-1); }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open || options.length === 0) return;
      event.preventDefault();
      setActive(current => {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        return (current + delta + options.length) % options.length;
      });
      return;
    }
    if (event.key === 'Enter') {
      const picked = active >= 0 ? options[active] : undefined;
      event.preventDefault();
      if (picked) { choose(picked); return; }
      if (trimmed) {
        rememberSearch(trimmed);
        setRecent(readRecentSearches());
        setOpen(false);
        setActive(-1);
        router.push(hrefFor(trimmed));
      }
    }
  };

  const label = (option: Option) => {
    if (option.kind === 'product') return highlightMatch(option.label, trimmed);
    if (option.kind === 'brand') return <>{t('Thương hiệu')} <span className="font-medium">{highlightMatch(option.label, trimmed)}</span></>;
    if (option.kind === 'category') return <>{t('Danh mục')} <span className="font-medium">{highlightMatch(option.label, trimmed)}</span></>;
    return highlightMatch(option.label, trimmed);
  };

  const panel = open ? (
    <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl" role="listbox" id={listId} aria-label={t('Gợi ý tìm kiếm')}>
      {trimmed.length < 2 ? (
        <>
          {recent.length > 0 && (
            <div className="border-b border-gray-100 px-3 py-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{t('Tìm kiếm gần đây')}</p>
                <button type="button" className="text-xs text-blue-600 hover:underline" onClick={() => { forgetSearches(); setRecent([]); }}>{t('Xóa tất cả')}</button>
              </div>
              <ul className="mt-1">
                {recent.map((value, index) => <li key={value}>
                  <button type="button" role="option" id={`${listId}-recent-${index}`} aria-selected={active === index} onMouseEnter={() => setActive(index)} onClick={() => choose(options[index] ?? { id: value, label: value, kind: 'recent', href: hrefFor(value), value })}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-gray-700 ${active === index ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                    <Clock size={14} className="shrink-0 text-gray-400" />{value}
                  </button>
                </li>)}
              </ul>
            </div>
          )}
          <div className="px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{t('Danh mục nổi bật')}</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {(categories.data?.categories ?? []).slice(0, 8).map(category => <li key={category}>
                <Link href={`/products?categories=${encodeURIComponent(category)}`} onClick={() => { rememberSearch(category); setOpen(false); }} className="inline-block rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs text-gray-700 hover:border-blue-400 hover:text-blue-600">{category}</Link>
              </li>)}
            </ul>
          </div>
        </>
      ) : (
        <ul>
          {options.map((option, index) => {
            const product = option.suggestion;
            return <li key={option.id}>
              <button type="button" role="option" id={`${listId}-option-${index}`} aria-selected={active === index} onMouseEnter={() => setActive(index)} onClick={() => choose(option)}
                className={`flex w-full items-center gap-3 px-3 py-2 text-left text-sm ${active === index ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                {product ? (
                  <>
                    <span className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-gray-100 bg-gray-50">
                      {product.images?.[0]?.url ? <img src={product.images[0].url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-gray-300"><Search size={14} /></span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-gray-800">{label(option)}</span>
                      {product.brand ? <span className="block truncate text-xs text-gray-500">{product.brand}</span> : null}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold text-gray-800">{formatUSD(product.sale_price)}</span>
                      {product.regular_price > product.sale_price ? <span className="block text-xs text-gray-400 line-through">{formatUSD(product.regular_price)}</span> : null}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500">
                      {option.kind === 'recent' ? <Clock size={14} /> : <Search size={14} />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{label(option)}</span>
                    {option.kind === 'query' ? <span className="shrink-0 text-xs text-gray-400">{t('Tìm kiếm')}</span> : null}
                  </>
                )}
              </button>
            </li>;
          })}
          <li className="border-t border-gray-100">
            <Link href={hrefFor(trimmed)} onClick={() => { rememberSearch(trimmed); setRecent(readRecentSearches()); setOpen(false); }} className="flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium text-blue-600 hover:bg-blue-50">
              {t('Xem tất cả kết quả cho')} “{trimmed}”
            </Link>
          </li>
        </ul>
      )}
    </div>
  ) : null;

  const headerStyle = variant === 'header';
  return (
    <div ref={container} className={`relative ${headerStyle ? 'w-full md:w-auto md:min-w-[160px] md:max-w-[400px] md:flex-1 order-last md:order-none' : 'w-full'}`}>
      <form action="/products" onSubmit={event => {
        event.preventDefault();
        if (!trimmed) return;
        rememberSearch(trimmed); setRecent(readRecentSearches()); setOpen(false); setActive(-1); router.push(hrefFor(trimmed));
      }}>
        <input
          ref={input} type="search" name="q" value={term} autoComplete="off"
          role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-option-${active}` : undefined}
          aria-label={t('Tìm sản phẩm')}
          placeholder={t('Tìm sản phẩm…')}
          onChange={event => { setTerm(event.target.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className={headerStyle
            ? 'w-full px-4 font-Poppins font-medium border-[2.5px] border-[#3489FF] outline-none h-[55px]'
            : 'h-11 w-full rounded-lg border border-gray-200 bg-white pl-4 pr-12 text-sm outline-none focus:border-blue-500'}
        />
        {trimmed ? (
          <button type="button" aria-label={t('Xóa tìm kiếm')} onClick={() => { setTerm(''); setOpen(true); input.current?.focus(); }}
            className={headerStyle ? 'absolute right-[60px] top-0 flex h-[55px] w-[30px] items-center justify-center text-gray-400 hover:text-gray-600' : 'absolute right-10 top-1 flex h-9 w-9 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100'}>
            <X size={16} />
          </button>
        ) : null}
        <button type="submit" aria-label={t('Tìm kiếm')}
          className={headerStyle
            ? 'w-[60px] cursor-pointer flex items-center justify-center h-[55px] bg-[#3489FF] absolute top-0 right-0'
            : 'absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-md text-blue-600 hover:bg-blue-50'}>
          <Search color={headerStyle ? '#fff' : undefined} size={headerStyle ? undefined : 19} />
        </button>
      </form>
      <p role="status" className="sr-only">{open && trimmed.length >= 2 && suggestions.data ? `${options.length} ${t('gợi ý tìm kiếm')}` : ''}</p>
      {panel}
    </div>
  );
}