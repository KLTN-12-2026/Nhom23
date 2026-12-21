// Recent-search storage for the storefront search box. Pure of React so the
// behaviour can be regression tested without a DOM.

const RECENT_KEY = 'eshop-recent-searches';
const RECENT_LIMIT = 6;

export function readRecentSearches(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string' && !!value.trim()).slice(0, RECENT_LIMIT) : [];
  } catch { return []; }
}

export function rememberSearch(term: string) {
  const value = term.trim();
  if (!value || typeof window === 'undefined') return;
  try {
    const next = [value, ...readRecentSearches().filter(item => item.toLowerCase() !== value.toLowerCase())].slice(0, RECENT_LIMIT);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* storage unavailable: suggestions still work for the session */ }
}

export function forgetSearches() {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
}

/** Split a label into [before, match, after] for highlighting, or null when it does not match. */
export function matchRange(label: string, query: string): [string, string, string] | null {
  const needle = query.trim();
  if (!needle) return null;
  const index = label.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return null;
  return [label.slice(0, index), label.slice(index, index + needle.length), label.slice(index + needle.length)];
}